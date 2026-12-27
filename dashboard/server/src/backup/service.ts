import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  APP_NAME,
  BACKUP_DEFAULTS,
  backupFileNameSchema,
  NATIVE_BACKUP_SERVICES,
  parseWizardAnswers,
  type BackupFileView,
  type BackupSettings,
  type BackupSettingsView,
  type NativeBackupService,
  type RestoreEvent,
  type RestoreSource,
  type RestoreStepId,
  type RestoreSummary,
  type SystemInfo,
  type VpnConfigInput,
} from '@easyarr/shared';
import type { Logger } from 'pino';
import { diskProblem, writeFileAtomic, writeFilesAtomic } from '../fs-util.js';
import { ApiError } from '../http-errors.js';
import { registerSecrets } from '../logger.js';
import { secretValues, usedServices } from '../status/service.js';
import { BusyError, type GateTicket } from '../state/activity.js';
import type { Mutex } from '../state/mutex.js';
import {
  saveTogether,
  secretsStore,
  stateStore,
  type Secrets,
  type State,
  type VpnTestResult,
  SECRETS_SCHEMA_VERSION,
  STATE_SCHEMA_VERSION,
} from '../state/index.js';
import type { WiringEngine } from '../wiring/engine.js';
import { ServiceError } from '../wiring/http.js';
import { planFromState } from '../wiring/routes.js';
import type { RecyclarrFiles } from '../wiring/services/recyclarr.js';
import {
  AUTO_NAME,
  BACKUP_EXTENSION,
  backupFileName,
  BackupFormatError,
  MANIFEST_HEAD_BYTES,
  peekManifest,
  readBackup,
  readManifest,
  SECRETS_FILE,
  STATE_FILE,
  writeBackup,
  type BackupManifest,
} from './format.js';
import { LowDiskError } from './native.js';

/** What a native backup needs to log in to a service. */
export interface NativeContext {
  keys: Record<string, string>;
  /** Accounts to try for Jellyfin (this install's, then the backup's). */
  accounts: { username: string; password: string }[];
}

/** The services' own backups (real: ./native-ops.ts; tests: fakes). */
export interface NativeOps {
  create(id: NativeBackupService, ctx: NativeContext): Promise<Buffer>;
  restore(id: NativeBackupService, data: Buffer, ctx: NativeContext): Promise<void>;
  /** Puts this install's keys back into connections inside the restored apps (D-071). */
  fixConnections(restored: NativeBackupService[], keys: Record<string, string>): Promise<number>;
}

export interface VpnOps {
  clearSettingsFiles(): Promise<void>;
  save(input: VpnConfigInput, lastTest?: VpnTestResult | null): Promise<unknown>;
  test(): Promise<{ ok: boolean }>;
}

export interface BackupServiceOptions {
  stateDir: string;
  /** Automatic backups: EasyArr/backups in Umbrel's Files (SPEC §11). */
  backupsDir: string;
  version: string;
  lock: Mutex;
  native: NativeOps;
  vpn: VpnOps;
  /** Its `gate` is the one gate for wiring, backup and restore (D-098). */
  wiring: Pick<WiringEngine, 'run' | 'gate'>;
  recyclarr: Pick<RecyclarrFiles, 'requireSync'>;
  collectSystemInfo: () => Promise<SystemInfo>;
  log?: Logger;
  now?: () => Date;
  /** Tests use cheap scrypt parameters. */
  scryptParams?: { N: number; r: number; p: number };
  setTimer?: (fn: () => void, ms: number) => { cancel: () => void };
}

const nativeFile = (id: string) => `native/${id}.zip`;
const backupId = (data: Buffer) => createHash('sha256').update(data).digest('hex');

/** "jellyfin.languages:de" → "jellyfin", "sonarr.hardlinks" → "sonarr". */
const appliedService = (key: string) => key.split(/[.:]/)[0] ?? key;

