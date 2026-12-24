import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeFileAtomic } from '../fs-util.js';
import { ActivityGate, BusyError } from '../state/activity.js';
import type { LedgerEntry, WiringRunSummary } from '../state/index.js';
import {
  WiringEngine,
  type LedgerStore,
  type WiringEvent,
  type WiringPlan,
  type WiringStep,
} from './engine.js';
import { fullDisk } from '../testing/disk.js';
import { ServiceError } from './http.js';

class MemoryLedger implements LedgerStore {
  ledger: LedgerEntry[] = [];
  applied: string[] = [];
  runs: WiringRunSummary[] = [];
  async read() {
    return { ledger: [...this.ledger], applied: [...this.applied] };
  }
  async upsert(e: LedgerEntry) {
    this.ledger = [...this.ledger.filter((x) => x.key !== e.key), e];
  }
  async forget(keys: string[]) {
    this.ledger = this.ledger.filter((x) => !keys.includes(x.key));
  }
  async markApplied(key: string) {
    this.applied = [...this.applied.filter((k) => k !== key), key];
  }
  async finish(s: WiringRunSummary) {
    this.runs.push(s);
  }
}

/** A fake service holding named things with ids. */
class FakeService {
  items = new Map<string, { name: string; value: string }>();
  setting: string | null = null;
  next = 1;
  creates = 0;
  add(name: string, value = 'default'): string {
    const id = String(this.next++);
    this.items.set(id, { name, value });
    this.creates += 1;
    return id;
  }
}

const plan: WiringPlan = {
  torrents: true,
  usenet: false,
  libraries: { movies: true, tv: true, music: false },
  quality: 'balanced',
  audio: [
    { code: 'original', required: false },
    { code: 'en', required: false },
  ],
  subtitles: [{ code: 'en', required: false }],
  language: 'en',
  country: 'US',
  usenetServers: [],
  usenetIndexers: [],
  gpu: false,
};

function setup() {
  const svc = new FakeService();
  const store = new MemoryLedger();
  const steps: WiringStep[] = [
    {
      id: 'sonarr.downloadclient',
      service: 'sonarr',
      needs: ['sonarr', 'qbittorrent'],
      enabled: (p) => p.torrents,
      run: async (ctx) => {
        await ctx.resource({
          key: 'sonarr.downloadclient.qbittorrent',
          kind: 'downloadclient',
          name: 'EasyArr – qBittorrent',
          exists: async (id) => svc.items.has(id),
          find: async () =>
            [...svc.items.entries()].find(([, v]) => v.name === 'EasyArr – qBittorrent')?.[0] ??
            null,
          create: async () => svc.add('EasyArr – qBittorrent'),
        });
        await ctx.once('sonarr.hardlinks', async () => {
          svc.setting = 'hardlinks-on';
          return true;
        });
      },
    },
    {
      id: 'sabnzbd.servers',
      service: 'sabnzbd',
      needs: ['sabnzbd'],
      enabled: (p) => p.usenet,
      run: async () => {
        throw new Error('must not run: usenet is off');
      },
    },
  ];
  const engine = new WiringEngine({
    steps,
    health: { sonarr: async () => true, qbittorrent: async () => true },
    store,
    sleep: async () => undefined,
  });
  return { svc, store, engine };
}

