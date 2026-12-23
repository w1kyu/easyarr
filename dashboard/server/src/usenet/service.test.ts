import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { secretsStore, stateStore } from '../state/index.js';
import { currentKnown } from '../support/known.js';
import {
  FAKE_INDEXER_KEY,
  FAKE_USENET_HOST,
  FAKE_USENET_PASSWORD,
  World,
} from '../wiring/testing/fake-world.js';
import { classifyTestMessage, UsenetService } from './service.js';

let dir: string;
let world: World;
let vpnUp = true;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'easyarr-usenet-'));
  world = new World();
  vpnUp = true;
  const s = secretsStore(dir);
  await s.save({
    ...(await s.load()).value,
    apiKeys: { ...world.keys },
    usenet: { servers: { news: FAKE_USENET_PASSWORD }, indexers: { geek: FAKE_INDEXER_KEY } },
  });
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const service = () =>
  new UsenetService({
    stateDir: dir,
    serviceUrls: { sabnzbd: 'http://sabnzbd', prowlarr: 'http://prowlarr' },
    vpnConnected: async () => vpnUp,
    fetch: world.fetch,
  });

const server = {
  preset: null,
  host: FAKE_USENET_HOST,
  port: 563,
  ssl: true,
  username: 'me',
  connections: 10,
};
const indexer = { preset: 'nzbgeek', name: 'NZBgeek', url: 'https://api.nzbgeek.info' };

describe('Usenet "Test" buttons', () => {
  it('an id that names an Object.prototype key has no saved secret', async () => {
    const u = service();
    expect(await u.testServer({ ...server, id: 'constructor' })).toEqual({
      ok: false,
      reason: 'missingSecret',
    });
    expect(await u.testIndexer({ ...indexer, id: 'constructor' })).toEqual({
      ok: false,
      reason: 'missingSecret',
    });
    // Nothing that isn't a string reached the log redaction list.
    expect(currentKnown().every((k) => typeof k.value === 'string')).toBe(true);
  });

  it('tests a news server through SABnzbd, with a typed or the saved password', async () => {
    const u = service();
    expect(await u.testServer({ ...server, password: FAKE_USENET_PASSWORD })).toEqual({
      ok: true,
      reason: 'ok',
    });
    expect(await u.testServer({ ...server, id: 'news' })).toMatchObject({ ok: true });
    expect(await u.testServer({ ...server, password: 'nope' })).toMatchObject({
      ok: false,
      reason: 'auth',
    });
    expect(await u.testServer({ ...server })).toEqual({ ok: false, reason: 'missingSecret' });
    // Never sent in a URL: SABnzbd gets secrets as a POSTed form.
    expect(world.calls).toContain('POST sabnzbd/api');
    expect(world.calls).not.toContain('GET sabnzbd/api');
  });

  it('an unknown host is "unreachable" — or "no VPN" when the VPN is down', async () => {
    const u = service();
    const wrong = { ...server, host: 'news.wrong.example', password: 'x' };
    expect(await u.testServer(wrong)).toMatchObject({ ok: false, reason: 'unreachable' });
    vpnUp = false;
    expect(await u.testServer(wrong)).toMatchObject({ ok: false, reason: 'noVpn' });
  });

  it('tests an indexer through Prowlarr and explains a wrong key', async () => {
    const u = service();
    expect(await u.testIndexer({ ...indexer, apiKey: FAKE_INDEXER_KEY })).toEqual({
      ok: true,
      reason: 'ok',
    });
    expect(await u.testIndexer({ ...indexer, id: 'geek' })).toMatchObject({ ok: true });
    expect(await u.testIndexer({ ...indexer, apiKey: 'wrong' })).toEqual({
      ok: false,
      reason: 'auth',
      detail: 'ApiKey: Invalid API Key',
    });
  });

  it('a slow or failing SABnzbd/Prowlarr is a test result, not a server error', async () => {
    const u = service();
    const typed = { ...indexer, apiKey: FAKE_INDEXER_KEY };
    world.timeoutAfter = 'POST prowlarr/apps/prowlarr/api/v1/indexer/test';
    expect(await u.testIndexer(typed)).toMatchObject({ ok: false, reason: 'timeout' });
    world.timeoutAfter = 'POST sabnzbd/api';
    expect(await u.testServer({ ...server, id: 'news' })).toMatchObject({
      ok: false,
      reason: 'timeout',
    });
    world.fetch = async () => Response.json({ message: 'database is locked' }, { status: 500 });
    expect(await service().testIndexer(typed)).toMatchObject({
      ok: false,
      reason: 'failed',
      detail: expect.stringMatching(/HTTP 500 — database is locked$/) as string,
    });
  });

  it('a stopped SABnzbd/Prowlarr is "serviceDown", bad input is a 400', async () => {
    const u = new UsenetService({
      stateDir: dir,
      serviceUrls: { sabnzbd: 'http://127.0.0.1:9', prowlarr: 'http://127.0.0.1:9' },
      vpnConnected: async () => true,
    });
    expect(await u.testServer({ ...server, password: 'x' })).toEqual({
      ok: false,
      reason: 'serviceDown',
    });
    expect(await u.prowlarrIndexers()).toEqual({
      reachable: false,
      count: 0,
      torrent: 0,
      sites: [],
    });
    await expect(u.removeProwlarrIndexer('1')).rejects.toMatchObject({
      status: 502,
      code: 'prowlarr_down',
    });
    await expect(u.testServer({ ...server, port: 'abc' })).rejects.toMatchObject({
      status: 400,
    });
  });

  it.each([
    ['Timed out', 'timeout'],
    ['Server address "x:563" is not valid.', 'unreachable'],
    ['Authentication failed, check username/password.', 'auth'],
    ['Server requires username and password.', 'auth'],
    ['481 Authentication rejected', 'auth'],
    ['Unknown SSL protocol: Try disabling SSL or connecting on a different port.', 'certificate'],
    ['ApiKey: Invalid API Key', 'auth'],
    ['Unable to connect to indexer, check the log above the ValidationFailure', 'unreachable'],
    ['Something odd', 'failed'],
  ])('classifies %j as %s', (message, reason) => {
    expect(classifyTestMessage(message)).toBe(reason);
  });
});