function localParts(date: Date, timeZone: string) {
  let tz = timeZone;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
  } catch {
    tz = 'UTC';
  }
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((x) => [x.type, x.value]),
  );
  return {
    tz,
    day: `${p['year']}-${p['month']}-${p['day']}`,
    hour: Number(p['hour']),
    minute: Number(p['minute']),
  };
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const errorView = (err: unknown) => ({
  message: errorText(err),
  details: err instanceof ServiceError ? (err.details ?? []) : [],
});

/**
 * Backup & restore (SPEC §11, D-015, D-069 – D-071).
 * - Create: EasyArr's state + secrets (state replay, always works) + the services' own backups.
 * - Automatic: once a day at the chosen local time, keep the newest N and always the newest complete
 *   one (D-159), in EasyArr/backups.
 * - Restore: state → native backups → VPN → connection keys → wiring check, streamed as events.
 */
export class BackupService {
  private timer: { cancel: () => void } | undefined;
  /**
   * The last automatic backup when state.json could not take the note (disk full or read-only).
   * Without it, the whole backup started again every minute (D-132).
   */
  private unsavedAuto: NonNullable<State['backups']>['lastAuto'] = null;

  constructor(private readonly opts: BackupServiceOptions) {}

  private now(): Date {
    return (this.opts.now ?? (() => new Date()))();
  }

  private uploadPath(): string {
    return path.join(this.opts.stateDir, 'restore', `upload${BACKUP_EXTENSION}`);
  }

  // --- settings + files -------------------------------------------------------------------------

  private settingsFrom(
    state: State,
  ): BackupSettings & { lastAuto: NonNullable<State['backups']>['lastAuto'] } {
    const s = state.backups ?? { ...BACKUP_DEFAULTS, timeZone: 'UTC', lastAuto: null };
    return this.unsavedAuto ? { ...s, lastAuto: this.unsavedAuto } : s;
  }

  async view(): Promise<BackupSettingsView> {
    const { value: state } = await stateStore(this.opts.stateDir).load();
    const s = this.settingsFrom(state);
    const files = await this.files();
    return {
      enabled: s.enabled,
      hour: s.hour,
      minute: s.minute,
      keep: s.keep,
      timeZone: s.timeZone,
      lastAuto: s.lastAuto
        ? { at: s.lastAuto.at, ok: s.lastAuto.ok, error: s.lastAuto.error }
        : null,
      newestAuto: await this.newestAuto(files),
      files,
    };
  }

  private async newestAuto(files: BackupFileView[]): Promise<BackupSettingsView['newestAuto']> {
    for (const f of files) {
      const manifest = await this.peek(f.name).catch(() => null);
      if (manifest?.kind === 'automatic') {
        return { createdAt: manifest.createdAt, skipped: manifest.skipped };
      }
    }
    return null;
  }

  private async peek(name: string): Promise<BackupManifest | null> {
    const handle = await fs.open(this.filePath(name), 'r');
    try {
      const head = Buffer.alloc(MANIFEST_HEAD_BYTES);
      const { bytesRead } = await handle.read(head, 0, head.length, 0);
      return peekManifest(head.subarray(0, bytesRead));
    } finally {
      await handle.close();
    }
  }

  async saveSettings(input: BackupSettings): Promise<BackupSettingsView> {
    await this.opts.lock.run(async () => {
      const store = stateStore(this.opts.stateDir);
      const { value: state } = await store.load();
      const { lastAuto } = this.settingsFrom(state);
      await store.save({ ...state, backups: { ...input, lastAuto } });
      this.unsavedAuto = null;
    });
    await this.prune();
    return this.view();
  }

