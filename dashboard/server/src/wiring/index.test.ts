import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_LIBRARY_ANSWERS, type SystemInfo } from '@easyarr/shared';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { defaultState, stateStore, type LedgerEntry } from '../state/index.js';
import { Mutex } from '../state/mutex.js';
import { WizardService } from '../wizard/service.js';
import { WiringEngine } from './engine.js';
import { gpuVendor } from './index.js';
import { StateLedgerStore } from './ledger.js';
import { wiringRoutes, type WiringRoutesOptions } from './routes.js';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'easyarr-wiring-'));
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const system: SystemInfo = {
  arch: 'x64',
  memoryBytes: 16e9,
  disk: { path: '/data', freeBytes: 1e12, totalBytes: 2e12 },
  gpu: { kind: 'none', devices: [] },
} as unknown as SystemInfo;

const make = () =>
  buildApp({
    config: {
      version: '1',
      webDir: dir,
      licensesDir: '/nonexistent',
      stateDir: path.join(dir, 'state'),
      dataDir: dir,
      recyclarrDir: path.join(dir, 'recyclarr'),
    },
    collectSystemInfo: async () => system,
  });

describe('/api/wiring', () => {
  it('reports an empty ledger before the first run', async () => {
    const app = await make();
    const res = await app.inject({ method: 'GET', url: '/api/wiring' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ running: false, lastRun: null, ledger: [] });
  });

  it('refuses to run before the wizard has an account and a download method', async () => {
    const app = await make();
    const res = await app.inject({
      method: 'POST',
      url: '/api/wiring/run',
      headers: { 'content-type': 'application/json' },
      payload: {},
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: 'wizard_incomplete' });
  });

  it.each([
    ['disk_full', 'ENOSPC'],
    ['disk_read_only', 'EROFS'],
  ])('says %s when a run cannot save its ledger', async (error, code) => {
    const app = Fastify();
    const gate = { current: null };
    const run = async () => {
      throw Object.assign(new Error(`${code}: a disk problem, write`), { code });
    };
    await wiringRoutes(app, {
      engine: { gate, run } as unknown as WiringRoutesOptions['engine'],
      stateDir: dir,
      lock: new Mutex(),
      collectSystemInfo: async () => system,
    });
    await stateStore(dir).save({
      ...defaultState(),
      account: { username: 'owner', passwordHash: 'x', updatedAt: '2026-12-22T00:00:00.000Z' },
      wizard: { completedSteps: [], answers: { download: { method: 'torrents' } } },
    });
    const res = await app.inject({ method: 'POST', url: '/api/wiring/run', payload: {} });
    expect(res.body).toContain(`{"error":"${error}"}`);
  });
});

/** All questions are answered; the one step of the wiring waits for the test. */
async function readyToFinish() {
  const lock = new Mutex();
  const used: string[] = [];
  const waiting: (() => void)[] = [];
  const engine = new WiringEngine({
    store: new StateLedgerStore(dir, lock),
    health: {},
    steps: [
      {
        id: 's',
        service: 'sonarr',
        needs: [],
        enabled: () => true,
        run: async (ctx) => {
          used.push(ctx.plan.quality);
          await new Promise<void>((r) => waiting.push(r));
        },
      },
    ],
  });
  const app = Fastify();
  await wiringRoutes(app, { engine, stateDir: dir, lock, collectSystemInfo: async () => system });
  const answer = (quality: string) =>
    lock.run(async () => {
      const { value } = await stateStore(dir).load();
      const library = { ...DEFAULT_LIBRARY_ANSWERS, quality };
      const answers = { ...value.wizard.answers, library };
      await stateStore(dir).save({ ...value, wizard: { ...value.wizard, answers } });
    });
  await stateStore(dir).save({
    ...defaultState(),
    account: { username: 'owner', passwordHash: 'x', updatedAt: '2026-12-22T00:00:00.000Z' },
    wizard: {
      completedSteps: ['welcome', 'system', 'account', 'download', 'vpn', 'indexers', 'library'],
      answers: { download: { method: 'torrents' }, library: DEFAULT_LIBRARY_ANSWERS },
    },
  });
  const start = () => app.inject({ method: 'POST', url: '/api/wiring/run', payload: {} });
  const step = async (n: number) => {
    await vi.waitFor(() => expect(waiting).toHaveLength(n), { timeout: 5000 });
    waiting[n - 1]?.();
  };
  const wizard = async () => (await stateStore(dir).load()).value.wizard;
  const finish = () =>
    new WizardService(dir, () => Promise.reject(new Error('not used')), lock).saveStep('finish', {
      result: 'ok',
    });
  return { app, engine, lock, start, step, answer, used, waiting, wizard, finish };
}

