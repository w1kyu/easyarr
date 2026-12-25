import {
  passwordChangeSchema,
  serviceUrl,
  type PasswordChangeResult,
  type ServiceId,
} from '@easyarr/shared';
import type { FastifyInstance } from 'fastify';
import type { Logger } from 'pino';
import { ApiError, useApiErrorHandler } from '../http-errors.js';
import { registerSecrets } from '../logger.js';
import { BusyError, type ActivityGate } from '../state/activity.js';
import { secretsStore, stateStore } from '../state/index.js';
import type { Mutex } from '../state/mutex.js';
import { ServiceError } from '../wiring/http.js';
import { JellyfinClient } from '../wiring/services/jellyfin.js';
import { requireOwnJellyfin, SeerrClient } from '../wiring/services/seerr.js';
import { hashPassword } from './password.js';

/** Wrong current passwords before the form pauses, and for how long. */
const MAX_WRONG = 5;
const WRONG_WINDOW_MS = 15 * 60_000;

export interface AccountPasswordOptions {
  stateDir: string;
  lock: Mutex;
  gate: ActivityGate;
  serviceUrls?: Partial<Record<ServiceId, string>>;
  fetch?: typeof fetch;
  log?: Logger;
  now?: () => number;
}

/** Signs in to Jellyfin: the user's id, or null when Jellyfin refuses the password. */
async function signIn(jellyfin: JellyfinClient, username: string, password: string) {
  try {
    return (await jellyfin.login(username, password)).userId;
  } catch (err) {
    if (err instanceof ServiceError && err.code === 'auth') return null;
    throw err;
  }
}

/** Ends a password change in EasyArr's own files: `password` is the one that counts now. */
async function settle(stateDir: string, lock: Mutex, password: string): Promise<void> {
  const passwordHash = await hashPassword(password);
  await lock.run(async () => {
    const state = stateStore(stateDir);
    const secrets = secretsStore(stateDir);
    const { value: st } = await state.load();
    const { value: s } = await secrets.load();
    if (!st.account || !s.account) return;
    // One of the two leaves secrets.json below, but older log lines may still show it.
    registerSecrets([s.account.password, s.account.pending ?? '']);
    const updatedAt = new Date().toISOString();
    await state.save({ ...st, account: { ...st.account, passwordHash, updatedAt } });
    // Last: `pending` may only go once everything else is on disk.
    await secrets.save({ ...s, account: { password } });
  });
}

/**
 * A change that stopped half way (crash, power cut, no answer) leaves both passwords in
 * secrets.json; only Jellyfin knows which one counts. Called before the wiring signs in with the
 * account.
 */
export async function settlePendingPassword(
  stateDir: string,
  lock: Mutex,
  jellyfin: JellyfinClient,
): Promise<void> {
  const { value: st } = await stateStore(stateDir).load();
  const { value: s } = await secretsStore(stateDir).load();
  if (!st.account || s.account?.pending === undefined) return;
  const taken = (await signIn(jellyfin, st.account.username, s.account.pending)) !== null;
  await settle(stateDir, lock, taken ? s.account.pending : s.account.password);
}

/**
 * Settings → Account: a new password for the owner's account (#1, D-112). Jellyfin holds the
 * account; Seerr asks Jellyfin at every sign-in; EasyArr keeps the password for the wiring. No
 * other app has it.
 */
export class AccountPassword {
  private wrong: number[] = [];

  constructor(private readonly opts: AccountPasswordOptions) {}

  async change(body: unknown): Promise<PasswordChangeResult> {
    try {
      return await this.opts.gate.run('password', () => this.run(body));
    } catch (err) {
      if (err instanceof BusyError) throw new ApiError(409, err.code);
      throw err;
    }
  }

