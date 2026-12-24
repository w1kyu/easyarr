import type { VpnStatusView } from '@easyarr/shared';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { redacted } from '@easyarr/shared';
import { defaultSecrets, defaultState, type State } from '../state/index.js';
import { World } from '../wiring/testing/fake-world.js';
import { jellyfinImage, parseGluetunLog } from './collect.js';
import { VPN_LOG_MAX_BYTES, VpnFiles } from '../vpn/files.js';
import { StatusService, usedServices, type StatusServiceOptions } from './service.js';

const connected: VpnStatusView = {
  connection: 'connected',
  provider: 'protonvpn',
  protocol: 'wireguard',
  wrapper: 'running',
  runningFor: 60,
  publicIp: { ip: '194.126.177.37', country: 'Netherlands', city: null },
  portForwarding: { mode: 'auto', port: 42903, state: 'active' },
  problem: null,
};

function stateWith(answers: Record<string, unknown> = {}): State {
  const s = defaultState();
  s.wizard.answers = { download: { method: 'both' }, ...answers };
  return s;
}

function setup(over: Partial<StatusServiceOptions> = {}, world = new World()) {
  world.keys['jellyfin'] = 'jf-key-1';
  world.jf.keys.push({ AccessToken: 'jf-key-1' });
  world.keys['cleanuparr'] = world.cu.apiKey;
  world.cu.setup = true;
  let now = 1_000_000;
  const svc = new StatusService({
    ...world.deps(),
    version: '0.0.0-sha.abc',
    appVersion: '0.0.11',
    state: async () => stateWith(),
    secrets: async () => ({ ...defaultSecrets(), apiKeys: { ...world.keys } }),
    vpn: async () => connected,
    disk: async () => ({ freeBytes: 500, totalBytes: 1000 }),
    vpnLog: async () => [],
    now: () => now,
    ...over,
  });
  return { svc, world, tick: (ms: number) => (now += ms) };
}

