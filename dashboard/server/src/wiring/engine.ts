import type { ServiceId, UsenetIndexer, UsenetServer } from '@easyarr/shared';
import type { Logger } from 'pino';
import { diskProblem } from '../fs-util.js';
import { ActivityGate, type GateTicket } from '../state/activity.js';
import type { LedgerEntry, WiringRunSummary } from '../state/index.js';
import { ServiceError, waitUntilReady, type ServiceErrorCode } from './http.js';

/** What the wizard answers switch on (SPEC §10: only wire what is enabled). */
export interface WiringPlan {
  torrents: boolean;
  usenet: boolean;
  libraries: { movies: boolean; tv: boolean; music: boolean };
  quality: 'best' | 'balanced' | 'small';
  /**
   * Audio languages, best first: ISO 639-1 codes or "original" (D-066). Steer which releases
   * Sonarr/Radarr take (a file needs one `required` language) and Jellyfin's preferred audio.
   */
  audio: { code: string; required: boolean }[];
  /** Subtitle languages, best first (Bazarr, Jellyfin); `required` ones are watched on the home screen. */
  subtitles: { code: string; required: boolean }[];
  /** Titles/descriptions in Jellyfin (primaryLanguage) + country. */
  language: string;
  country: string;
  /** Wizard step 6 (secrets come from StepDeps.usenetSecret). */
  usenetServers: UsenetServer[];
  usenetIndexers: UsenetIndexer[];
  /** The GPU check found a usable device (SPEC §18). */
  gpu: boolean;
}

/**
 * - run: add what's missing; resources the user deleted stay deleted (SPEC §10.2).
 * - repair: also re-create resources EasyArr made that are gone ("Repair connections").
 * - startup: same as run, silently on app start.
 */
export type WiringMode = WiringRunSummary['mode'];

export type StepState = 'pending' | 'waiting' | 'running' | 'done' | 'failed' | 'skipped';

export interface WiringNote {
  /** web: wiring.note.<code> */
  code: 'deleted_by_user' | 'recreated' | 'adopted' | 'removed' | 'kept';
  /** Name of the resource in the service (e.g. "EasyArr – qBittorrent"). */
  name: string;
}

export interface StepError {
  code: ServiceErrorCode | 'disk_full' | 'disk_read_only' | 'internal';
  service: string;
  message: string;
  details: string[];
}

export type WiringEvent =
  | { type: 'start'; mode: WiringMode; steps: { id: string; service: ServiceId }[] }
  | {
      type: 'step';
      step: string;
      service: ServiceId;
      state: StepState;
      changes?: number;
      notes?: WiringNote[];
      error?: StepError;
    }
  | { type: 'end'; ok: boolean; changes: number };

/** A thing the engine creates in a service (download client, root folder, library, …). */
export interface ResourceSpec {
  /** Stable logical key, unique across services, e.g. "sonarr.downloadclient.qbittorrent". */
  key: string;
  kind: string;
  /** Display name, prefixed "EasyArr – …" where the service shows names (SPEC §10.2). */
  name: string;
  /** Does the resource with this id (from the ledger) still exist? */
  exists(id: string): Promise<boolean>;
  /** An equivalent resource that exists already (made by the user or an interrupted run) → its id. */
  find(): Promise<string | null>;
  /** Create it → its id. */
  create(): Promise<string>;
  /** What the wizard entry points at; another target means the entry was replaced (see prune()). */
  target?: string;
  /** Hash of everything the user can change on it, or null when it is gone (see prune()). */
  fingerprint?(id: string): Promise<string | null>;
  /** The value create() gives it, for StepContext.follow(). */
  written?: string;
}

export interface WiringStep {
  /** Stable id; the web shows `wiring.step.<id>`. */
  id: string;
  service: ServiceId;
  /** Services that must answer before this step runs. */
  needs: ServiceId[] | ((plan: WiringPlan) => ServiceId[]);
  enabled(plan: WiringPlan): boolean;
  run(ctx: StepContext): Promise<void>;
}

export interface LedgerSnapshot {
  ledger: LedgerEntry[];
  applied: string[];
  /** Both lists started empty although the apps may have been set up before (D-124). */
  historyLost?: boolean | undefined;
}

