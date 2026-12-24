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
    const { value: state } = await store.load();
    if (!onlyFinishLeft(state) || !isDeepStrictEqual(state.wizard.answers, before.wizard.answers)) {
      return;
    }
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
      running: opts.engine.isRunning,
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
    const send = (e: WiringEvent) => {
      if (!res.writableEnded) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    };
    // Comments keep idle connections open while a step waits for a slow service.
    const keepAlive = setInterval(() => {
      if (!res.writableEnded) res.write(': keep-alive\n\n');
    }, 15_000);
    try {
      // The run continues if the browser goes away; the result lands in state.json.
      // Another browser or the start of EasyArr runs it: wait, then run with this browser's answers too.
      for (let done = false; !done && !res.destroyed;) {
        done = opts.engine.gate.current !== 'wiring' && (await runUnlessTaken(mode, send));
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
      clearInterval(keepAlive);
      res.end();
    }
  };

  app.post('/api/wiring/run', (request, reply) => stream(request, reply));
  app.post('/api/wiring/repair', (request, reply) => stream(request, reply, 'repair'));
}
