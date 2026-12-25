import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { ActivityGate } from '../state/activity.js';
import { defaultSecrets, defaultState, secretsStore, stateStore } from '../state/index.js';
import { Mutex } from '../state/mutex.js';
import { currentKnown } from '../support/known.js';
import { JellyfinClient } from '../wiring/services/jellyfin.js';
import { World } from '../wiring/testing/fake-world.js';
import { AccountPassword, settlePendingPassword } from './change-password.js';
import { hashPassword, verifyPassword } from './password.js';

const OLD = 'old-river-lamp-3';
const NEW = 'new-purple-train-8';
const CHANGE = 'POST jellyfin/Users/Password';

let dir: string;
let world: World;
let gate: ActivityGate;
let log: string[];
let clock: number;
/** Hosts that don't answer. */
let down: string[];

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'easyarr-password-'));
  gate = new ActivityGate();
  log = [];
  clock = 0;
  down = [];
  world = new World();
  Object.assign(world.jf, {
    wizardDone: true,
    user: { name: 'owner', pw: OLD },
    keys: [
      { AppName: 'EasyArr', AccessToken: 'jf-key-1' },
      { AppName: 'Seerr', AccessToken: 'jf-key-2' },
    ],
    sessions: ['tv', 'phone'],
  });
  Object.assign(world.seerr, { type: 2, initialized: true });
  world.seerr.jellyfin = { ip: 'w1kyu-easyarr_jellyfin_1', port: 8096, apiKey: 'jf-key-2' };
  await stateStore(dir).save({
    ...defaultState(),
    account: { username: 'owner', passwordHash: await hashPassword(OLD), updatedAt: 'x' },
  });
  await secretsStore(dir).save({
    ...defaultSecrets(),
    apiKeys: { jellyfin: 'jf-key-1', jellyseerr: 'seerr-key' },
    account: { password: OLD },
  });
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

const worldFetch: typeof fetch = (input, init) => {
  const host = new URL(String(input)).hostname;
  return down.includes(host) ? Promise.reject(new TypeError('refused')) : world.fetch(input, init);
};
/** A new instance = EasyArr after a restart: only the files remain. */
const start = () =>
  new AccountPassword({
    stateDir: dir,
    lock: new Mutex(),
    gate,
    serviceUrls: { jellyfin: 'http://jellyfin', jellyseerr: 'http://jellyseerr' },
    fetch: worldFetch,
    log: pino({}, { write: (line: string) => log.push(line) }),
    now: () => clock,
  });
const account = async () => (await secretsStore(dir).load()).value.account;
const hashFits = async (pw: string) =>
  verifyPassword(pw, (await stateStore(dir).load()).value.account?.passwordHash ?? '');
const form = { current: OLD, password: NEW };
const allDone = { jellyfin: 'done', easyarr: 'done', jellyseerr: 'done' };