/** Where the ledger lives (state.json in production, memory in tests). */
export interface LedgerStore {
  read(): Promise<LedgerSnapshot>;
  upsert(entry: LedgerEntry): Promise<void>;
  forget(keys: string[]): Promise<void>;
  /** Adds the key at the end of the list; one that is there already moves to the end. */
  markApplied(key: string): Promise<void>;
  finish(summary: WiringRunSummary): Promise<void>;
}

/** Ledger id of a resource whose create() has not answered yet (see StepContext.create()). */
const CREATING = '';

export class StepContext {
  changes = 0;
  readonly notes: WiringNote[] = [];

  constructor(
    readonly step: WiringStep,
    readonly mode: WiringMode,
    readonly plan: WiringPlan,
    private readonly store: LedgerStore,
    private readonly snapshot: LedgerSnapshot,
    private readonly now: () => Date,
    readonly log?: Logger,
  ) {}

  /** The ledger entry for a key, if EasyArr created/adopted it before. */
  entry(key: string): LedgerEntry | undefined {
    return this.snapshot.ledger.find((e) => e.key === key);
  }

  async record(
    spec: Pick<ResourceSpec, 'key' | 'kind' | 'name' | 'target' | 'fingerprint' | 'written'>,
    id: string,
    adopted: boolean,
  ): Promise<void> {
    const entry: LedgerEntry = {
      key: spec.key,
      service: this.step.service,
      kind: spec.kind,
      id,
      name: spec.name,
      createdAt: this.now().toISOString(),
      adopted,
      ...(spec.target !== undefined ? { target: spec.target } : {}),
      ...(spec.written !== undefined && !adopted ? { written: [spec.written] } : {}),
    };
    // Persist right away: a crash after create() but before recording would otherwise
    // make the next run treat our own resource as foreign (find() still catches that).
    await this.save(entry);
    const fingerprint = adopted || id === CREATING ? null : await spec.fingerprint?.(id);
    if (fingerprint) await this.save({ ...entry, fingerprint });
  }

  private async save(entry: LedgerEntry): Promise<void> {
    await this.store.upsert(entry);
    this.snapshot.ledger = [...this.snapshot.ledger.filter((e) => e.key !== entry.key), entry];
  }

  private async forget(keys: string[]): Promise<void> {
    await this.store.forget(keys);
    this.snapshot.ledger = this.snapshot.ledger.filter((e) => !keys.includes(e.key));
  }

  /**
   * Brings a value in line with the wizard's answers, but only while the app still has the value
   * EasyArr wrote last; anything else is the user's and stays (SPEC §10.2, #7). `untouched`: an
   * entry from an older version has no written value, but the caller knows EasyArr wrote `current`.
   */
  async follow(
    key: string,
    current: string,
    desired: string,
    write: () => Promise<void>,
    untouched = false,
  ): Promise<void> {
    const entry = this.entry(key);
    if (!entry || entry.adopted) return;
    if (!(entry.written?.includes(current) ?? untouched)) return;
    if (current !== desired) {
      // Noted first: a write that times out can still land, and must not look like the user's.
      await this.save({ ...entry, written: [current, desired] });
      await write();
      this.changes += 1;
    } else if (entry.written?.length === 1) return;
    await this.save({ ...entry, written: [desired] });
  }

