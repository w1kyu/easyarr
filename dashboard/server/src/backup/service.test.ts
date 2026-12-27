import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  NativeBackupService,
  RestoreEvent,
  SystemInfo,
  VpnConfigInput,
} from '@easyarr/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../http-errors.js';
import { ActivityGate, type GateTicket } from '../state/activity.js';
import { Mutex } from '../state/mutex.js';
import {
  defaultSecrets,
  defaultState,
  secretsStore,
  stateStore,
  type State,
} from '../state/index.js';
import { fullDisk } from '../testing/disk.js';
import type { WiringPlan } from '../wiring/engine.js';
import { ServiceError } from '../wiring/http.js';
import { writeBackup } from './format.js';
import { LowDiskError } from './native.js';
import { BackupService, type NativeContext, type NativeOps } from './service.js';

const FAST = { N: 2 ** 10, r: 8, p: 1 };
const system = { gpu: { kind: 'none', devices: [] } } as unknown as SystemInfo;

/** Records what the restore did to the "services". */
class FakeNative implements NativeOps {
  created: NativeBackupService[] = [];
  restored: { id: NativeBackupService; data: string; ctx: NativeContext }[] = [];
  fixed: { restored: NativeBackupService[]; keys: Record<string, string> }[] = [];
  failCreate = new Set<NativeBackupService>();
  failRestore = new Set<NativeBackupService>();

  async create(id: NativeBackupService): Promise<Buffer> {
    if (this.failCreate.has(id)) throw new ServiceError(id, 'unreachable', 'not running');
    this.created.push(id);
    return Buffer.from(`${id}-native-backup`);
  }
  async restore(id: NativeBackupService, data: Buffer, ctx: NativeContext): Promise<void> {
    if (this.failRestore.has(id)) {
      throw new ServiceError(id, 'rejected', 'restore refused', 400, ['Database is newer']);
    }
    this.restored.push({ id, data: data.toString(), ctx });
  }
  async fixConnections(restored: NativeBackupService[], keys: Record<string, string>) {
    this.fixed.push({ restored, keys });
    return restored.length;
  }
}

class FakeVpn {
  async clearSettingsFiles() {}
  saved: VpnConfigInput[] = [];
  testOk = true;
  lastTest: unknown;
  async save(input: VpnConfigInput, lastTest: unknown = null) {
    this.saved.push(input);
    this.lastTest = lastTest;
    return {};
  }
  async test() {
    return { ok: this.testOk };
  }
}

/** Takes the shared gate like WiringEngine.run (D-098). */
class FakeWiring {
  readonly gate = new ActivityGate();
  plans: WiringPlan[] = [];
  ok = true;
  async run(_mode: string, plan: WiringPlan, _emit?: unknown, within?: GateTicket) {
    const go = async () => {
      this.plans.push(plan);
      return { ok: this.ok, changes: 3 };
    };
    return within ? this.gate.within(within, go) : this.gate.run('wiring', go);
  }
}

let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'easyarr-backup-'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

const keysA = { sonarr: 'a'.repeat(32), sabnzbd: 'b'.repeat(32), jellyfin: 'c'.repeat(32) };
const keysB = { sonarr: '1'.repeat(32), sabnzbd: '2'.repeat(32), gluetun: '3'.repeat(32) };

/** An install whose setup is finished: torrents + usenet, TV only, Mullvad, a ledger. */
async function finishedInstall(dir: string, now = new Date('2026-11-01T10:00:00Z')) {
  const state: State = {
    ...defaultState(now),
    wizard: {
      completedSteps: ['welcome', 'system', 'account', 'download', 'vpn', 'library', 'finish'],
      answers: {
        download: { method: 'torrents' },
        vpn: { mode: 'configured' },
        library: {
          libraries: { movies: false, tv: true, music: false },
          audio: [{ code: 'original', required: false }],
          subtitles: [{ code: 'en', required: false }],
          quality: 'balanced',
          language: 'en',
        },
        finish: { result: 'ok' },
      },
    },
    account: { username: 'owner', passwordHash: 'x', updatedAt: now.toISOString() },
    vpn: {
      provider: 'mullvad',
      protocol: 'wireguard',
      locations: ['Germany'],
      portForwarding: false,
      forwardedPort: null,
      freePlan: false,
      fields: { wgAddresses: '10.64.0.2/32' },
      configuredAt: now.toISOString(),
      lastTest: null,
    },
    wiring: {
      ledger: [
        {
          key: 'sonarr.rootfolder',
          service: 'sonarr',
          kind: 'rootfolder',
          id: '1',
          name: '/data/media/tv',
          createdAt: now.toISOString(),
          adopted: false,
        },
        {
          key: 'jellyfin.library.tv',
          service: 'jellyfin',
          kind: 'library',
          id: 'x',
          name: 'Shows',
          createdAt: now.toISOString(),
          adopted: false,
        },
        {
          key: 'bazarr.x',
          service: 'bazarr',
          kind: 'x',
          id: '2',
          name: 'x',
          createdAt: now.toISOString(),
          adopted: false,
        },
      ],
      applied: [
        'sonarr.hardlinks',
        'jellyfin.languages:en',
        'qbittorrent.preferences',
        'bazarr.connect',
      ],
      lastRun: { at: now.toISOString(), mode: 'run', ok: true, changes: 9 },
    },
  };
  await stateStore(dir).save(state);
  await secretsStore(dir).save({
    ...defaultSecrets(),
    apiKeys: keysA,
    account: { password: 'owner-password' },
    vpn: { fields: { wgPrivateKey: 'private-key-AAAA' } },
  });
}

function service(dir: string, over: Partial<ConstructorParameters<typeof BackupService>[0]> = {}) {
  const native = new FakeNative();
  const vpn = new FakeVpn();
  const wiring = new FakeWiring();
  const recyclarr = { requireSync: vi.fn(async () => undefined) };
  const svc = new BackupService({
    stateDir: dir,
    backupsDir: path.join(dir, 'backups'),
    version: '0.0.17',
    lock: new Mutex(),
    native,
    vpn,
    wiring,
    recyclarr,
    collectSystemInfo: async () => system,
    scryptParams: FAST,
    ...over,
  });
  return { svc, native, vpn, wiring, recyclarr };
}

