import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SystemInfo } from '@easyarr/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityGate } from '../state/activity.js';
import { defaultState, stateStore, type State } from '../state/index.js';
import { Mutex } from '../state/mutex.js';
import type { WiringMode, WiringPlan } from './engine.js';
import { startupWiring } from './startup.js';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'easyarr-startup-'));
});
afterEach(async () => {
  // The run still saves its state when a test ends.
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

const system = async () => ({ gpu: { kind: 'none', devices: [] } }) as unknown as SystemInfo;

async function writeState(finished: boolean) {
  const s: State = {
    ...defaultState(),
    account: { username: 'owner', passwordHash: 'x', updatedAt: '2026-11-05T00:00:00Z' },
    wizard: {
      completedSteps: finished ? ['account', 'download', 'finish'] : ['account', 'download'],
      answers: { download: { method: 'torrents' } },
    },
  };
  await stateStore(dir).save(s);
}

/** Timers run when the test says so. */
function manualTimers() {
  const pending: { fn: () => void; ms: number }[] = [];
  return {
    pending,
    setTimer: (fn: () => void, ms: number) => {
      const t = { fn, ms };
      pending.push(t);
      return { cancel: () => pending.splice(pending.indexOf(t), 1) };
    },
    /** Waits for the next timer (the run before it can still be busy) and fires it. */
    async fire() {
      await vi.waitFor(() => expect(pending).not.toHaveLength(0), 5000);
      const t = pending.shift();
      if (!t) throw new Error('no timer pending');
      t.fn();
      await new Promise((r) => setTimeout(r, 20));
      return t.ms;
    },
  };
}

function fakeEngine(results: boolean[]) {
  const runs: { mode: WiringMode; plan: WiringPlan }[] = [];
  return {
    runs,
    gate: new ActivityGate(),
    async run(mode: WiringMode, plan: WiringPlan) {
      runs.push({ mode, plan });
      return { ok: results[runs.length - 1] ?? true, changes: 0 };
    },
  };
}

const options = (engine: ReturnType<typeof fakeEngine>) => ({
  engine,
  stateDir: dir,
  lock: new Mutex(),
  collectSystemInfo: system,
});

describe('startupWiring', () => {
  it('runs the wiring silently in startup mode once the setup is finished', async () => {
    await writeState(true);
    const timers = manualTimers();
    const engine = fakeEngine([true]);
    startupWiring({ ...options(engine), ...timers }).start();
    expect(await timers.fire()).toBe(30_000);
    await vi.waitFor(() => expect(engine.runs).toHaveLength(1), 5000);
    expect(engine.runs[0]?.mode).toBe('startup');
    expect(engine.runs[0]?.plan.torrents).toBe(true);
    expect(timers.pending).toHaveLength(0); // ok → no retry
  });

  it('leaves the wiring to the Finish step while the setup is not done', async () => {
    await writeState(false);
    const timers = manualTimers();
    const engine = fakeEngine([]);
    startupWiring({ ...options(engine), ...timers }).start();
    await timers.fire();
    expect(engine.runs).toHaveLength(0);
    expect(timers.pending).toHaveLength(0);
  });

  it('finishes a change that a restart interrupted (D-135)', async () => {
    await writeState(true);
    const { value } = await stateStore(dir).load();
    const steps = ['welcome', 'system', 'account', 'download', 'vpn', 'indexers', 'library'];
    await stateStore(dir).save({
      ...value,
      wizard: { ...value.wizard, completedSteps: steps },
      wiring: { ...value.wiring, applied: ['sonarr.hardlinks'] },
    });
    const timers = manualTimers();
    const engine = fakeEngine([false, true]);
    startupWiring({ ...options(engine), ...timers }).start();
    const finished = async () =>
      (await stateStore(dir).load()).value.wizard.completedSteps.includes('finish');
    await timers.fire();
    await vi.waitFor(() => expect(engine.runs).toHaveLength(1), 5000);
    expect(await finished()).toBe(false); // the run had problems
    await timers.fire();
    await vi.waitFor(async () => expect(await finished()).toBe(true), 5000);
  });

  it('does not start a first setup that the user has not started', async () => {
    await writeState(true);
    const { value } = await stateStore(dir).load();
    const steps = ['welcome', 'system', 'account', 'download', 'vpn', 'indexers', 'library'];
    await stateStore(dir).save({ ...value, wizard: { ...value.wizard, completedSteps: steps } });
    const timers = manualTimers();
    const engine = fakeEngine([]);
    startupWiring({ ...options(engine), ...timers }).start();
    await timers.fire();
    expect(engine.runs).toHaveLength(0);
  });

  it('retries a failed run later, then gives up', async () => {
    await writeState(true);
    const timers = manualTimers();
    const engine = fakeEngine([false, false, false]);
    startupWiring({
      ...options(engine),
      delaysMs: [1, 2, 3],
      ...timers,
    }).start();
    expect([await timers.fire(), await timers.fire(), await timers.fire()]).toEqual([1, 2, 3]);
    await vi.waitFor(() => expect(engine.runs).toHaveLength(3), 5000);
    expect(timers.pending).toHaveLength(0);
  });

  it.each(['wiring', 'restore', 'backup'] as const)(
    'waits while the %s runs (e.g. the user pressed Repair, D-098)',
    async (activity) => {
      await writeState(true);
      const timers = manualTimers();
      const engine = fakeEngine([true]);
      let release!: () => void;
      const busy = engine.gate.run(activity, () => new Promise<void>((r) => (release = r)));
      startupWiring({ ...options(engine), ...timers }).start();
      await timers.fire();
      await vi.waitFor(() => expect(timers.pending).toHaveLength(1), 5000); // it saw the gate
      expect(engine.runs).toHaveLength(0);
      release();
      await busy;
      await timers.fire();
      await vi.waitFor(() => expect(engine.runs).toHaveLength(1), 5000);
    },
  );

  it('stop() cancels the pending run', async () => {
    await writeState(true);
    const timers = manualTimers();
    const engine = fakeEngine([]);
    const s = startupWiring({ ...options(engine), ...timers });
    s.start();
    s.stop();
    expect(timers.pending).toHaveLength(0);
  });
});