describe('StatusService', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('reports health and versions of every service', async () => {
    const { svc } = setup();
    const v = await svc.view();
    const by = Object.fromEntries(v.services.map((s) => [s.id, s]));
    expect(by['sonarr']).toMatchObject({ state: 'ok', version: '1.0.0', used: true });
    expect(by['qbittorrent']).toMatchObject({ state: 'ok', version: '5.3.0' });
    expect(by['sabnzbd']).toMatchObject({ state: 'ok', version: '5.1.3' });
    expect(by['jellyfin']).toMatchObject({ state: 'ok', version: '10.11.2' });
    expect(by['bazarr']).toMatchObject({ state: 'ok', version: '1.5.3' });
    expect(by['cleanuparr']).toMatchObject({ state: 'ok', version: '2.10.12' });
    expect(by['flaresolverr']).toMatchObject({ state: 'ok', version: '3.5.2' });
    expect(by['recyclarr']).toMatchObject({ state: 'headless' });
    expect(v.version).toBe('0.0.11');
    expect(v.warnings).toEqual([]);
  });

  it('lists unfinished torrents and Usenet jobs, not seeding ones', async () => {
    const { svc, world } = setup();
    world.qbt.torrents = [
      {
        hash: 'a1',
        name: 'Movie.2026.1080p',
        state: 'downloading',
        progress: 0.42,
        dlspeed: 1_000_000,
        eta: 600,
        category: 'movies',
        size: 2e9,
      },
      { hash: 'a2', name: 'Stuck', state: 'metaDL', progress: 0, dlspeed: 0, eta: 8640000 },
      { hash: 'a3', name: 'Done', state: 'stalledUP', progress: 1, dlspeed: 0, eta: 8640000 },
    ];
    world.sab.queue = {
      kbpersec: '2048',
      slots: [
        {
          nzo_id: 'SABnzbd_nzo_1',
          filename: 'Show.S01E01',
          status: 'Downloading',
          percentage: '10',
          mb: '1000',
          timeleft: '0:05:00',
          cat: 'tv',
        },
        { nzo_id: 'SABnzbd_nzo_2', filename: 'Next', status: 'Queued', percentage: '0', mb: '5' },
      ],
    };
    const v = await svc.view();
    expect(v.downloads.items.map((i) => [i.id, i.state])).toEqual([
      ['a1', 'downloading'],
      ['a2', 'metadata'],
      ['SABnzbd_nzo_1', 'downloading'],
      ['SABnzbd_nzo_2', 'queued'],
    ]);
    expect(v.downloads.items[1]?.etaSeconds).toBeNull();
    expect(v.downloads.items[2]).toMatchObject({ speedBps: 2048 * 1024, etaSeconds: 300 });
    expect(v.downloads.speedBps).toBe(1_000_000 + 2048 * 1024);
    expect(v.downloads.reachable).toEqual({ qbittorrent: true, sabnzbd: true });
  });

  it('sends short lists for Home and says how many more there are (D-151)', async () => {
    const stuck = Array.from({ length: 5000 }, (_, i) => ({
      id: `radarr:movie:${i}`,
      kind: i === 4999 ? ('downloadProblem' as const) : ('nothingFound' as const),
      type: 'movie' as const,
      title: 'x',
      since: '2026-11-09T10:00:00Z',
      actions: [],
    }));
    const { svc, world } = setup({ stuck: () => stuck });
    world.qbt.torrents = Array.from({ length: 500 }, (_, i) => ({
      hash: `h${i}`,
      name: 'x',
      state: i >= 440 ? 'downloading' : 'queuedDL',
      dlspeed: i === 499 ? 7 : 0,
    }));
    const v = await svc.view();
    expect(v.downloads).toMatchObject({ more: 450, active: 60, speedBps: 7 });
    expect(v.downloads.items).toHaveLength(50);
    expect(v.downloads.items.every((i) => i.state === 'downloading')).toBe(true);
    expect([v.stuck.length, v.stuckMore]).toEqual([20, 4980]);
    // The one that waits for the user is not hidden behind the ones EasyArr keeps looking for.
    expect(v.stuck.at(-1)?.id).toBe('radarr:movie:4999');
  });

  it('shows recently added items from Jellyfin, and proxies their posters', async () => {
    const { svc, world } = setup();
    const id = 'f'.repeat(32);
    world.jf.items = [
      {
        Id: id,
        Name: 'Grave of the Fireflies',
        Type: 'Movie',
        ProductionYear: 1988,
        DateCreated: '2026-11-07T20:00:00Z',
        ImageTags: { Primary: 't' },
      },
      { Id: 'not-an-id', Name: 'x', Type: 'Movie' },
      { Id: 'e'.repeat(32), Name: 'Episode', Type: 'Episode' },
    ];
    const v = await svc.view();
    expect(v.recent).toEqual([
      {
        id,
        name: 'Grave of the Fireflies',
        type: 'movie',
        year: 1988,
        addedAt: '2026-11-07T20:00:00Z',
        hasImage: true,
      },
    ]);
    expect((await svc.image(id))?.type).toBe('image/svg+xml');
    expect(await svc.image('../../etc/passwd')).toBeNull();
  });

  it('asks Jellyfin again after 5 s when it had no answer (not after the full minute)', async () => {
    const { svc, world, tick } = setup();
    const key = world.keys['jellyfin'] as string;
    delete world.keys['jellyfin']; // Jellyfin is still starting: no key yet
    world.jf.items = [{ Id: 'f'.repeat(32), Name: 'Sintel', Type: 'Movie' }];
    expect((await svc.view()).recent).toBeNull();
    world.keys['jellyfin'] = key;
    tick(2_000);
    expect((await svc.view()).recent).toBeNull();
    tick(4_000);
    expect((await svc.view()).recent).toHaveLength(1);
    // A real answer is kept for the full minute.
    world.jf.items = [];
    tick(30_000);
    expect((await svc.view()).recent).toHaveLength(1);
  });

  it('warns: VPN down (without blaming every VPN-side app), low disk, update, two Jellyfins', async () => {
    const world = new World();
    // Everything behind the VPN stops answering while the VPN is down.
    for (const h of ['sonarr', 'radarr', 'lidarr', 'prowlarr', 'qbittorrent'] as const) {
      if (h === 'qbittorrent') world.qbittorrent = () => [503, ''];
      else world.arr[h].handle = () => [503, ''];
    }
    world.jellyseerr = () => undefined; // a normal-network app that is really down (404)
    const { svc } = setup(
      {
        vpn: async () => ({ ...connected, connection: 'error' }),
        disk: async () => ({ freeBytes: 50, totalBytes: 1000 }),
        latestVersion: async () => '0.0.12',
        officialJellyfin: async () => true,
      },
      world,
    );
    const v = await svc.view();
    expect(v.warnings).toEqual([
      { code: 'vpnDown' },
      { code: 'diskLow', freePercent: 5 },
      { code: 'serviceDown', services: ['jellyseerr'] },
      { code: 'officialJellyfin' },
      { code: 'updateAvailable', version: '0.0.12' },
    ]);
  });

  it('an app behind a proxy that answers 502 is still starting, not down', async () => {
    const world = new World();
    world.arr.radarr.handle = () => [502, '<html>Bad gateway</html>'];
    const v = await setup({}, world).svc.view();
    expect(v.services.find((s) => s.id === 'radarr')?.state).toBe('starting');
    expect(v.warnings).toEqual([]);
  });

  it('says first that the disk is full or read-only (D-132)', async () => {
    const disk = async () => ({ freeBytes: 0, totalBytes: 1000 });
    const vpn = async () => ({ ...connected, connection: 'error' as const });
    const full = setup({ disk, vpn, diskTrouble: async () => 'diskFull' as const });
    // Not "almost full" next to it.
    expect((await full.svc.view()).warnings).toEqual([{ code: 'diskFull' }, { code: 'vpnDown' }]);
    const readOnly = setup({ disk, diskTrouble: async () => 'diskReadOnly' as const });
    expect((await readOnly.svc.view()).warnings).toEqual([
      { code: 'diskReadOnly' },
      { code: 'diskLow', freePercent: 0 },
    ]);
  });

  it('warns while the last VPN test saw the home address (D-147)', async () => {
    const tested = (homeIpHidden: boolean | null): State => ({
      ...stateWith(),
      vpn: {
        provider: 'custom',
        protocol: 'wireguard',
        locations: [],
        portForwarding: false,
        forwardedPort: null,
        freePlan: false,
        fields: {},
        configuredAt: '2026-12-24T10:00:00.000Z',
        lastTest: {
          ok: homeIpHidden !== false,
          at: '2026-12-24T10:00:04.000Z',
          code: homeIpHidden === false ? 'homeIpVisible' : null,
          publicIp: '203.0.113.7',
          country: null,
          homeIpHidden,
          portForwarding: { mode: 'off', port: null, state: 'off' },
        },
      },
    });
    const warnings = async (hidden: boolean | null, connection: 'connected' | 'error') =>
      (
        await setup({
          state: async () => tested(hidden),
          vpn: async () => ({ ...connected, connection }),
        }).svc.view()
      ).warnings;
    expect(await warnings(false, 'connected')).toEqual([{ code: 'vpnHomeIpVisible' }]);
    expect(await warnings(true, 'connected')).toEqual([]);
    expect(await warnings(null, 'connected')).toEqual([]);
    expect(await warnings(false, 'error')).toEqual([{ code: 'vpnDown' }]);
  });

  it('says for a week that the settings came from a backup (D-120)', async () => {
    const backup = '2026-11-02T04:00:00.000Z';
    const recovered = { at: new Date(1_000_000).toISOString(), backup };
    const { svc, tick } = setup({ state: async () => ({ ...stateWith(), recovered }) });
    expect((await svc.view()).warnings).toContainEqual({ code: 'settingsRestored', date: backup });
    tick(7 * 86_400_000);
    expect((await svc.view()).warnings.map((w) => w.code)).not.toContain('settingsRestored');
  });

  it('names Usenet entries whose password or API key is gone', async () => {
    const usenet = {
      servers: [
        { id: 'old', host: 'news.old.example' },
        { id: 'new', host: 'news.new.example' },
      ].map((s) => ({ ...s, preset: null, port: 563, ssl: true, username: 'u', connections: 8 })),
      indexers: [{ id: 'geek', preset: null, name: 'Geek', url: 'https://geek.example' }],
    };
    const state = stateWith();
    state.wizard.answers = { ...state.wizard.answers, usenet };
    // secrets.json from a backup that is older than the second server and the indexer.
    const secrets = { ...defaultSecrets(), usenet: { servers: { old: 'pw' }, indexers: {} } };
    const { svc } = setup({ state: async () => state, secrets: async () => secrets });
    expect((await svc.view()).warnings).toEqual([
      { code: 'usenetSecretMissing', names: ['news.new.example', 'Geek'] },
    ]);
    state.wizard.answers = { ...state.wizard.answers, download: { method: 'torrents' } };
    expect((await svc.view()).warnings).toEqual([]);
  });

  it('warns when every search site is paused, but not while the VPN is down', async () => {
    let sites = { at: '', total: 3, blocked: 3 };
    const { svc } = setup({ indexerHealth: () => sites });
    expect((await svc.view()).warnings).toEqual([{ code: 'indexersDown' }]);
    const down = setup({
      indexerHealth: () => sites,
      vpn: async () => ({ ...connected, connection: 'error' }),
    });
    expect((await down.svc.view()).warnings.map((w) => w.code)).toEqual(['vpnDown']);
    sites = { at: '', total: 3, blocked: 2 };
    const some = setup({ indexerHealth: () => sites });
    expect((await some.svc.view()).warnings).toEqual([]);
  });

  it('warns about must-have subtitles Bazarr has not found yet (D-066)', async () => {
    const world = new World();
    world.keys['bazarr'] = 'bz-key';
    const sub = (code2: string) => ({ name: code2, code2, code3: '', forced: false, hi: false });
    world.bz.wantedMovies = [
      { title: 'Sintel', missing_subtitles: [sub('de')] },
      { title: 'Elephants Dream', missing_subtitles: [sub('fr')] }, // not a must-have
    ];
    world.bz.wantedEpisodes = [
      {
        seriesTitle: 'Pioneer One',
        episode_number: '1x01',
        missing_subtitles: [sub('de'), sub('en')],
      },
    ];
    const library = {
      libraries: { movies: true, tv: true, music: false },
      audio: [{ code: 'original', required: false }],
      subtitles: [
        { code: 'de', required: true },
        { code: 'en', required: false },
        { code: 'fr', required: false },
      ],
      quality: 'balanced',
    };
    const { svc } = setup({ state: async () => stateWith({ library }) }, world);
    expect((await svc.view()).warnings).toEqual([
      {
        code: 'subtitlesMissing',
        count: 2,
        names: ['Sintel', 'Pioneer One 1x01'],
        languages: ['de'],
      },
    ]);
    // Nothing must-have → no warning.
    const relaxed = setup(
      {
        state: async () =>
          stateWith({
            library: { ...library, subtitles: [{ code: 'de', required: false }] },
          }),
      },
      world,
    );
    expect((await relaxed.svc.view()).warnings).toEqual([]);
  });

  it('a skipped VPN is not a warning; an unconfigured one is', async () => {
    const notConfigured = async () => ({ ...connected, connection: 'not_configured' as const });
    const skipped = setup({
      vpn: notConfigured,
      state: async () => stateWith({ vpn: { mode: 'skipped' } }),
    });
    expect((await skipped.svc.view()).warnings).toEqual([]);
    const missing = setup({ vpn: notConfigured });
    expect((await missing.svc.view()).warnings).toEqual([{ code: 'vpnNotConfigured' }]);
  });

  it('warns when an app refuses the key EasyArr has (made new in the app)', async () => {
    const saved: Record<string, string> = {};
    const { svc, world } = setup({ keys: async () => saved });
    Object.assign(saved, world.keys);
    world.arr.sonarr.key = 'f'.repeat(32);
    world.keys['sabnzbd'] = 'e'.repeat(32);
    const v = await svc.view();
    expect(v.warnings).toEqual([{ code: 'keyRefused', services: ['sonarr', 'sabnzbd'] }]);
    expect(v.services.find((s) => s.id === 'sonarr')?.state).toBe('ok');
  });

  it('does not warn about services the setup does not use', async () => {
    const world = new World();
    world.sabnzbd = () => undefined;
    const { svc } = setup(
      { state: async () => stateWith({ download: { method: 'torrents' } }) },
      world,
    );
    const v = await svc.view();
    expect(v.services.find((s) => s.id === 'sabnzbd')).toMatchObject({
      state: 'down',
      used: false,
    });
    expect(v.warnings).toEqual([]);
    expect(v.downloads.reachable.sabnzbd).toBe(false);
  });

  it('caches service probes for a few seconds', async () => {
    const { svc, world, tick } = setup();
    await svc.view();
    const probes = () => world.calls.filter((c) => c.endsWith('/system/status')).length;
    const first = probes();
    await svc.view();
    expect(probes()).toBe(first);
    tick(5_000);
    await svc.view();
    expect(probes()).toBe(first * 2);
  });

  it('does not keep an old answer when the clock goes back', async () => {
    const { svc, world, tick } = setup();
    await svc.view();
    const probes = () => world.calls.filter((c) => c.endsWith('/system/status')).length;
    const first = probes();
    tick(-3 * 3600_000);
    await svc.view();
    expect(probes()).toBe(first * 2);
  });

  it("log viewer: VPN log still shows Gluetun's lines after hours of status checks", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'easyarr-vpnlog-'));
    try {
      const files = new VpnFiles(dir);
      await mkdir(files.dir, { recursive: true });
      const check = (i: number) =>
        `2026-11-16T01:47:41Z INFO [http server] 200 GET /v1/vpn/status wrote 21B to 10.21.0.8:${String(i)} in 15µs`;
      // ~6 h of the dashboard's checks (real install: 1 other line in the last 64 KB).
      const noise = Array.from({ length: 3000 }, (_, i) => check(i));
      await writeFile(
        path.join(files.dir, 'gluetun.log'),
        [
          '2026-11-15T19:44:10Z INFO [wireguard] Connecting to 1.2.3.4:51820',
          '2026-11-15T19:44:12Z INFO [ip getter] Public IP address is 1.2.3.4',
          ...noise,
        ].join('\n') + '\n',
      );
      const { svc } = setup({ vpnLog: () => files.readLogTail(VPN_LOG_MAX_BYTES) });
      const vpn = await svc.log('vpn');
      expect(vpn.lines.map((l) => l.message)).toEqual([
        expect.stringContaining('[wireguard] Connecting to'),
        expect.stringContaining('[ip getter] Public IP address is'),
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("log viewer: masks secrets and hides the dashboard's own VPN status checks", async () => {
    const { svc, world } = setup({
      vpnLog: async () => [
        '2026-11-07T19:47:26Z INFO [http server] 200 GET /v1/vpn/status wrote 21B',
        `2026-11-07T19:47:27Z ERROR [wireguard] bad key ${'k'.repeat(20)}`,
      ],
      secrets: async () => ({
        ...defaultSecrets(),
        apiKeys: { sonarr: 's'.repeat(32) },
        vpn: { fields: { wireguardPrivateKey: 'k'.repeat(20) } },
      }),
    });
    world.arr.sonarr.log = [
      {
        time: '2026-11-07T18:00:00Z',
        level: 'warn',
        message: `call with apikey=${'s'.repeat(32)}`,
      },
    ];
    const sonarr = await svc.log('sonarr');
    expect(sonarr).toMatchObject({ available: true, source: 'sonarr' });
    expect(sonarr.lines).toEqual([
      {
        time: '2026-11-07T18:00:00Z',
        level: 'warn',
        message: `call with apikey=${redacted('apikey')}`,
      },
    ]);
    const vpn = await svc.log('vpn');
    expect(vpn.lines).toEqual([
      {
        time: '2026-11-07T19:47:27Z',
        level: 'error',
        message: `[wireguard] bad key ${redacted('key')}`,
      },
    ]);
  });

  it("log viewer: SABnzbd warnings, Jellyfin log file and EasyArr's own lines", async () => {
    const { svc, world } = setup({
      secrets: async () => ({
        ...defaultSecrets(),
        apiKeys: { jellyfin: 'j'.repeat(32), sabnzbd: 'a'.repeat(32) },
      }),
      ownLog: () => [
        { time: '2026-11-01T10:00:00.000Z', level: 'warn', message: 'wiring: retrying' },
      ],
    });
    world.sab.warnings = [
      {
        type: 'WARNING',
        text: 'Server news.example.com:563 will be ignored for 1 minute',
        time: 1793527200,
        origin: 'x.py12',
      },
      { type: 'ERROR', text: 'Failed to connect', time: 1793527260, origin: 'y.py3' },
    ];
    world.jfLog = [
      '[2026-11-01 10:00:00.123 +00:00] [INF] [1] Main: Jellyfin version: 10.11.2',
      '[2026-11-01 10:00:05.000 +00:00] [ERR] [12] Emby.Server: Error processing request',
      'System.IO.IOException: disk full',
      '   at Something.Do()',
    ].join('\n');
    const sab = await svc.log('sabnzbd');
    expect(sab.available).toBe(true);
    expect(sab.lines).toEqual([
      {
        time: '2026-11-01T10:00:00.000Z',
        level: 'warn',
        message: 'Server [REDACTED:host]:563 will be ignored for 1 minute',
      },
      { time: '2026-11-01T10:01:00.000Z', level: 'error', message: 'Failed to connect' },
    ]);
    const jf = await svc.log('jellyfin');
    expect(jf.lines).toEqual([
      {
        time: '2026-11-01T10:00:00.123Z',
        level: 'info',
        message: 'Main: Jellyfin version: 10.11.2',
      },
      {
        time: '2026-11-01T10:00:05.000Z',
        level: 'error',
        message:
          'Emby.Server: Error processing request\nSystem.IO.IOException: disk full\n   at Something.Do()',
      },
    ]);
    expect((await svc.log('easyarr')).lines).toEqual([
      { time: '2026-11-01T10:00:00.000Z', level: 'warn', message: 'wiring: retrying' },
    ]);
  });

  it('log viewer: Bazarr shows the cause of an error, never debug lines or secrets', async () => {
    vi.stubEnv('TZ', 'Europe/Berlin'); // Bazarr writes local times without an offset (D-114).
    const { svc, world } = setup();
    world.keys['bazarr'] = 'bz-key';
    // Real 1.6.2 lines (made-up secrets); Bazarr masks only the last 8 characters of a key.
    world.bzLog = [
      {
        timestamp: '2026-12-22 19:18:40',
        type: 'ERROR',
        message: 'BAZARR Error trying to get series from Sonarr. Connection Error.',
        exception:
          'Traceback (most recent call last):\\n  File "/app/x.py", line 1, in f\\n    raise e\\n' +
          "requests.exceptions.ConnectionError: HTTPConnectionPool(host=\\'sonarr.quokka-home.net\\', port=8989): " +
          'Max retries exceeded with url: /api/v3/series/?apikey=0123456789abcdef01234567xxxxxxxx (Caused by ' +
          'NameResolutionError("Failed to resolve \\\'sonarr.quokka-home.net\\\' ([Errno -3] Try again)"))',
      },
      { timestamp: '2026-12-22 19:18:30', type: 'DEBUG', message: 'cookies: PHPSESSID=abc' },
      {
        timestamp: '2026-12-22 19:18:20',
        type: 'INFO',
        message: 'Failed authentication from 172.21.0.1 for user quokka admin',
      },
      { type: 'CRITICAL', message: 'See exception' },
    ];
    expect(await svc.log('bazarr')).toEqual({
      source: 'bazarr',
      available: true,
      lines: [
        { time: null, level: 'error', message: 'See exception' },
        {
          time: '2026-12-22T18:18:20.000Z',
          level: 'info',
          message: `Failed authentication from 172.21.0.1 for user ${redacted('username')}`,
        },
        {
          time: '2026-12-22T18:18:40.000Z',
          level: 'error',
          message:
            'BAZARR Error trying to get series from Sonarr. Connection Error.\n' +
            `requests.exceptions.ConnectionError: HTTPConnectionPool(host='${redacted('host')}', port=8989): ` +
            `Max retries exceeded with url: /api/v3/series/?apikey=${redacted('apikey')} (Caused by ` +
            `NameResolutionError("Failed to resolve '${redacted('host')}' ([Errno -3] Try again)"))`,
        },
      ],
    });
  });

  it('log viewer: Jellyseerr shows only harmless extra fields', async () => {
    const { svc, world } = setup();
    world.keys['jellyseerr'] = world.seerr.apiKey;
    const seerrLine = (label: string, level: string, message: string, data: object) => ({
      ...data,
      label,
      level,
      message,
      timestamp: '2026-12-22T19:21:24.845Z',
      data,
    });
    world.seerr.log = [
      seerrLine('Auth', 'error', 'The provided Emby is invalid.', {
        error: 'INVALID_URL',
        hostname: 'http://jellyfin.quokka-home.net:8096',
        status: 404,
      }),
      seerrLine('Notifications', 'error', 'Error sending email notification', {
        errorMessage: 'getaddrinfo EAI_AGAIN smtp.quokka-home.net\n    at x',
        recipient: 'quokka_admin',
        response: { token: 'x' },
      }),
      seerrLine('API', 'debug', 'debug line', {}),
      seerrLine('API', 'warn', 'Failed sign-in attempt using invalid Seerr password', {
        email: 'quokka@quokka-home.net',
        ip: '::ffff:172.21.0.1',
        userId: 1,
      }),
    ];
    const log = await svc.log('jellyseerr');
    expect(log.available).toBe(true);
    expect(log.lines.map((l) => [l.level, l.message])).toEqual([
      ['warn', '[API] Failed sign-in attempt using invalid Seerr password'],
      [
        'error',
        `[Notifications] Error sending email notification (errorMessage: getaddrinfo EAI_AGAIN ${redacted('host')})`,
      ],
      ['error', '[Auth] The provided Emby is invalid. (error: INVALID_URL, status: 404)'],
    ]);
  });

  it('log viewer: Cleanuparr log comes from its SignalR hub, without stack traces', async () => {
    const { svc, world } = setup();
    world.cu.setup = true;
    world.cu.log = [
      {
        timestamp: '2026-12-22T20:15:45.31+01:00',
        level: 'Information',
        message: 'Admin account created for user quokka_admin',
        exception: null,
      },
      { timestamp: '2026-12-22T20:15:46+01:00', level: 'Verbose', message: 'noise' },
      {
        timestamp: '2026-12-22T20:16:09.43+01:00',
        level: 'Error',
        message: 'Failed to test Sonarr instance connection',
        exception:
          'System.Net.Http.HttpRequestException: Resource temporarily unavailable (sonarr.quokka-home.net:8989)\n' +
          ' ---> System.Net.Sockets.SocketException (11): Resource temporarily unavailable\n' +
          '   at System.Net.Http.HttpConnectionPool.ConnectAsync()',
      },
    ];
    expect(await svc.log('cleanuparr')).toEqual({
      source: 'cleanuparr',
      available: true,
      lines: [
        {
          time: '2026-12-22T19:15:45.310Z',
          level: 'info',
          message: `Admin account created for user ${redacted('username')}`,
        },
        {
          time: '2026-12-22T19:16:09.430Z',
          level: 'error',
          message:
            'Failed to test Sonarr instance connection\n' +
            `System.Net.Http.HttpRequestException: Resource temporarily unavailable (${redacted('host')}:8989)\n` +
            '---> System.Net.Sockets.SocketException (11): Resource temporarily unavailable',
        },
      ],
    });
    // The hub connection is closed again.
    expect(world.calls).toContain('DELETE cleanuparr/apps/cleanuparr/api/hubs/app');
  });

  it('log viewer: Bazarr, Jellyseerr and Cleanuparr without a key, refused or silent', async () => {
    const sources = ['bazarr', 'jellyseerr', 'cleanuparr'] as const;
    const none = (source: string) => ({ source, available: false, lines: [] });
    const { svc, world } = setup();
    world.keys = {}; // not set up yet
    for (const s of sources) expect(await svc.log(s)).toEqual(none(s));
    // Cleanuparr also answers 403 "Setup required" until its account exists.
    world.cu.setup = false;
    Object.assign(world.keys, { jellyseerr: 'old', cleanuparr: world.cu.apiKey });
    for (const s of ['jellyseerr', 'cleanuparr'] as const) {
      expect(await svc.log(s)).toEqual(none(s));
    }
    // A long poll without news stays open: the deadline ends it.
    const hanging = setup({
      timeoutMs: 50,
      fetch: (url, init) =>
        init?.method === 'GET'
          ? new Promise((_resolve, reject) =>
              init.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
            )
          : world.fetch(url, init),
    });
    world.cu.setup = true;
    expect(await hanging.svc.log('cleanuparr')).toEqual(none('cleanuparr'));
  });

  it('lists the names of the search sites in Prowlarr and the apps once', async () => {
    const { svc, world } = setup();
    world.arr.prowlarr.c['indexer']?.items.push({ id: 1, name: 'YTS' }, { id: 2, name: 'Nyaa' });
    world.arr.radarr.c['indexer']?.items.push({ id: 1, name: 'YTS (Prowlarr)' });
    world.arr.sonarr.handle = () => [503, ''];
    expect(await svc.searchSites()).toEqual(['YTS', 'Nyaa']);
    // An app that comes back adds its names at once.
    world.arr.prowlarr.c['indexer']?.items.push({ id: 3, name: 'Late' });
    expect(await svc.searchSites()).toContain('Late');
  });

  it('log viewer: a service that does not answer is "unavailable", not an error', async () => {
    const world = new World();
    world.qbittorrent = () => undefined;
    const { svc } = setup({}, world);
    expect(await svc.log('qbittorrent')).toEqual({
      source: 'qbittorrent',
      available: false,
      lines: [],
    });
  });
});

describe('usedServices', () => {
  it('follows the download method and the libraries', () => {
    const used = usedServices(
      stateWith({
        download: { method: 'usenet' },
        library: {
          libraries: { movies: true, tv: false, music: false },
          audio: [{ code: 'en', required: false }],
          subtitles: [],
          quality: 'balanced',
        },
      }),
    );
    expect(used.has('sabnzbd')).toBe(true);
    expect(used.has('qbittorrent')).toBe(false);
    expect(used.has('radarr')).toBe(true);
    expect(used.has('sonarr')).toBe(false);
  });
});

describe('parseGluetunLog', () => {
  it('splits time, level and message; keeps odd lines as they are', () => {
    expect(parseGluetunLog('2026-11-07T19:47:26Z WARN [dns] slow\nplain line\n')).toEqual([
      { time: '2026-11-07T19:47:26Z', level: 'warn', message: '[dns] slow' },
      { time: null, level: 'info', message: 'plain line' },
    ]);
  });
});

describe('jellyfinImage', () => {
  it('strips MIME parameters and refuses non-image responses', async () => {
    const id = 'a'.repeat(32);
    const deps = (contentType: string) => ({
      url: () => 'http://jellyfin',
      keys: async () => ({ jellyfin: 'k'.repeat(32) }),
      fetch: async () =>
        new Response('data', { status: 200, headers: { 'content-type': contentType } }),
    });
    expect(await jellyfinImage(deps('text/html'), id)).toBeNull();
    expect((await jellyfinImage(deps('image/jpeg; charset=utf-8'), id))?.type).toBe('image/jpeg');
  });
});