  private async run(body: unknown): Promise<PasswordChangeResult> {
    const { stateDir, lock, log } = this.opts;
    const now = this.opts.now ?? Date.now;
    const url = (id: ServiceId) => this.opts.serviceUrls?.[id] ?? serviceUrl(id);
    const { value: state } = await stateStore(stateDir).load();
    const { value: secrets } = await secretsStore(stateDir).load();
    const apiKey = secrets.apiKeys['jellyfin'];
    // Before the first wiring run Jellyfin has no account yet: the wizard's account step does it.
    if (!state.account || !secrets.account || !apiKey) throw new ApiError(409, 'wizard_incomplete');
    const { username } = state.account;
    const { password: stored, pending } = secrets.account;

    const parsed = passwordChangeSchema(username).safeParse(body);
    if (!parsed.success) {
      throw new ApiError(
        400,
        'invalid',
        parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    const { current, password } = parsed.data;
    // Not `current` yet: until Jellyfin accepts it, it can be any word, and that would be masked too.
    registerSecrets([stored, pending ?? '', password]);

    this.wrong = this.wrong.filter((t) => now() - t < WRONG_WINDOW_MS);
    if (this.wrong.length >= MAX_WRONG) throw new ApiError(429, 'too_many_tries');

    const jellyfin = new JellyfinClient(url('jellyfin'), this.opts.fetch);
    // Jellyfin decides, not EasyArr's copy: the user may have changed the password there by hand.
    const ask = async (pw: string) => {
      try {
        return await signIn(jellyfin, username, pw);
      } catch (err) {
        log?.warn({ code: errorCode(err) }, 'password change: Jellyfin did not answer');
        throw new ApiError(502, 'jellyfin_down');
      }
    };
    // The same form sent again after a half-way stop: Jellyfin already has the new password.
    const again = password === pending || password === stored;
    if (!(again && (await ask(password)) !== null)) {
      const userId = await ask(current);
      if (userId === null) {
        this.wrong.push(now());
        throw new ApiError(403, 'wrong_password', [
          { path: 'current', message: 'settings.account.wrongCurrent' },
        ]);
      }
      // On disk before Jellyfin gets it: whatever happens next, EasyArr knows both passwords. Not
      // `stored`: Jellyfin just said that `current` is the one that counts.
      await lock.run(async () => {
        const store = secretsStore(stateDir);
        const { value: s } = await store.load();
        await store.save({ ...s, account: { password: current, pending: password } });
      });
      try {
        await jellyfin.setPassword(apiKey, userId, password);
      } catch (err) {
        log?.warn({ code: errorCode(err) }, 'password change: Jellyfin did not confirm');
        // A 4xx is a clear no. Anything else (timeout, 5xx) may have worked: `pending` stays.
        const refused = err instanceof ServiceError && (err.status ?? 500) < 500;
        if (refused) await settle(stateDir, lock, current);
        return {
          jellyfin: refused ? 'failed' : 'unknown',
          easyarr: 'skipped',
          jellyseerr: 'skipped',
        };
      }
    }
    this.wrong = [];

    const result: PasswordChangeResult = { jellyfin: 'done', easyarr: 'done', jellyseerr: 'done' };
    try {
      await settle(stateDir, lock, password);
    } catch (err) {
      log?.error({ code: (err as NodeJS.ErrnoException).code }, 'password change: not saved');
      result.easyarr = 'failed';
    }
    // Seerr stores no password, only the Jellyfin token of the last sign-in, which the change ended.
    const seerr = new SeerrClient(url('jellyseerr'), this.opts.fetch);
    try {
      await requireOwnJellyfin(seerr, jellyfin, secrets.apiKeys);
      await seerr.loginWithJellyfin(username, password, null);
    } catch (err) {
      log?.warn({ code: errorCode(err) }, 'password change: Seerr sign-in failed');
      // Not (surely) EasyArr's Jellyfin: no test, because the password must not go there (D-155).
      const notOurs =
        err instanceof ServiceError &&
        err.details?.some((d) => /^jellyseerr_(other_server|quick_connect_off)$/.test(d));
      result.jellyseerr = notOurs ? 'skipped' : 'failed';
    }
    log?.info(result, 'account password changed');
    return result;
  }
}

/** Only the code goes to the log: messages come from other programs. */
const errorCode = (err: unknown) => (err instanceof ServiceError ? err.code : 'unknown');

export async function accountRoutes(app: FastifyInstance, opts: AccountPasswordOptions) {
  useApiErrorHandler(app);
  const account = new AccountPassword(opts);
  app.post('/api/account/password', async (request) => account.change(request.body));
}