describe('change the account password (#1)', () => {
  it('changes it in Jellyfin and EasyArr, ends the sessions, and signs in to Seerr', async () => {
    const result = await start().change(form);
    expect(result).toEqual(allDone);
    expect(world.jf.user?.pw).toBe(NEW);
    expect(world.jf.sessions).toEqual([]);
    expect(world.jf.keys).toHaveLength(2);
    expect(await account()).toEqual({ password: NEW });
    expect(await hashFits(NEW)).toBe(true);
    expect(world.calls.at(-1)).toBe('POST jellyseerr/api/v1/auth/jellyfin');
    expect(log.join('')).toContain('account password changed');
    expect(log.join('')).not.toMatch(new RegExp(`${OLD}|${NEW}`));
    // Older log lines may still show the password that no longer counts.
    expect(currentKnown().map((k) => k.value)).toEqual(expect.arrayContaining([OLD, NEW]));
  });

  it('refuses a wrong current password, and pauses after five', async () => {
    const service = start();
    const wrong = { current: 'not-my-password', password: NEW };
    for (let i = 0; i < 5; i++) {
      await expect(service.change(wrong)).rejects.toMatchObject({
        status: 403,
        code: 'wrong_password',
        issues: [{ path: 'current', message: 'settings.account.wrongCurrent' }],
      });
    }
    const calls = world.calls.length;
    await expect(service.change(form)).rejects.toMatchObject({
      status: 429,
      code: 'too_many_tries',
    });
    expect(world.calls).toHaveLength(calls);
    expect(world.jf.user?.pw).toBe(OLD);
    expect(await account()).toEqual({ password: OLD });
    clock = 15 * 60_000;
    expect(await service.change(form)).toEqual(allDone);
  });

  it('refuses a weak new password before it asks Jellyfin', async () => {
    await expect(start().change({ current: OLD, password: 'Password123!' })).rejects.toMatchObject({
      status: 400,
      issues: [{ path: 'password', message: 'wizard.error.passwordWeak' }],
    });
    expect(world.calls).toEqual([]);
  });

  it('changes nothing while Jellyfin is down', async () => {
    down = ['jellyfin'];
    await expect(start().change(form)).rejects.toMatchObject({
      status: 502,
      code: 'jellyfin_down',
    });
    expect(await account()).toEqual({ password: OLD });
  });

  it('keeps the old password when Jellyfin refuses the change', async () => {
    world.jf.keys = [];
    expect(await start().change(form)).toEqual({
      jellyfin: 'failed',
      easyarr: 'skipped',
      jellyseerr: 'skipped',
    });
    expect(await account()).toEqual({ password: OLD });
    expect(await hashFits(OLD)).toBe(true);
  });

  it('no answer from Jellyfin: knows both passwords, and the same form finishes it after a restart', async () => {
    world.timeoutAfter = CHANGE; // Jellyfin did it, but EasyArr never hears back
    expect(await start().change(form)).toMatchObject({ jellyfin: 'unknown' });
    expect(world.jf.user?.pw).toBe(NEW);
    expect(await account()).toEqual({ password: OLD, pending: NEW });
    expect(currentKnown().map((k) => k.value)).toEqual(expect.arrayContaining([OLD, NEW]));

    expect(await start().change(form)).toEqual(allDone);
    expect(world.calls.filter((c) => c === CHANGE)).toHaveLength(1);
    expect(await account()).toEqual({ password: NEW });
    expect(await hashFits(NEW)).toBe(true);
  });

  it('stopped before Jellyfin got it: the same form does the change after a restart', async () => {
    await secretsStore(dir).save({
      ...(await secretsStore(dir).load()).value,
      account: { password: OLD, pending: NEW },
    });
    expect(await start().change(form)).toEqual(allDone);
    expect(world.jf.user?.pw).toBe(NEW);
  });

  it.each([
    ['took', NEW],
    ['never got', OLD],
  ])('the wiring uses the right password when Jellyfin %s the pending one', async (_, real) => {
    world.jf.user = { name: 'owner', pw: real };
    await secretsStore(dir).save({
      ...(await secretsStore(dir).load()).value,
      account: { password: OLD, pending: NEW },
    });
    await settlePendingPassword(
      dir,
      new Mutex(),
      new JellyfinClient('http://jellyfin', worldFetch),
    );
    expect(await account()).toEqual({ password: real });
    expect(await hashFits(real)).toBe(true);
  });

  it('Seerr down: says so, the rest is done, and the same form tests it again', async () => {
    down = ['jellyseerr'];
    const service = start();
    expect(await service.change(form)).toEqual({ ...allDone, jellyseerr: 'failed' });
    expect(await account()).toEqual({ password: NEW });
    down = [];
    expect(await service.change(form)).toEqual(allDone);
  });

  it.each([
    [
      "Seerr uses somebody else's Jellyfin",
      () => {
        Object.assign(world.seerr, { foreign: true, relays: true });
        world.seerr.jellyfin['ip'] = '192.168.1.9';
      },
    ],
    ['EasyArr has no working key and did not link it', () => (world.seerr.apiKey = 'other')],
  ])('no test sign-in on the request page when %s (D-155)', async (_, change) => {
    change();
    expect(await start().change(form)).toEqual({ ...allDone, jellyseerr: 'skipped' });
    expect(world.seerr.passwords).toEqual([]);
    expect(world.calls).not.toContain('POST jellyseerr/api/v1/auth/jellyfin');
  });

  it('a password changed by hand in Jellyfin counts, not the copy in EasyArr', async () => {
    world.jf.user = { name: 'owner', pw: 'by-hand-garden-5' };
    await expect(start().change(form)).rejects.toMatchObject({ code: 'wrong_password' });
    expect(world.jf.user.pw).toBe('by-hand-garden-5');
    expect(await start().change({ current: 'by-hand-garden-5', password: NEW })).toEqual(allDone);
  });

  it('stopped twice in a row: keeps the password Jellyfin has, not the oldest one', async () => {
    world.timeoutAfter = CHANGE;
    await start().change(form); // Jellyfin has NEW, EasyArr isn't sure
    world.timeoutAfter = CHANGE;
    await start().change({ current: NEW, password: 'third-green-boat-2' });
    expect(await account()).toEqual({ password: NEW, pending: 'third-green-boat-2' });
  });

  it('waits its turn: 409 while the wiring, a backup or a restore runs', async () => {
    await gate.run('restore', async () => {
      await expect(start().change(form)).rejects.toMatchObject({
        status: 409,
        code: 'restore_running',
      });
    });
    expect(world.calls).toEqual([]);
  });

  it('POST /api/account/password: 409 before the setup made the account', async () => {
    const app = await buildApp({
      config: {
        version: '0.0.0',
        webDir: dir,
        licensesDir: '/nonexistent',
        stateDir: path.join(dir, 'fresh'),
        dataDir: dir,
      },
    });
    const res = await app.inject({ method: 'POST', url: '/api/account/password', payload: form });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'wizard_incomplete', issues: [] });
    await app.close();
  });
});