  /**
   * follow() for an entry with several values (D-139): writes the ones whose answer changed, and of
   * those only the ones that still are what EasyArr wrote. `current` leaves out a secret that the app
   * hides: a new answer always replaces it. An entry from an older version only notes the answers of
   * today, because nobody can tell who set what.
   */
  async followValues(
    key: string,
    current: Record<string, string>,
    desired: Record<string, string>,
    write: (changed: string[]) => Promise<void>,
    fingerprint: () => Promise<string | null>,
  ): Promise<void> {
    const entry = this.entry(key);
    if (!entry || entry.adopted) return;
    const written = entry.written ?? [];
    const before = written.map((w) => JSON.parse(w) as Record<string, string>);
    // A user's edit can happen to match today's answer. Never claim we wrote it, even
    // when another field in the same request really does change.
    const tracked = Object.fromEntries(
      Object.entries(desired).filter(
        ([k]) =>
          !before.length || current[k] === undefined || before.some((w) => w[k] === current[k]),
      ),
    );
    const note = JSON.stringify(tracked);
    if (written.length === 1 && written[0] === note) return;
    const changed = Object.keys(tracked).filter(
      (k) => before.some((w) => w[k] !== desired[k]) && current[k] !== desired[k],
    );
    // An earlier write that got no answer has landed: the app has the values noted for it.
    const landed =
      before.findIndex((w) => Object.keys(current).every((k) => w[k] === current[k])) > 0;
    const next = { ...entry };
    const print = entry.fingerprint;
    // Changed by the user: no longer EasyArr's to remove, also if this write gets no answer.
    if (print && !landed && changed.length > 0 && print !== (await fingerprint()))
      delete next.fingerprint;
    if (changed.length > 0) {
      // Noted first, like in follow().
      await this.save({ ...next, written: [...new Set([...written, note])] });
      await write(changed);
      this.changes += 1;
    }
    const now =
      next.fingerprint && (landed || changed.length > 0) ? await fingerprint() : undefined;
    if (now) next.fingerprint = now;
    await this.save({ ...next, written: [note] });
  }

  /**
   * Ensures a resource exists, following SPEC §10.2:
   * - known + present → leave it alone, even if the user changed it;
   * - known + gone → the user deleted it: skip (note), unless mode is "repair";
   * - unknown → adopt an equivalent one, else create it.
   * Returns its id, or null when it was deleted by the user and not re-created.
   */
  async resource(spec: ResourceSpec): Promise<string | null> {
    const known = this.entry(spec.key);
    if (known && known.id !== CREATING) {
      if (await spec.exists(known.id)) {
        // An entry from before #5: note its target while the wizard and the service still agree.
        if (spec.target !== undefined && known.target === undefined) {
          if ((await spec.find()) === known.id) await this.save({ ...known, target: spec.target });
        }
        return known.id;
      }
      if (this.mode !== 'repair') {
        // Once, also when the step is tried again.
        if (!this.notes.some((n) => n.code === 'deleted_by_user' && n.name === known.name))
          this.notes.push({ code: 'deleted_by_user', name: known.name });
        return null;
      }
      const found = await spec.find();
      const id = found ?? (await this.create(spec));
      if (!found) this.changes += 1;
      await this.record(spec, id, found !== null);
      this.notes.push({ code: 'recreated', name: spec.name });
      return id;
    }
    const found = await spec.find();
    if (found !== null && known) {
      // Our own create() landed after EasyArr stopped waiting; it has the value noted back then.
      await this.save({ ...known, id: found });
      return found;
    }
    if (found !== null) {
      await this.record(spec, found, true);
      this.notes.push({ code: 'adopted', name: spec.name });
      return found;
    }
    const id = await this.create(spec);
    this.changes += 1;
    await this.record(spec, id, false);
    return id;
  }

  /**
   * create(), noted first when follow() needs to know later that the value is EasyArr's: a create
   * that times out can still land. A refused one can't, so what turns up then is the user's.
   */
  private async create(spec: ResourceSpec): Promise<string> {
    if (spec.written === undefined) return spec.create();
    await this.record(spec, CREATING, false);
    try {
      return await spec.create();
    } catch (err) {
      if (err instanceof ServiceError && err.code === 'rejected') await this.forget([spec.key]);
      throw err;
    }
  }

  /**
   * Removes the resources under a key prefix whose wizard entry was removed, or replaced by one
   * with another target (#5). Only what EasyArr created and nobody changed since is deleted;
   * anything else stays in the service and is the user's from now on. Call it before resource():
   * a new entry may need the old one's name.
   */
  async prune(
    prefix: string,
    wanted: ReadonlyMap<string, string>,
    service: {
      fingerprint(id: string): Promise<string | null>;
      remove(id: string): Promise<void>;
      /** The target of an entry from before #5, when its id tells. */
      targetOf?(id: string): string;
    },
  ): Promise<void> {
    const ours = () => this.snapshot.ledger.filter((e) => e.key.startsWith(prefix));
    for (const entry of ours()) {
      if (!this.entry(entry.key)) continue; // went together with an earlier one (same id)
      const target = wanted.get(entry.key);
      const was = entry.target ?? (entry.adopted ? undefined : service.targetOf?.(entry.id));
      if (target !== undefined && (was ?? target) === target) continue;
      const current = await service.fingerprint(entry.id);
      if (current !== null && !entry.adopted && current === entry.fingerprint) {
        await service.remove(entry.id);
        this.changes += 1;
        this.notes.push({ code: 'removed', name: entry.name });
        // Another entry may have adopted the same resource: forget it too, so it gets its own.
        await this.forget(
          ours()
            .filter((e) => e.id === entry.id)
            .map((e) => e.key),
        );
        continue;
      }
      if (current !== null) this.notes.push({ code: 'kept', name: entry.name });
      await this.forget([entry.key]);
    }
  }

