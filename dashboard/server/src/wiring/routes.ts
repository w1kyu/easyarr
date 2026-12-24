import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import type { SystemInfo } from '@easyarr/shared';
import {
  DEFAULT_LIBRARY_ANSWERS,
  languageCountry,
  nextWizardStep,
  parseWizardAnswers,
} from '@easyarr/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { diskProblem } from '../fs-util.js';
import { ApiError, useApiErrorHandler } from '../http-errors.js';
import { BusyError } from '../state/activity.js';
import { stateStore, type State } from '../state/index.js';
import type { Mutex } from '../state/mutex.js';
import type { WiringEngine, WiringEvent, WiringMode, WiringPlan } from './engine.js';

/**
 * What to wire, from the wizard answers. Needs the account (step 3) and the download method
 * (step 4); without step 8's answers every library is on, audio Original then English, English subtitles, "Balanced".
 */
export function planFromState(state: State, system: Pick<SystemInfo, 'gpu'>): WiringPlan {
  const answers = parseWizardAnswers(state.wizard.answers);
  const method = answers.download?.method;
  if (!state.account || !method) throw new ApiError(409, 'wizard_incomplete');
  const library = answers.library ?? DEFAULT_LIBRARY_ANSWERS;
  const usenet = method === 'usenet' || method === 'both';
  return {
    torrents: method === 'torrents' || method === 'both',
    usenet,
    libraries: { ...library.libraries },
    quality: library.quality,
    audio: library.audio.map((a) => ({ ...a })),
    subtitles: library.subtitles.map((a) => ({ ...a })),
    language: library.language,
    country: languageCountry(library.language),
    usenetServers: usenet ? (answers.usenet?.servers ?? []) : [],
    usenetIndexers: usenet ? (answers.usenet?.indexers ?? []) : [],
    gpu: system.gpu.kind !== 'none',
  };
}

export interface WiringRoutesOptions {
  engine: WiringEngine;
  stateDir: string;
  lock: Mutex;
  collectSystemInfo: () => Promise<SystemInfo>;
}

/**
 * Runs the wiring with the saved answers. If everything worked, the setup is finished, also when the
 * browser is gone (D-135). Not when an answer changed meanwhile: this run did not use it.
 */
export async function runSavedAnswers(
  opts: Omit<WiringRoutesOptions, 'engine'> & { engine: Pick<WiringEngine, 'run'> },
  mode: WiringMode,
  emit?: (e: WiringEvent) => void,
): Promise<{ ok: boolean; changes: number }> {
  const store = stateStore(opts.stateDir);
  const { value: before } = await store.load();
  const plan = planFromState(before, await opts.collectSystemInfo());
  const result = await opts.engine.run(mode, plan, emit);
  if (!result.ok) return result;
  await opts.lock.run(async () => {
    const { value } = await store.load();
    const state = { ...value, wiring: { ...value.wiring, answers: before.wizard.answers } };
    if (!onlyFinishLeft(state) || !answersUsed(state)) return store.save(state);
    await store.save({
      ...state,
      recovered: undefined,
      wizard: {
        completedSteps: [...state.wizard.completedSteps, 'finish'],
        answers: { ...state.wizard.answers, finish: { result: 'ok' } },
      },
    });
  });
  return result;
}

/** Every question is answered, but the wiring has not used the answers yet. */
export function onlyFinishLeft({ wizard }: State): boolean {
  return nextWizardStep(parseWizardAnswers(wizard.answers), wizard.completedSteps) === 'finish';
}

/** False: an answer changed since the last good run. Older versions did not note its answers: true. */
export function answersUsed({ wizard, wiring }: State): boolean {
  const { answers = wizard.answers } = wiring;
  return isDeepStrictEqual({ ...answers, finish: null }, { ...wizard.answers, finish: null });
}

const runBodySchema = z.object({ mode: z.enum(['run', 'repair']).optional() }).default({});

/**
 * /api/wiring (SPEC §7.3): status + ledger, and runs streamed as server-sent events so the wizard's
 * Finish step can show a live checklist. POST (not EventSource/GET): starting a run changes things.
 */