async function apiCode(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof ApiError) return err.code;
    throw err;
  }
  return 'no error';
}

describe('creating backups', () => {
  it('includes state, secrets and the native backups of the services in use', async () => {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    const { svc, native } = service(a);
    native.failCreate.add('jellyfin');
    const { name, manifest } = await svc.create('manual', 'a long password');
    expect(name).toMatch(/^easyarr-backup-\d{4}-\d{2}-\d{2}-\d{4}\.easyarr$/);
    // TV only: no Radarr/Lidarr; Prowlarr is always used.
    expect(native.created).toEqual(['sonarr', 'prowlarr']);
    expect(manifest.parts).toEqual(['easyarr', 'sonarr', 'prowlarr']);
    expect(manifest.skipped).toEqual([{ part: 'jellyfin', reason: 'jellyfin: not running' }]);
    expect(manifest.encrypted).toBe(true);
  });

  it('says which apps are missing in the newest automatic backup, from the file itself', async () => {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    let now = new Date('2026-11-09T04:30:00Z');
    const { svc, native } = service(a, { now: () => now });
    expect((await svc.view()).newestAuto).toBe(null);
    native.failCreate.add('jellyfin');
    await svc.runAutomatic();
    const bad = path.join(a, 'backups', 'easyarr-backup-2026-11-09-0430.easyarr');
    await fs.utimes(bad, now, now);
    const missing = {
      createdAt: now.toISOString(),
      skipped: [{ part: 'jellyfin', reason: 'jellyfin: not running' }],
    };
    expect(await svc.view()).toMatchObject({ lastAuto: { ok: true }, newestAuto: missing });
    // A newer file that is not an automatic backup says nothing about them.
    const { data } = await svc.create('manual');
    await fs.writeFile(path.join(a, 'backups', 'my-copy.easyarr'), data);
    await fs.writeFile(path.join(a, 'backups', 'broken.easyarr'), 'x');
    expect((await svc.view()).newestAuto).toEqual(missing);

    native.failCreate.clear();
    now = new Date('2026-11-10T04:30:00Z');
    await svc.runAutomatic();
    expect((await svc.view()).newestAuto).toEqual({ createdAt: now.toISOString(), skipped: [] });
  });

  it('notes a disk that is too full for the backup of an app as a code, not as a text', async () => {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    const { svc, native } = service(a);
    native.create = async (id) => {
      if (id === 'jellyfin') throw new LowDiskError(id, 'HTTP 500');
      return Buffer.from('x');
    };
    const { manifest } = await svc.create('manual');
    expect(manifest.skipped).toEqual([{ part: 'jellyfin', reason: 'low_disk' }]);
  });

  it('before the apps were ever set up, backs up EasyArr only', async () => {
    const a = path.join(root, 'a');
    await stateStore(a).load();
    await secretsStore(a).load();
    const { svc, native } = service(a);
    const { manifest } = await svc.create('manual');
    expect(manifest.parts).toEqual(['easyarr']);
    expect(native.created).toEqual([]);
  });

  it('flushes a backup file and an upload to the disk before they get their name', async () => {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    const { svc } = service(a);
    const probe = await fs.open(path.join(a, 'probe'), 'w');
    const proto = Object.getPrototypeOf(probe) as fs.FileHandle;
    await probe.close();
    const flushed = new Set<number>();
    const sync = proto.sync;
    const spy = vi.spyOn(proto, 'sync').mockImplementation(async function (this: fs.FileHandle) {
      flushed.add((await this.stat()).ino);
      return sync.call(this);
    });
    try {
      await svc.runAutomatic();
      const [file] = (await svc.view()).files;
      const backup = path.join(a, 'backups', file?.name ?? '');
      expect(flushed).toContain((await fs.stat(backup)).ino);
      flushed.clear();
      await svc.saveUpload(await fs.readFile(backup));
      expect(flushed.size).toBeGreaterThan(0);
    } finally {
      spy.mockRestore();
    }
  });

  it('removes an uploaded backup that nobody restored for a day', async () => {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    let tick = (): void => undefined;
    let now = Date.now();
    const { svc } = service(a, {
      now: () => new Date(now),
      setTimer: (fn) => {
        tick = fn;
        return { cancel: () => undefined };
      },
    });
    await svc.saveUpload((await svc.create('manual')).data);
    const upload = path.join(a, 'restore', 'upload.easyarr');
    // No automatic backup: it would still write while the test removes its folder.
    await svc.saveSettings({ enabled: false, hour: 4, minute: 0, keep: 2, timeZone: 'UTC' });
    svc.start();
    now += 3600_000;
    tick();
    await new Promise((r) => setTimeout(r, 50));
    expect((await fs.stat(upload)).size).toBeGreaterThan(0);
    now += 24 * 3600_000;
    tick();
    await vi.waitFor(() => expect(fs.stat(upload)).rejects.toThrow(/ENOENT/), 5000);
  });

  it('makes the automatic backup although an old upload cannot be deleted', async () => {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    let tick = (): void => undefined;
    const { svc } = service(a, {
      now: () => new Date('2026-12-01T10:00:00Z'),
      setTimer: (fn) => {
        tick = fn;
        return { cancel: () => undefined };
      },
    });
    const upload = path.join(a, 'restore', 'upload.easyarr');
    await svc.saveUpload((await svc.create('manual')).data);
    await fs.utimes(upload, 0, 0);
    vi.spyOn(fs, 'rm').mockRejectedValueOnce(new Error('EROFS: read-only file system'));
    svc.start();
    tick();
    const done = async () => (await stateStore(a).load()).value.backups?.lastAuto?.ok;
    await vi.waitFor(async () => expect(await done()).toBe(true), 5000);
    expect((await fs.stat(upload)).size).toBeGreaterThan(0);
  });

  it('runs the automatic backup once a day at the chosen local time and keeps the newest N', async () => {
    const a = path.join(root, 'a');
    await finishedInstall(a, new Date('2026-11-08T10:00:00Z'));
    let now = new Date('2026-11-09T02:30:00Z'); // 03:30 in Berlin
    const { svc } = service(a, { now: () => now });
    await svc.saveSettings({
      enabled: true,
      hour: 4,
      minute: 0,
      keep: 2,
      timeZone: 'Europe/Berlin',
    });
    expect(await svc.due()).toBe(false);
    now = new Date('2026-11-09T03:00:00Z'); // 04:00 Berlin
    expect(await svc.due()).toBe(true);
    await svc.runAutomatic();
    expect(await svc.due()).toBe(false); // once per day
    const view = await svc.view();
    expect(view.lastAuto).toMatchObject({ ok: true, error: null });
    expect(view.files.map((f) => f.name)).toEqual(['easyarr-backup-2026-11-09-0400.easyarr']);
    // mtime decides "newest"; pin it to the fake clock (the real clock may be later than these days).
    await fs.utimes(path.join(a, 'backups', 'easyarr-backup-2026-11-09-0400.easyarr'), now, now);

    // A missed time (dashboard was down at 04:00) still runs later that day; old ones are pruned.
    for (const [i, iso] of ['2026-11-10T09:00:00Z', '2026-11-11T09:00:00Z'].entries()) {
      now = new Date(iso);
      expect(await svc.due()).toBe(true);
      await svc.runAutomatic();
      // mtime decides "newest"; make it explicit.
      const f = path.join(a, 'backups', `easyarr-backup-2026-11-${10 + i}-1000.easyarr`);
      await fs.utimes(f, now, now);
    }
    const old = path.join(a, 'backups', 'easyarr-backup-2026-11-09-0400.easyarr');
    await expect(fs.stat(old)).rejects.toThrow();
    // A file the user put there under another name is never pruned.
    await fs.writeFile(path.join(a, 'backups', 'my-copy.easyarr'), 'x');
    await svc.saveSettings({
      enabled: true,
      hour: 4,
      minute: 0,
      keep: 1,
      timeZone: 'Europe/Berlin',
    });
    expect((await svc.files()).map((f) => f.name).sort()).toEqual([
      'easyarr-backup-2026-11-11-1000.easyarr',
      'my-copy.easyarr',
    ]);

    await svc.saveSettings({
      enabled: false,
      hour: 4,
      minute: 0,
      keep: 1,
      timeZone: 'Europe/Berlin',
    });
    now = new Date('2026-11-12T09:00:00Z');
    expect(await svc.due()).toBe(false);
  });

  it('catches up at any hour when the device is off every night at the chosen time (D-150)', async () => {
    const a = path.join(root, 'a');
    await finishedInstall(a, new Date('2026-11-08T10:00:00Z'));
    let now = new Date('2026-11-08T11:00:00Z');
    const { svc } = service(a, { now: () => now });
    const berlin = { enabled: true, hour: 23, minute: 30, keep: 7, timeZone: 'Europe/Berlin' };
    await svc.saveSettings(berlin);
    const made: string[] = [];
    // On from 08:00 to 22:00 in Berlin, for ten days.
    for (let day = 9; day < 19; day++) {
      for (let hour = 7; hour < 21; hour++) {
        now = new Date(Date.UTC(2026, 10, day, hour));
        if (await svc.due()) await svc.runAutomatic().then(() => made.push(now.toISOString()));
      }
    }
    expect(made.map((m) => m.slice(8, 13))).toEqual(['10T11', '12T12', '14T13', '16T14', '18T15']);
  });

  it('keeps the new backup when a wrong clock dated an older one in the future', async () => {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    const { svc } = service(a, { now: () => new Date('2026-11-09T04:00:00Z') });
    await svc.saveSettings({ enabled: true, hour: 4, minute: 0, keep: 1, timeZone: 'UTC' });
    const wrong = path.join(a, 'backups', 'easyarr-backup-2041-01-01-0400.easyarr');
    await fs.mkdir(path.dirname(wrong), { recursive: true });
    await fs.writeFile(wrong, 'x');
    const later = new Date('2041-01-01T04:00:00Z');
    await fs.utimes(wrong, later, later);
    await svc.runAutomatic();
    expect((await svc.files()).map((f) => f.name)).toEqual([
      'easyarr-backup-2026-11-09-0400.easyarr',
    ]);
  });

  describe('the newest complete backup (D-159)', () => {
    /** One automatic backup a day from 9 Nov, `keep` = 2. true = complete, false = without Sonarr's. */
    async function nightly(days: boolean[], before?: (day: number) => void) {
      const a = path.join(root, 'a');
      await finishedInstall(a);
      let now = new Date('2026-11-08T04:00:00Z');
      const { svc, native } = service(a, { now: () => now });
      const settings = { enabled: true, hour: 4, minute: 0, keep: 2, timeZone: 'UTC' };
      await svc.saveSettings(settings);
      for (const [i, complete] of days.entries()) {
        now = new Date(Date.UTC(2026, 10, 9 + i, 4));
        if (complete) native.failCreate.clear();
        else native.failCreate.add('sonarr');
        before?.(9 + i);
        await svc.runAutomatic();
        const name = `easyarr-backup-${now.toISOString().slice(0, 10)}-0400.easyarr`;
        await fs.utimes(path.join(a, 'backups', name), now, now);
      }
      const left = async () => (await svc.files()).map((f) => Number(f.name.slice(23, 25)));
      return { svc, settings, left };
    }

    it('stays, next to the newest N, however many incomplete ones follow', async () => {
      const { svc, settings, left } = await nightly([true, true, false, false, false, false]);
      expect(await left()).toEqual([14, 13, 10]);
      // A smaller N in the settings cleans up by the same rule.
      await svc.saveSettings({ ...settings, keep: 1 });
      expect(await left()).toEqual([14, 10]);
      // By hand it can go.
      await svc.deleteFile('easyarr-backup-2026-11-10-0400.easyarr');
      expect(await left()).toEqual([14]);
    });

    it('goes like any other when a newer complete one exists', async () => {
      const { left } = await nightly([true, false, false, true]);
      expect(await left()).toEqual([12, 11]);
    });

    it('never counts or deletes a downloaded backup copied into Files under its original name', async () => {
      const { svc, settings, left } = await nightly([true, false, false]);
      const a = path.join(root, 'a');
      const { svc: next } = service(a, {
        now: () => new Date('2026-11-12T04:00:00Z'),
      });
      const { name, data } = await next.create('manual', 'a long password');
      const copy = path.join(a, 'backups', name);
      await fs.writeFile(copy, data);
      await svc.saveSettings({ ...settings, keep: 1 });
      expect(await left()).toEqual([12, 11, 9]);
      await fs.utimes(copy, new Date('2026-11-05'), new Date('2026-11-05'));
      await svc.saveSettings(settings);
      expect(await fs.readFile(copy)).toEqual(data);
      // The clock came back to the same minute. Writing the next file must also leave the copy alone.
      await next.runAutomatic();
      expect((await fs.readFile(copy)).equals(data)).toBe(true);
      expect((await next.view()).lastAuto?.ok).toBe(true);
      expect((await next.view()).newestAuto?.createdAt).toBe('2026-11-12T04:00:00.000Z');
    });

    it('is not deleted while it cannot be read', async () => {
      const { left } = await nightly([true, false, false, false], (day) => {
        if (day !== 12) return;
        const open = fs.open.bind(fs);
        vi.spyOn(fs, 'open').mockImplementation(async (file, ...rest) => {
          if (String(file).endsWith('2026-11-09-0400.easyarr')) throw new Error('EIO: i/o error');
          return open(file, ...rest);
        });
      });
      expect(await left()).toEqual([12, 11, 9]);
    });
  });

  it.each([
    // Berlin skips 02:00–03:00 on 28 March 2027 and has it twice on 31 October 2027.
    ['summer time begins', '2027-03-27T12:00:00Z', 3, ['27-1300', '28-0300', '29-0230']],
    ['summer time ends', '2027-10-30T12:00:00Z', 3, ['30-1400', '31-0230', '01-0230']],
    ['29 February', '2028-02-28T12:00:00Z', 3, ['28-1300', '29-0230', '01-0230']],
    ['New Year', '2027-12-31T12:00:00Z', 3, ['31-1300', '01-0230', '02-0230']],
  ])('%s: one backup a day at the local time', async (_, start, days, expected) => {
    const a = path.join(root, 'a');
    await finishedInstall(a, new Date(Date.parse(start) - 86_400_000));
    let now = new Date(start);
    const { svc } = service(a, { now: () => now });
    await svc.saveSettings({
      enabled: true,
      hour: 2,
      minute: 30,
      keep: 7,
      timeZone: 'Europe/Berlin',
    });
    for (let min = 0; min < (days - 1) * 1440; min += 10) {
      now = new Date(Date.parse(start) + min * 60_000);
      if (await svc.due()) await svc.runAutomatic();
    }
    const names = (await svc.files()).map((f) => f.name.slice(-15, -8));
    expect(names.sort()).toEqual([...expected].sort());
  });

  it('tries the automatic backup again when another job started in the same moment', async () => {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    const wiring = new FakeWiring();
    const { svc } = service(a, { wiring, now: () => new Date('2026-11-09T09:00:00Z') });
    expect(await svc.due()).toBe(true);
    let release!: () => void;
    const run = wiring.gate.run('wiring', () => new Promise<void>((r) => (release = r)));
    await svc.runAutomatic();
    release();
    await run;
    // Not a failed backup, and the day is not used up.
    expect((await svc.view()).lastAuto).toBeNull();
    expect(await svc.due()).toBe(true);
    await svc.runAutomatic();
    expect((await svc.view()).lastAuto).toMatchObject({ ok: true });
  });

  it('waits a day after the install, and never rotates out the backups of an earlier install', async () => {
    const a = path.join(root, 'a');
    // Installed and finished on 9 Nov at 05:00 Berlin, after the 04:00 backup time.
    await finishedInstall(a, new Date('2026-11-09T04:00:00Z'));
    const backups = path.join(a, 'backups');
    await fs.mkdir(backups, { recursive: true });
    // Two automatic backups of the install before it (the folder in Home survives an uninstall).
    const before = new Date('2026-11-01T03:00:00Z');
    for (const name of [
      'easyarr-backup-2026-10-31-0400.easyarr',
      'easyarr-backup-2026-11-01-0400.easyarr',
    ]) {
      await fs.writeFile(path.join(backups, name), 'old');
      await fs.utimes(path.join(backups, name), before, before);
    }
    let now = new Date('2026-11-09T04:05:00Z');
    const { svc } = service(a, { now: () => now });
    await svc.saveSettings({
      enabled: true,
      hour: 4,
      minute: 0,
      keep: 1,
      timeZone: 'Europe/Berlin',
    });
    expect(await svc.due()).toBe(false); // right after Finish: no backup yet
    now = new Date('2026-11-09T22:59:00Z'); // 23:59 Berlin, same day
    expect(await svc.due()).toBe(false);
    now = new Date('2026-11-10T03:00:00Z'); // 04:00 Berlin, the next day
    expect(await svc.due()).toBe(true);
    await svc.runAutomatic();
    await fs.utimes(path.join(backups, 'easyarr-backup-2026-11-10-0400.easyarr'), now, now);
    now = new Date('2026-11-11T03:00:00Z');
    await svc.runAutomatic();
    await fs.utimes(path.join(backups, 'easyarr-backup-2026-11-11-0400.easyarr'), now, now);
    // keep = 1 applies to this install's backups only; the earlier install's files stay.
    expect((await svc.files()).map((f) => f.name).sort()).toEqual([
      'easyarr-backup-2026-10-31-0400.easyarr',
      'easyarr-backup-2026-11-01-0400.easyarr',
      'easyarr-backup-2026-11-11-0400.easyarr',
    ]);
  });

  it('a full disk: one try, a reason the owner sees, and no half file (D-132)', async () => {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    const now = new Date('2026-11-09T04:30:00Z');
    const { svc } = service(a, { now: () => now });
    expect(await svc.due()).toBe(true);
    fullDisk();
    await svc.runAutomatic().catch(() => undefined);
    // Without a note, the backup of every app started again each minute.
    expect(await svc.due()).toBe(false);
    expect(await svc.view()).toMatchObject({ lastAuto: { ok: false, error: 'disk_full' } });
    expect(await fs.readdir(path.join(a, 'backups'))).toEqual([]);
    vi.restoreAllMocks();
    // The next save brings the note to the disk.
    await svc.saveSettings({ enabled: true, hour: 4, minute: 0, keep: 2, timeZone: 'UTC' });
    expect((await stateStore(a).load()).value.backups?.lastAuto?.error).toBe('disk_full');
  });

  it('refuses file names that could leave the backups folder', async () => {
    const { svc } = service(root);
    expect(await apiCode(svc.readFile('../state.json'))).toBe('invalid_name');
    expect(await apiCode(svc.deleteFile('x/../../y.easyarr'))).toBe('invalid_name');
  });
});