  /**
   * Applies a setting once. Afterwards it's the user's: EasyArr never re-applies it, not even
   * on repair (only connections are repaired). Returns true if it was applied now.
   */
  async once(key: string, apply: () => Promise<boolean | undefined>): Promise<boolean> {
    if (this.applied(key)) return false;
    const changed = await apply();
    if (changed !== false) this.changes += 1;
    await this.store.markApplied(key);
    this.snapshot.applied = [...this.snapshot.applied, key];
    return changed !== false;
  }

  /**
   * once() for a choice that can come back (A → B → A, D-138): runs `apply` whenever `value` is not
   * the choice applied last. `apply` gets the last one, and whether this one was applied before.
   */
  async onChange(
    prefix: string,
    value: string,
    apply: (last: string | undefined, again: boolean) => Promise<boolean>,
  ): Promise<void> {
    const values = this.appliedAfter(prefix);
    if (values.at(-1) === value) return;
    if (await apply(values.at(-1), values.includes(value))) this.changes += 1;
    const key = prefix + value;
    await this.store.markApplied(key);
    this.snapshot.applied = [...this.snapshot.applied.filter((k) => k !== key), key];
  }

  /**
   * After a loss of the ledger (D-124): marks these once() keys as applied if a resource under the
   * key prefix was in the app already, so the app was set up before. Between resource() and once().
   */
  async keepAfterLoss(resource: string, ...keys: string[]): Promise<void> {
    const setUpBefore = this.snapshot.ledger.some((e) => e.key.startsWith(resource) && e.adopted);
    if (!this.historyLost || !setUpBefore) return;
    for (const key of keys) await this.once(key, async () => false);
  }

  get historyLost(): boolean {
    return this.snapshot.historyLost === true;
  }

  /** True if once() applied this key before (in this run or an earlier one). */
  applied(key: string): boolean {
    return this.snapshot.applied.includes(key);
  }

  /** What follows `prefix` in the keys once() applied, oldest first. */
  appliedAfter(prefix: string): string[] {
    return this.snapshot.applied
      .filter((k) => k.startsWith(prefix))
      .map((k) => k.slice(prefix.length));
  }

  /** Counts a change made outside resource()/once() (e.g. a value EasyArr owns was fixed). */
  changed(n = 1): void {
    this.changes += n;
  }
}

export interface EngineOptions {
  steps: readonly WiringStep[];
  /** One readiness probe per service (resolves when it answers its API). */
  health: Partial<Record<ServiceId, () => Promise<unknown>>>;
  store: LedgerStore;
  log?: Logger;
  /** How long to wait for each service to come up (default: see READY_MS). */
  readyTimeoutMs?: number;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  /** Shared with backup & restore so they never overlap (D-098); a private one by default. */
  gate?: ActivityGate;
}

/**
 * All apps start together, so they share one long wait from the start of the run: a first start on an
 * old CPU or a USB disk takes 5 to 10 minutes (D-134). Later ones get at least the short wait.
 */
const READY_MS = { sinceStart: 10 * 60_000, atLeast: 3 * 60_000 };

function toStepError(err: unknown, service: string): StepError {
  if (err instanceof ServiceError) {
    return {
      code: err.code,
      service: err.service,
      message: err.message,
      details: err.details ?? [],
    };
  }
  return {
    code: diskProblem(err) ?? 'internal',
    service,
    message: (err as Error)?.message ?? String(err),
    details: [],
  };
}

/**
 * The wiring engine (SPEC §10): ordered steps, each waiting for the services it needs, reporting
 * progress events for the live checklist. One run at a time. A failed step doesn't stop the
 * others; steps of a service that never came up fail fast with the same reason.
 */
