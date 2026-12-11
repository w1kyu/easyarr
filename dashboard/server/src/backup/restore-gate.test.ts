import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NativeBackupService, RestoreEvent, SystemInfo } from '@easyarr/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, createServices } from '../app.js';
import { currentKnown } from '../support/known.js';
import { defaultSecrets, defaultState, secretsStore, stateStore } from '../state/index.js';
import { UPLOAD_HEADER, UPLOAD_PATH } from './routes.js';
import type { WiringEngine } from '../wiring/engine.js';
import { startupWiring } from '../wiring/startup.js';
import { BackupService, type NativeOps } from './service.js';

/**
 * D-098: nothing starts the wiring while a restore runs: not "Repair connections", not a
 * Settings save (both POST /api/wiring/*), not the startup retry. Built from the production
 * services (createServices), so the wiring engine and the restore are the real ones.
 */

const system = { gpu: { kind: 'none', devices: [] } } as unknown as SystemInfo;
const FAST = { N: 2 ** 10, r: 8, p: 1 };

/** Native backups that work, except that a restore hangs until the test lets it go on. */
class HangingNative implements NativeOps {
  entered!: Promise<void>;
  private enter!: () => void;
  constructor() {
    this.entered = new Promise((r) => (this.enter = r));
  }
  async create(id: NativeBackupService): Promise<Buffer> {
    return Buffer.from(`${id}-native-backup`);
  }
  restore(): Promise<void> {
    this.enter();
    return new Promise<void>(() => undefined); // still restoring when the test ends
  }
  async fixConnections(): Promise<number> {
    return 0;
  }
}

const fakeVpn = {
  save: async () => ({}),
  reconnect: async () => undefined,
  test: async () => ({ ok: true }),
};

let dir: string;
let app: FastifyInstance | undefined;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'easyarr-restore-gate-'));
});
afterEach(async () => {
  await app?.close();
  app = undefined;
  await fs.rm(dir, { recursive: true, force: true });
});

async function finishedInstall(stateDir: string) {
  await stateStore(stateDir).save({
    ...defaultState(),
    account: { username: 'owner', passwordHash: 'x', updatedAt: '2026-11-05T00:00:00Z' },
    wizard: {
      completedSteps: ['welcome', 'system', 'account', 'download', 'vpn', 'library', 'finish'],
      answers: { download: { method: 'torrents' }, vpn: { mode: 'skipped' } },
    },
    wiring: {
      ledger: [],
      applied: [],
      lastRun: { at: '2026-11-05T00:00:00Z', mode: 'run', ok: true, changes: 9 },
    },
  });
  await secretsStore(stateDir).save({
    ...defaultSecrets(),
    apiKeys: { sonarr: 'a'.repeat(32), prowlarr: 'b'.repeat(32) },
    account: { password: 'owner-password' },
  });
}

/** The production services, with a restore that is stuck in "Sonarr's own backup". */
async function restoring(): Promise<{
  app: FastifyInstance;
  wiring: WiringEngine;
  events: RestoreEvent[];
}> {
  const stateDir = path.join(dir, 'state');
  await finishedInstall(stateDir);
  const config = {
    version: '0.0.23',
    webDir: dir,
    licensesDir: '/nonexistent',
    stateDir,
    dataDir: dir,
    vpnDir: path.join(dir, 'vpn'),
    recyclarrDir: path.join(dir, 'recyclarr'),
    // Nothing answers here: a wiring run that starts anyway fails fast or waits, never succeeds.
    serviceUrls: { sonarr: 'http://127.0.0.1:9', prowlarr: 'http://127.0.0.1:9' },
  };
  const services = createServices(config, undefined, undefined, async () => system);
  const wiring = services.wiring;
  if (!wiring) throw new Error('createServices built no wiring engine');
  const native = new HangingNative();
  const backup = new BackupService({
    stateDir,
    backupsDir: path.join(dir, 'backups'),
    version: config.version,
    lock: services.lock,
    native,
    vpn: fakeVpn,
    // The same engine the API and the startup retry use.
    wiring,
    collectSystemInfo: async () => system,
    scryptParams: FAST,
  });
  services.backup = backup;
  const built = await buildApp({ config, services, collectSystemInfo: async () => system });
  app = built;

  const { data } = await backup.create('manual');
  await backup.saveUpload(data);
  const run = await backup.prepareRestore({ kind: 'upload' }, undefined);
  const events: RestoreEvent[] = [];
  void run((e) => events.push(e));
  await native.entered;
  return { app: built, wiring, events };
}