describe('wiring engine (SPEC §10.2)', () => {
  it('creates what is missing and only runs enabled steps', async () => {
    const { svc, store, engine } = setup();
    const events: WiringEvent[] = [];
    const r = await engine.run('run', plan, (e) => events.push(e));
    expect(r).toEqual({ ok: true, changes: 2 });
    expect(svc.creates).toBe(1);
    expect(svc.setting).toBe('hardlinks-on');
    expect(store.ledger).toMatchObject([
      { key: 'sonarr.downloadclient.qbittorrent', service: 'sonarr', id: '1', adopted: false },
    ]);
    expect(events[0]).toEqual({
      type: 'start',
      mode: 'run',
      steps: [{ id: 'sonarr.downloadclient', service: 'sonarr' }],
    });
    expect(events.at(-1)).toEqual({ type: 'end', ok: true, changes: 2 });
    expect(store.runs).toMatchObject([{ mode: 'run', ok: true, changes: 2 }]);
  });

  it('says that the disk is full when a step cannot save (D-132)', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'easyarr-engine-'));
    const engine = new WiringEngine({
      steps: [
        {
          id: 'sonarr.downloadclient',
          service: 'sonarr',
          needs: [],
          enabled: () => true,
          run: () => writeFileAtomic(path.join(dir, 'secrets.json'), 'x'),
        },
      ],
      health: {},
      store: new MemoryLedger(),
    });
    fullDisk();
    const events: WiringEvent[] = [];
    await engine.run('run', plan, (e) => events.push(e));
    vi.restoreAllMocks();
    await fs.rm(dir, { recursive: true });
    expect(events).toContainEqual(
      expect.objectContaining({
        state: 'failed',
        error: expect.objectContaining({ code: 'disk_full' }) as unknown,
      }),
    );
  });

  it('is idempotent: a second run changes nothing', async () => {
    const { svc, engine } = setup();
    await engine.run('run', plan);
    const r = await engine.run('run', plan);
    expect(r.changes).toBe(0);
    expect(svc.creates).toBe(1);
  });

  it('never overwrites user changes: a changed resource and a changed setting stay', async () => {
    const { svc, engine } = setup();
    await engine.run('run', plan);
    const item = svc.items.get('1');
    if (item) item.value = 'user-changed';
    svc.setting = 'user-turned-it-off';
    const r = await engine.run('run', plan);
    expect(r.changes).toBe(0);
    expect(svc.items.get('1')?.value).toBe('user-changed');
    expect(svc.setting).toBe('user-turned-it-off');
  });

  it('respects deletions; repair re-creates them (but not one-time settings)', async () => {
    const { svc, store, engine } = setup();
    await engine.run('run', plan);
    svc.items.delete('1');
    svc.setting = null;
    const events: WiringEvent[] = [];
    const r = await engine.run('run', plan, (e) => events.push(e));
    expect(r.changes).toBe(0);
    expect(svc.items.size).toBe(0);
    const done = events.find((e) => e.type === 'step' && e.state === 'done');
    expect(done).toMatchObject({
      notes: [{ code: 'deleted_by_user', name: 'EasyArr – qBittorrent' }],
    });

    const repair = await engine.run('repair', plan);
    expect(repair.changes).toBe(1);
    expect(svc.items.size).toBe(1);
    expect(svc.setting).toBeNull();
    expect(store.ledger[0]?.id).toBe('2');
  });

  it('adopts an equivalent resource instead of creating a duplicate', async () => {
    const { svc, store, engine } = setup();
    svc.add('EasyArr – qBittorrent'); // e.g. a run that crashed before recording it
    svc.creates = 0;
    const events: WiringEvent[] = [];
    await engine.run('run', plan, (e) => events.push(e));
    expect(svc.creates).toBe(0);
    expect(store.ledger[0]).toMatchObject({ id: '1', adopted: true });
    expect(JSON.stringify(events)).toContain('"code":"adopted"');
  });

  it('a failing step reports a plain error code and the run continues', async () => {
    const store = new MemoryLedger();
    let ran = false;
    const engine = new WiringEngine({
      store,
      health: {},
      steps: [
        {
          id: 'a',
          service: 'radarr',
          needs: [],
          enabled: () => true,
          run: async () => {
            throw new ServiceError('radarr', 'rejected', 'POST /x → HTTP 400', 400, [
              'Path: must exist',
            ]);
          },
        },
        {
          id: 'b',
          service: 'sonarr',
          needs: [],
          enabled: () => true,
          run: async () => {
            ran = true;
          },
        },
      ],
    });
    const events: WiringEvent[] = [];
    const r = await engine.run('run', plan, (e) => events.push(e));
    expect(r.ok).toBe(false);
    expect(ran).toBe(true);
    expect(events.find((e) => e.type === 'step' && e.state === 'failed')).toMatchObject({
      step: 'a',
      error: { code: 'rejected', service: 'radarr', details: ['Path: must exist'] },
    });
    expect(store.runs[0]).toMatchObject({ ok: false });
  });

  it('a service that never comes up fails its steps as unreachable, probed once', async () => {
    let probes = 0;
    const t = { now: 0 };
    const engine = new WiringEngine({
      store: new MemoryLedger(),
      readyTimeoutMs: 5000,
      sleep: async (ms) => {
        t.now += ms;
      },
      health: {
        sonarr: async () => {
          probes += 1;
          throw new ServiceError('sonarr', 'unreachable', 'connect ECONNREFUSED');
        },
      },
      steps: ['x', 'y'].map((id) => ({
        id,
        service: 'sonarr' as const,
        needs: ['sonarr' as const],
        enabled: () => true,
        run: async () => undefined,
      })),
    });
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => t.now);
    try {
      const events: WiringEvent[] = [];
      await engine.run('run', plan, (e) => events.push(e));
      const failed = events.filter((e) => e.type === 'step' && e.state === 'failed');
      expect(failed).toHaveLength(2);
      expect(failed[0]).toMatchObject({ error: { code: 'unreachable', service: 'sonarr' } });
      const probesAfter = probes;
      expect(probesAfter).toBeGreaterThan(1);
      expect(probesAfter).toBeLessThan(10);
    } finally {
      clock.mockRestore();
    }
  });

  describe('a slow or restarting app (D-134)', () => {
    afterEach(() => vi.useRealTimers());

    /** Two apps with one step each; `down` says which one does not answer at this minute. */
    function slow(down: (app: 'sonarr' | 'radarr', minute: number) => boolean) {
      vi.useFakeTimers();
      const start = performance.now();
      const minute = () => (performance.now() - start) / 60_000;
      const probe = (app: 'sonarr' | 'radarr') => async () => {
        if (down(app, minute())) throw new ServiceError(app, 'unreachable', 'ECONNREFUSED');
      };
      const engine = new WiringEngine({
        store: new MemoryLedger(),
        health: { sonarr: probe('sonarr'), radarr: probe('radarr') },
        steps: (['sonarr', 'radarr'] as const).map((id) => ({
          id,
          service: id,
          needs: [id],
          enabled: () => true,
          run: async () => undefined,
        })),
      });
      const done = engine.run('run', plan).then((r) => ({ ok: r.ok, minutes: minute() }));
      return { done };
    }

    it('waits 9 minutes for the first start of an app', async () => {
      const { done } = slow((app, minute) => app === 'sonarr' && minute < 9);
      await vi.advanceTimersByTimeAsync(20 * 60_000);
      expect(await done).toMatchObject({ ok: true });
    });

    it('does not add up the full wait for each app that never starts', async () => {
      const { done } = slow(() => true);
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      const r = await done;
      expect(r.ok).toBe(false);
      expect(r.minutes).toBeLessThan(14);
    });

    it('an app that restarts in the middle of a step: waits, and creates nothing twice', async () => {
      const svc = new FakeService();
      const store = new MemoryLedger();
      let probesDown = 0;
      let crash = true;
      const engine = new WiringEngine({
        store,
        sleep: async () => undefined,
        health: {
          sonarr: async () => {
            if (probesDown-- > 0) throw new ServiceError('sonarr', 'unreachable', 'ECONNREFUSED');
          },
        },
        steps: [
          {
            id: 's',
            service: 'sonarr',
            needs: ['sonarr'],
            enabled: () => true,
            run: async (ctx) => {
              for (const name of ['one', 'two']) {
                await ctx.resource({
                  key: `sonarr.${name}`,
                  kind: 'x',
                  name,
                  exists: async (id) => svc.items.has(id),
                  find: async () => [...svc.items].find(([, v]) => v.name === name)?.[0] ?? null,
                  create: async () => svc.add(name),
                });
                if (crash) {
                  crash = false;
                  probesDown = 3;
                  throw new ServiceError('sonarr', 'unreachable', 'socket hang up');
                }
              }
            },
          },
        ],
      });
      expect(await engine.run('run', plan)).toEqual({ ok: true, changes: 2 });
      expect(svc.creates).toBe(2);
      expect(store.ledger.map((e) => [e.name, e.adopted])).toEqual([
        ['one', false],
        ['two', false],
      ]);
    });

    it('the second try keeps the notes of the first one, each once', async () => {
      const store = new MemoryLedger();
      const spec = (name: string, found: string | null) => ({
        key: `sonarr.${name}`,
        kind: 'x',
        name,
        exists: async () => name === 'mine',
        find: async () => found,
        create: async () => '1',
      });
      let crash = false;
      const engine = new WiringEngine({
        store,
        sleep: async () => undefined,
        health: {},
        steps: [
          {
            id: 's',
            service: 'sonarr',
            needs: ['sonarr'],
            enabled: () => true,
            run: async (ctx) => {
              await ctx.resource(spec('deleted', null));
              if (!crash) return;
              await ctx.resource(spec('mine', '7'));
              crash = false;
              throw new ServiceError('sonarr', 'unreachable', 'socket hang up');
            },
          },
        ],
      });
      await engine.run('run', plan);
      crash = true;
      const events: WiringEvent[] = [];
      await engine.run('run', plan, (e) => events.push(e));
      expect(events.find((e) => e.type === 'step' && e.state === 'done')).toMatchObject({
        notes: [
          { code: 'deleted_by_user', name: 'deleted' },
          { code: 'adopted', name: 'mine' },
        ],
      });
    });
  });

  it('refuses a second run while one is in progress', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const engine = new WiringEngine({
      store: new MemoryLedger(),
      health: {},
      steps: [{ id: 's', service: 'sonarr', needs: [], enabled: () => true, run: () => gate }],
    });
    const first = engine.run('run', plan);
    await expect(engine.run('run', plan)).rejects.toThrow(new BusyError('wiring'));
    release();
    await first;
    expect(engine.isRunning).toBe(false);
  });

  it("shares its gate: no run during a restore, except the restore's own check (D-098)", async () => {
    const gate = new ActivityGate();
    const store = new MemoryLedger();
    const engine = new WiringEngine({ store, health: {}, steps: [], gate });
    expect(engine.gate).toBe(gate);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const restore = gate.run('restore', async (ticket) => {
      await expect(engine.run('repair', plan)).rejects.toThrow(new BusyError('restore'));
      expect(store.runs).toHaveLength(0);
      // The restore's own wiring check runs inside its hold on the gate.
      expect(await engine.run('run', plan, undefined, ticket)).toEqual({ ok: true, changes: 0 });
      expect(gate.current).toBe('restore');
      await held;
    });
    await Promise.resolve();
    expect(gate.current).toBe('restore');
    release();
    await restore;
    expect(gate.current).toBeNull();
    expect(store.runs).toHaveLength(1);
  });
});
