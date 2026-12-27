import { describe, expect, it } from 'vitest';
import type { LedgerEntry, WiringRunSummary } from '../state/index.js';
import { WiringEngine, type LedgerStore, type WiringNote, type WiringPlan } from './engine.js';
import { languageProfile } from './services/bazarr.js';
import { buildSteps } from './steps.js';
import {
  FAKE_INDEXER_KEY,
  FAKE_USENET_HOST,
  FAKE_USENET_PASSWORD,
  World,
  type Json,
} from './testing/fake-world.js';

class MemoryLedger implements LedgerStore {
  ledger: LedgerEntry[] = [];
  applied: string[] = [];
  runs: WiringRunSummary[] = [];
  historyLost = false;
  async read() {
    return { ledger: [...this.ledger], applied: [...this.applied], historyLost: this.historyLost };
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

const everything: WiringPlan = {
  torrents: true,
  usenet: true,
  libraries: { movies: true, tv: true, music: true },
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
  gpu: true,
};

const fieldOf = (x: Json, name: string) =>
  (x['fields'] as Json[]).find((f) => f['name'] === name)?.['value'];

function setup(world = new World()) {
  const store = new MemoryLedger();
  const { steps, health } = buildSteps(world.deps());
  const engine = new WiringEngine({
    steps,
    health,
    store,
    readyTimeoutMs: 1000,
    sleep: async () => undefined,
  });
  const run = async (mode: 'run' | 'repair' = 'run', plan = everything) => {
    const failed: unknown[] = [];
    const notes: WiringNote[] = [];
    const r = await engine.run(mode, plan, (e) => {
      if (e.type === 'step' && e.state === 'failed') failed.push(e);
      if (e.type === 'step') notes.push(...(e.notes ?? []));
    });
    return { ...r, failed, notes };
  };
  return { world, store, run };
}

describe('wiring steps', () => {
  it("gets Cleanuparr's key back after EasyArr lost its key and password (D-123)", async () => {
    const { world: w, run } = setup();
    await run();
    delete w.keys['cleanuparr'];
    delete w.keys['cleanuparr-password'];
    expect((await run()).failed).toEqual([]);
    expect(w.keys['cleanuparr']).toBe('cu-key');
    // Not a new random password, which Cleanuparr would never accept.
    expect(w.keys['cleanuparr-password']).toBeUndefined();
  });

  it.each([undefined, 'wrong'])(
    "says that Cleanuparr's password is lost (saved: %s), and invents no new one (D-132)",
    async (password) => {
      const { world: w, run } = setup();
      await run();
      delete w.keys['cleanuparr'];
      delete w.keys['cleanuparr-password'];
      if (password) w.keys['cleanuparr-password'] = password;
      (w.cu.general['auth'] as Json)['disableAuthForLocalAddresses'] = false;
      expect((await run()).failed).toContainEqual(
        expect.objectContaining({
          error: expect.objectContaining({
            code: 'auth',
            details: ['cleanuparr_password_lost'],
          }) as unknown,
        }),
      );
      expect(w.keys['cleanuparr-password']).toBe(password);
    },
  );

  describe('after EasyArr lost its settings without a backup (D-124)', () => {
    const lose = (store: MemoryLedger) =>
      Object.assign(store, { ledger: [], applied: [], historyLost: true });

    it('keeps what the user changed in the apps', async () => {
      const { world: w, store, run } = setup();
      await run();
      w.qbt.prefs['max_ratio_act'] = 3;
      for (const [app, rename] of [
        ['sonarr', 'renameEpisodes'],
        ['radarr', 'renameMovies'],
        ['lidarr', 'renameTracks'],
      ] as const) {
        Object.assign(w.arr[app].config['mediamanagement'] as Json, { copyUsingHardlinks: false });
        Object.assign(w.arr[app].config['naming'] as Json, { [rename]: false });
        Object.assign(w.arr[app].config['downloadclient'] as Json, {
          enableCompletedDownloadHandling: false,
        });
      }
      w.bz.settings['settings-general-serie_default_enabled'] = 'false';
      w.jf.branding['LoginDisclaimer'] = '';
      w.jf.encoding['HardwareAccelerationType'] = 'none';
      (w.seerr.libs[0] as Json)['enabled'] = false;
      (w.cu.general['auth'] as Json)['disableAuthForLocalAddresses'] = false;
      w.cu.queueCleaner['enabled'] = false;
      w.cu.seeker['proactiveSearchEnabled'] = false;
      const apps = () =>
        structuredClone([
          w.qbt.prefs,
          w.arr.sonarr.config,
          w.arr.radarr.config,
          w.arr.lidarr.config,
          w.bz.settings,
          w.jf.branding,
          w.jf.encoding,
          w.seerr.libs,
          w.cu.general,
          w.cu.queueCleaner,
          w.cu.seeker,
        ]);
      const before = apps();
      lose(store);
      expect((await run()).failed).toEqual([]);
      expect(apps()).toEqual(before);
      expect((await run()).changes).toBe(0);
      expect(apps()).toEqual(before);
    });

    it('still sets up what was not set up before', async () => {
      const { world: w, store, run } = setup();
      const libraries = { movies: false, tv: true, music: false };
      await run('run', { ...everything, torrents: false, libraries });
      lose(store);
      w.seerr.libs.push({ id: 'lib-Movies', name: 'Movies', enabled: false, type: 'movie' });
      expect((await run()).failed).toEqual([]);
      expect(w.qbt.prefs).toMatchObject({ max_ratio_act: 0 });
      expect(w.arr.radarr.config['naming']).toMatchObject({ renameMovies: true });
      expect(w.bz.settings).toMatchObject({ 'settings-general-use_radarr': 'true' });
      expect(w.seerr.libs[1]).toMatchObject({ enabled: true });
      expect(w.cu.queueCleaner).toMatchObject({ enabled: true });
    });
  });

  it('connects everything on a fresh install', async () => {
    const { world: w, run } = setup();
    const r = await run();
    expect(r.failed).toEqual([]);
    expect(r.ok).toBe(true);

    expect(Object.keys(w.qbt.categories).sort()).toEqual(['movies', 'music', 'tv']);
    expect(w.qbt.categories['tv']?.['savePath']).toBe('/data/downloads/torrents/tv');
    expect(w.qbt.prefs).toMatchObject({ max_ratio_act: 0, auto_tmm_enabled: true });
    // Also the ones SABnzbd suggests itself, without a folder.
    expect(Object.fromEntries(w.sab.categories.map((c) => [c['name'], c['dir']]))).toEqual({
      ...{ '*': '', audio: '', software: '' },
      ...{ tv: 'tv', movies: 'movies', music: 'music' },
    });

    for (const [app, folder] of [
      ['sonarr', 'tv'],
      ['radarr', 'movies'],
      ['lidarr', 'music'],
    ] as const) {
      const a = w.arr[app];
      expect(a.coll('rootfolder').items.map((f) => f['path'])).toEqual([`/data/media/${folder}`]);
      const clients = a.coll('downloadclient').items;
      expect(clients.map((c) => c['implementation']).sort()).toEqual(['QBittorrent', 'Sabnzbd']);
      const qbt = clients.find((c) => c['implementation'] === 'QBittorrent') as {
        fields: { name: string; value: unknown }[];
      };
      expect(qbt.fields.find((f) => f.name === 'port')?.value).toBe(8090);
      // GET → change → PUT keeps the settings EasyArr doesn't own.
      expect(a.config['mediamanagement']).toMatchObject({
        copyUsingHardlinks: true,
        otherSetting: 'kept',
      });
      expect(a.config['downloadclient']).toMatchObject({
        enableCompletedDownloadHandling: true,
        autoRedownloadFailed: true,
      });
      expect(a.config['naming']).toMatchObject({ replaceIllegalCharacters: true });
    }
    expect(w.arr.sonarr.config['naming']?.['renameEpisodes']).toBe(true);
    expect(w.arr.radarr.config['naming']?.['renameMovies']).toBe(true);
    expect(w.arr.lidarr.config['naming']?.['renameTracks']).toBe(true);
    const lidarrRoot = w.arr.lidarr.coll('rootfolder').items[0] as Json;
    const easyProfile = w.arr.lidarr
      .coll('qualityprofile')
      .items.find((p) => p['name'] === 'EasyArr (Balanced)');
    expect(lidarrRoot['defaultQualityProfileId']).toBe(easyProfile?.['id']);

    const apps = w.arr.prowlarr.coll('applications').items as {
      implementation: string;
      fields: { name: string; value: unknown }[];
    }[];
    expect(apps.map((a) => a.implementation).sort()).toEqual(['Lidarr', 'Radarr', 'Sonarr']);
    expect(apps[0]?.fields.find((f) => f.name === 'prowlarrUrl')?.value).toBe(
      'http://localhost:9696/apps/prowlarr',
    );
    const proxy = w.arr.prowlarr.coll('indexerproxy').items[0] as Json;
    expect(proxy['tags']).toEqual([1]);

    expect(w.recyclarrSyncs).toBe(1);
    expect(
      w.arr.sonarr
        .coll('qualityprofile')
        .items.some((p) => String(p['name']).startsWith('EasyArr')),
    ).toBe(true);

    expect(w.bz.profiles).toHaveLength(1);
    expect(w.bz.settings).toMatchObject({
      'settings-general-use_sonarr': 'true',
      'settings-general-serie_default_profile': '1',
    });

    expect(w.jf.wizardDone).toBe(true);
    expect(w.jf.user).toEqual({ name: 'owner', pw: 'correct horse' });
    expect(w.jf.libs.map((l) => l['Name']).sort()).toEqual(['Movies', 'Music', 'Shows']);
    expect(w.jf.encoding).toMatchObject({ Other: 1 });
    expect(w.jf.encoding['HardwareAccelerationType']).not.toBe('none');
    expect(w.keys['jellyfin']).toBe('jf-key-1');

    expect(w.seerr.type).toBe(2);
    expect(w.seerr.initialized).toBe(true);
    expect(w.seerr.libs[0]?.['enabled']).toBe(true);
    expect(w.seerr.sonarr.items[0]).toMatchObject({
      baseUrl: '/apps/sonarr',
      activeDirectory: '/data/media/tv',
      activeProfileName: 'EasyArr (Balanced)',
      externalUrl: 'http://umbrel.local:39000/apps/sonarr',
    });
    expect(w.seerr.radarr.items).toHaveLength(1);
    expect(w.seerr.radarr.items[0]?.['externalUrl']).toBe('http://umbrel.local:39000/apps/radarr');

    expect(w.cu.setup).toBe(true);
    expect(w.keys['cleanuparr']).toBe('cu-key');
    expect(w.cu.general).toMatchObject({
      keep: 1,
      auth: { disableAuthForLocalAddresses: true, trustForwardedHeaders: false },
    });
    expect(w.cu.lidarr.items[0]).toMatchObject({ url: 'http://localhost:8686/apps/lidarr' });
    expect(w.cu.clients.items).toHaveLength(1);
    expect(w.cu.queueCleaner).toMatchObject({
      enabled: true,
      downloadingMetadataMaxStrikes: 3,
      errored: { maxStrikes: 3 },
      failedImport: { patternMode: 'Include' },
    });
    expect(w.cu.stall.items).toEqual([
      expect.objectContaining({
        maxStrikes: 6,
        privacyType: 'Public',
        resetStrikesOnProgress: true,
      }),
    ]);
    expect(w.cu.seeker).toMatchObject({ searchEnabled: true, proactiveSearchEnabled: true });
    expect(Object.values(w.cu.seekerInstances)).toHaveLength(2);
    expect(Object.values(w.cu.seekerInstances).every((i) => i['enabled'] === true)).toBe(true);
  });

  it('finishes a FlareSolverr proxy that an earlier run left without its tag', async () => {
    const { world: w, run } = setup();
    const proxies = w.arr.prowlarr.coll('indexerproxy');
    w.timeoutAfter = 'POST prowlarr/apps/prowlarr/api/v1/indexerproxy';
    expect((await run()).ok).toBe(false);
    expect(proxies.items).toMatchObject([{ tags: [] }]); // no search site can use it
    expect((await run()).failed).toEqual([]);
    expect(proxies.items).toMatchObject([{ name: 'EasyArr – FlareSolverr', tags: [1] }]);
    // The user's own proxy stays as it is.
    const other = setup();
    const own = other.world.arr.prowlarr.coll('indexerproxy');
    own.add({ name: 'Mine', implementation: 'FlareSolverr', fields: [], tags: [] });
    expect((await other.run()).failed).toEqual([]);
    expect(own.items).toMatchObject([{ name: 'Mine', tags: [] }]);
  });

  it('signs in to Seerr again while it refuses the first sessions', async () => {
    const world = new World();
    world.seerr.refuseSessions = 3;
    const { run } = setup(world);
    const r = await run();
    expect(r.failed).toEqual([]);
    expect(world.keys['jellyseerr']).toBe('seerr-key');
  });

  it('uses a Seerr session only after the sign-in answer has ended (D-128)', async () => {
    const { world, run } = setup();
    await run();
    // secrets.json was lost: Seerr is set up already, so there is one sign-in and no second try.
    delete world.keys['jellyseerr'];
    expect((await run()).failed).toEqual([]);
    expect(world.keys['jellyseerr']).toBe('seerr-key');
  });

  it.each([
    ['music', false],
    ['movies', false],
    ['music', true],
    ['movies', true],
  ] as const)(
    "never sends the password to somebody else's media server through Seerr (D-155): %s, passes codes on: %s",
    async (library, relays) => {
      const world = new World();
      const { run } = setup(world);
      const libraries = { movies: library === 'movies', tv: false, music: library === 'music' };
      Object.assign(world.seerr, { type: 2, initialized: true, foreign: true, relays });
      world.seerr.jellyfin['ip'] = '192.168.1.9';
      for (const mode of ['run', 'repair'] as const)
        expect((await run(mode, { ...everything, libraries })).failed).toMatchObject([
          { step: 'jellyseerr.setup', error: { details: ['jellyseerr_other_server'] } },
        ]);
      world.seerr.type = 1; // Plex
      expect((await run('run', { ...everything, libraries })).failed).toMatchObject([
        { step: 'jellyseerr.setup', error: { details: ['jellyseerr_other_server'] } },
      ]);
      expect(world.seerr.passwords).toEqual([]);
      expect(world.calls).not.toContain('POST jellyseerr/api/v1/auth/jellyfin');
    },
  );

  it('does not trust a Seerr that was reset and then linked by somebody else (D-155)', async () => {
    const { world, run } = setup();
    await run();
    Object.assign(world.seerr, { install: 'install-2', apiKey: 'new-key' });
    Object.assign(world.seerr, { foreign: true, relays: true });
    expect((await run()).failed).toMatchObject([
      { step: 'jellyseerr.setup', error: { details: ['jellyseerr_other_server'] } },
    ]);
    expect(world.seerr.passwords).toEqual([]);
  });

  it('an install from before the record gets it while its key works (D-155)', async () => {
    const { world, run } = setup();
    await run();
    delete world.keys['jellyseerr-install'];
    expect((await run()).failed).toEqual([]);
    expect(world.keys['jellyseerr-install']).toBe('install-1');
    world.seerr.apiKey = 'made-again';
    expect((await run()).failed).toEqual([]);
    expect(world.keys['jellyseerr']).toBe('made-again');
  });

  it('does not sign in to a Seerr it cannot check, and says why (D-155)', async () => {
    const { world, run } = setup();
    await run();
    delete world.keys['jellyseerr'];
    world.jf.quickConnect = false;
    const signIns = () =>
      world.calls.filter((c) => c === 'POST jellyseerr/api/v1/auth/jellyfin').length;
    const before = signIns();
    expect((await run()).failed).toMatchObject([
      { step: 'jellyseerr.setup', error: { details: ['jellyseerr_quick_connect_off'] } },
    ]);
    expect(signIns()).toBe(before);
    world.jf.quickConnect = true;
    expect((await run()).failed).toEqual([]);
  });

  it('says so when another account set Seerr up, and goes on once it is an administrator', async () => {
    const { world, run } = setup();
    await run();
    delete world.keys['jellyseerr'];
    const admin = world.seerr.admin as { jellyfinUserId: string };
    admin.jellyfinUserId = 'u-partner';
    expect((await run()).failed).toMatchObject([
      { step: 'jellyseerr.setup', error: { details: ['jellyseerr_other_admin'] } },
    ]);
    admin.jellyfinUserId = world.jf.userId; // the fake knows one administrator
    expect((await run()).failed).toEqual([]);
  });

  it('gives up on Seerr after four more sign-ins', async () => {
    const world = new World();
    world.seerr.refuseSessions = 5;
    const { run } = setup(world);
    const r = await run();
    expect(r.failed).toMatchObject([{ step: 'jellyseerr.setup' }]);
    expect(world.keys['jellyseerr']).toBeUndefined();
  });

  it('links Seerr to Jellyfin again after a restore from another install (D-090)', async () => {
    const { world: w, run } = setup();
    await run();
    const jellyfinHost = w.seerr.jellyfin['ip'];
    // Jellyfin's database now comes from the backup: another user id, the old install's keys.
    w.jf.userId = 'u9';
    if (w.jf.user) w.jf.user.name = 'owner-before'; // the backup's account may have another name
    w.accountName = 'owner-before';
    w.jf.keys = [
      { AppName: 'EasyArr', AccessToken: 'old-easyarr-key', DateCreated: '2026-10-01' },
      { AppName: 'Seerr', AccessToken: 'old-seerr-key', DateCreated: '2026-10-01' },
    ];
    const r = await run();
    expect(r.failed).toEqual([]);
    expect(w.seerr.admin?.jellyfinUserId).toBe('u9');
    expect(w.seerr.type).toBe(2);
    expect(w.seerr.jellyfin['ip']).toBe(jellyfinHost);
    expect(w.jf.keys.map((k) => k['AccessToken'])).toContain(w.seerr.jellyfin['apiKey']);
    // The owner signs in to Seerr as its admin, not as a new user.
    const login = w.jellyseerr(
      'POST',
      '/api/v1/auth/jellyfin',
      new URLSearchParams(),
      { username: w.jf.user?.name, password: w.jf.user?.pw },
      new Headers(),
    );
    expect(login).toEqual([200, { id: 1 }]);
    expect((await run()).changes).toBe(0);
  });

  it.each([
    ['saving the Jellyfin address back fails', 'slowJellyfinSaves'],
    ["EasyArr never hears back from Seerr's sign-in", 'lostLogins'],
  ] as const)(
    '"Repair connections" finishes a relink that broke halfway: %s (D-099)',
    async (_, knob) => {
      const { world: w, run } = setup();
      await run();
      const jellyfinHost = w.seerr.jellyfin['ip'];
      w.jf.userId = 'u9';
      w.jf.keys = [
        { AppName: 'EasyArr', AccessToken: 'old-easyarr-key', DateCreated: '2026-10-01' },
      ];
      w.seerr[knob] = 1;
      const broken = await run();
      expect(broken.failed).toMatchObject([{ step: 'jellyseerr.setup' }]);
      // Seerr's sign-in cleared its Jellyfin address; the library sync can't work like this.
      expect(w.seerr.jellyfin['ip']).toBe('');

      const repaired = await run('repair');
      expect(repaired.failed).toEqual([]);
      expect(w.seerr.jellyfin['ip']).toBe(jellyfinHost);
      expect(w.seerr.type).toBe(2);
      expect(w.seerr.admin?.jellyfinUserId).toBe('u9');
      expect(w.jf.keys.map((k) => k['AccessToken'])).toContain(w.seerr.jellyfin['apiKey']);
      expect((await run()).changes).toBe(0);
    },
  );

  it('leaves an empty Jellyfin address alone when the user moved Seerr to another server', async () => {
    const { world: w, run } = setup();
    await run();
    w.seerr.jellyfin = { ...w.seerr.jellyfin, ip: '' };
    w.seerr.type = 1; // Plex
    await run('repair');
    expect(w.seerr.jellyfin['ip']).toBe('');
  });

  it('gives Seerr a working Jellyfin key when Jellyfin refuses the one it has (D-090)', async () => {
    const { world: w, run } = setup();
    await run();
    w.jf.keys = w.jf.keys.filter((k) => k['AppName'] !== 'Seerr');
    const r = await run();
    expect(r.failed).toEqual([]);
    const seerrKeys = w.jf.keys.filter((k) => k['AppName'] === 'Seerr');
    expect(seerrKeys.map((k) => k['AccessToken'])).toEqual([w.seerr.jellyfin['apiKey']]);
    expect(w.seerr.admin?.jellyfinUserId).toBe('u1');
    expect((await run()).changes).toBe(0);
  });

  it('fills in a missing Seerr link URL once (older installs) and keeps one the user set', async () => {
    const { world: w, store, run } = setup();
    await run();
    // An install from before the fix: Seerr entry without externalUrl, ledger without the key.
    const radarr = w.seerr.radarr.items[0] as Record<string, unknown>;
    delete radarr['externalUrl'];
    const sonarr = w.seerr.sonarr.items[0] as Record<string, unknown>;
    sonarr['externalUrl'] = 'https://my.domain/sonarr';
    store.applied = store.applied.filter((k) => !k.endsWith('.externalUrl'));
    await run();
    expect(w.seerr.radarr.items[0]).toMatchObject({
      externalUrl: 'http://umbrel.local:39000/apps/radarr',
      apiKey: w.arr.radarr.key,
    });
    expect(w.seerr.sonarr.items[0]?.['externalUrl']).toBe('https://my.domain/sonarr');
  });

  it('keeps the Queue Cleaner and Seeker as the user left them', async () => {
    const { world: w, run } = setup();
    await run();
    w.cu.queueCleaner = { ...w.cu.queueCleaner, enabled: false };
    w.cu.seeker = { ...w.cu.seeker, proactiveSearchEnabled: false };
    const r = await run();
    expect(r).toMatchObject({ ok: true, failed: [] });
    expect(w.cu.queueCleaner['enabled']).toBe(false);
    expect(w.cu.seeker['proactiveSearchEnabled']).toBe(false);
  });

  it('a second run changes nothing and creates nothing', async () => {
    const { world: w, run } = setup();
    await run();
    const posts = Object.values(w.arr).reduce((n, a) => n + a.posts.length, 0);
    w.calls = [];
    const r = await run();
    expect(r).toMatchObject({ ok: true, changes: 0, failed: [] });
    expect(Object.values(w.arr).reduce((n, a) => n + a.posts.length, 0)).toBe(posts);
    // Only reads — Seerr's library "sync" just re-reads Jellyfin's library list.
    expect(
      w.calls.filter(
        (c) =>
          c.startsWith('POST') && !c.endsWith('/library/sync') && !c.includes('AuthenticateByName'),
      ),
    ).toEqual([]);
    expect(w.calls.filter((c) => /^(PUT|DELETE)/.test(c))).toEqual([]);
    expect(w.recyclarrSyncs).toBe(1);
  });

  it('runs a failed Recyclarr sync again on the next run (D-101)', async () => {
    const { world: w, run } = setup();
    await run();
    w.recyclarrFailures = 1;
    const failed = await run('run', { ...everything, quality: 'best' }); // new config, sync fails
    expect(failed.failed).toContainEqual(expect.objectContaining({ step: 'recyclarr.sync' }));
    expect(w.recyclarrSyncs).toBe(1);

    const again = await run('run', { ...everything, quality: 'best' }); // same config
    expect(again.failed).toEqual([]);
    expect(w.recyclarrSyncs).toBe(2);
    await run('run', { ...everything, quality: 'best' });
    expect(w.recyclarrSyncs).toBe(2); // synced: no more syncs for the same config
  });

  it('says that the quality profile is missing when the first Recyclarr sync failed', async () => {
    const { world: w, run } = setup();
    w.recyclarrFailures = 1;
    const error = expect.objectContaining({ details: ['quality_profile_missing'] });
    expect((await run()).failed).toEqual([
      expect.objectContaining({ step: 'recyclarr.sync' }),
      expect.objectContaining({ step: 'sonarr.languages', error }),
      expect.objectContaining({ step: 'radarr.languages', error }),
    ]);
  });

  it('respects what the user deleted; "repair" puts it back', async () => {
    const { world: w, store, run } = setup();
    await run();
    const id = w.arr.sonarr
      .coll('downloadclient')
      .items.find((c) => c['implementation'] === 'QBittorrent')?.['id'] as number;
    w.arr.sonarr.coll('downloadclient').remove(id);
    // The user also turned hardlinks off again: a one-time setting stays the user's.
    w.arr.sonarr.config['mediamanagement'] = {
      id: 1,
      copyUsingHardlinks: false,
      otherSetting: 'kept',
    };
    w.arr.radarr.config['naming'] = { id: 1, renameMovies: false };

    expect((await run()).ok).toBe(true);
    expect(
      w.arr.sonarr.coll('downloadclient').items.some((c) => c['implementation'] === 'QBittorrent'),
    ).toBe(false);
    expect(w.arr.sonarr.config['mediamanagement']?.['copyUsingHardlinks']).toBe(false);
    expect(w.arr.radarr.config['naming']?.['renameMovies']).toBe(false);

    expect((await run('repair')).ok).toBe(true);
    expect(
      w.arr.sonarr.coll('downloadclient').items.some((c) => c['implementation'] === 'QBittorrent'),
    ).toBe(true);
    expect(store.ledger.find((e) => e.key === 'sonarr.downloadclient.qbittorrent')?.id).not.toBe(
      String(id),
    );
  });

  it('"repair" makes Prowlarr rewrite the search sites in the apps (D-096)', async () => {
    const { world: w, run } = setup();
    const syncs = () =>
      w.arr.prowlarr.commands.items
        .filter((c) => c['name'] === 'ApplicationIndexerSync')
        .map((c) => c['forceSync']);
    await run();
    expect(syncs()).toEqual([]);
    expect((await run('repair')).ok).toBe(true);
    // The normal sync after it corrects entries that two syncs at a time mixed up (D-129).
    expect(syncs()).toEqual([true, false]);
  });

  it('"repair" reports no change when nothing was wrong', async () => {
    const { run } = setup();
    await run();
    expect(await run('repair')).toMatchObject({ ok: true, changes: 0 });
  });

  it('"repair" gives the other apps the keys that were reset in Sonarr and SABnzbd (D-126)', async () => {
    const { world: w, run } = setup();
    await run();
    w.keys['sonarr'] = w.arr.sonarr.key = 'a-new-sonarr-key';
    w.keys['sabnzbd'] = 'a-new-sabnzbd-key';
    expect((await run('repair')).failed).toEqual([]);

    const named = (items: Json[], name: string) => items.find((x) => x['implementation'] === name);
    const client = named(w.arr.radarr.coll('downloadclient').items, 'Sabnzbd') as Json;
    expect(fieldOf(client, 'apiKey')).toBe('a-new-sabnzbd-key');
    const app = named(w.arr.prowlarr.coll('applications').items, 'Sonarr') as Json;
    expect(fieldOf(app, 'apiKey')).toBe('a-new-sonarr-key');
    expect(w.seerr.sonarr.items[0]?.['apiKey']).toBe('a-new-sonarr-key');
    expect(w.cu.sonarr.items[0]).toMatchObject({
      name: 'EasyArr – sonarr',
      apiKey: 'a-new-sonarr-key',
    });
  });

  it('adopts what the user already set up instead of adding duplicates', async () => {
    const w = new World();
    w.arr.radarr.coll('rootfolder').add({ path: '/data/media/movies/' });
    w.qbt.categories['movies'] = { name: 'movies', savePath: '/somewhere' };
    w.jf.wizardDone = true;
    w.jf.user = { name: 'owner', pw: 'correct horse' };
    w.jf.libs.push({
      Name: 'Films',
      Locations: ['/data/media/movies'],
      CollectionType: 'movies',
      LibraryOptions: { PreferredMetadataLanguage: 'en', MetadataCountryCode: 'US' },
      ItemId: 'mine',
    });
    const { store, run } = setup(w);
    expect((await run()).ok).toBe(true);
    expect(w.arr.radarr.coll('rootfolder').items).toHaveLength(1);
    expect(w.qbt.categories['movies']?.['savePath']).toBe('/somewhere');
    expect(
      w.jf.libs.filter((l) => (l['Locations'] as string[]).includes('/data/media/movies')),
    ).toHaveLength(1);
    expect(store.ledger.find((e) => e.key === 'jellyfin.library.movies')).toMatchObject({
      id: 'mine',
      adopted: true,
    });
  });

  it('only wires what the plan asks for (torrents, movies)', async () => {
    const { world: w, run } = setup();
    const r = await run('run', {
      torrents: true,
      usenet: false,
      libraries: { movies: true, tv: false, music: false },
      quality: 'small',
      audio: [
        { code: 'de', required: false },
        { code: 'original', required: false },
      ],
      subtitles: [{ code: 'de', required: false }],
      language: 'de',
      country: 'DE',
      usenetServers: [],
      usenetIndexers: [],
      gpu: false,
    });
    expect(r.failed).toEqual([]);
    expect(w.sab.categories).toHaveLength(0);
    expect(w.arr.sonarr.coll('downloadclient').items).toHaveLength(0);
    expect(w.arr.radarr.coll('downloadclient').items.map((c) => c['implementation'])).toEqual([
      'QBittorrent',
    ]);
    expect(w.arr.prowlarr.coll('applications').items).toHaveLength(1);
    expect(w.jf.libs.map((l) => l['Name'])).toEqual(['Movies']);
    expect(w.jf.encoding['HardwareAccelerationType']).toBe('none');
    expect(w.bz.settings['settings-general-use_sonarr']).toBe('false');
    // Step 8's languages: subtitles in Bazarr (not "Original"), titles in Jellyfin.
    expect(w.bz.enabled).toEqual(['de']);
    expect(w.bz.profiles[0]).toMatchObject({ name: 'German', items: [{ language: 'de' }] });
    expect(w.jf.libs[0]?.['LibraryOptions']).toMatchObject({
      PreferredMetadataLanguage: 'de',
      MetadataCountryCode: 'DE',
    });
  });

  describe('media languages (D-066)', () => {
    const scores = (w: World, app: 'sonarr' | 'radarr') => {
      const formats = w.arr[app].coll('customformat').items;
      const profile = w.arr[app]
        .coll('qualityprofile')
        .items.find((p) => String(p['name']).startsWith('EasyArr'));
      return Object.fromEntries(
        ((profile?.['formatItems'] as Record<string, unknown>[]) ?? []).map((i) => [
          formats.find((f) => f['id'] === i['format'])?.['name'],
          i['score'],
        ]),
      );
    };

    const a = (code: string, required = false) => ({ code, required });

    it('ranks the audio languages in Sonarr + Radarr, refuses files without a must-have, Radarr takes any language', async () => {
      const { world: w, run } = setup();
      const plan = {
        ...everything,
        audio: [a('de', true), a('en', true), a('original')],
        subtitles: [a('de', true), a('en')],
      };
      expect((await run('run', plan)).failed).toEqual([]);
      for (const app of ['sonarr', 'radarr'] as const) {
        expect(scores(w, app)).toEqual({
          'EasyArr – Language: German': 6000,
          'EasyArr – Language: English': 4000,
          'EasyArr – Language: Original': 2000,
          'EasyArr – Language: none you need': -10000,
        });
        // "None you need" = neither German nor English (Original isn't a must-have).
        const none = w.arr[app]
          .coll('customformat')
          .items.find((f) => f['name'] === 'EasyArr – Language: none you need');
        expect(none?.['specifications']).toMatchObject([
          { negate: true, required: true, fields: [{ name: 'value', value: 4 }, {}] },
          { negate: true, required: true, fields: [{ name: 'value', value: 1 }, {}] },
        ]);
        // English only counts when German isn't there (the best language wins, no sums).
        const english = w.arr[app]
          .coll('customformat')
          .items.find((f) => f['name'] === 'EasyArr – Language: English');
        expect(english?.['specifications']).toMatchObject([
          { negate: false, required: false, fields: [{ name: 'value', value: 1 }, {}] },
          { negate: true, required: true, fields: [{ name: 'value', value: 4 }, {}] },
        ]);
      }
      const radarrProfile = w.arr.radarr
        .coll('qualityprofile')
        .items.find((p) => String(p['name']).startsWith('EasyArr'));
      expect(radarrProfile?.['language']).toEqual({ id: -1, name: 'Any' });
      // Recyclarr leaves these scores alone.
      expect(w.recyclarrConfig).toMatch(/except_patterns:\n\s+- "\^EasyArr – Language: "/);
      // Subtitles: the subtitle list, in order; Jellyfin plays German audio first.
      expect(w.bz.enabled).toEqual(['de', 'en']);
      expect(w.bz.profiles[0]).toMatchObject({
        name: 'German, English',
        items: [
          { id: 1, language: 'de' },
          { id: 2, language: 'en' },
        ],
      });
      expect(w.jf.userConfig).toMatchObject({
        AudioLanguagePreference: 'ger',
        PlayDefaultAudioTrack: false,
        SubtitleLanguagePreference: 'ger',
        SubtitleMode: 'Smart',
        HidePlayedInLatest: true,
      });
      // Idempotent.
      expect((await run('run', plan)).changes).toBe(0);
    });

    it('follows a changed list: new order, dropped languages score 0, Original → Jellyfin "OriginalLanguage"', async () => {
      const { world: w, run } = setup();
      await run('run', { ...everything, audio: [a('de', true), a('en'), a('original')] });
      // No must-haves any more: nothing is refused for its language, the order still counts.
      const r = await run('run', { ...everything, audio: [a('original'), a('de')], subtitles: [] });
      expect(r.failed).toEqual([]);
      expect(scores(w, 'sonarr')).toEqual({
        'EasyArr – Language: German': 2000,
        'EasyArr – Language: English': 0,
        'EasyArr – Language: Original': 4000,
        'EasyArr – Language: none you need': 0,
      });
      expect(w.jf.userConfig['AudioLanguagePreference']).toBe('OriginalLanguage');
    });

    it('no subtitle languages: Bazarr gets no profile, Jellyfin subtitle settings stay as they are', async () => {
      const { world: w, run } = setup();
      const r = await run('run', { ...everything, audio: [a('original')], subtitles: [] });
      expect(r.failed).toEqual([]);
      expect(w.bz.profiles).toEqual([]);
      expect(w.jf.userConfig).toMatchObject({
        AudioLanguagePreference: 'OriginalLanguage',
        SubtitleMode: 'Default',
        SubtitleLanguagePreference: null,
      });
      // No must-have audio: nothing is refused for its language.
      expect(
        w.arr.radarr
          .coll('customformat')
          .items.some((f) => f['name'] === 'EasyArr – Language: none you need'),
      ).toBe(false);
    });

    it('a Recyclarr sync putting "Original" back is undone in the same run', async () => {
      const { world: w, run } = setup();
      await run();
      await run('run', { ...everything, quality: 'best' }); // new preset → sync
      const profile = w.arr.radarr
        .coll('qualityprofile')
        .items.find((p) => p['name'] === 'EasyArr (Best quality)');
      expect(profile?.['language']).toEqual({ id: -1, name: 'Any' });
    });
  });

  describe('Bazarr follows libraries and subtitle languages chosen later (D-100)', () => {
    const use = (w: World) => ({
      sonarr: w.bz.settings['settings-general-use_sonarr'],
      radarr: w.bz.settings['settings-general-use_radarr'],
    });

    it('connects Sonarr when TV is switched on after a movies-only setup', async () => {
      const { world: w, run } = setup();
      const moviesOnly = { ...everything, libraries: { movies: true, tv: false, music: false } };
      expect((await run('run', moviesOnly)).failed).toEqual([]);
      expect(use(w)).toEqual({ sonarr: 'false', radarr: 'true' });

      expect((await run('run', everything)).failed).toEqual([]);
      expect(use(w)).toEqual({ sonarr: 'true', radarr: 'true' });
      expect(w.bz.settings['settings-general-serie_default_profile']).toBe('1');
    });

    it('creates the subtitle profile when languages are added after a setup without any', async () => {
      const { world: w, run } = setup();
      expect((await run('run', { ...everything, subtitles: [] })).failed).toEqual([]);
      expect(w.bz.profiles).toEqual([]);

      const r = await run('run', { ...everything, subtitles: [{ code: 'de', required: false }] });
      expect(r.failed).toEqual([]);
      expect(w.bz.profiles).toHaveLength(1);
      expect(w.bz.profiles[0]).toMatchObject({ name: 'German', items: [{ language: 'de' }] });
      expect(w.bz.settings).toMatchObject({
        'settings-general-serie_default_enabled': 'true',
        'settings-general-serie_default_profile': '1',
        'settings-general-movie_default_profile': '1',
      });
    });

    it("keeps the user's own profile and default choice on an install wired before D-100", async () => {
      const w = new World();
      w.bz.profiles = [
        { ...languageProfile(1, 'English', ['en']), originalFormat: 0 },
        { ...languageProfile(3, 'Mine', ['fr']), originalFormat: null },
      ];
      w.bz.settings['settings-general-use_radarr'] = 'true';
      w.bz.settings['settings-general-serie_default_profile'] = '3';
      w.bz.settings['settings-general-movie_default_profile'] = '3';
      const { store, run } = setup(w);
      store.applied.push('bazarr.languageProfile', 'bazarr.connect');

      expect((await run('run', everything)).failed).toEqual([]);
      expect(w.bz.profiles.map((p) => p['profileId'])).toEqual([1, 3]);
      expect(w.bz.settings['settings-general-serie_default_profile']).toBe('3');
      expect(w.bz.settings['settings-general-movie_default_profile']).toBe('3');
      expect(use(w)).toEqual({ sonarr: 'true', radarr: 'true' });
    });

    it('applies each setting once: the user can switch a connection off again', async () => {
      const { world: w, run } = setup();
      await run();
      w.bz.settings['settings-general-use_sonarr'] = 'false';
      w.bz.settings['settings-general-serie_default_profile'] = '';
      expect((await run('repair')).failed).toEqual([]);
      expect(w.bz.settings['settings-general-use_sonarr']).toBe('false');
      expect(w.bz.settings['settings-general-serie_default_profile']).toBe('');
    });
  });

  describe('Bazarr and Jellyfin follow a language change, never over a change by hand (#7)', () => {
    const plan = (code: string, country: string, subtitles = [code]): WiringPlan => ({
      ...everything,
      subtitles: subtitles.map((c) => ({ code: c, required: false })),
      language: code,
      country,
    });
    const en = plan('en', 'US');
    const de = plan('de', 'DE');
    const fr = plan('fr', 'FR');
    const options = (w: World, name: string) =>
      w.jf.libs.find((l) => l['Name'] === name)?.['LibraryOptions'] as Json;
    const metadata = (w: World) =>
      Object.fromEntries(
        w.jf.libs.map((l) => {
          const o = l['LibraryOptions'] as Json;
          return [
            l['Name'],
            `${String(o['PreferredMetadataLanguage'])}-${String(o['MetadataCountryCode'])}`,
          ];
        }),
      );
    const all = (v: string) => ({ Movies: v, Shows: v, Music: v });
    const subtitles = (w: World) =>
      w.bz.profiles.map((p) => [
        p['profileId'],
        p['name'],
        ...(p['items'] as Json[]).map((i) => i['language']),
      ]);
    /** An install as v0.1.0 left it: nothing recorded about the values it wrote. */
    const asOldVersion = (store: MemoryLedger) => {
      store.ledger = store.ledger
        .filter((e) => e.service !== 'bazarr')
        .map((e) => ({ ...e, written: undefined }));
    };

    it('updates both on every change, and changes nothing on the next run', async () => {
      const { world: w, run } = setup();
      await run('run', en);
      options(w, 'Movies')['SaveLocalMetadata'] = true; // the user's, posted back unchanged
      for (const [p, code, country, name] of [
        [de, 'de', 'DE', 'German'],
        [fr, 'fr', 'FR', 'French'],
        [en, 'en', 'US', 'English'],
      ] as const) {
        expect((await run('run', p)).failed).toEqual([]);
        expect(metadata(w)).toEqual(all(`${code}-${country}`));
        expect(subtitles(w)).toEqual([[1, name, code]]);
        expect(await run('run', p)).toMatchObject({ failed: [], changes: 0 });
      }
      expect(options(w, 'Movies')).toMatchObject({
        SaveLocalMetadata: true,
        EnableRealtimeMonitor: true,
        PathInfos: [{ Path: '/data/media/movies' }],
      });
    });

    it('still follows after a rollback to v0.1.0, which drops the notes and keeps the entries', async () => {
      const { world: w, store, run } = setup();
      const rollback = () => {
        store.ledger = store.ledger.map((e) => ({ ...e, written: undefined }));
      };
      await run('run', en);
      rollback();
      expect((await run('run', de)).failed).toEqual([]);
      expect(subtitles(w)).toEqual([[1, 'German', 'de']]);
      // The same when the language was changed before the rollback.
      rollback();
      expect((await run('run', fr)).failed).toEqual([]);
      expect(subtitles(w)).toEqual([[1, 'French', 'fr']]);
      // Also when the languages were removed: that list is never noted as set up.
      await run('run', plan('fr', 'FR', []));
      rollback();
      expect((await run('run', fr)).failed).toEqual([]);
      expect(subtitles(w)).toEqual([[1, 'French', 'fr']]);
      // A change by hand still stays.
      Object.assign(((w.bz.profiles[0] as Json)['items'] as Json[])[0] ?? {}, { hi: 'True' });
      rollback();
      expect((await run('run', en)).failed).toEqual([]);
      expect(subtitles(w)).toEqual([[1, 'French', 'fr']]);
    });

    it('keeps values changed by hand, also when EasyArr later gets the same value', async () => {
      const { world: w, run } = setup();
      await run('run', en);
      options(w, 'Shows')['PreferredMetadataLanguage'] = 'de';
      options(w, 'Shows')['MetadataCountryCode'] = 'DE';
      options(w, 'Music')['MetadataCountryCode'] = 'GB';
      const mine = w.bz.profiles[0] as Json;
      Object.assign((mine['items'] as Json[])[0] ?? {}, { hi: 'True' });
      for (const p of [de, fr]) expect((await run('run', p)).failed).toEqual([]);
      expect(metadata(w)).toEqual({ Movies: 'fr-FR', Shows: 'de-DE', Music: 'en-GB' });
      expect(w.bz.profiles).toEqual([mine]);
    });

    it("leaves the user's own Bazarr profiles and enabled languages alone", async () => {
      const { world: w, run } = setup();
      await run('run', en);
      const own = {
        ...languageProfile(2, 'Kids', ['it']),
        cutoff: 65535,
        mustContain: ['x'],
        originalFormat: null,
        tag: 'kids',
      };
      w.bz.profiles.unshift(own);
      w.bz.enabled.push('it');
      expect((await run('run', de)).failed).toEqual([]);
      expect(w.bz.profiles[0]).toEqual(own);
      expect(subtitles(w)).toEqual([
        [2, 'Kids', 'it'],
        [1, 'German', 'de'],
      ]);
      expect([...w.bz.enabled].sort()).toEqual(['de', 'en', 'it']);
    });

    it('never touches a profile or library the user made before EasyArr', async () => {
      const w = new World();
      w.bz.profiles = [{ ...languageProfile(1, 'English', ['en']), originalFormat: 0 }];
      w.jf.wizardDone = true;
      w.jf.user = { name: 'owner', pw: 'correct horse' };
      w.jf.libs.push({
        Name: 'Films',
        Locations: ['/data/media/movies'],
        CollectionType: 'movies',
        LibraryOptions: { PreferredMetadataLanguage: 'en', MetadataCountryCode: 'US' },
        ItemId: 'mine',
      });
      const { run } = setup(w);
      for (const p of [en, en, de]) expect((await run('run', p)).failed).toEqual([]);
      expect(subtitles(w)).toEqual([[1, 'English', 'en']]);
      expect(metadata(w)).toEqual({ Films: 'en-US', Shows: 'de-DE', Music: 'de-DE' });
    });

    it('does not bring back a profile the user deleted', async () => {
      const { world: w, run } = setup();
      await run('run', en);
      w.bz.profiles = [languageProfile(2, 'Mine', ['it'])];
      expect((await run('run', de)).failed).toEqual([]);
      expect(subtitles(w)).toEqual([[2, 'Mine', 'it']]);
    });

    it('empties the profile when all subtitle languages are removed, and fills it again', async () => {
      const { world: w, run } = setup();
      await run('run', en);
      expect((await run('run', plan('en', 'US', []))).failed).toEqual([]);
      expect(subtitles(w)).toEqual([[1, 'No subtitles']]);
      expect((await run('run', de)).failed).toEqual([]);
      expect(subtitles(w)).toEqual([[1, 'German', 'de']]);
    });

    it('catches up after an app was down, or answered too late, during the change', async () => {
      for (const [app, write] of [
        ['bazarr', 'POST bazarr/apps/bazarr/api/system/settings'],
        ['jellyfin', 'POST jellyfin/Library/VirtualFolders/LibraryOptions'],
      ] as const) {
        const { world: w, run } = setup();
        await run('run', en);
        const real = w[app];
        w[app] = () => [503, ''];
        expect((await run('run', de)).ok).toBe(false);
        w[app] = real;
        // The write lands, but EasyArr never hears back: still EasyArr's value.
        w.timeoutAfter = write;
        expect((await run('run', de)).failed).toMatchObject([{ error: { code: 'timeout' } }]);
        for (const p of [de, fr]) expect((await run('run', p)).failed).toEqual([]);
        expect(metadata(w)).toEqual(all('fr-FR'));
        expect(subtitles(w)).toEqual([[1, 'French', 'fr']]);
      }
    });

    it('follows a value whose first write landed after EasyArr stopped waiting', async () => {
      for (const write of [
        'POST bazarr/apps/bazarr/api/system/settings',
        'POST jellyfin/Library/VirtualFolders',
      ]) {
        const { world: w, store, run } = setup();
        w.timeoutAfter = write;
        expect((await run('run', en)).failed).toMatchObject([{ error: { code: 'timeout' } }]);
        // The languages change before EasyArr looks again.
        const r = await run('run', de);
        expect(r).toMatchObject({ failed: [], notes: [] });
        expect(metadata(w)).toEqual(all('de-DE'));
        expect(subtitles(w)).toEqual([[1, 'German', 'de']]);
        expect(store.ledger.filter((e) => e.id === '')).toEqual([]);
        expect(await run('run', de)).toMatchObject({ failed: [], changes: 0 });
      }
    });

    it("does not take the user's library for its own after Jellyfin refused one", async () => {
      const { world: w, run } = setup();
      const real = w.jellyfin;
      w.jellyfin = (m, path, ...rest) =>
        m === 'POST' && path === '/Library/VirtualFolders' ? [400, 'no'] : real(m, path, ...rest);
      expect((await run('run', en)).failed).toMatchObject([{ error: { code: 'rejected' } }]);
      w.jellyfin = real;
      w.jf.libs.push({
        Name: 'Films',
        Locations: ['/data/media/movies'],
        CollectionType: 'movies',
        LibraryOptions: { PreferredMetadataLanguage: 'en', MetadataCountryCode: 'US' },
        ItemId: 'mine',
      });
      for (const p of [en, de]) expect((await run('run', p)).failed).toEqual([]);
      expect(metadata(w)).toEqual({ Films: 'en-US', Shows: 'de-DE', Music: 'de-DE' });
    });

    it('keeps a value set back by hand after a write that landed late', async () => {
      const { world: w, run } = setup();
      await run('run', en);
      w.timeoutAfter = 'POST jellyfin/Library/VirtualFolders/LibraryOptions';
      expect((await run('run', de)).ok).toBe(false);
      expect((await run('run', de)).failed).toEqual([]);
      Object.assign(options(w, 'Movies'), {
        PreferredMetadataLanguage: 'en',
        MetadataCountryCode: 'US',
      });
      expect((await run('run', fr)).failed).toEqual([]);
      expect(metadata(w)).toEqual({ Movies: 'en-US', Shows: 'fr-FR', Music: 'fr-FR' });
    });

    it('still follows when a Bazarr update adds a setting to subtitle languages', async () => {
      const { world: w, run } = setup();
      await run('run', en);
      for (const i of (w.bz.profiles[0] as Json)['items'] as Json[]) i['new_option'] = 'False';
      expect((await run('run', de)).failed).toEqual([]);
      expect(subtitles(w)).toEqual([[1, 'German', 'de']]);
    });

    it('sets the playback languages again when an earlier choice comes back (D-138)', async () => {
      const { world: w, run } = setup();
      for (const p of [en, de, en]) expect((await run('run', p)).failed).toEqual([]);
      expect(w.jf.userConfig).toMatchObject({ SubtitleLanguagePreference: 'eng' });
      expect(await run('run', en)).toMatchObject({ failed: [], changes: 0 });
      // Chosen in Jellyfin: an earlier choice coming back does not replace it.
      w.jf.userConfig['SubtitleLanguagePreference'] = 'ita';
      await run('run', de);
      expect(w.jf.userConfig).toMatchObject({ SubtitleLanguagePreference: 'ita' });
    });

    it('stops showing subtitles by itself when all subtitle languages are removed', async () => {
      const none = plan('en', 'US', []);
      const { world: w, run } = setup();
      await run('run', en);
      await run('run', none);
      expect(w.jf.userConfig).toMatchObject({
        SubtitleLanguagePreference: null,
        SubtitleMode: 'Default',
      });
      const mine = setup();
      await mine.run('run', en);
      mine.world.jf.userConfig['SubtitleMode'] = 'Always'; // the user's
      await mine.run('run', none);
      expect(mine.world.jf.userConfig).toMatchObject({
        SubtitleLanguagePreference: 'eng',
        SubtitleMode: 'Always',
      });
    });

    it('also scores the languages in the profile of an earlier preset, which older titles use', async () => {
      const { world: w, run } = setup();
      const audio = [{ code: 'de' as const, required: false }];
      await run('run', { ...en, quality: 'balanced' });
      await run('run', { ...en, quality: 'best' });
      expect((await run('run', { ...en, quality: 'best', audio })).failed).toEqual([]);
      for (const app of ['sonarr', 'radarr'] as const) {
        const scores = w.arr[app]
          .coll('qualityprofile')
          .items.filter((p) => String(p['name']).startsWith('EasyArr'))
          .map((p) =>
            (p['formatItems'] as Json[]).filter((f) => f['score'] !== 0).map((f) => f['name']),
          );
        expect(scores).toEqual([['EasyArr – Language: German'], ['EasyArr – Language: German']]);
      }
    });

    describe('installs set up by an older version', () => {
      it('follow the next change when nothing was changed by hand', async () => {
        const { world: w, store, run } = setup();
        await run('run', en);
        asOldVersion(store);
        expect(await run('run', en)).toMatchObject({ failed: [], changes: 0 });
        expect((await run('run', de)).failed).toEqual([]);
        expect(metadata(w)).toEqual(all('de-DE'));
        expect(subtitles(w)).toEqual([[1, 'German', 'de']]);
      });

      it('keep what differs from the languages EasyArr set up', async () => {
        const { world: w, store, run } = setup();
        await run('run', en);
        asOldVersion(store);
        options(w, 'Shows')['PreferredMetadataLanguage'] = 'it';
        (w.bz.profiles[0] as Json)['cutoff'] = 65535;
        for (const p of [en, de]) expect((await run('run', p)).failed).toEqual([]);
        expect(metadata(w)).toEqual({ Movies: 'de-DE', Shows: 'it-US', Music: 'de-DE' });
        expect(subtitles(w)).toEqual([[1, 'English', 'en']]);
      });

      it('keep a value that may be the workaround for this bug', async () => {
        const { world: w, store, run } = setup();
        await run('run', en);
        asOldVersion(store);
        // en → de in the old version did not reach the apps, so the user set German there too.
        store.applied.push('bazarr.languageProfile:de', 'jellyfin.languages:original,en|de');
        w.bz.profiles = [{ ...languageProfile(1, 'German', ['de']), originalFormat: 0 }];
        for (const l of w.jf.libs)
          Object.assign(l['LibraryOptions'] as Json, {
            PreferredMetadataLanguage: 'de',
            MetadataCountryCode: 'DE',
          });
        for (const p of [de, fr]) expect((await run('run', p)).failed).toEqual([]);
        expect(metadata(w)).toEqual(all('de-DE'));
        expect(subtitles(w)).toEqual([[1, 'German', 'de']]);
      });

      it('keep everything when keys from before D-100 hide earlier language changes', async () => {
        const { world: w, store, run } = setup();
        await run('run', en);
        asOldVersion(store);
        store.applied.push('bazarr.languageProfile');
        expect((await run('run', de)).failed).toEqual([]);
        expect(metadata(w)).toEqual(all('en-US'));
        expect(subtitles(w)).toEqual([[1, 'English', 'en']]);
      });
    });
  });

  describe('Jellyseerr and Lidarr follow a preset change, never over a change by hand (D-137)', () => {
    const preset = (quality: WiringPlan['quality']): WiringPlan => ({ ...everything, quality });
    const profile = (w: World, app: 'sonarr' | 'radarr' | 'lidarr', id: unknown) =>
      w.arr[app].coll('qualityprofile').items.find((p) => p['id'] === id)?.['name'];
    /** What new requests and new artists get, by name. */
    const used = (w: World) => ({
      shows: profile(w, 'sonarr', w.seerr.sonarr.items[0]?.['activeProfileId']),
      movies: profile(w, 'radarr', w.seerr.radarr.items[0]?.['activeProfileId']),
      music: profile(
        w,
        'lidarr',
        w.arr.lidarr.coll('rootfolder').items[0]?.['defaultQualityProfileId'],
      ),
    });
    const all = (name: string) => ({ shows: name, movies: name, music: name });
    const choose = (w: World, name: string) => {
      const id = (app: 'sonarr' | 'lidarr') =>
        w.arr[app].coll('qualityprofile').items.find((p) => p['name'] === name)?.['id'];
      Object.assign(w.seerr.sonarr.items[0] as Json, {
        activeProfileId: id('sonarr'),
        activeProfileName: name,
      });
      Object.assign(w.arr.lidarr.coll('rootfolder').items[0] as Json, {
        defaultQualityProfileId: id('lidarr'),
      });
    };
    /** An install as v0.1.0 left it: nothing recorded about the values it wrote. */
    const asOldVersion = (store: MemoryLedger) => {
      store.ledger = store.ledger.map((e) => ({ ...e, written: undefined }));
    };

    it('updates both on every change, and changes nothing on the next run', async () => {
      const { world: w, run } = setup();
      await run('run', preset('balanced'));
      Object.assign(w.seerr.sonarr.items[0] as Json, { tagRequests: true }); // the user's
      for (const [quality, name] of [
        ['best', 'EasyArr (Best quality)'],
        ['small', 'EasyArr (Save space)'],
        ['balanced', 'EasyArr (Balanced)'],
      ] as const) {
        expect((await run('run', preset(quality))).failed).toEqual([]);
        expect(used(w)).toEqual(all(name));
        expect(w.seerr.sonarr.items[0]).toMatchObject({
          activeProfileName: name,
          tagRequests: true,
        });
        expect(await run('run', preset(quality))).toMatchObject({ failed: [], changes: 0 });
      }
    });

    it('shows the new name when Recyclarr renames the profile in use (balanced and small share one)', async () => {
      const { world: w, run } = setup();
      await run('run', preset('balanced'));
      const id = w.seerr.sonarr.items[0]?.['activeProfileId'];
      Object.assign(w.seerr.sonarr.items[0] as Json, { activeProfileName: 'EasyArr (Save space)' });
      expect(await run('run', preset('balanced'))).toMatchObject({ failed: [], changes: 1 });
      expect(w.seerr.sonarr.items[0]).toMatchObject({
        activeProfileId: id,
        activeProfileName: 'EasyArr (Balanced)',
      });
    });

    it('keeps a profile chosen by hand', async () => {
      const { world: w, run } = setup();
      await run('run', preset('balanced'));
      choose(w, 'Any');
      for (const mode of ['run', 'repair'] as const)
        expect((await run(mode, preset('best'))).failed).toEqual([]);
      expect(used(w)).toEqual({ shows: 'Any', movies: 'EasyArr (Best quality)', music: 'Any' });
    });

    it('gets the EasyArr profile later when Recyclarr could not make it at first', async () => {
      const { world: w, run } = setup();
      w.recyclarrFailures = 1;
      await run('run', preset('balanced'));
      expect(used(w)).toMatchObject({ shows: 'HD-1080p', movies: 'HD-1080p' });
      expect((await run('run', preset('balanced'))).failed).toEqual([]);
      expect(used(w)).toEqual(all('EasyArr (Balanced)'));
    });

    it('repairs an install of v0.1.0 that changed its preset, but not a choice by hand', async () => {
      for (const byHand of [null, 'Any']) {
        const { world: w, store, run } = setup();
        await run('run', preset('balanced'));
        const before = structuredClone([
          w.seerr.sonarr.items,
          w.arr.lidarr.coll('rootfolder').items,
        ]);
        await run('run', preset('small'));
        // v0.1.0 made the new profiles and left Jellyseerr and Lidarr's folder as they were.
        [w.seerr.sonarr.items, w.arr.lidarr.coll('rootfolder').items] = before as [Json[], Json[]];
        asOldVersion(store);
        if (byHand) choose(w, byHand);
        expect((await run('run', preset('small'))).failed).toEqual([]);
        const name = byHand ?? 'EasyArr (Save space)';
        expect(used(w)).toMatchObject({ shows: name, music: name });
      }
    });
  });

  const usenetPlan: WiringPlan = {
    ...everything,
    torrents: false,
    usenetServers: [
      {
        id: 'news',
        preset: null,
        host: FAKE_USENET_HOST,
        port: 563,
        ssl: true,
        username: 'me',
        connections: 20,
      },
    ],
    usenetIndexers: [
      {
        id: 'geek',
        preset: 'nzbgeek',
        name: 'NZBgeek',
        url: 'https://api.nzbgeek.info',
        apiPath: '/api',
      },
    ],
  };

  it('adds the news servers to SABnzbd and the indexers to Prowlarr (step 6), once', async () => {
    const w = new World();
    w.usenetSecrets = {
      servers: { news: FAKE_USENET_PASSWORD },
      indexers: { geek: FAKE_INDEXER_KEY },
    };
    const { store, run } = setup(w);
    const r = await run('run', usenetPlan);
    expect(r.failed).toEqual([]);
    expect(w.sab.servers).toEqual([
      expect.objectContaining({ name: FAKE_USENET_HOST, port: 563, connections: 20 }),
    ]);
    expect(w.sab.passwords[FAKE_USENET_HOST]).toBe(FAKE_USENET_PASSWORD);
    const indexers = w.arr.prowlarr.coll('indexer').items;
    expect(indexers).toHaveLength(1);
    expect(indexers[0]).toMatchObject({
      name: 'EasyArr – NZBgeek',
      implementation: 'Newznab',
      redirect: true,
      enable: true,
    });
    const fields = indexers[0]?.['fields'] as Json[];
    expect(fields.find((f) => f['name'] === 'baseUrl')?.['value']).toBe('https://api.nzbgeek.info');
    expect(store.ledger.map((e) => e.key)).toEqual(
      expect.arrayContaining(['sabnzbd.server.news', 'prowlarr.indexer.geek']),
    );

    const again = await run('run', usenetPlan);
    expect(again.changes).toBe(0);
    expect(w.sab.servers).toHaveLength(1);
    expect(w.arr.prowlarr.coll('indexer').items).toHaveLength(1);
  });

  it('a wrong indexer API key fails that step with the reason Prowlarr gives; the rest works', async () => {
    const w = new World();
    w.usenetSecrets = { servers: { news: FAKE_USENET_PASSWORD }, indexers: { geek: 'wrong' } };
    const { run } = setup(w);
    const r = await run('run', usenetPlan);
    expect(r.ok).toBe(false);
    expect(r.failed).toEqual([
      expect.objectContaining({
        step: 'prowlarr.indexers',
        error: expect.objectContaining({ details: ['ApiKey: Invalid API Key'] }),
      }),
    ]);
    expect(w.sab.servers).toHaveLength(1);
    expect(w.arr.sonarr.coll('downloadclient').items).toHaveLength(1);
  });

  it('a Usenet server the user already added for the same host is adopted', async () => {
    const w = new World();
    w.usenetSecrets = {
      servers: { news: FAKE_USENET_PASSWORD },
      indexers: { geek: FAKE_INDEXER_KEY },
    };
    w.sab.servers = [{ name: 'my-server', host: FAKE_USENET_HOST.toUpperCase(), port: 563 }];
    const { store, run } = setup(w);
    expect((await run('run', usenetPlan)).ok).toBe(true);
    expect(w.sab.servers).toHaveLength(1);
    expect(store.ledger.find((e) => e.key === 'sabnzbd.server.news')).toMatchObject({
      id: 'my-server',
      adopted: true,
    });
  });

  describe('a Usenet server or indexer taken out of the wizard (#5)', () => {
    const news = usenetPlan.usenetServers[0] as WiringPlan['usenetServers'][number];
    const geek = usenetPlan.usenetIndexers[0] as WiringPlan['usenetIndexers'][number];
    const backup = { ...news, id: 'backup', preset: null, host: 'backup.example.com' };
    const slug = { ...geek, id: 'slug', preset: null, name: 'Slug', url: 'https://slug.example' };
    const both: WiringPlan = {
      ...usenetPlan,
      usenetServers: [news, backup],
      usenetIndexers: [geek, slug],
    };
    const without: WiringPlan = { ...both, usenetServers: [backup], usenetIndexers: [slug] };

    async function wired() {
      const w = new World();
      w.usenetSecrets = {
        servers: { news: FAKE_USENET_PASSWORD, backup: 'backup-password' },
        indexers: { geek: FAKE_INDEXER_KEY, slug: FAKE_INDEXER_KEY },
      };
      const s = setup(w);
      expect((await s.run('run', both)).failed).toEqual([]);
      const indexers = w.arr.prowlarr.coll('indexer');
      return {
        ...s,
        w,
        servers: () => w.sab.servers.map((x) => x['host']),
        indexers: () => indexers.items.map((x) => x['name']),
        server: () => w.sab.servers.find((x) => x['host'] === FAKE_USENET_HOST) as Json,
        indexer: () => indexers.items.find((x) => x['name'] === 'EasyArr – NZBgeek') as Json,
        keys: () =>
          s.store.ledger
            .map((e) => e.key)
            .filter((k) => /^(sabnzbd\.server|prowlarr\.indexer)\./.test(k)),
      };
    }

    it('is removed from SABnzbd and Prowlarr; everything else stays', async () => {
      const t = await wired();
      t.w.sab.servers.push({ name: 'mine', host: 'mine.example' });
      t.w.arr.prowlarr.coll('indexer').add({ name: 'Mine', implementation: 'Newznab', fields: [] });
      const r = await t.run('run', without);
      expect(r).toMatchObject({ failed: [], changes: 2 });
      expect(r.notes).toEqual([
        { code: 'removed', name: FAKE_USENET_HOST },
        { code: 'removed', name: 'EasyArr – NZBgeek' },
      ]);
      expect(t.servers()).toEqual(['backup.example.com', 'mine.example']);
      expect(t.indexers()).toEqual(['EasyArr – Slug', 'Mine']);
      expect(t.keys()).toEqual(['sabnzbd.server.backup', 'prowlarr.indexer.slug']);
      expect(await t.run('run', without)).toMatchObject({ changes: 0, notes: [] });
    });

    it.each<[string, (t: Awaited<ReturnType<typeof wired>>) => void]>([
      [
        'renamed by hand',
        (t) => {
          t.server()['displayname'] = 'My news';
          t.indexer()['name'] = 'EasyArr – NZBgeek (mine)';
        },
      ],
      [
        'with a setting changed by hand',
        (t) => {
          t.server()['priority'] = 1;
          const fields = t.indexer()['fields'] as Json[];
          Object.assign(fields.find((f) => f['name'] === 'vipExpiration') as Json, {
            value: '2027-01-01',
          });
        },
      ],
      [
        'deleted and added again by hand (same name or id)',
        (t) => {
          t.server()['username'] = 'someone';
          t.indexer()['added'] = '2020-01-01T00:00:00Z';
        },
      ],
      [
        'only adopted by EasyArr',
        (t) => {
          t.store.ledger = t.store.ledger.map((e) => ({ ...e, adopted: true }));
        },
      ],
      [
        'recorded by an EasyArr version without fingerprints',
        (t) => {
          t.store.ledger = t.store.ledger.map((e) => ({
            ...e,
            target: undefined,
            fingerprint: undefined,
          }));
        },
      ],
    ])('stays when it was %s, and is the user’s from then on', async (_name, change) => {
      const t = await wired();
      change(t);
      const before = structuredClone([t.w.sab.servers, t.w.arr.prowlarr.coll('indexer').items]);
      const r = await t.run('run', without);
      expect(r).toMatchObject({ failed: [], changes: 0 });
      expect(r.notes.map((n) => n.code)).toEqual(['kept', 'kept']);
      expect(await t.run('repair', without)).toMatchObject({ failed: [], notes: [] });
      expect([t.w.sab.servers, t.w.arr.prowlarr.coll('indexer').items]).toEqual(before);
      expect(t.keys()).toEqual(['sabnzbd.server.backup', 'prowlarr.indexer.slug']);
    });

    it('is removed also when an app update added settings', async () => {
      const t = await wired();
      t.server()['new_option'] = 0;
      t.indexer()['newOption'] = false;
      (t.indexer()['fields'] as Json[]).push({ name: 'baseSettings.queryTimeout', value: null });
      expect(await t.run('run', without)).toMatchObject({ failed: [], changes: 2 });
      expect(t.servers()).toEqual(['backup.example.com']);
      expect(t.indexers()).toEqual(['EasyArr – Slug']);
    });

    it('is only forgotten when the user deleted it in the app already', async () => {
      const t = await wired();
      t.w.sab.servers = t.w.sab.servers.filter((x) => x !== t.server());
      t.w.arr.prowlarr.coll('indexer').remove(t.indexer()['id'] as number);
      expect(await t.run('run', without)).toMatchObject({ failed: [], changes: 0, notes: [] });
      expect(t.keys()).toEqual(['sabnzbd.server.backup', 'prowlarr.indexer.slug']);
    });

    it('is removed by the next run when the app was down or refused', async () => {
      const t = await wired();
      const real = [t.w.sabnzbd, t.w.arr.prowlarr.handle] as const;
      t.w.sabnzbd = (m, p, q, b, h) =>
        q.get('mode') === 'del_config'
          ? [200, { status: false, error: 'Config is locked' }]
          : real[0](m, p, q, b, h);
      t.w.arr.prowlarr.handle = () => [503, ''];
      const r = await t.run('run', without);
      expect(r.ok).toBe(false);
      expect((r.failed as { step: string }[]).map((f) => f.step)).toEqual(
        expect.arrayContaining(['sabnzbd.setup', 'prowlarr.indexers']),
      );
      expect(t.keys()).toHaveLength(4);
      [t.w.sabnzbd, t.w.arr.prowlarr.handle] = real;
      expect(await t.run('run', without)).toMatchObject({ failed: [], changes: 2 });
      expect(t.servers()).toEqual(['backup.example.com']);
      expect(t.indexers()).toEqual(['EasyArr – Slug']);
    });

    it('is replaced when its wizard entry now points somewhere else', async () => {
      const t = await wired();
      const r = await t.run('run', {
        ...both,
        usenetServers: [{ ...news, preset: null, host: 'new.example.com' }, backup],
        usenetIndexers: [{ ...geek, preset: null, url: 'https://new.example' }, slug],
      });
      expect(r).toMatchObject({ failed: [], changes: 4 });
      expect(t.servers().sort()).toEqual(['backup.example.com', 'new.example.com']);
      expect(fieldOf(t.indexer(), 'baseUrl')).toBe('https://new.example');
      expect(t.w.arr.prowlarr.coll('indexer').items).toHaveLength(2);
    });

    it('is made new with the new login when a new entry has the same host', async () => {
      const t = await wired();
      t.w.usenetSecrets.servers = { again: 'new-password', backup: 'backup-password' };
      await t.run('run', { ...both, usenetServers: [{ ...news, id: 'again' }, backup] });
      expect(t.w.sab.servers).toHaveLength(2);
      expect(t.w.sab.passwords[FAKE_USENET_HOST]).toBe('new-password');
      expect(t.store.ledger.find((e) => e.key === 'sabnzbd.server.again')?.adopted).toBe(false);
    });

    it('is made new for a second entry that shared it', async () => {
      const t = await wired();
      const twin = { ...news, id: 'twin', username: 'twin' };
      t.w.usenetSecrets.servers['twin'] = 'twin-password';
      await t.run('run', { ...both, usenetServers: [news, twin, backup] });
      expect(t.w.sab.servers).toHaveLength(2);
      const r = await t.run('run', { ...both, usenetServers: [twin, backup] });
      expect(r.failed).toEqual([]);
      expect(t.server()).toMatchObject({ username: 'twin' });
    });

    it('never overwrites a server whose name is taken but whose host the user changed', async () => {
      const t = await wired();
      t.server()['host'] = 'eu.example.com';
      await t.run('run', without);
      await t.run('run', both);
      expect(t.servers().sort()).toEqual(['backup.example.com', 'eu.example.com']);
    });

    it('an older ledger learns what an entry points at, so a replaced server gets added', async () => {
      const t = await wired();
      t.store.ledger = t.store.ledger.map((e) => ({
        ...e,
        target: undefined,
        fingerprint: undefined,
      }));
      expect((await t.run('run', both)).changes).toBe(0);
      const moved = { ...news, preset: null, host: 'new.example.com' };
      const r = await t.run('run', { ...both, usenetServers: [moved, backup] });
      expect(r.notes).toEqual([{ code: 'kept', name: FAKE_USENET_HOST }]);
      expect(t.servers()).toContain('new.example.com');
    });

    it('keeps an indexer changed by hand, and adds the new address under a free name', async () => {
      const t = await wired();
      t.indexer()['priority'] = 1;
      const moved = {
        ...both,
        usenetIndexers: [{ ...geek, preset: null, url: 'https://new.example' }, slug],
      };
      const r = await t.run('run', moved);
      expect(r).toMatchObject({ failed: [], changes: 1 });
      expect(r.notes).toEqual([{ code: 'kept', name: 'EasyArr – NZBgeek' }]);
      expect(t.indexers()).toEqual([
        'EasyArr – NZBgeek',
        'EasyArr – Slug',
        'EasyArr – NZBgeek (2)',
      ]);
      expect(await t.run('repair', moved)).toMatchObject({ failed: [], notes: [] });
      expect(t.indexers()).toHaveLength(3);
    });

    it('an entry replaced before the update: the server is added, the indexer stays as it is', async () => {
      const t = await wired();
      t.store.ledger = t.store.ledger.map((e) => ({
        ...e,
        target: undefined,
        fingerprint: undefined,
      }));
      const r = await t.run('run', {
        ...both,
        usenetServers: [{ ...news, preset: null, host: 'new.example.com' }, backup],
        usenetIndexers: [{ ...geek, preset: null, url: 'https://new.example' }, slug],
      });
      expect(r.failed).toEqual([]);
      expect(t.servers()).toContain('new.example.com');
      // An indexer's id does not tell its old address, so nothing may be noted about it.
      expect(t.store.ledger.find((e) => e.key === 'prowlarr.indexer.geek')?.target).toBeUndefined();
      expect(t.store.ledger.find((e) => e.key === 'prowlarr.indexer.slug')?.target).toBeDefined();
    });

    it('stays when the lists are empty (unreadable answers) or Usenet is off', async () => {
      const t = await wired();
      const empty = { ...both, usenetServers: [], usenetIndexers: [] };
      await t.run('run', empty);
      await t.run('run', { ...empty, usenet: false });
      expect(t.servers()).toHaveLength(2);
      expect(t.indexers()).toHaveLength(2);
      expect(t.keys()).toHaveLength(4);
    });
  });

  it("puts a sign-in hint on Jellyfin's login page once, keeps other branding and the user's own text", async () => {
    const { world: w, run } = setup();
    await run();
    expect(w.jf.branding).toEqual({
      SplashscreenEnabled: false,
      LoginDisclaimer: expect.stringContaining('your **EasyArr username and password**'),
    });
    // The user clears or rewrites it: EasyArr never puts it back, not even on repair.
    w.jf.branding = { SplashscreenEnabled: true, LoginDisclaimer: 'Family server' };
    const again = await run('repair');
    expect(again.failed).toEqual([]);
    expect(w.jf.branding).toEqual({ SplashscreenEnabled: true, LoginDisclaimer: 'Family server' });
  });

  it('leaves a login text that was already in Jellyfin before the first run', async () => {
    const w = new World();
    w.jf.branding = { SplashscreenEnabled: false, LoginDisclaimer: 'Ask Dad for an account' };
    const { run } = setup(w);
    await run();
    expect(w.jf.branding['LoginDisclaimer']).toBe('Ask Dad for an account');
  });

  it('a Jellyfin set up with another account is a clear error, and other steps still run', async () => {
    const w = new World();
    w.jf.wizardDone = true;
    w.jf.user = { name: 'someone', pw: 'else' };
    const { run } = setup(w);
    const r = await run();
    expect(r.ok).toBe(false);
    expect(r.failed).toEqual([
      expect.objectContaining({
        step: 'jellyfin.setup',
        error: expect.objectContaining({ details: ['jellyfin_other_account'] }),
      }),
      expect.objectContaining({ step: 'jellyseerr.setup' }),
    ]);
    expect(w.arr.sonarr.coll('rootfolder').items).toHaveLength(1);
    expect(w.cu.setup).toBe(true);
  });

  it('a step that fails half-way still reports its notes and changes', async () => {
    const { world: w, run } = setup();
    w.arr.sonarr.reject = 'Sabnzbd'; // Sonarr refuses its SABnzbd connection (like a missing category)
    await run();
    const qbt = w.arr.sonarr
      .coll('downloadclient')
      .items.find((c) => c['implementation'] === 'QBittorrent');
    w.arr.sonarr.coll('downloadclient').remove(qbt?.['id'] as number);
    const r = await run();
    const failed = r.failed as { step: string; notes?: { code: string }[]; error?: unknown }[];
    expect(failed.map((f) => f.step)).toEqual(['sonarr.connect']);
    expect(failed[0]).toMatchObject({
      error: { details: ['TvCategory: Category does not exist'] },
    });
    expect(failed[0]?.notes).toEqual([expect.objectContaining({ code: 'deleted_by_user' })]);
  });

  describe('a Usenet server or indexer changed in Settings (D-139)', () => {
    const news = usenetPlan.usenetServers[0] as WiringPlan['usenetServers'][number];
    const geek = usenetPlan.usenetIndexers[0] as WiringPlan['usenetIndexers'][number];
    const changed: WiringPlan = {
      ...usenetPlan,
      usenetServers: [{ ...news, port: 119, ssl: false, username: 'you', connections: 8 }],
      usenetIndexers: [{ ...geek, name: 'Geek', apiPath: '/newznab' }],
    };
    async function wired() {
      const w = new World();
      w.usenetSecrets = {
        servers: { news: FAKE_USENET_PASSWORD },
        indexers: { geek: FAKE_INDEXER_KEY },
      };
      const s = setup(w);
      expect((await s.run('run', usenetPlan)).failed).toEqual([]);
      return {
        ...s,
        w,
        server: () => w.sab.servers[0] as Json,
        indexer: () => w.arr.prowlarr.coll('indexer').items[0] as Json,
      };
    }

    it('gets the new login and settings, and can still be removed later', async () => {
      const t = await wired();
      t.w.usenetSecrets.servers['news'] = 'new-password';
      expect(await t.run('run', changed)).toMatchObject({ failed: [], changes: 2 });
      expect(t.server()).toMatchObject({ port: 119, ssl: 0, username: 'you', connections: 8 });
      expect(t.w.sab.passwords[FAKE_USENET_HOST]).toBe('new-password');
      expect(t.indexer()['name']).toBe('EasyArr – Geek');
      expect(fieldOf(t.indexer(), 'apiPath')).toBe('/newznab');
      expect(fieldOf(t.indexer(), 'apiKey')).toBe(FAKE_INDEXER_KEY);
      expect(await t.run('run', changed)).toMatchObject({ failed: [], changes: 0 });
      expect(JSON.stringify(t.store.ledger)).not.toContain('new-password');
      const other = { ...news, id: 'other', preset: null, host: 'other.example.com' };
      t.w.usenetSecrets.servers['other'] = 'x';
      const r = await t.run('run', { ...changed, usenetServers: [other] });
      expect(r.notes).toEqual([{ code: 'removed', name: FAKE_USENET_HOST }]);
    });

    it.each([
      ['can still be removed', false, 'removed'],
      ['stays when the user had changed it before', true, 'kept'],
    ])('a change that lands without an answer: the indexer %s', async (_name, edited, code) => {
      const t = await wired();
      if (edited) t.indexer()['priority'] = 1;
      const real = t.w.arr.prowlarr.handle;
      t.w.arr.prowlarr.handle = (m, ...rest) => {
        const answer = real(m, ...rest);
        return m === 'PUT' ? [504, ''] : answer;
      };
      expect((await t.run('run', changed)).ok).toBe(false);
      t.w.arr.prowlarr.handle = real;
      expect(await t.run('run', changed)).toMatchObject({ failed: [], changes: 0 });
      const other = { ...geek, id: 'other', preset: null, url: 'https://other.example' };
      t.w.usenetSecrets.indexers['other'] = FAKE_INDEXER_KEY;
      const r = await t.run('run', { ...changed, usenetIndexers: [other] });
      expect(r.notes).toEqual([{ code, name: 'EasyArr – NZBgeek' }]);
    });

    it('keeps manual edits even after the wizard briefly matches them', async () => {
      const t = await wired();
      t.server()['connections'] = 8;
      t.indexer()['name'] = 'EasyArr – Geek';
      for (const plan of [changed, usenetPlan])
        expect((await t.run('run', plan)).failed).toEqual([]);
      expect(t.server()).toMatchObject({ port: news.port, connections: 8 });
      expect(t.indexer()['name']).toBe('EasyArr – Geek');
      expect(fieldOf(t.indexer(), 'apiPath')).toBe(geek.apiPath);
    });

    it('keeps what the user changed in the app', async () => {
      const t = await wired();
      Object.assign(t.server(), { connections: 5, priority: 1, quota: '500 G' });
      t.indexer()['name'] = 'Mine';
      t.w.usenetSecrets.servers['news'] = 'new-password';
      expect((await t.run('run', changed)).failed).toEqual([]);
      expect(t.server()).toMatchObject({ connections: 5, priority: 1, port: 119 });
      expect(t.server()).toMatchObject({ quota: '500 G', usage_at_start: 0 });
      expect(t.w.sab.passwords[FAKE_USENET_HOST]).toBe('new-password');
      expect(t.indexer()['name']).toBe('Mine');
      expect(fieldOf(t.indexer(), 'apiPath')).toBe('/newznab');
    });

    it('fails with the reason of Prowlarr until the new API key is right', async () => {
      const t = await wired();
      t.w.usenetSecrets.indexers['geek'] = 'wrong';
      for (let i = 0; i < 2; i++)
        expect((await t.run('run', usenetPlan)).failed).toMatchObject([
          { step: 'prowlarr.indexers', error: { details: ['ApiKey: Invalid API Key'] } },
        ]);
      expect(fieldOf(t.indexer(), 'apiKey')).toBe(FAKE_INDEXER_KEY);
      t.w.usenetSecrets.indexers['geek'] = FAKE_INDEXER_KEY;
      expect((await t.run('run', usenetPlan)).failed).toEqual([]);
      expect(await t.run('run', usenetPlan)).toMatchObject({ failed: [], changes: 0 });
    });

    it('follows from the next change on after an update from an older version', async () => {
      const t = await wired();
      t.store.ledger = t.store.ledger.map((e) => ({ ...e, written: undefined }));
      // Changed in EasyArr and in the app before the update: nobody can tell who set what.
      t.w.usenetSecrets.servers['news'] = 'typed-before';
      expect(await t.run('run', usenetPlan)).toMatchObject({ failed: [], changes: 0 });
      expect(t.w.sab.passwords[FAKE_USENET_HOST]).toBe(FAKE_USENET_PASSWORD);
      t.w.usenetSecrets.servers['news'] = 'new-password';
      expect((await t.run('run', changed)).failed).toEqual([]);
      expect(t.w.sab.passwords[FAKE_USENET_HOST]).toBe('new-password');
      expect(t.server()).toMatchObject({ port: 119 });
    });

    it('leaves a server or indexer alone that the user added', async () => {
      const t = await wired();
      t.store.ledger = t.store.ledger.map((e) => ({ ...e, written: undefined, adopted: true }));
      const before = structuredClone([t.server(), t.indexer()]);
      for (const p of [usenetPlan, changed]) await t.run('run', p);
      expect([t.server(), t.indexer()]).toEqual(before);
    });
  });

  describe('Cleanuparr Seeker for a library switched on later (D-140)', () => {
    const libraries = (tv: boolean, movies: boolean): WiringPlan => ({
      ...everything,
      libraries: { tv, movies, music: false },
    });
    const enabled = (w: World) =>
      Object.fromEntries(
        Object.entries(w.cu.seekerInstances).map(([k, v]) => [k.split('-')[1], v['enabled']]),
      );

    it('searches for it too, but never again after the user switched one off', async () => {
      const { world: w, run } = setup();
      await run('run', libraries(true, false));
      await run('run', libraries(true, true));
      expect(enabled(w)).toEqual({ sonarr: true, radarr: true });
      for (const i of Object.values(w.cu.seekerInstances)) i['enabled'] = false;
      expect(await run('run', libraries(true, true))).toMatchObject({ failed: [], changes: 0 });
      expect(enabled(w)).toEqual({ sonarr: false, radarr: false });
    });

    it('catches up on an install of an older version, but keeps what was on and is off now', async () => {
      const { world: w, store, run } = setup();
      await run('run', libraries(true, false));
      await run('run', libraries(true, true));
      store.applied = store.applied.filter((k) => !k.startsWith('cleanuparr.seeker.'));
      for (const i of Object.values(w.cu.seekerInstances)) i['enabled'] = false;
      expect((await run('run', libraries(true, true))).failed).toEqual([]);
      expect(enabled(w)).toEqual({ sonarr: false, radarr: true });
    });

    it('catches up when Radarr was not ready at first', async () => {
      const { world: w, run } = setup();
      await run('run', libraries(true, false));
      const real = w.arr.radarr.handle;
      w.arr.radarr.handle = (m, path, ...rest) =>
        path.includes('/config/') ? [503, ''] : real(m, path, ...rest);
      expect((await run('run', libraries(true, true))).ok).toBe(false);
      w.arr.radarr.handle = real;
      expect((await run('run', libraries(true, true))).failed).toEqual([]);
      expect(enabled(w)).toEqual({ sonarr: true, radarr: true });
    });

    it('stays off when the user switched the search off', async () => {
      const { world: w, run } = setup();
      await run('run', libraries(true, false));
      w.cu.seeker['proactiveSearchEnabled'] = false;
      await run('run', libraries(true, true));
      expect(w.cu.seeker['proactiveSearchEnabled']).toBe(false);
      expect(enabled(w)).toEqual({ sonarr: true });
    });
  });

  it('enables Cleanuparr Seeker when Movies is switched on after a Music-only setup', async () => {
    const { world: w, run } = setup();
    await run('run', { ...everything, libraries: { movies: false, tv: false, music: true } });
    expect(w.cu.seeker.proactiveSearchEnabled).toBe(false);
    await run('run', { ...everything, libraries: { movies: true, tv: false, music: true } });
    expect(w.cu.seeker.proactiveSearchEnabled).toBe(true);
  });

  it('sets the request page up for Music only too, and Movies can follow', async () => {
    const { world: w, run } = setup();
    const movies = w.seerr.libs;
    w.seerr.libs = [];
    const musicOnly = { ...everything, libraries: { movies: false, tv: false, music: true } };
    expect((await run('run', musicOnly)).failed).toEqual([]);
    expect(w.seerr.admin).not.toBeNull();
    expect(w.seerr.initialized).toBe(true);
    expect((await run('run', musicOnly)).changes).toBe(0);
    w.seerr.libs = movies;
    const both = { ...everything, libraries: { movies: true, tv: false, music: true } };
    expect((await run('run', both)).failed).toEqual([]);
    expect(w.seerr.libs[0]?.['enabled']).toBe(true);
    expect(w.seerr.radarr.items).toHaveLength(1);
  });
});