/** Resolves with the response, or with "still running" when the wiring started anyway. */
async function within(ms: number, p: Promise<{ statusCode: number; body: string }>) {
  return Promise.race([
    p,
    new Promise<{ statusCode: number; body: string }>((r) =>
      setTimeout(() => r({ statusCode: 0, body: 'still running' }), ms),
    ),
  ]);
}

describe('wiring during a restore (D-098)', () => {
  it.each(['/api/wiring/repair', '/api/wiring/run'])(
    'POST %s answers 409 restore_running and starts nothing',
    async (url) => {
      const { app, wiring } = await restoring();
      const res = await within(
        2000,
        app.inject({
          method: 'POST',
          url,
          headers: { 'content-type': 'application/json' },
          payload: {},
        }),
      );
      expect(res.statusCode).toBe(409);
      expect(JSON.parse(res.body)).toMatchObject({ error: 'restore_running' });
      expect(wiring.isRunning).toBe(false);
    },
  );

  it('the startup retry waits instead of running against half-restored apps', async () => {
    const { wiring } = await restoring();
    const timers: (() => void)[] = [];
    const startup = startupWiring({
      engine: wiring,
      stateDir: path.join(dir, 'state'),
      collectSystemInfo: async () => system,
      delaysMs: [0, 60_000],
      setTimer: (fn) => {
        timers.push(fn);
        return { cancel: () => undefined };
      },
    });
    startup.start();
    timers.shift()?.();
    await new Promise((r) => setTimeout(r, 50));
    expect(wiring.isRunning).toBe(false);
    // It tries again later (the restore runs its own wiring check at the end).
    expect(timers).toHaveLength(1);
    startup.stop();
  });

  it('GET /api/wiring still answers during a restore', async () => {
    const { app } = await restoring();
    const res = await app.inject({ method: 'GET', url: '/api/wiring' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ running: false });
  });

  it('POST /api/backup/upload answers 409 restore_running during a restore', async () => {
    const { app } = await restoring();
    const res = await app.inject({
      method: 'POST',
      url: UPLOAD_PATH,
      headers: { 'content-type': 'application/octet-stream', [UPLOAD_HEADER]: '1' },
      payload: Buffer.from('not-even-read'),
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'restore_running' });
  });

  it('inspecting another backup does not clobber the live secret redactor', async () => {
    const stateDir = path.join(dir, 'state');
    const otherDir = path.join(dir, 'other');
    await finishedInstall(stateDir);
    await finishedInstall(otherDir);
    await secretsStore(otherDir, { notify: false }).save({
      ...defaultSecrets(),
      apiKeys: { sonarr: 'c'.repeat(32) },
      account: { password: 'other-backup-password' },
    });
    const config = {
      version: '0.0.24',
      webDir: dir,
      licensesDir: '/nonexistent',
      stateDir,
      dataDir: dir,
    };
    const services = createServices(config, undefined, undefined, async () => system);
    if (!services.wiring || !services.backup) throw new Error('missing services');
    const otherBackup = new BackupService({
      stateDir: otherDir,
      backupsDir: path.join(dir, 'other-backups'),
      version: config.version,
      lock: services.lock,
      native: new HangingNative(),
      vpn: fakeVpn,
      wiring: services.wiring,
      collectSystemInfo: async () => system,
      scryptParams: FAST,
    });
    const { data } = await otherBackup.create('manual');
    // Reload live install's secrets so currentKnown() holds the live password.
    await secretsStore(stateDir).load();
    await services.backup.saveUpload(data);
    await services.backup.inspect({ kind: 'upload' });
    const known = currentKnown().map((k) => k.value);
    expect(known).toContain('owner-password');
    expect(known).not.toContain('other-backup-password');
  });
});