describe('the end of a setup (D-135)', () => {
  it('a run that worked finishes the setup, also when nobody looks at the page', async () => {
    const { start, step, wizard } = await readyToFinish();
    const run = start();
    await step(1);
    await run;
    expect((await wizard()).completedSteps).toContain('finish');
    expect((await wizard()).answers['finish']).toEqual({ result: 'ok' });
  });

  it('other browsers wait for the run of the first one, and their answers are used too', async () => {
    const { start, step, answer, used, waiting, wizard } = await readyToFinish();
    const first = start();
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    await answer('small');
    const second = start();
    const third = start();
    await step(1);
    expect((await first).body).toContain('"type":"end","ok":true');
    // The first run did not know the new answer.
    expect((await wizard()).completedSteps).not.toContain('finish');
    // Either of the two can go first.
    await step(2);
    await step(3);
    for (const other of [second, third]) {
      expect((await other).body).toContain('"type":"end","ok":true');
    }
    expect(used).toEqual(['balanced', 'small', 'small']);
    expect((await wizard()).completedSteps).toContain('finish');
  }, 20_000);
});

describe('a browser that comes during a run', () => {
  it('sees the steps of that run while it waits', async () => {
    const { app, start, step, waiting } = await readyToFinish();
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const first = start();
      await vi.waitFor(() => expect(waiting).toHaveLength(1));
      const res = await fetch(`${url}/api/wiring/run`, { method: 'POST' });
      const reader = res.body?.getReader();
      let seen = '';
      while (!seen.includes('"state":"running"')) {
        seen += new TextDecoder().decode((await reader?.read())?.value);
      }
      expect(seen).toContain('"type":"start"');
      expect(waiting).toHaveLength(1);
      await step(1);
      expect((await first).body).toContain('"type":"end"');
      await step(2);
    } finally {
      await app.close();
    }
  }, 20_000);
});