export async function wiringRoutes(app: FastifyInstance, opts: WiringRoutesOptions) {
  useApiErrorHandler(app);

  app.get('/api/wiring', async () => {
    const { value: state } = await stateStore(opts.stateDir).load();
    return {
      running: opts.engine.gate.current === 'wiring', // a restore's own check is not a run to join
      lastRun: state.wiring.lastRun,
      ledger: state.wiring.ledger.map(({ key, service, kind, name, adopted, createdAt }) => ({
        key,
        service,
        kind,
        name,
        adopted,
        createdAt,
      })),
    };
  });

  /** False: another waiting browser was faster. */
  const runUnlessTaken = async (mode: WiringMode, send: (e: WiringEvent) => void) => {
    try {
      await runSavedAnswers(opts, mode, send);
      return true;
    } catch (err) {
      if (err instanceof BusyError && err.activity === 'wiring') return false;
      throw err;
    }
  };

  /** True: a run that ended meanwhile did what this browser asked for, and nobody waits for the answer. */
  const doneByOther = async (mode: WiringMode, closed: boolean) => {
    if (!closed || mode !== 'run') return false;
    // In line behind the note of that run (`wiring.answers`), which is saved after the run has ended.
    const { value: state } = await opts.lock.run(() => stateStore(opts.stateDir).load());
    return state.wiring.lastRun?.ok === true && answersUsed(state);
  };

  /** The closed browser whose run also counts for the other closed ones that wait. */
  const waitsForAll = new Map<WiringMode, FastifyReply>();
  let stopping = false;
  app.addHook('preClose', async () => {
    stopping = true;
  });

  const stream = async (request: FastifyRequest, reply: FastifyReply, fixedMode?: WiringMode) => {
    const body = runBodySchema.safeParse(request.body ?? {});
    if (!body.success) throw new ApiError(400, 'invalid');
    const mode: WiringMode = fixedMode ?? body.data.mode ?? 'run';
    // One gate for wiring, backup and restore (D-098): "restore_running" while a restore runs.
    // Checked first: a restore rewrites state.json, so the plan read now could be half-restored.
    const busy = opts.engine.gate.current;
    if (busy && busy !== 'wiring') throw new ApiError(409, `${busy}_running`);
    // Refused as a plain 409, before the stream starts.
    planFromState((await stateStore(opts.stateDir).load()).value, await opts.collectSystemInfo());

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // Umbrel's gateway and other proxies must not buffer the stream.
      'x-accel-buffering': 'no',
    });
    res.flushHeaders(); // a browser that has to wait knows at once that its request arrived
    const send = (e: WiringEvent) => {
      if (!res.writableEnded) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    };
    // A browser that waits shows the steps of the run it waits for. Not its end: its own run follows.
    let followed = opts.engine.events;
    let sent = 0;
    const follow = () => {
      const { events } = opts.engine;
      if (events !== followed) sent = 0;
      followed = events;
      for (const e of events.slice(sent)) if (e.type !== 'end') send(e);
      sent = events.length;
    };
    // Comments keep idle connections open while a step waits for a slow service.
    const keepAlive = setInterval(() => {
      if (!res.writableEnded) res.write(': keep-alive\n\n');
    }, 15_000);
    const forget = () => {
      if (waitsForAll.get(mode) === reply) waitsForAll.delete(mode);
    };
    try {
      // The run continues if the browser goes away; the result lands in state.json.
      // Another browser or the start of EasyArr runs it: wait, then run with this browser's answers too.
      // Also when the browser is gone: the page said that it can be closed (D-144).
      // One run is enough for all closed ones. No new run once EasyArr stops.
      for (let done = false; !done && !stopping;) {
        if (res.destroyed) {
          if (!waitsForAll.has(mode)) waitsForAll.set(mode, reply);
          if (waitsForAll.get(mode) !== reply) break;
        }
        if (opts.engine.gate.current !== 'wiring') {
          done = await doneByOther(mode, res.destroyed);
          if (!done && !stopping) {
            // From here on this run may miss a new answer: who closes now needs the next one.
            forget();
            done = await runUnlessTaken(mode, send);
          }
        } else follow();
        if (!done) await sleep(500);
      }
    } catch (err) {
      if (err instanceof BusyError) {
        if (!res.writableEnded) {
          res.write(`event: error\ndata: ${JSON.stringify({ error: err.code })}\n\n`);
        }
      } else {
        request.log.error({ err }, 'wiring run failed');
        if (!res.writableEnded) {
          const error = diskProblem(err) ?? 'internal';
          res.write(`event: error\ndata: ${JSON.stringify({ error })}\n\n`);
        }
      }
    } finally {
      forget();
      clearInterval(keepAlive);
      res.end();
    }
  };

  app.post('/api/wiring/run', (request, reply) => stream(request, reply));
  app.post('/api/wiring/repair', (request, reply) => stream(request, reply, 'repair'));
}
