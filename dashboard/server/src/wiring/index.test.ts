import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SystemInfo } from '@easyarr/shared';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { defaultState, stateStore, type LedgerEntry } from '../state/index.js';
import { Mutex } from '../state/mutex.js';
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