describe('an answer that changes during a run (D-144)', () => {
  it('reaches the apps although the browsers that wait are closed, and only once', async () => {
    const { app, engine, start, step, answer, used, waiting, wizard } = await readyToFinish();
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const first = start();
      await vi.waitFor(() => expect(waiting).toHaveLength(1));
      await answer('small');
      const tab = new AbortController();
      const press = () => fetch(`${url}/api/wiring/run`, { method: 'POST', signal: tab.signal });
      await Promise.all([press(), press()]);
      tab.abort();
      const open = () => new Promise((r) => app.server.getConnections((_err, count) => r(count)));
      await vi.waitFor(async () => expect(await open()).toBe(0));
      await step(1);
      await first;
      await step(2);
      await vi.waitFor(async () => expect((await wizard()).completedSteps).toContain('finish'));
      await new Promise((r) => setTimeout(r, 1200)); // both looked again
      expect(engine.isRunning).toBe(false);
      expect(used).toEqual(['balanced', 'small']);
    } finally {
      await app.close();
    }
  }, 20_000);

  it('makes one run for all closed pages that wait, also when the runs fail', async () => {
    const { app, engine, start, step, used, waiting } = await readyToFinish();
    const run = engine.run.bind(engine);
    vi.spyOn(engine, 'run').mockImplementation(async (...args) => ({
      ...(await run(...args)),
      ok: false,
    }));
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const first = start();
      await vi.waitFor(() => expect(waiting).toHaveLength(1));
      const press = async (what: string) => {
        const tab = new AbortController();
        await fetch(`${url}/api/wiring/${what}`, { method: 'POST', signal: tab.signal });
        tab.abort();
      };
      for (const what of ['repair', 'repair', 'repair']) await press(what);
      await new Promise((r) => setTimeout(r, 700)); // all have looked
      await step(1);
      await first;
      await vi.waitFor(() => expect(waiting).toHaveLength(2), 5000);
      // This run may have started before the user's last change: it needs one more.
      await press('repair');
      await step(2);
      await step(3);
      await new Promise((r) => setTimeout(r, 1200));
      expect(engine.isRunning).toBe(false);
      expect(used).toHaveLength(3);
    } finally {
      await app.close();
    }
  }, 20_000);

  it('starts no new run when EasyArr stops', async () => {
    const { app, engine, start, step, used, waiting } = await readyToFinish();
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    const first = start();
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    const tab = new AbortController();
    await fetch(`${url}/api/wiring/repair`, { method: 'POST', signal: tab.signal });
    tab.abort();
    const closed = app.close();
    await step(1);
    await Promise.all([first, closed]);
    await new Promise((r) => setTimeout(r, 1200));
    expect(engine.isRunning).toBe(false);
    expect(used).toHaveLength(1);
  }, 20_000);

  it('reaches the apps when the note of the last run waits for another save', async () => {
    const { app, engine, lock, start, step, answer, used, waiting, wizard } = await readyToFinish();
    const run = engine.run.bind(engine);
    vi.spyOn(engine, 'run').mockImplementation(async (...args) => {
      const result = await run(...args);
      void lock.run(() => new Promise<void>((r) => setTimeout(r, 1200)));
      return result;
    });
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const first = start();
      await vi.waitFor(() => expect(waiting).toHaveLength(1));
      await answer('small');
      const tab = new AbortController();
      await fetch(`${url}/api/wiring/run`, { method: 'POST', signal: tab.signal });
      tab.abort();
      await step(1);
      await first;
      await step(2);
      await vi.waitFor(async () => expect((await wizard()).completedSteps).toContain('finish'), {
        timeout: 5000,
      });
      expect(used).toEqual(['balanced', 'small']);
    } finally {
      await app.close();
    }
  }, 20_000);

  it('does not count as applied: "ok" is refused until a run used it', async () => {
    const { start, step, answer, waiting, finish } = await readyToFinish();
    const first = start();
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    await answer('small');
    await step(1);
    expect((await first).body).toContain('"type":"end","ok":true');
    await expect(finish()).rejects.toMatchObject({ code: 'answers_changed' });
    const second = start();
    await step(2);
    await second;
    expect((await finish()).next).toBeNull();
  });
});

describe('StateLedgerStore', () => {
  it('keeps target and fingerprint in state.json, and forgets only the given keys', async () => {
    const store = new StateLedgerStore(dir, new Mutex());
    const entry = (key: string): LedgerEntry => ({
      key,
      service: 'sabnzbd',
      kind: 'server',
      id: key,
      name: key,
      createdAt: '2026-12-22T00:00:00.000Z',
      adopted: false,
      target: 'news.example.com',
      fingerprint: 'abc',
    });
    for (const key of ['a', 'b', 'c']) await store.upsert(entry(key));
    await store.forget(['a', 'c']);
    expect((await stateStore(dir).load()).value.wiring.ledger).toEqual([entry('b')]);
  });

  it('keeps the applied keys in the order they were applied last', async () => {
    const store = new StateLedgerStore(dir, new Mutex());
    for (const key of ['a', 'b', 'a']) await store.markApplied(key);
    expect((await store.read()).applied).toEqual(['b', 'a']);
  });
});

describe('gpuVendor', () => {
  it('reads the PCI vendor of a render device from sysfs', async () => {
    const dev = path.join(dir, 'class/drm/renderD128/device');
    await fs.mkdir(dev, { recursive: true });
    await fs.writeFile(path.join(dev, 'vendor'), '0x8086\n');
    expect(await gpuVendor('/dev/dri/renderD128', dir)).toBe('intel');
    await fs.writeFile(path.join(dev, 'vendor'), '0x1002\n');
    expect(await gpuVendor('/dev/dri/renderD128', dir)).toBe('amd');
    expect(await gpuVendor('/dev/dri/renderD129', dir)).toBe('other');
  });
});