describe('restoring', () => {
  async function backupFromA(password?: string) {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    return (await service(a).svc.create('manual', password)).data;
  }

  /** A fresh install: defaults + its own init-made keys. */
  async function freshB() {
    const b = path.join(root, 'b');
    await stateStore(b).load();
    await secretsStore(b).save({ ...defaultSecrets(), apiKeys: keysB });
    return b;
  }

  it('shows what is inside, asks for the password and says when it is wrong', async () => {
    const file = await backupFromA('a long password');
    const { svc } = service(await freshB());
    const locked = await svc.saveUpload(file);
    expect(locked).toMatchObject({
      encrypted: true,
      unlocked: false,
      setup: null,
      appVersion: '0.0.17',
    });
    expect(await apiCode(svc.inspect({ kind: 'upload' }, 'nope'))).toBe('wrong_password');
    const summary = await svc.inspect({ kind: 'upload' }, 'a long password');
    expect(summary).toMatchObject({
      unlocked: true,
      native: ['sonarr', 'prowlarr', 'jellyfin'],
      setup: {
        account: 'owner',
        downloadMethod: 'torrents',
        vpnProvider: 'mullvad',
        libraries: ['tv'],
        finished: true,
      },
    });
    expect(await apiCode(svc.saveUpload(Buffer.from('not a backup')))).toBe('not_a_backup');
  });

  it('brings the setup back on a fresh install, keeping its own API keys', async () => {
    const file = await backupFromA('a long password');
    const b = await freshB();
    const installedAt = (await stateStore(b).load()).value.createdAt;
    const { svc, native, vpn, wiring } = service(b);
    await svc.saveUpload(file);
    const events: RestoreEvent[] = [];
    const run = await svc.prepareRestore({ kind: 'upload' }, 'a long password');
    expect(await run((e) => events.push(e))).toEqual({ ok: true });

    expect(events[0]).toEqual({
      type: 'start',
      steps: ['easyarr', 'sonarr', 'prowlarr', 'jellyfin', 'vpn', 'connections', 'wiring'],
    });
    expect(
      events
        .filter((e) => e.type === 'step' && e.state === 'done')
        .map((e) => e.type === 'step' && e.step),
    ).toEqual(['easyarr', 'sonarr', 'prowlarr', 'jellyfin', 'vpn', 'connections', 'wiring']);
    expect(events.at(-1)).toEqual({ type: 'end', ok: true });

    // Native restores ran with this install's keys and could log in with either account.
    expect(native.restored.map((r) => [r.id, r.data])).toEqual([
      ['sonarr', 'sonarr-native-backup'],
      ['prowlarr', 'prowlarr-native-backup'],
      ['jellyfin', 'jellyfin-native-backup'],
    ]);
    expect(native.restored[0]?.ctx.keys).toEqual(keysB);
    expect(native.restored[0]?.ctx.accounts).toEqual([
      { username: 'owner', password: 'owner-password' },
    ]);
    expect(native.fixed).toEqual([{ restored: ['sonarr', 'prowlarr', 'jellyfin'], keys: keysB }]);

    const state = (await stateStore(b).load()).value;
    const secrets = (await secretsStore(b).load()).value;
    expect(state.wizard.completedSteps).toContain('finish');
    expect(state.account?.username).toBe('owner');
    // The install time stays this device's (rotation must not see A's old backups as its own).
    expect(state.createdAt).toBe(installedAt);
    // Restored services keep their ledger; services set up fresh (Bazarr, qBittorrent) are wired anew.
    expect(state.wiring.ledger.map((e) => e.key)).toEqual([
      'sonarr.rootfolder',
      'jellyfin.library.tv',
    ]);
    expect(state.wiring.applied).toEqual(['sonarr.hardlinks', 'jellyfin.languages:en']);
    expect(secrets.apiKeys).toEqual(keysB);
    expect(secrets.account?.password).toBe('owner-password');
    expect(secrets.vpn?.fields).toEqual({ wgPrivateKey: 'private-key-AAAA' });

    // VPN written again with plain + secret fields, then the wiring check with the backup's plan.
    expect(vpn.saved).toEqual([
      {
        provider: 'mullvad',
        protocol: 'wireguard',
        locations: ['Germany'],
        portForwarding: false,
        forwardedPort: null,
        freePlan: false,
        fields: { wgAddresses: '10.64.0.2/32', wgPrivateKey: 'private-key-AAAA' },
      },
    ]);
    expect(vpn.lastTest).toBeNull();
    expect(wiring.plans[0]).toMatchObject({
      torrents: true,
      usenet: false,
      libraries: { tv: true, movies: false },
    });
    // The upload is gone afterwards.
    expect(await apiCode(svc.inspect({ kind: 'upload' }))).toBe('no_upload');
  });

  it.each([
    { file: 'a file written by an automatic backup', scheduled: true },
    { file: 'a file without a backup schedule', scheduled: false },
  ])('no automatic backup on the day of a restore onto a fresh install ($file)', async (c) => {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    const schedule = { enabled: true, hour: 4, minute: 0, keep: 3, timeZone: 'Europe/Berlin' };
    let now = new Date('2026-12-07T03:00:00Z');
    const old = service(a, { now: () => now });
    if (c.scheduled) {
      await old.svc.saveSettings(schedule);
      await old.svc.runAutomatic(); // the file below says: last automatic backup on 7 December
    }
    const file = (await old.svc.create('automatic')).data;

    // Installed the day before the restore, Settings → Backups never saved.
    const b = await freshB();
    const fresh = (await stateStore(b).load()).value;
    await stateStore(b).save({ ...fresh, createdAt: '2026-12-07T18:00:00.000Z' });
    now = new Date('2026-12-08T18:00:00Z');
    const { svc } = service(b, { now: () => now });
    await svc.saveUpload(file);
    const run = await svc.prepareRestore({ kind: 'upload' }, undefined);
    expect(await run(() => undefined)).toEqual({ ok: true });
    // The real wiring run at the end of the restore records itself (FakeWiring doesn't).
    const restored = (await stateStore(b).load()).value;
    const lastRun = { at: now.toISOString(), mode: 'run' as const, ok: true, changes: 9 };
    await stateStore(b).save({ ...restored, wiring: { ...restored.wiring, lastRun } });

    now = new Date('2026-12-08T18:06:00Z');
    expect(await svc.due()).toBe(false);
    now = new Date('2026-12-09T04:00:00Z'); // the next day, after 04:00 in both time zones
    expect(await svc.due()).toBe(true);
    if (c.scheduled) expect(await svc.view()).toMatchObject(schedule);
  });

  it('no automatic backup on the day of a restore when the time zone is saved after it', async () => {
    const file = await backupFromA(); // no backup schedule: the restore day is noted in UTC
    const b = await freshB();
    let now = new Date('2026-12-08T21:00:00Z'); // 06:00 on 9 December in Tokyo
    const { svc } = service(b, { now: () => now });
    await svc.saveUpload(file);
    const run = await svc.prepareRestore({ kind: 'upload' }, undefined);
    expect(await run(() => undefined)).toEqual({ ok: true });
    const restored = (await stateStore(b).load()).value;
    const lastRun = { at: now.toISOString(), mode: 'run' as const, ok: true, changes: 9 };
    await stateStore(b).save({ ...restored, wiring: { ...restored.wiring, lastRun } });
    // The home screen saves the browser's zone when it first opens (D-094).
    const zone = { enabled: true, hour: 4, minute: 0, keep: 7, timeZone: 'Asia/Tokyo' };
    await svc.saveSettings(zone);

    now = new Date('2026-12-08T21:06:00Z');
    expect(await svc.due()).toBe(false);
    now = new Date('2026-12-09T19:00:00Z'); // 04:00 on 10 December in Tokyo
    expect(await svc.due()).toBe(true);
  });

  it('a restore keeps the backup schedule, last backup and request notes of this device', async () => {
    const file = await backupFromA();
    const b = await freshB();
    const backups = {
      enabled: true,
      hour: 5,
      minute: 30,
      keep: 2,
      timeZone: 'Europe/Berlin',
      lastAuto: { at: '2026-12-08T04:30:00.000Z', day: '2026-12-08', ok: true, error: null },
    };
    const requestRetries = ['5@2026-12-08T10:00:00.000Z'];
    const stuckDismissed = { 'seerr:request:5': Date.parse('2026-12-15T10:00:00Z') };
    await stateStore(b).save({
      ...(await stateStore(b).load()).value,
      backups,
      requestRetries,
      stuckDismissed,
    });
    const { svc } = service(b, { now: () => new Date('2026-12-09T01:00:00Z') });
    await svc.saveUpload(file);
    const run = await svc.prepareRestore({ kind: 'upload' }, undefined);
    expect(await run(() => undefined)).toEqual({ ok: true });
    expect((await stateStore(b).load()).value).toMatchObject({
      backups,
      requestRetries,
      stuckDismissed,
    });
  });

  it('keeps what EasyArr noted about the apps that are never in a backup (D-130)', async () => {
    const file = await backupFromA();
    const b = path.join(root, 'b');
    await finishedInstall(b);
    const here = (await stateStore(b).load()).value;
    const profile = {
      key: 'bazarr.languageprofile',
      service: 'bazarr',
      kind: 'languageprofile',
      id: '1',
      name: 'Subtitle languages',
      createdAt: here.createdAt,
      adopted: false,
      written: ['german'],
    };
    const server = {
      ...profile,
      key: 'sabnzbd.server.news',
      service: 'sabnzbd',
      kind: 'server',
      written: undefined,
      target: 'news.example.com',
      fingerprint: 'abc',
    };
    const applied = ['qbittorrent.preferences', 'sonarr.rename', 'cleanuparr.queueCleaner'];
    await stateStore(b).save({
      ...here,
      wiring: { ledger: [profile, server], applied, historyLost: true, lastRun: null },
    });
    const { svc, native } = service(b);
    native.failRestore.add('jellyfin'); // the fallback prunes the ledger a second time
    await svc.saveUpload(file);
    await (
      await svc.prepareRestore({ kind: 'upload' }, undefined)
    )(() => undefined);
    const { ledger, applied: after, historyLost } = (await stateStore(b).load()).value.wiring;
    // Without these, the wiring writes its defaults over the user's qBittorrent and Cleanuparr.
    // Restored apps come last: the order tells Cleanuparr which library is new here (D-140).
    expect(after).toEqual([
      'qbittorrent.preferences',
      'cleanuparr.queueCleaner',
      'sonarr.hardlinks',
    ]);
    expect(historyLost).toBe(true);
    expect(ledger.map((e) => e.key)).toEqual([
      'sonarr.rootfolder',
      'bazarr.languageprofile',
      'sabnzbd.server.news',
    ]);
    expect(ledger.slice(1)).toEqual([profile, server]);
  });

  it('syncs the quality profiles that another version of EasyArr set up (D-153)', async () => {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    const restored = async (version: string) => {
      const { data } = await service(a, { version }).svc.create('manual');
      const { svc, recyclarr } = service(a);
      await svc.saveUpload(data);
      await (
        await svc.prepareRestore({ kind: 'upload' }, undefined)
      )(() => undefined);
      return recyclarr.requireSync.mock.calls.length;
    };
    expect(await restored('0.0.16')).toBe(1);
    // A sync resets the user's own scores: not for a backup of this version (D-048).
    expect(await restored('0.0.17')).toBe(0);
  });

  it('leaves an app alone that is on this device but not in the backup', async () => {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    const { svc, native } = service(a);
    native.failCreate.add('jellyfin');
    const file = (await svc.create('manual')).data;
    // Set up here after the backup; Radarr isn't used in the backup at all.
    const here = (await stateStore(a).load()).value;
    const radarr = here.wiring.ledger.slice(0, 1).map((e) => ({
      ...e,
      key: 'radarr.rootfolder',
      service: 'radarr',
      name: '/data/media/movies',
    }));
    await stateStore(a).save({
      ...here,
      wiring: {
        ...here.wiring,
        ledger: [...here.wiring.ledger, ...radarr],
        applied: [...here.wiring.applied, 'jellyfin.hardwareAcceleration', 'radarr.rename'],
      },
    });
    await svc.saveUpload(file);
    const run = await svc.prepareRestore({ kind: 'upload' }, undefined);
    expect(await run(() => undefined)).toEqual({ ok: true });
    const { ledger, applied } = (await stateStore(a).load()).value.wiring;
    // Without these, the wiring writes its defaults over the user's changes in Jellyfin and Radarr.
    expect(applied).toEqual(
      expect.arrayContaining([
        'jellyfin.languages:en',
        'jellyfin.hardwareAcceleration',
        'radarr.rename',
      ]),
    );
    expect(ledger.map((e) => e.key).sort()).toEqual([
      'bazarr.x',
      'jellyfin.library.tv',
      'radarr.rootfolder',
      'sonarr.rootfolder',
    ]);
  });

  it('falls back to setting a service up again when its own backup cannot be restored', async () => {
    const file = await backupFromA();
    const b = await freshB();
    const { svc, native, vpn, wiring } = service(b);
    native.failRestore.add('jellyfin');
    vpn.testOk = false;
    wiring.ok = false;
    await svc.saveUpload(file);
    const events: RestoreEvent[] = [];
    const run = await svc.prepareRestore({ kind: 'upload' }, undefined);
    const result = await run((e) => events.push(e));
    expect(result.ok).toBe(false);
    expect(events).toContainEqual({
      type: 'step',
      step: 'jellyfin',
      state: 'failed',
      note: 'fallback',
      error: { message: 'jellyfin: restore refused', details: ['Database is newer'] },
    });
    expect(events).toContainEqual({
      type: 'step',
      step: 'vpn',
      state: 'failed',
      note: 'vpn_failed',
    });
    expect(events).toContainEqual({
      type: 'step',
      step: 'wiring',
      state: 'failed',
      note: 'wiring_problems',
    });
    const state = (await stateStore(b).load()).value;
    expect(state.wiring.ledger.map((e) => e.key)).toEqual(['sonarr.rootfolder']);
    expect(state.wiring.applied).toEqual(['sonarr.hardlinks']);
    expect(native.fixed[0]?.restored).toEqual(['sonarr', 'prowlarr']);
  });

  it('looks into a backup without writing, so a full disk does not make it "damaged" (D-132)', async () => {
    const file = await backupFromA();
    const b = await freshB();
    await fs.mkdir(path.join(b, 'backups'));
    const name = 'easyarr-backup-2026-11-01-0400.easyarr';
    await fs.writeFile(path.join(b, 'backups', name), file);
    fullDisk();
    expect(await service(b).svc.inspect({ kind: 'file', name })).toMatchObject({ unlocked: true });
  });

  it('a disk that is full at the start of a restore changes nothing (D-132)', async () => {
    const file = await backupFromA();
    const b = await freshB();
    // A version of its own: the sync that this needs must not be marked either (D-153).
    const { svc, native, recyclarr } = service(b, { version: '0.0.18' });
    await svc.saveUpload(file);
    const files = () =>
      Promise.all([stateStore(b).file, secretsStore(b).file].map((f) => fs.readFile(f, 'utf8')));
    const before = await files();
    const run = await svc.prepareRestore({ kind: 'upload' }, undefined);
    fullDisk(/\.state\.json\./);
    const events: RestoreEvent[] = [];
    await expect(run((e) => events.push(e))).rejects.toMatchObject({ code: 'ENOSPC' });
    expect(events.at(-1)).toEqual({ type: 'step', step: 'easyarr', state: 'failed' });
    expect(await files()).toEqual(before);
    expect(recyclarr.requireSync).not.toHaveBeenCalled();
    expect(native.restored).toEqual([]);
  });

  it.each([false, true])('home IP hidden: %s in the backup (D-156)', async (homeIpHidden) => {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    const store = stateStore(a);
    const { value } = await store.load();
    const lastTest = {
      ok: homeIpHidden,
      at: '2026-11-01T10:00:00.000Z',
      code: homeIpHidden ? null : 'homeIpVisible',
      publicIp: '203.0.113.7',
      country: null,
      homeIpHidden,
    };
    if (value.vpn) value.vpn.lastTest = lastTest;
    await store.save(value);
    const file = (await service(a).svc.create('manual')).data;
    const { svc, vpn } = service(await freshB());
    await svc.saveUpload(file);
    await (
      await svc.prepareRestore({ kind: 'upload' }, undefined)
    )(() => undefined);
    // Only a leak goes along: a test that passed on the other device proves nothing here.
    if (homeIpHidden) expect(vpn.lastTest).toBeNull();
    else expect(vpn.lastTest).toMatchObject({ homeIpHidden: false });
  });

  it('stops when it cannot note which apps must be set up again (D-132)', async () => {
    const file = await backupFromA();
    const { svc, native, wiring } = service(await freshB());
    native.failRestore.add('jellyfin');
    const restore = native.restore.bind(native);
    native.restore = async (...args) => {
      if (args[0] === 'jellyfin') fullDisk();
      return restore(...args);
    };
    await svc.saveUpload(file);
    const run = await svc.prepareRestore({ kind: 'upload' }, undefined);
    expect(await apiCode(run(() => undefined))).toBe('restore_stopped');
    expect(wiring.plans).toEqual([]);
  });

  it('stops at the first app or VPN step that the disk refuses, and says why (D-132)', async () => {
    const file = await backupFromA();
    for (const step of ['prowlarr', 'vpn'] as const) {
      const b = await freshB();
      const { svc, native, vpn, wiring } = service(b);
      const err = Object.assign(new Error('no space left'), { code: 'ENOSPC' });
      const restore = native.restore.bind(native);
      native.restore = async (...args) => {
        if (args[0] === step) throw err;
        return restore(...args);
      };
      if (step === 'vpn') vpn.save = () => Promise.reject(err);
      await svc.saveUpload(file);
      const events: RestoreEvent[] = [];
      const run = await svc.prepareRestore({ kind: 'upload' }, undefined);
      expect(await apiCode(run((e) => events.push(e)))).toBe('restore_stopped');
      expect(events.at(-1)).toMatchObject({ step, state: 'failed', note: 'disk_full' });
      expect(wiring.plans).toEqual([]);
      // The apps that did not come back are set up again, also if the user never restores again.
      const { ledger } = (await stateStore(b).load()).value.wiring;
      expect(ledger.map((e) => e.key)).toEqual(
        step === 'vpn' ? ['sonarr.rootfolder', 'jellyfin.library.tv'] : ['sonarr.rootfolder'],
      );
    }
  });

  it('a backup of the same install brings back a key that was lost here (D-132)', async () => {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    const store = secretsStore(a);
    const { value } = await store.load();
    const keys = { gluetun: '9'.repeat(32), sonarr: 'old', 'cleanuparr-password': 'random' };
    await store.save({ ...value, apiKeys: keys });
    const file = (await service(a).svc.create('manual')).data;
    const now = { gluetun: keys.gluetun, sonarr: 'new' };
    const restoreIn = async (dir: string) => {
      const { svc } = service(dir);
      await svc.saveUpload(file);
      await (
        await svc.prepareRestore({ kind: 'upload' }, undefined)
      )(() => undefined);
    };
    // v0.1.0 made up a new password after the loss, which Cleanuparr refuses.
    for (const lost of [now, { ...now, 'cleanuparr-password': 'made-up' }]) {
      await store.save({ ...value, apiKeys: lost });
      await restoreIn(a);
      const { apiKeys } = (await store.load()).value;
      expect(apiKeys).toEqual({ ...now, 'cleanuparr-password': 'random' });
    }
    // Another install: its Cleanuparr has another password.
    const b = await freshB();
    await restoreIn(b);
    expect((await secretsStore(b).load()).value.apiKeys).toEqual(keysB);
  });

  it('drops the notes of another install about indexer keys, and keeps its own (D-139)', async () => {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    const { value } = await stateStore(a).load();
    const [first] = value.wiring.ledger;
    if (!first) throw new Error('no ledger');
    const indexer = {
      ...first,
      key: 'prowlarr.indexer.i1',
      service: 'prowlarr' as const,
      kind: 'indexer',
      target: 'https://indexer.example',
      written: ['{"apiKey":"sealed with the key of a"}'],
    };
    await stateStore(a).save({ ...value, wiring: { ...value.wiring, ledger: [indexer] } });
    const secrets = (await secretsStore(a).load()).value;
    await secretsStore(a).save({ ...secrets, apiKeys: { ...keysA, gluetun: '9'.repeat(32) } });
    const file = (await service(a).svc.create('manual')).data;
    const restored = async (dir: string) => {
      const { svc } = service(dir);
      await svc.saveUpload(file);
      await (
        await svc.prepareRestore({ kind: 'upload' }, undefined)
      )(() => undefined);
      return (await stateStore(dir).load()).value.wiring.ledger;
    };
    expect(await restored(a)).toEqual([indexer]);
    expect(await restored(await freshB())).toEqual([{ ...indexer, written: undefined }]);
  });

  it('refuses a backup from a newer EasyArr, and a restore while the wiring runs', async () => {
    const a = path.join(root, 'a');
    await finishedInstall(a);
    const raw = JSON.parse(await fs.readFile(stateStore(a).file, 'utf8')) as Record<
      string,
      unknown
    >;
    const newer = await writeBackup({
      createdAt: new Date(),
      app: { name: 'EasyArr', version: '9.0.0' },
      kind: 'manual',
      parts: ['easyarr'],
      skipped: [],
      files: [
        {
          name: 'easyarr/state.json',
          data: Buffer.from(JSON.stringify({ ...raw, schemaVersion: 99 })),
        },
        { name: 'easyarr/secrets.json', data: await fs.readFile(secretsStore(a).file) },
      ],
    });
    const b = await freshB();
    const { svc } = service(b);
    // An unencrypted backup is opened right at the upload, so the upload says it first.
    expect(await apiCode(svc.saveUpload(newer))).toBe('newer_format');
    expect(await apiCode(svc.inspect({ kind: 'upload' }))).toBe('newer_format');
    expect(await apiCode(svc.prepareRestore({ kind: 'upload' }, undefined))).toBe('newer_format');

    const ok = (await service(a).svc.create('manual')).data;
    const wiring = new FakeWiring();
    const busy = service(b, { wiring }).svc;
    await busy.saveUpload(ok);
    let release!: () => void;
    const run = wiring.gate.run('wiring', () => new Promise<void>((r) => (release = r)));
    expect(await apiCode(busy.prepareRestore({ kind: 'upload' }, undefined))).toBe(
      'wiring_running',
    );
    expect(await apiCode(busy.create('manual'))).toBe('wiring_running');
    expect(await busy.due()).toBe(false);
    release();
    await run;
  });
});