export class WiringEngine {
  private running = false;
  /** One run at a time, and none during a backup or restore (D-098). */
  readonly gate: ActivityGate;
  /** Everything the newest run has said so far, for a browser that comes later. A new list per run. */
  events: WiringEvent[] = [];

  constructor(private readonly opts: EngineOptions) {
    this.gate = opts.gate ?? new ActivityGate();
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** Steps that would run for this plan, in order. */
  stepsFor(plan: WiringPlan): WiringStep[] {
    return this.opts.steps.filter((s) => s.enabled(plan));
  }

  /**
   * Runs the steps. Throws `BusyError` when the wiring, a backup or a restore already runs.
   * `within`: the ticket of the activity that holds the gate, for the restore's own wiring check.
   */
  async run(
    mode: WiringMode,
    plan: WiringPlan,
    emit: (e: WiringEvent) => void = () => undefined,
    within?: GateTicket,
  ): Promise<{ ok: boolean; changes: number }> {
    const go = () => this.runSteps(mode, plan, emit);
    return within ? this.gate.within(within, go) : this.gate.run('wiring', go);
  }

  private async runSteps(
    mode: WiringMode,
    plan: WiringPlan,
    tell: (e: WiringEvent) => void,
  ): Promise<{ ok: boolean; changes: number }> {
    this.running = true;
    const events: WiringEvent[] = (this.events = []);
    const emit = (e: WiringEvent) => {
      events.push(e);
      tell(e);
    };
    const now = this.opts.now ?? (() => new Date());
    try {
      const steps = this.stepsFor(plan);
      emit({ type: 'start', mode, steps: steps.map((s) => ({ id: s.id, service: s.service })) });
      const snapshot = await this.opts.store.read();
      const longWaitEnds = performance.now() + READY_MS.sinceStart;
      const ready = new Map<ServiceId, Promise<void>>();
      const waitFor = (id: ServiceId): Promise<void> => {
        let p = ready.get(id);
        if (!p) {
          const probe = this.opts.health[id];
          p = probe
            ? waitUntilReady(probe, {
                timeoutMs:
                  this.opts.readyTimeoutMs ??
                  Math.max(READY_MS.atLeast, longWaitEnds - performance.now()),
                ...(this.opts.sleep ? { sleep: this.opts.sleep } : {}),
              }).then(() => undefined)
            : Promise.resolve();
          ready.set(id, p);
        }
        return p;
      };

      let ok = true;
      let total = 0;
      for (const step of steps) {
        const base = { type: 'step' as const, step: step.id, service: step.service };
        // One for both tries: what the first one did still counts, and its notes still matter.
        let ctx: StepContext | undefined;
        for (let again = false; ; again = true) {
          emit({ ...base, state: 'waiting' });
          let current: ServiceId = step.service;
          try {
            const needs = typeof step.needs === 'function' ? step.needs(plan) : step.needs;
            for (const need of needs) {
              current = need;
              await waitFor(need);
            }
            current = step.service;
            emit({ ...base, state: 'running' });
            ctx ??= new StepContext(
              step,
              mode,
              plan,
              this.opts.store,
              snapshot,
              now,
              this.opts.log,
            );
            await step.run(ctx);
            const { changes, notes } = ctx;
            emit({ ...base, state: 'done', changes, notes });
            this.opts.log?.info({ step: step.id, changes, notes }, 'wiring step done');
          } catch (err) {
            const { changes = 0, notes = [] } = ctx ?? {};
            const error = toStepError(err, current);
            this.opts.log?.warn({ step: step.id, error, changes }, 'wiring step failed');
            // An app that restarted in the middle: wait for it, then do the step once more.
            const gone = error.code === 'unreachable' || error.code === 'starting';
            if (ctx && gone && !again && ready.delete(error.service as ServiceId)) continue;
            ok = false;
            emit({ ...base, state: 'failed', error, changes, notes });
          }
          break;
        }
        total += ctx?.changes ?? 0;
      }
      await this.opts.store.finish({ at: now().toISOString(), mode, ok, changes: total });
      emit({ type: 'end', ok, changes: total });
      return { ok, changes: total };
    } finally {
      this.running = false;
    }
  }
}