  async files(): Promise<BackupFileView[]> {
    let names: string[];
    try {
      names = await fs.readdir(this.opts.backupsDir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
    const out: BackupFileView[] = [];
    for (const name of names) {
      if (!backupFileNameSchema.safeParse(name).success) continue;
      const st = await fs.stat(path.join(this.opts.backupsDir, name)).catch(() => null);
      if (st?.isFile()) out.push({ name, size: st.size, createdAt: st.mtime.toISOString() });
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  private filePath(name: string): string {
    if (!backupFileNameSchema.safeParse(name).success) throw new ApiError(400, 'invalid_name');
    return path.join(this.opts.backupsDir, name);
  }

  async readFile(name: string): Promise<Buffer> {
    try {
      return await fs.readFile(this.filePath(name));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new ApiError(404, 'not_found');
      throw err;
    }
  }

  async deleteFile(name: string): Promise<void> {
    try {
      await fs.unlink(this.filePath(name));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new ApiError(404, 'not_found');
      throw err;
    }
  }

  /**
   * Keeps the newest `keep` automatic backups of this install. Files the user put there by other
   * names stay, and so do automatic backups older than this install: after an uninstall the
   * backups folder in Home survives, and those files are the only copy of the old setup (D-089).
   * The newest complete one (nothing skipped) stays too, on top of `keep` if it is older (D-159).
   * `made`: just written, so it stays, even when a wrong clock dated an older file later.
   */
  private async prune(made?: string): Promise<void> {
    const { value: state } = await stateStore(this.opts.stateDir).load();
    const keep = this.settingsFrom(state).keep;
    const auto = (await this.files()).filter(
      (f) => AUTO_NAME.test(f.name) && f.createdAt >= state.createdAt && f.name !== made,
    );
    const names = [...(made ? [made] : []), ...auto.map((f) => f.name)];
    let completeKept = false;
    let count = 0;
    for (const name of names) {
      // Downloads use the same names. A copy in Files must neither displace nor be
      // deleted as an automatic backup. Copying can also change an old file's mtime.
      const manifest = await this.peek(name).catch(() => undefined);
      if (manifest === undefined || manifest?.kind === 'manual') continue;
      if (name !== made && manifest && manifest.createdAt < state.createdAt) continue;
      count++;
      if (!completeKept && manifest?.skipped.length === 0) {
        completeKept = true;
        continue;
      }
      if (count > keep) await fs.unlink(this.filePath(name)).catch(() => undefined);
    }
  }

  // --- create -----------------------------------------------------------------------------------

  /** Throws 409 "<activity>_running" while the wiring, a backup or a restore runs (D-098). */
  private refuseWhileBusy(): void {
    const busy = this.opts.wiring.gate.current;
    if (busy) throw new ApiError(409, `${busy}_running`);
  }

  private async exclusive<T>(
    kind: 'backup' | 'restore',
    fn: (ticket: GateTicket) => Promise<T>,
  ): Promise<T> {
    this.refuseWhileBusy();
    try {
      return await this.opts.wiring.gate.run(kind, fn);
    } catch (err) {
      if (err instanceof BusyError) throw new ApiError(409, err.code);
      throw err;
    }
  }

  /** Builds a backup file. Native backups that fail are listed as skipped, never fatal. */
  async create(
    kind: BackupManifest['kind'],
    password?: string,
  ): Promise<{ name: string; data: Buffer; manifest: BackupManifest }> {
    return this.exclusive('backup', async () => {
      // Load first: creates/migrates the files, so the raw copies below are current.
      const { value: state } = await stateStore(this.opts.stateDir).load();
      const { value: secrets } = await secretsStore(this.opts.stateDir).load();
      const stateRaw = await fs.readFile(stateStore(this.opts.stateDir).file);
      const secretsRaw = await fs.readFile(secretsStore(this.opts.stateDir).file);
      const used = usedServices(state);
      const files: { name: string; data: Buffer }[] = [
        { name: STATE_FILE, data: stateRaw },
        { name: SECRETS_FILE, data: secretsRaw },
      ];
      const parts = ['easyarr'];
      const skipped: BackupManifest['skipped'] = [];
      const ctx: NativeContext = {
        keys: secrets.apiKeys,
        accounts:
          state.account && secrets.account
            ? [{ username: state.account.username, password: secrets.account.password }]
            : [],
      };
      // Until the wiring has run once the services hold nothing worth keeping. (Not "setup
      // finished": a changed answer re-opens Finish (D-053), and a nightly backup taken then must
      // still contain the services' own backups.)
      const wired = state.wiring.lastRun !== null;
      for (const id of NATIVE_BACKUP_SERVICES) {
        if (!wired || !used.has(id)) continue;
        try {
          files.push({ name: nativeFile(id), data: await this.opts.native.create(id, ctx) });
          parts.push(id);
        } catch (err) {
          this.opts.log?.warn({ service: id, err: errorText(err) }, 'native backup failed');
          skipped.push({
            part: id,
            reason: err instanceof LowDiskError ? 'low_disk' : errorText(err).slice(0, 300),
          });
        }
      }
      const createdAt = this.now();
      const data = await writeBackup({
        createdAt,
        app: { name: APP_NAME, version: this.opts.version },
        kind,
        parts,
        skipped,
        files,
        password,
        ...(this.opts.scryptParams ? { scryptParams: this.opts.scryptParams } : {}),
      });
      const tz = this.settingsFrom(state).timeZone;
      const manifest = readManifest(data);
      this.opts.log?.info(
        { kind, parts, skipped: skipped.map((s) => s.part), size: data.length },
        'backup created',
      );
      return { name: backupFileName(createdAt, tz), data, manifest };
    });
  }

  /** The automatic backup: written to EasyArr/backups, then old ones pruned. */
  async runAutomatic(): Promise<void> {
    const at = this.now();
    const { value: state } = await stateStore(this.opts.stateDir).load();
    const s = this.settingsFrom(state);
    const { day } = localParts(at, s.timeZone);
    let result: { ok: boolean; error: string | null };
    try {
      const { name, data } = await this.create('automatic');
      const publish = (file: string) =>
        writeFilesAtomic([{ file: this.filePath(file), data, createOnly: true }]);
      let made = name;
      try {
        await publish(made);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        // A download or an older install may already have used this minute.
        made = name.replace(/\.easyarr$/, `-auto-${randomBytes(4).toString('hex')}.easyarr`);
        await publish(made);
      }
      await this.prune(made);
      result = { ok: true, error: null };
    } catch (err) {
      // Another job took the gate since due(): no failure, the timer tries again in a minute.
      if (err instanceof ApiError && err.status === 409) return;
      this.opts.log?.error({ err: errorText(err) }, 'automatic backup failed');
      result = { ok: false, error: diskProblem(err) ?? errorText(err).slice(0, 300) };
    }
    this.unsavedAuto = { at: at.toISOString(), day, ...result };
    await this.opts.lock.run(async () => {
      const store = stateStore(this.opts.stateDir);
      const { value: st } = await store.load();
      const cur = this.settingsFrom(st);
      await store.save({
        ...st,
        backups: {
          enabled: cur.enabled,
          hour: cur.hour,
          minute: cur.minute,
          keep: cur.keep,
          timeZone: cur.timeZone,
          lastAuto: cur.lastAuto,
        },
      });
      this.unsavedAuto = null;
    });
  }

  /**
   * Is an automatic backup due? Once a day, at or after the chosen time (catches missed runs). At any
   * time after two days without one: the device may be off every day at the chosen time (D-150).
   * Never on the day of the install: right after Finish the apps are still busy (Jellyfin answered
   * its backup request with 500 in the owner test) and there is nothing worth keeping yet (D-089).
   */
  async due(): Promise<boolean> {
    if (this.opts.wiring.gate.current !== null) return false;
    const { value: state } = await stateStore(this.opts.stateDir).load();
    // Nothing to keep before the apps were set up for the first time.
    if (state.wiring.lastRun === null) return false;
    const s = this.settingsFrom(state);
    if (!s.enabled) return false;
    const now = localParts(this.now(), s.timeZone);
    // From the time, not the stored `day`: that one is in the zone saved back then.
    if (s.lastAuto && localParts(new Date(s.lastAuto.at), s.timeZone).day === now.day) return false;
    if (!s.lastAuto && localParts(new Date(state.createdAt), s.timeZone).day === now.day) {
      return false;
    }
    const last = Date.parse(s.lastAuto?.at ?? state.createdAt);
    if (this.now().getTime() - last > 2 * 86_400_000) return true;
    return now.hour * 60 + now.minute >= s.hour * 60 + s.minute;
  }

  start(): void {
    const setTimer =
      this.opts.setTimer ??
      ((fn: () => void, ms: number) => {
        const t = setInterval(fn, ms);
        t.unref();
        return { cancel: () => clearInterval(t) };
      });
    this.timer = setTimer(() => {
      void (async () => {
        try {
          // On a read-only disk this fails; the backup must still be tried, so that its error is shown (D-132).
          await this.dropOldUpload().catch((err: unknown) =>
            this.opts.log?.warn({ err: errorText(err) }, 'could not remove an old upload'),
          );
          if (await this.due()) await this.runAutomatic();
        } catch (err) {
          this.opts.log?.warn({ err: errorText(err) }, 'backup schedule check failed');
        }
      })();
    }, 60_000);
  }

  stop(): void {
    this.timer?.cancel();
  }

  // --- restore ----------------------------------------------------------------------------------

  /** Stores an uploaded file for the restore screen (one at a time) and returns its manifest. */
  async saveUpload(data: Buffer): Promise<RestoreSummary> {
    // Do not overwrite the staged upload while a restore (or backup/wiring) is running.
    this.refuseWhileBusy();
    const manifest = this.manifestOf(data);
    const file = this.uploadPath();
    // Not `recursive`: on a read-only disk Node then reports ENOENT instead of EROFS.
    await fs.mkdir(path.dirname(file), { mode: 0o700 }).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'EEXIST') throw err;
    });
    await writeFileAtomic(file, data);
    // Nothing to unlock without a password: show what's inside right away.
    const state = manifest.encrypted ? null : (await this.open(data)).state;
    return this.summaryFrom(data, manifest, state);
  }

  /** An upload that nobody restored for a day: it is big, and it can hold passwords. */
  private async dropOldUpload(): Promise<void> {
    const upload = await fs.stat(this.uploadPath()).catch(() => null);
    if (upload && this.now().getTime() - upload.mtimeMs > 24 * 3600_000) {
      await fs.rm(this.uploadPath(), { force: true });
    }
  }

  private manifestOf(data: Buffer): BackupManifest {
    try {
      return readManifest(data);
    } catch (err) {
      if (err instanceof BackupFormatError) throw new ApiError(400, err.code);
      throw err;
    }
  }

  private async sourceData(source: RestoreSource): Promise<Buffer> {
    if (source.kind === 'file') return this.readFile(source.name);
    try {
      return await fs.readFile(this.uploadPath());
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new ApiError(404, 'no_upload');
      throw err;
    }
  }

  /** Opens + validates a backup, including the state/secrets inside (migrated to this version). */
  private async open(data: Buffer, password?: string) {
    let opened;
    try {
      opened = await readBackup(data, { password });
    } catch (err) {
      if (err instanceof BackupFormatError) throw new ApiError(400, err.code);
      throw err;
    }
    const stateRaw = opened.files.get(STATE_FILE);
    const secretsRaw = opened.files.get(SECRETS_FILE);
    if (!stateRaw || !secretsRaw) throw new ApiError(400, 'corrupted');
    // Same loader as at start-up: migrations for older EasyArr versions, refusal of newer ones.
    for (const [raw, current] of [
      [stateRaw, STATE_SCHEMA_VERSION],
      [secretsRaw, SECRETS_SCHEMA_VERSION],
    ] as const) {
      let v: unknown;
      try {
        v = (JSON.parse(raw.toString('utf8')) as { schemaVersion?: unknown }).schemaVersion;
      } catch {
        throw new ApiError(400, 'corrupted');
      }
      if (typeof v === 'number' && v > current) throw new ApiError(400, 'newer_format');
    }
    try {
      const { stateDir } = this.opts;
      const state = stateStore(stateDir).parse(stateRaw.toString('utf8')).value;
      const secrets = secretsStore(stateDir).parse(secretsRaw.toString('utf8')).value;
      return { manifest: opened.manifest, files: opened.files, state, secrets };
    } catch {
      throw new ApiError(400, 'corrupted');
    }
  }

  private summaryFrom(data: Buffer, manifest: BackupManifest, state: State | null): RestoreSummary {
    const answers = state ? parseWizardAnswers(state.wizard.answers) : null;
    const libs = answers?.library?.libraries ?? { movies: true, tv: true, music: true };
    return {
      backupId: backupId(data),
      createdAt: manifest.createdAt,
      appVersion: manifest.app.version,
      kind: manifest.kind,
      encrypted: manifest.encrypted,
      unlocked: state !== null,
      native: manifest.parts.filter((p) => p !== 'easyarr'),
      skipped: manifest.skipped,
      setup: state
        ? {
            account: state.account?.username ?? null,
            downloadMethod: answers?.download?.method ?? null,
            vpnProvider:
              state.vpn?.provider ?? (answers?.vpn?.mode === 'skipped' ? 'skipped' : null),
            libraries: (Object.keys(libs) as (keyof typeof libs)[]).filter((k) => libs[k]),
            finished: state.wizard.completedSteps.includes('finish'),
          }
        : null,
    };
  }

  /** What's inside (after the password, if any). Wrong password → 400 wrong_password. */
  async inspect(source: RestoreSource, password?: string): Promise<RestoreSummary> {
    const data = await this.sourceData(source);
    const manifest = this.manifestOf(data);
    if (manifest.encrypted && !password) return this.summaryFrom(data, manifest, null);
    const { state } = await this.open(data, password);
    return this.summaryFrom(data, manifest, state);
  }

  /** The restore itself (SPEC §11): see the class comment for the order. */
  async prepareRestore(
    source: RestoreSource,
    password: string | undefined,
    confirmedId?: string,
  ): Promise<(emit: (e: RestoreEvent) => void) => Promise<{ ok: boolean }>> {
    // Another tab can replace the upload, and Files can replace a named backup.
    // Compare and open the same bytes before starting the stream or changing anything.
    const data = await this.sourceData(source);
    if (confirmedId !== undefined && confirmedId !== backupId(data))
      throw new ApiError(409, 'backup_changed');
    const backup = await this.open(data, password);
    this.refuseWhileBusy();
    return (emit) => this.exclusive('restore', (ticket) => this.runRestore(backup, emit, ticket));
  }

  private async runRestore(
    backup: Awaited<ReturnType<BackupService['open']>>,
    emit: (e: RestoreEvent) => void,
    ticket: GateTicket,
  ): Promise<{ ok: boolean }> {
    const log = this.opts.log;
    const native = NATIVE_BACKUP_SERVICES.filter(
      (id) => backup.manifest.parts.includes(id) && backup.files.has(nativeFile(id)),
    );
    const steps: RestoreStepId[] = ['easyarr', ...native, 'vpn', 'connections', 'wiring'];
    emit({ type: 'start', steps });
    let ok = true;
    const step = (s: RestoreStepId, state: 'running' | 'done' | 'skipped') =>
      emit({ type: 'step', step: s, state });
    const fail = (s: RestoreStepId, err: unknown, fallback?: 'fallback') => {
      const note = diskProblem(err) ?? fallback;
      ok = false;
      log?.warn({ step: s, err: errorText(err) }, 'restore step failed');
      emit({
        type: 'step',
        step: s,
        state: 'failed',
        error: errorView(err),
        ...(note ? { note } : {}),
      });
    };

    // 1. EasyArr's own state. This install's API keys stay (D-071): its other services already
    //    use them; restored native backups are re-keyed to match. Everything else comes back.
    step('easyarr', 'running');
    const stateFile = stateStore(this.opts.stateDir);
    const secretsFile = secretsStore(this.opts.stateDir);
    const current = (await secretsFile.load()).value;
    const currentState = (await stateFile.load()).value;
    const restoredNative = new Set<NativeBackupService>(native);
    // The restore doesn't touch the other apps (never in a backup, D-070, or missing in this one): what
    // EasyArr did in them here stays true. Without it the wiring takes them for new and writes its
    // defaults over the user's changes (D-130, D-133).
    const untouched = (service: string) => !native.includes(service as NativeBackupService);
    // Gluetun's key never changes, so it tells whose backup this is (D-120).
    const { gluetun } = current.apiKeys;
    const own = gluetun !== undefined && backup.secrets.apiKeys['gluetun'] === gluetun;
    const here = currentState.wiring;
    const prune = (st: State): State => ({
      ...st,
      wiring: {
        // Restored services keep the backup's resource ids; one that fell back is wired as new.
        ledger: [
          ...st.wiring.ledger
            .filter((e) => restoredNative.has(e.service as NativeBackupService))
            .map((e) => {
              // Holds the indexer's key sealed with the other install's Gluetun key: every one would
              // look changed. Without the note the next run only notes today's answers (D-139).
              if (own || !e.key.startsWith('prowlarr.indexer.')) return e;
              return { ...e, written: undefined };
            }),
          ...here.ledger.filter((e) => untouched(e.service)),
        ],
        applied: [
          // First, so that a library which only the backup has counts as added later (D-140).
          ...here.applied.filter((k) => untouched(appliedService(k))),
          ...st.wiring.applied.filter((k) =>
            restoredNative.has(appliedService(k) as NativeBackupService),
          ),
        ],
        ...(here.historyLost ? { historyLost: true } : {}),
        lastRun: null,
      },
    });
    // A backup of this install can hold a key that was lost here. Cleanuparr's password is random and
    // never changes, so the older one is right: v0.1.0 made up a new one after a loss, which Cleanuparr refuses (D-132).
    const kept = own ? backup.secrets.apiKeys : {};
    const password = kept['cleanuparr-password'] ?? current.apiKeys['cleanuparr-password'];
    const secrets: Secrets = {
      ...backup.secrets,
      apiKeys: {
        ...kept,
        ...current.apiKeys,
        ...(password && { 'cleanuparr-password': password }),
      },
    };
    try {
      registerSecrets(secretValues(secrets));
      // The install time and the automatic-backup schedule belong to this device, not the file (the
      // install time decides which automatic backups rotation may delete, D-089). A device without
      // a schedule takes the file's, but never its `lastAuto`: that is another day's backup, so
      // due() started one minutes after the restore (#16). The restore day counts as done instead.
      const schedule = this.settingsFrom(currentState.backups ? currentState : backup.state);
      const at = this.now();
      const lastAuto = currentState.backups?.lastAuto ?? {
        at: at.toISOString(),
        day: localParts(at, schedule.timeZone).day,
        ok: true,
        error: null,
      };
      await this.opts.lock.run(async () => {
        await saveTogether(
          secretsFile.change(secrets),
          stateFile.change(
            prune({
              ...backup.state,
              createdAt: currentState.createdAt,
              backups: { ...schedule, lastAuto },
              // Seerr isn't in the backup: its requests, and so their retries, are this device's.
              requestRetries: currentState.requestRetries ?? [],
              stuckDismissed: currentState.stuckDismissed ?? {},
            }),
          ),
        );
        // The wrapper follows its own files, not state.json. Retire the old connection
        // before restoring any apps, still under the lock that serialises VPN saves.
        if (!backup.state.vpn) {
          try {
            await this.opts.vpn.clearSettingsFiles();
          } catch {
            throw new ApiError(409, 'restore_stopped');
          }
        }
      });
      step('easyarr', 'done');
    } catch (err) {
      // Stop before restoring any apps.
      emit({ type: 'step', step: 'easyarr', state: 'failed' });
      throw err;
    }

    // 2. The services' own backups. A failure falls back to state replay for that service.
    const accounts = [
      ...(currentState.account && current.account
        ? [{ username: currentState.account.username, password: current.account.password }]
        : []),
      ...(backup.state.account && backup.secrets.account
        ? [{ username: backup.state.account.username, password: backup.secrets.account.password }]
        : []),
    ];
    let stopped = false;
    for (const id of native) {
      if (stopped) {
        restoredNative.delete(id);
        continue;
      }
      step(id, 'running');
      try {
        // Another version set up these quality profiles, and only a sync updates them (D-153).
        if (
          (id === 'sonarr' || id === 'radarr') &&
          backup.manifest.app.version !== this.opts.version
        ) {
          await this.opts.recyclarr.requireSync();
        }
        await this.opts.native.restore(id, backup.files.get(nativeFile(id)) as Buffer, {
          keys: current.apiKeys,
          accounts,
        });
        step(id, 'done');
      } catch (err) {
        restoredNative.delete(id);
        fail(id, err, 'fallback');
        // Nothing after this can be saved either: stop and say why (D-132).
        stopped = diskProblem(err) !== null;
      }
    }
    if (restoredNative.size !== native.length) {
      // Forget the ledger of services that fell back, so the wiring sets them up again.
      try {
        await this.opts.lock.run(async () => {
          const { value: st } = await stateFile.load();
          await stateFile.save(prune(st));
        });
      } catch (err) {
        // The wiring would now leave out what those services lost ("deleted by you").
        log?.error({ err: errorText(err) }, 'restore stopped half way');
        stopped = true;
      }
    }
    if (stopped) throw new ApiError(409, 'restore_stopped');

    // 3. VPN: write the settings for the VPN container again and test the connection. Before the
    //    connections: on a fresh install the kill switch blocks the internet until the VPN is up,
    //    and the forced indexer sync makes Sonarr/Radarr/Lidarr test every indexer online (each
    //    test hung ~100 s, the step timed out; owner test 2026-12-08).
    const restored = (await stateFile.load()).value;
    const restoredSecrets = (await secretsFile.load()).value;
    if (restored.vpn) {
      step('vpn', 'running');
      try {
        const lastTest = restored.vpn.lastTest;
        const settings = {
          provider: restored.vpn.provider,
          protocol: restored.vpn.protocol,
          locations: restored.vpn.locations,
          portForwarding: restored.vpn.portForwarding,
          forwardedPort: restored.vpn.forwardedPort,
          freePlan: restored.vpn.freePlan,
          fields: { ...restored.vpn.fields, ...(restoredSecrets.vpn?.fields ?? {}) },
        };
        // A VPN that showed the home address must not download before a test passes (D-156).
        await this.opts.vpn.save(settings, lastTest?.homeIpHidden === false ? lastTest : null);
        const test = await this.opts.vpn.test();
        if (test.ok) step('vpn', 'done');
        else {
          ok = false;
          emit({ type: 'step', step: 'vpn', state: 'failed', note: 'vpn_failed' });
        }
      } catch (err) {
        fail('vpn', err);
        if (diskProblem(err)) throw new ApiError(409, 'restore_stopped');
      }
    } else {
      emit({ type: 'step', step: 'vpn', state: 'skipped', note: 'vpn_skipped' });
    }

    // 4. Connections inside restored apps → this install's keys.
    step('connections', 'running');
    try {
      await this.opts.native.fixConnections([...restoredNative], current.apiKeys);
      step('connections', 'done');
    } catch (err) {
      fail('connections', err);
    }

    // 5. Wiring check: connects the services set up fresh, confirms the restored ones.
    if (restored.account && restored.wizard.completedSteps.includes('finish')) {
      step('wiring', 'running');
      try {
        const plan = planFromState(restored, await this.opts.collectSystemInfo());
        // Inside the restore's hold on the gate: nothing else can start meanwhile (D-098).
        const result = await this.opts.wiring.run('run', plan, undefined, ticket);
        if (result.ok) step('wiring', 'done');
        else {
          ok = false;
          emit({ type: 'step', step: 'wiring', state: 'failed', note: 'wiring_problems' });
        }
      } catch (err) {
        fail('wiring', err);
      }
    } else {
      // An unfinished setup: the wizard continues where the backup left off.
      step('wiring', 'skipped');
    }

    await fs.unlink(this.uploadPath()).catch(() => undefined);
    log?.info({ ok, native: [...restoredNative] }, 'restore finished');
    emit({ type: 'end', ok });
    return { ok };
  }
}