describe('Settings → Search sites', () => {
  const hours = (n: number) => new Date(Date.now() + n * 3600_000).toISOString();
  const add = (name: string, more: object = {}) =>
    Number(
      world.arr.prowlarr.coll('indexer').add({
        name,
        implementation: 'Torznab',
        protocol: 'torrent',
        enable: true,
        fields: [
          { name: 'baseUrl', value: 'https://site.example/passkey-in-url' },
          { name: 'apiKey', value: 'site-api-key' },
          { name: 'cookie', value: 'site-cookie' },
        ],
        ...more,
      })['id'],
    );
  const states = async () =>
    Object.fromEntries((await service().prowlarrIndexers()).sites.map((s) => [s.name, s.state]));

  it('a fresh Prowlarr has none', async () => {
    expect(await service().prowlarrIndexers()).toEqual({
      reachable: true,
      count: 0,
      torrent: 0,
      sites: [],
    });
  });

  it('tells working, paused, failing (over 6 hours) and switched-off sites apart', async () => {
    const p = world.arr.prowlarr;
    add('Works');
    const paused = add('Paused');
    const failing = add('Failing');
    const off = add('Off', { enable: false });
    const over = add('Pause over');
    for (const id of [paused, failing, off]) p.paused.set(id, hours(1));
    p.paused.set(over, hours(-1));
    p.failingSince.set(paused, hours(-5));
    p.failingSince.set(failing, hours(-7));
    expect(await states()).toEqual({
      Works: 'ok',
      Paused: 'paused',
      Failing: 'failing',
      Off: 'off',
      'Pause over': 'ok',
    });
  });

  it('sends only the listed values: no address, key or cookie', async () => {
    const id = add('Mine');
    const view = await service().prowlarrIndexers();
    expect(view.sites).toEqual([
      { id, name: 'Mine', state: 'ok', until: null, since: null, fromUsenetForm: false },
    ]);
    expect(JSON.stringify(view)).not.toMatch(/passkey-in-url|site-api-key|site-cookie/);
  });

  it('removes exactly one site; a second time is fine, a bad id is refused', async () => {
    const mine = add('Mine');
    add('Other');
    expect(await service().removeProwlarrIndexer(String(mine))).toEqual({ ok: true });
    expect(await states()).toEqual({ Other: 'ok' });
    expect(await service().removeProwlarrIndexer(String(mine))).toEqual({ ok: true });
    for (const bad of ['0', '-1', '1/../2', 'abc', ''])
      await expect(service().removeProwlarrIndexer(bad)).rejects.toMatchObject({ status: 400 });
    expect(await states()).toEqual({ Other: 'ok' });
  });

  it('a site from the Usenet form is removed there, unless Usenet is switched off', async () => {
    const id = add('EasyArr – NZBgeek', { implementation: 'Newznab', protocol: 'usenet' });
    const store = stateStore(dir);
    const save = async (method: 'both' | 'torrents') => {
      const state = (await store.load()).value;
      state.wizard.answers = {
        download: { method },
        usenet: {
          servers: [{ ...server, id: 'news', name: 'News' }],
          indexers: [{ ...indexer, id: 'geek', apiPath: '/api' }],
        },
      };
      state.wiring.ledger = [
        {
          key: 'prowlarr.indexer.geek',
          service: 'prowlarr',
          kind: 'indexer',
          id: String(id),
          name: 'EasyArr – NZBgeek',
          createdAt: hours(0),
          adopted: false,
        },
      ];
      await store.save(state);
    };
    await save('both');
    expect((await service().prowlarrIndexers()).sites[0]?.fromUsenetForm).toBe(true);
    await expect(service().removeProwlarrIndexer(String(id))).rejects.toMatchObject({
      status: 409,
      code: 'from_usenet_form',
    });
    expect(world.calls.filter((c) => c.startsWith('DELETE'))).toEqual([]);
    await save('torrents');
    expect((await service().prowlarrIndexers()).sites[0]?.fromUsenetForm).toBe(false);
    await service().removeProwlarrIndexer(String(id));
    expect(await states()).toEqual({});
  });
});
