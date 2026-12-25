import { readFileSync, writeFileSync } from 'node:fs';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { StepDeps } from '../steps.js';

// Only erasable TypeScript in this file: the e2e server (e2e/serve.mjs) loads it with Node's
// built-in type stripping to fake every service for the browser tests.

/**
 * Every service EasyArr wires, faked in memory behind one fetch(): just enough of each API
 * (shapes from docs/dev/research/*) to prove the steps are idempotent and follow SPEC §10.2.
 */
export type Json = Record<string, unknown>;

/** The fake indexer / news server accept exactly these secrets. */
export const FAKE_INDEXER_KEY = 'indexer-key-0123456789';
export const FAKE_USENET_PASSWORD = 'usenet-password-1';
export const FAKE_USENET_HOST = 'news.example.com';
/** A tiny poster for the fake Jellyfin (served with an image content type). */
export const FAKE_POSTER_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="3"><rect width="2" height="3" fill="#357"/></svg>';

/** GET /Library/VirtualFolders → LibraryOptions of a new library, captured from Jellyfin 12.4. */
const JELLYFIN_LIBRARY_OPTIONS: Json = {
  Enabled: true,
  EnablePhotos: true,
  EnableRealtimeMonitor: false,
  EnableLUFSScan: false,
  EnableChapterImageExtraction: false,
  ExtractChapterImagesDuringLibraryScan: false,
  EnableTrickplayImageExtraction: false,
  ExtractTrickplayImagesDuringLibraryScan: false,
  PathInfos: [],
  SaveLocalMetadata: false,
  EnableInternetProviders: false,
  EnableAutomaticSeriesGrouping: true,
  EnableEmbeddedTitles: false,
  EnableEmbeddedExtrasTitles: false,
  EnableEmbeddedEpisodeInfos: false,
  AutomaticRefreshIntervalDays: 0,
  SeasonZeroDisplayName: 'Specials',
  DisabledLocalMetadataReaders: [],
  DisabledSubtitleFetchers: [],
  SubtitleFetcherOrder: [],
  DisabledMediaSegmentProviders: [],
  MediaSegmentProviderOrder: [],
  SkipSubtitlesIfEmbeddedSubtitlesPresent: false,
  SkipSubtitlesIfAudioTrackMatches: true,
  RequirePerfectSubtitleMatch: true,
  SaveSubtitlesWithMedia: true,
  SaveLyricsWithMedia: false,
  SaveTrickplayWithMedia: false,
  DisabledLyricFetchers: [],
  LyricFetcherOrder: [],
  PreferNonstandardArtistsTag: false,
  UseCustomTagDelimiters: false,
  CustomTagDelimiters: ['/', '|', ';', '\\'],
  DelimiterWhitelist: [],
  AutomaticallyAddToCollection: false,
  AllowEmbeddedSubtitles: 'AllowAll',
  TypeOptions: [],
};
type Handler = (
  m: string,
  path: string,
  q: URLSearchParams,
  body: unknown,
  h: Headers,
) => [number, unknown] | undefined;

export class Collection {
  items: Json[] = [];
  next = 1;
  add(x: Json): Json {
    const item = { ...x, id: this.next++ };
    this.items.push(item);
    return item;
  }
  remove(id: number) {
    this.items = this.items.filter((i) => i['id'] !== id);
  }
}

const RENAME_FIELD: Record<string, string> = {
  sonarr: 'renameEpisodes',
  radarr: 'renameMovies',
  lidarr: 'renameTracks',
};

/** Servarr never returns a saved API key (SchemaBuilder.PRIVATE_VALUE). */
const maskApiKey = (x: Json): Json => {
  const fields = x['fields'] as Json[] | undefined;
  if (!fields) return x;
  return {
    ...x,
    fields: fields.map((f) =>
      f['name'] === 'apiKey' && f['value'] ? { ...f, value: '********' } : f,
    ),
  };
};

/** The rest of a server in SABnzbd 5.1.3's get_config (ConfigServer defaults). */
const SAB_SERVER_DEFAULTS: Json = {
  timeout: 60,
  ssl_ciphers: '',
  required: 0,
  optional: 0,
  pipelining_requests: 2,
  retention: 0,
  expire_date: '',
  quota: '',
  usage_at_start: 0,
  priority: 0,
  notes: '',
};

const SAB_NUMBERS = new Set([
  ...Object.keys(SAB_SERVER_DEFAULTS).filter((k) => typeof SAB_SERVER_DEFAULTS[k] === 'number'),
  ...['port', 'connections', 'ssl', 'ssl_verify', 'enable'],
]);

export class FakeServarr {
  c: Record<string, Collection> = {};
  config: Record<string, Json> = {
    mediamanagement: { id: 1, copyUsingHardlinks: false, otherSetting: 'kept' },
    downloadclient: { id: 1, enableCompletedDownloadHandling: false, autoRedownloadFailed: true },
  };
  posts: string[] = [];
  version = '1.0.0';
  /** Log table entries, oldest first ({time, level, logger, message}). */
  log: Json[] = [];
  /** Implementation whose download-client POST fails validation (like a missing category). */
  reject: string | null = null;
  /**
   * Indexer back-offs: indexer id → disabledTill (ISO). Prowlarr lists them at GET /indexerstatus;
   * Sonarr/Radarr/Lidarr have no such route (404) and only name them in GET /health.
   */
  paused = new Map<number, string>();
  /** When the errors of a paused indexer started (ISO); not set = a minute ago. */
  failingSince = new Map<number, string>();
  /** Indexers whose site doesn't answer: a test fails and keeps them paused. */
  unreachable = new Set<number>();
  tests: number[] = [];
  /** Changes on every (re)start; GET /system/status shows it. */
  startTime = '2026-11-01T00:00:00.000Z';
  /** Backups/manual (Servarr BackupService): zip with config.xml + the database. */
  backups: { id: number; name: string; data: Uint8Array; time: string }[] = [];
  /** An uploaded restore: Servarr applies it when it restarts. */
  pendingRestore: Uint8Array | null = null;
  commands = new Collection();
  restarts = 0;
  readonly app: string;
  key: string;
  constructor(app: string, key: string) {
    this.app = app;
    this.key = key;
    // Real fresh installs: renaming is off ("rename*": false), formats filled in.
    const rename = RENAME_FIELD[app];
    if (rename) this.config['naming'] = { id: 1, [rename]: false, replaceIllegalCharacters: true };
    for (const n of [
      'qualityprofile',
      'metadataprofile',
      'rootfolder',
      'downloadclient',
      'applications',
      'indexerproxy',
      'indexer',
      'tag',
      'appprofile',
      'customformat',
    ]) {
      this.c[n] = new Collection();
    }
    const profiles = app === 'lidarr' ? ['Any', 'Lossless', 'Standard'] : ['Any', 'HD-1080p'];
    for (const name of profiles) this.addProfile(name);
    this.coll('metadataprofile').add({ name: 'Standard' });
    this.coll('appprofile').add({ name: 'Standard' });
  }
  coll(n: string): Collection {
    return this.c[n] as Collection;
  }
  /** Like a real profile: one score per custom format; Radarr's has a language ("Original" from the guide). */
  addProfile(name: string): Json {
    const formatItems = this.coll('customformat').items.map((f) => ({
      format: f['id'],
      name: f['name'],
      score: 0,
    }));
    return this.coll('qualityprofile').add({
      name,
      formatItems,
      ...(this.app === 'radarr' ? { language: { id: -2, name: 'Original' } } : {}),
    });
  }
  /** What a backup zip holds: config.xml (with the API key) + the "database" (all collections). */
  snapshot(): Uint8Array {
    const db = {
      c: Object.fromEntries(
        Object.entries(this.c).map(([k, v]) => [k, { items: v.items, next: v.next }]),
      ),
      config: this.config,
    };
    return zipSync({
      'config.xml': strToU8(
        `<Config>\n  <ApiKey>${this.key}</ApiKey>\n  <UrlBase>/apps/${this.app}</UrlBase>\n</Config>\n`,
      ),
      [`${this.app}.db`]: strToU8(JSON.stringify(db)),
    });
  }
  /**
   * POST /system/shutdown: the process exits and s6 starts a new one, which applies a pending
   * restore first. (No /system/restart: EasyArr must not use it after a restore, D-093.)
   */
  restart(): void {
    this.restarts += 1;
    this.startTime = new Date(Date.parse(this.startTime) + 60_000 * this.restarts).toISOString();
    if (!this.pendingRestore) return;
    const files = unzipSync(this.pendingRestore);
    this.pendingRestore = null;
    const xmlName = Object.keys(files).find((n) => n.toLowerCase() === 'config.xml');
    const key = xmlName
      ? /<ApiKey>([^<]*)<\/ApiKey>/.exec(strFromU8(files[xmlName] as Uint8Array))?.[1]
      : undefined;
    if (key) this.key = key;
    const dbFile = files[`${this.app}.db`];
    if (dbFile) {
      const db = JSON.parse(strFromU8(dbFile)) as {
        c: Record<string, { items: Json[]; next: number }>;
        config: Record<string, Json>;
      };
      for (const [k, v] of Object.entries(db.c)) {
        const col = new Collection();
        col.items = v.items;
        col.next = v.next;
        this.c[k] = col;
      }
      this.config = db.config;
    }
  }
  handle: Handler = (m, path, q, body, h) => {
    const base = `/apps/${this.app}/api/${this.app === 'sonarr' || this.app === 'radarr' ? 'v3' : 'v1'}`;
    // Backup files are served outside the API (BackupFileMapper), name pattern checked.
    const files = `/apps/${this.app}/backup/manual/`;
    if (path.startsWith(files)) {
      if (h.get('x-api-key') !== this.key) return [401, ''];
      const b = this.backups.find((x) => x.name === path.slice(files.length));
      return b ? [200, b.data] : [404, ''];
    }
    if (!path.startsWith(base)) return [404, 'no url base'];
    if (h.get('x-api-key') !== this.key) return [401, { message: 'Unauthorized' }];
    const [, res, id, sub, sub2] = path.slice(base.length).split('/');
    if (res === 'system' && id === 'backup') {
      if (m === 'GET' && !sub)
        return [
          200,
          this.backups.map((b) => ({
            id: b.id,
            name: b.name,
            path: `/backup/manual/${b.name}`,
            type: 'manual',
            size: b.data.length,
            time: b.time,
          })),
        ];
      if (m === 'DELETE' && sub) {
        this.backups = this.backups.filter((b) => b.id !== Number(sub));
        return [200, {}];
      }
      if (m === 'POST' && sub === 'restore' && sub2 === 'upload') {
        const file = (body as { file?: Uint8Array } | undefined)?.file;
        if (!file) return [400, { message: 'file must be provided' }];
        try {
          unzipSync(file);
        } catch {
          return [500, { message: 'Unable to restore backup' }];
        }
        this.pendingRestore = file;
        return [200, { restartRequired: true }];
      }
    }
    if (res === 'system' && id === 'shutdown' && m === 'POST') {
      this.restart();
      return [200, {}];
    }
    if (res === 'system')
      return [
        200,
        {
          appName: this.app.charAt(0).toUpperCase() + this.app.slice(1),
          version: this.version,
          startTime: this.startTime,
        },
      ];
    if (res === 'command' && m === 'POST' && (body as Json)['name'] === 'Backup') {
      const n = this.backups.length + 1;
      const name = `${this.app}_backup_v${this.version}_2026.11.09_04.00.${String(n).padStart(2, '0')}.zip`;
      this.backups.push({
        id: 1000 + n,
        name,
        data: this.snapshot(),
        time: new Date().toISOString(),
      });
      return [201, this.commands.add({ name: 'Backup', status: 'completed' })];
    }
    if (res === 'command' && m === 'POST') {
      return [201, this.commands.add({ ...(body as Json), status: 'completed' })];
    }
    if (res === 'command' && m === 'GET' && id) {
      const c = this.commands.items.find((x) => x['id'] === Number(id));
      return c ? [200, c] : [404, ''];
    }
    if (res === 'log')
      return [200, { page: 1, totalRecords: this.log.length, records: [...this.log].reverse() }];
    if (res === 'config' && id) {
      if (m === 'GET') return [200, this.config[id]];
      // PUT replaces the object: missing keys would be lost, so the client must send everything.
      this.config[id] = body as Json;
      return [202, body];
    }
    if (res === 'qualityprofile' && id === 'schema') {
      return [
        200,
        {
          items: [1000, 1001, 1002, 1003, 1004, 1005].map((g) => ({
            id: g,
            name: `g${g}`,
            items: [{ quality: { id: g - 999, name: 'q' }, items: [], allowed: false }],
            allowed: false,
          })),
        },
      ];
    }
    if (res === 'indexer' && id === 'schema') {
      const t = (name: string) => ({
        name,
        implementation: 'Newznab',
        configContract: 'NewznabSettings',
        protocol: 'usenet',
        fields: [
          { name: 'baseUrl', value: '' },
          { name: 'apiPath', value: '/api' },
          { name: 'apiKey', value: '' },
          { name: 'vipExpiration', value: '' },
        ],
      });
      return [200, [t('NZBgeek'), t('Generic Newznab')]];
    }
    if (res === 'health' && this.app !== 'prowlarr') {
      // Servarr IndexerStatusCheck: Source = check type name, names joined with ", ".
      const now = Date.now();
      const indexers = this.c['indexer']?.items ?? [];
      const names = [...this.paused]
        .filter(([, till]) => Date.parse(till) > now)
        .map(([id]) => indexers.find((i) => i['id'] === id)?.['name'])
        .filter((n): n is string => typeof n === 'string');
      if (names.length === 0) return [200, []];
      // Every enabled indexer paused → "All indexers…", without names.
      const all =
        names.length ===
        indexers.filter((i) => i['enableRss'] || i['enableAutomaticSearch']).length;
      return [
        200,
        [
          {
            source: 'IndexerStatusCheck',
            type: all ? 'error' : 'warning',
            message: all
              ? 'All indexers are unavailable due to failures'
              : `Indexers unavailable due to failures: ${names.join(', ')}`,
            wikiUrl: 'https://wiki.servarr.com/x#indexers-are-unavailable-due-to-failures',
          },
        ],
      ];
    }
    if (res === 'indexerstatus' && this.app === 'prowlarr') {
      // Captured from Prowlarr 2.7.0: only pauses that aren't over yet (GetBlockedProviders), no `id`.
      const aMinuteAgo = new Date(Date.now() - 60_000).toISOString();
      return [
        200,
        [...this.paused]
          .filter(([, till]) => Date.parse(till) > Date.now())
          .map(([indexerId, disabledTill]) => ({
            indexerId,
            disabledTill,
            mostRecentFailure: aMinuteAgo,
            initialFailure: this.failingSince.get(indexerId) ?? aMinuteAgo,
          })),
      ];
    }
    const testedId = (body as Json | undefined)?.['id'];
    if (
      res === 'indexer' &&
      id === 'test' &&
      typeof testedId === 'number' &&
      (this.paused.has(testedId) || this.unreachable.has(testedId))
    ) {
      // IndexerFactory.Test: success → RecordSuccess (pause cleared), failure → RecordFailure.
      this.tests.push(testedId);
      if (this.unreachable.has(testedId)) {
        this.paused.set(testedId, new Date(Date.now() + 3600_000).toISOString());
        return [400, [{ propertyName: '', errorMessage: 'Unable to connect to indexer' }]];
      }
      this.paused.delete(testedId);
      return [200, {}];
    }
    if (res === 'indexer' && (id === 'test' || m === 'POST')) {
      const b = body as Json;
      const key = (b['fields'] as Json[] | undefined)?.find((f) => f['name'] === 'apiKey')?.[
        'value'
      ];
      if (b['redirect'] !== true)
        return [400, [{ propertyName: 'Redirect', errorMessage: 'Redirect must be enabled' }]];
      if (key !== FAKE_INDEXER_KEY)
        return [400, [{ propertyName: 'ApiKey', errorMessage: 'Invalid API Key' }]];
      if (id === 'test') return [200, {}];
      // ProviderControllerBase compares names with EqualsIgnoreCase.
      const lower = (x: Json) => String(x['name']).toLowerCase();
      if (this.coll('indexer').items.some((x) => lower(x) === lower(b)))
        return [400, [{ propertyName: 'Name', errorMessage: 'Should be unique' }]];
      // Fields of a new indexer the client didn't send (Prowlarr 2.7.0 IndexerResource).
      const added = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
      return [201, this.coll('indexer').add({ downloadClientId: 0, ...b, added })];
    }
    const col = res ? this.c[res] : undefined;
    if (!col) return [404, `unknown ${path}`];
    if (m === 'GET' && res === 'indexer') return [200, col.items.map(maskApiKey)];
    if (m === 'GET') return [200, col.items];
    if (m === 'DELETE' && id) {
      // ProviderControllerBase.DeleteProvider: 200 {} even when the id is gone.
      col.remove(Number(id));
      if (res === 'indexer') this.paused.delete(Number(id));
      return [200, {}];
    }
    if (m === 'POST') {
      this.posts.push(res as string);
      const b = body as Json;
      if (res === 'tag')
        return [201, col.items.find((t) => t['label'] === b['label']) ?? col.add(b)];
      if (res === 'downloadclient' && b['implementation'] === this.reject) {
        return [400, [{ propertyName: 'TvCategory', errorMessage: 'Category does not exist' }]];
      }
      if (res === 'indexerproxy' && Array.isArray(b['tags']) && b['tags'].length > 0) {
        // Prowlarr 2.7.0 tests a new proxy with a tag even with forceSave=true.
        return [400, [{ propertyName: 'Host', errorMessage: 'Unable to connect to proxy' }]];
      }
      if (res === 'customformat') {
        if (col.items.some((f) => f['name'] === b['name']))
          return [400, [{ propertyName: 'Name', errorMessage: 'Must be unique' }]];
        const made = col.add(b);
        // A new format joins every profile with score 0 (CustomFormatService → profiles).
        for (const p of this.coll('qualityprofile').items)
          (p['formatItems'] as Json[] | undefined)?.push({
            format: made['id'],
            name: made['name'],
            score: 0,
          });
        return [201, made];
      }
      return [201, col.add(b)];
    }
    if (m === 'PUT' && id) {
      const i = col.items.findIndex((x) => x['id'] === Number(id));
      if (i < 0) return [404, 'gone'];
      const b = body as Json;
      const old = col.items[i] as Json;
      // A masked key means "the saved one" (SchemaBuilder.ReadFromSchema).
      const saved = (old['fields'] as Json[] | undefined)?.find((f) => f['name'] === 'apiKey');
      const fields = (b['fields'] as Json[] | undefined)?.map((f) =>
        f['name'] === 'apiKey' && f['value'] === '********' ? { ...f, value: saved?.['value'] } : f,
      );
      const next = { ...b, ...(fields ? { fields } : {}), id: Number(id) };
      // Providers test on PUT unless forced or switched off; the others have no test.
      const tested = !['customformat', 'qualityprofile', 'rootfolder'].includes(res as string);
      if (tested && q.get('forceSave') !== 'true' && b['enable'] !== false) {
        if (res !== 'indexer') return [400, [{ errorMessage: 'test failed' }]];
        if (fields?.find((f) => f['name'] === 'apiKey')?.['value'] !== FAKE_INDEXER_KEY)
          return [400, [{ propertyName: 'ApiKey', errorMessage: 'Invalid API Key' }]];
      }
      this.posts.push(`PUT ${res as string}`);
      col.items[i] = next;
      return [202, next];
    }
    return [405, 'method'];
  };
}

export class World {
  keys: Record<string, string> = {
    sonarr: 's'.repeat(32),
    radarr: 'r'.repeat(32),
    lidarr: 'l'.repeat(32),
    prowlarr: 'p'.repeat(32),
    sabnzbd: 'z'.repeat(32),
    bazarr: 'b'.repeat(32),
    gluetun: 'a'.repeat(32),
  };
  arr = {
    sonarr: new FakeServarr('sonarr', this.keys['sonarr'] as string),
    radarr: new FakeServarr('radarr', this.keys['radarr'] as string),
    lidarr: new FakeServarr('lidarr', this.keys['lidarr'] as string),
    prowlarr: new FakeServarr('prowlarr', this.keys['prowlarr'] as string),
  };
  // torrents: qBittorrent 5.3 /api/v2/torrents/info entries (dashboard status, phase 07).
  qbt = {
    prefs: {} as Json,
    categories: {} as Record<string, Json>,
    torrents: [] as Json[],
    log: [] as Json[],
  };
  // A fresh SABnzbd (INI written by init) has no [categories] section: get_config → {config:{}}.
  sab = {
    categories: [] as Json[],
    servers: [] as Json[],
    passwords: {} as Record<string, string>,
    /** mode=queue: kbpersec + slots, as SABnzbd 5.1 answers. */
    queue: { kbpersec: '0', slots: [] as Json[] },
    /** mode=warnings: {type, text, time, origin}, as SABnzbd's GUIHandler keeps them. */
    warnings: [] as Json[],
  };
  /** The libraries as a restore wrote them to disk; Jellyfin reads them when its process starts. */
  private jfLibsOnDisk: Json[] | undefined;
  /** Jellyfin's current log file (GET /System/Logs/Log). Kept out of `jf` (backups copy that). */
  jfLog = '';
  /** Wizard step 6 secrets, by entry id. */
  usenetSecrets = { servers: {} as Record<string, string>, indexers: {} as Record<string, string> };
  bz = {
    profiles: [] as Json[],
    /** Starts as init seeds config.yaml on a fresh install (init/bazarr-config.ts FIRST_RUN). */
    settings: {
      'settings-general-use_sonarr': 'false',
      'settings-general-use_radarr': 'false',
    } as Record<string, string>,
    enabled: [] as string[],
    wantedMovies: [] as Json[],
    wantedEpisodes: [] as Json[],
  };
  jf = {
    wizardDone: false,
    user: null as null | { name: string; pw: string },
    /** The user's id: a restored database brings back the id of the install it came from. */
    userId: 'u1',
    keys: [] as Json[],
    libs: [] as Json[],
    encoding: { HardwareAccelerationType: 'none', Other: 1 } as Json,
    /** Real fresh-install answer: unset fields are left out. */
    branding: { SplashscreenEnabled: false } as Json,
    /** The admin's playback settings (Jellyfin 10.11 UserConfiguration defaults). */
    userConfig: {
      AudioLanguagePreference: null,
      PlayDefaultAudioTrack: true,
      SubtitleLanguagePreference: null,
      SubtitleMode: 'Default',
      HidePlayedInLatest: true,
    } as Json,
    /** /Items answers (newest first), for "recently added". */
    items: [] as Json[],
    /** /health answers 503 this many more times (the restart after a restore). */
    downProbes: 0,
    restores: 0,
    /** Sign-in tokens. They live in Jellyfin's database, so a restore replaces them. */
    sessions: [] as string[],
    /** Quick Connect is on in a fresh Jellyfin. */
    quickConnect: true,
    /** POST /Items/{id}/Refresh calls: the item id plus the query. Not in a backup. */
    refreshes: [] as Json[],
  };
  /**
   * Jellyfin's backups folder (/config/data/data/backups) on the "host": the dashboard reads and writes
   * the same folder (D-070). Unset = Backup/Create fails like a missing folder.
   */
  jfBackupsDir: string | null = null;
  /** EasyArr's account (a restore brings back the backup's). */
  accountName = 'owner';
  /** Bazarr's GET /api/system/logs `data`: newest first. */
  bzLog: Json[] = [];
  seerr = {
    type: 4,
    initialized: false,
    apiKey: 'seerr-key',
    /** GET /settings/logs `results`: newest first; extra fields are repeated in `data`. */
    log: [] as Json[],
    /** Linked to somebody else's Jellyfin: `passwords` = what that server got to see. */
    foreign: false,
    /** That server passes Quick Connect codes on to EasyArr's Jellyfin. */
    relays: false,
    /** `vapidPublic`: one per install. */
    install: 'install-1',
    passwords: [] as unknown[],
    /** How many sessions Seerr refuses after the first sign-in (seen after a restore, CI). */
    refuseSessions: 0,
    /** How many POST /settings/jellyfin time out (a slow Jellyfin right after a restore). */
    slowJellyfinSaves: 0,
    /** How many Jellyfin sign-ins Seerr finishes but EasyArr never hears back from (timeout). */
    lostLogins: 0,
    libs: [{ id: 'lib1', name: 'Movies', enabled: false, type: 'movie' }] as Json[],
    sonarr: new Collection(),
    radarr: new Collection(),
    /** settings.jellyfin: host + the Jellyfin API key Seerr made for itself. */
    jellyfin: { ip: '', port: 8096, useSsl: false, urlBase: '', apiKey: '' } as Json,
    /** User 1 (admin): the Jellyfin user it is linked to. */
    admin: null as null | { jellyfinUserId: string; jellyfinUsername: string },
    /** Who the last Jellyfin login signed in as (1 = admin, 2 = a new non-admin user). */
    session: 0,
  };
  cu = {
    setup: false,
    account: null as null | Json,
    apiKey: 'cu-key',
    /** What the SignalR hub sends for GetRecentLogs: oldest first. */
    log: [] as Json[],
    /** Frames waiting for the next long poll of the hub. */
    frames: [] as string[],
    general: {
      auth: { disableAuthForLocalAddresses: false, trustForwardedHeaders: true },
      keep: 1,
    } as Json,
    sonarr: new Collection(),
    radarr: new Collection(),
    lidarr: new Collection(),
    clients: new Collection(),
    // Fresh-install answers of Cleanuparr 2.10.12: Queue Cleaner off, no rules, Seeker reactive only.
    queueCleaner: {
      enabled: false,
      cronExpression: '0 0/5 * * * ?',
      useAdvancedScheduling: false,
      failedImport: { maxStrikes: 0, patterns: [], patternMode: 'Include' },
      ignoredDownloads: [],
      processNoContentId: false,
      downloadingMetadataMaxStrikes: 0,
      errored: { maxStrikes: 0, ignorePrivate: false, deletePrivate: false, changeCategory: false },
    } as Json,
    stall: new Collection(),
    seeker: {
      searchEnabled: true,
      searchInterval: 3,
      proactiveSearchEnabled: false,
      selectionStrategy: 'BalancedWeighted',
      useRoundRobin: true,
      postReleaseGraceHours: 6,
    } as Json,
    seekerInstances: {} as Record<string, Json>,
  };
  recyclarrSyncs = 0;
  /** The next n syncs fail (the runner writes exit 1), like RecyclarrFiles.sync() reports it. */
  recyclarrFailures = 0;
  /** RecyclarrFiles' `.easyarr/sync-pending` marker (D-101). */
  recyclarrPending = false;
  calls: string[] = [];
  /** "METHOD host/path" whose next request lands in the app but answers too late (timeout). */
  timeoutAfter: string | null = null;

  fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const m = init?.method ?? 'GET';
    const h = new Headers(init?.headers);
    const type = h.get('content-type') ?? '';
    let body: unknown;
    if (init?.body instanceof FormData || type.startsWith('multipart/form-data')) {
      // Servarr's restore upload: the first file of the form.
      const form =
        init?.body instanceof FormData
          ? init.body
          : await new Response(init?.body as ConstructorParameters<typeof Response>[0], {
              headers: { 'content-type': type },
            }).formData();
      const file = form.get('file');
      body = {
        file: file instanceof Blob ? new Uint8Array(await file.arrayBuffer()) : undefined,
      };
    } else {
      const raw = init?.body === undefined ? undefined : String(init.body);
      body =
        raw === undefined
          ? undefined
          : type.includes('json')
            ? JSON.parse(raw)
            : type.startsWith('text/plain')
              ? raw
              : new URLSearchParams(raw);
    }
    const host = url.hostname;
    this.calls.push(`${m} ${host}${url.pathname}`);
    const handler: Handler | undefined =
      host in this.arr
        ? this.arr[host as keyof World['arr']].handle
        : (this as unknown as Record<string, Handler>)[host];
    const r = handler?.(m, url.pathname, url.searchParams, body, h) ?? [
      404,
      `no fake for ${m} ${url}`,
    ];
    if (this.timeoutAfter === this.calls.at(-1)) {
      this.timeoutAfter = null;
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }
    const [status, data] = r;
    const headers = new Headers();
    if (host === 'jellyseerr' && url.pathname === '/api/v1/auth/jellyfin' && status === 200) {
      headers.append('set-cookie', 'connect.sid=abc; Path=/');
      // The headers come first; the session is saved before the last byte (express-session).
      const session = this.seerr.session;
      this.seerr.session = 0;
      const late = new ReadableStream(
        {
          pull: (c) => {
            this.seerr.session = session;
            c.enqueue(new TextEncoder().encode(JSON.stringify(data)));
            c.close();
          },
        },
        { highWaterMark: 0 },
      );
      return new Response(late, { status, headers });
    }
    if (data === FAKE_POSTER_SVG) headers.set('content-type', 'image/svg+xml');
    if (data instanceof Uint8Array) headers.set('content-type', 'application/zip');
    return new Response(
      data === undefined || status === 204
        ? null
        : data instanceof Uint8Array
          ? new Uint8Array(data)
          : typeof data === 'string'
            ? data
            : JSON.stringify(data),
      { status, headers },
    );
  };

  qbittorrent: Handler = (_m, path, _q, body) => {
    if (path === '/api/v2/app/version') return [200, 'v5.3.0'];
    if (path === '/api/v2/torrents/info') return [200, this.qbt.torrents];
    if (path === '/api/v2/log/main') return [200, this.qbt.log];
    if (path === '/api/v2/app/setPreferences') {
      Object.assign(this.qbt.prefs, JSON.parse((body as URLSearchParams).get('json') ?? '{}'));
      return [200, ''];
    }
    if (path === '/api/v2/torrents/categories') return [200, this.qbt.categories];
    if (path === '/api/v2/torrents/createCategory') {
      const b = body as URLSearchParams;
      const name = b.get('category') as string;
      if (name in this.qbt.categories) return [409, 'Unable to create category'];
      this.qbt.categories[name] = { name, savePath: b.get('savePath') };
      return [200, ''];
    }
    return undefined;
  };

  sabnzbd: Handler = (_m, path, query, body) => {
    if (path !== '/api') return undefined;
    // SABnzbd reads parameters from the query string and from a POSTed form alike.
    const q = new URLSearchParams(query);
    if (body instanceof URLSearchParams) for (const [k, v] of body) q.set(k, v);
    const mode = q.get('mode');
    // Answers with any key; everything else refuses a wrong one (checked on the 5.1.3 image).
    if (mode === 'version') return [200, { version: '5.1.3' }];
    if (q.get('apikey') !== this.keys['sabnzbd']) return [403, 'API Key Incorrect'];
    if (mode === 'queue') return [200, { queue: { version: '5.1.3', ...this.sab.queue } }];
    if (mode === 'warnings') return [200, { warnings: this.sab.warnings }];
    if (mode === 'get_config' && q.get('section') === 'servers')
      return [200, { config: this.sab.servers.length ? { servers: this.sab.servers } : {} }];
    if (mode === 'get_cats' || mode === 'get_config') {
      // get_config of a missing section adds nothing (config.py get_dconfig).
      if (mode === 'get_config' && !this.sab.categories.length) return [200, { config: {} }];
      // config.py get_categories: the first listing adds SABnzbd's suggestions, over existing ones.
      if (!this.sab.categories.some((c) => c['name'] === '*')) {
        const suggested = ['*', 'movies', 'tv', 'audio', 'software'];
        this.sab.categories = [
          ...suggested.map((name) => ({ name, dir: '' })),
          ...this.sab.categories.filter((c) => !suggested.includes(c['name'] as string)),
        ];
      }
      return mode === 'get_cats'
        ? [200, { categories: this.sab.categories.map((c) => c['name']) }]
        : [200, { config: { categories: this.sab.categories } }];
    }
    if (mode === 'config' && q.get('name') === 'test_server') {
      if (q.get('host') !== FAKE_USENET_HOST)
        return [
          200,
          {
            value: {
              result: false,
              message: `Server address "${q.get('host')}:${q.get('port')}" is not valid.`,
            },
          },
        ];
      return q.get('password') === FAKE_USENET_PASSWORD
        ? [200, { value: { result: true, message: 'Connection Successful!' } }]
        : [
            200,
            {
              value: { result: false, message: 'Authentication failed, check username/password.' },
            },
          ];
    }
    if (mode === 'set_config' && q.get('section') === 'servers') {
      // handle_server_api: a server that exists changes only in the fields that were sent, except
      // that `quota` missing or different starts the quota count again (ConfigServer.set_dict).
      const name = q.get('name') ?? '';
      let server = this.sab.servers.find((c) => c['name'] === name);
      if (!server) {
        server = { ...SAB_SERVER_DEFAULTS, name, password: '' };
        this.sab.servers.push(server);
      } else if ((q.get('quota') ?? '') !== (server['quota'] ?? '')) server['usage_at_start'] = 1;
      for (const [k, v] of q) {
        if (['mode', 'section', 'name', 'apikey', 'output'].includes(k)) continue;
        if (k === 'password') {
          this.sab.passwords[name] = v;
          server[k] = '**********';
        } else if (k === 'host') server[k] = v.toLowerCase();
        else server[k] = SAB_NUMBERS.has(k) ? Number(v) : v;
      }
      return [200, { config: {} }];
    }
    if (mode === 'del_config' && q.get('section') === 'servers') {
      // api.py del_from_section: {status:true} even when the server is gone.
      this.sab.servers = this.sab.servers.filter((c) => c['name'] !== q.get('keyword'));
      return [200, { status: true }];
    }
    if (mode === 'set_config') {
      this.sab.categories = [
        ...this.sab.categories.filter((c) => c['name'] !== q.get('name')),
        { name: q.get('name'), dir: q.get('dir') },
      ];
      return [200, { config: {} }];
    }
    return undefined;
  };

  bazarr: Handler = (m, path, _q, body, h) => {
    if (!path.startsWith('/apps/bazarr/api/')) return [404, 'no base'];
    const p = path.slice('/apps/bazarr/api'.length);
    if (p === '/system/ping') return [200, { status: 'OK' }];
    if (h.get('x-api-key') !== this.keys['bazarr']) return [401, ''];
    if (p === '/system/status') return [200, { data: { bazarr_version: '1.5.3' } }];
    if (p === '/system/logs') return [200, { data: this.bzLog }];
    if (p === '/system/languages/profiles') return [200, this.bz.profiles];
    // Every language Bazarr knows, sorted by name (api/system/languages.py; a few of 180+ here).
    if (p === '/system/languages')
      return [
        200,
        Object.entries({ en: 'English', fr: 'French', de: 'German', it: 'Italian' }).map(
          ([code2, name]) => ({ name, code2, enabled: this.bz.enabled.includes(code2) }),
        ),
      ];
    // "Wanted" = items still missing a subtitle of their profile (Bazarr 1.6 api/*/wanted.py).
    if (p === '/movies/wanted' || p === '/episodes/wanted') {
      const data = p === '/movies/wanted' ? this.bz.wantedMovies : this.bz.wantedEpisodes;
      return [200, { data, total: data.length }];
    }
    if (p === '/system/settings' && m === 'POST') {
      const enabled = (body as URLSearchParams).getAll('languages-enabled');
      // Any languages-enabled value disables every language first, then enables the listed ones.
      if (enabled.length > 0) this.bz.enabled = enabled;
      for (const [k, v] of body as URLSearchParams) {
        this.bz.settings[k] = v;
        // Replaces the whole list; originalFormat is stored as an integer (api/system/settings.py).
        if (k === 'languages-profiles')
          this.bz.profiles = (JSON.parse(v) as Json[]).map((x) => ({
            ...x,
            originalFormat: x['originalFormat'] === null ? null : Number(x['originalFormat']),
          }));
      }
      return [204, undefined];
    }
    return undefined;
  };

  jellyfin: Handler = (m, path, q, body, h) => {
    const auth = h.get('authorization') ?? '';
    const token = /Token="([^"]+)"/.exec(auth)?.[1];
    const authed =
      token !== undefined &&
      (this.jf.sessions.includes(token) || this.jf.keys.some((k) => k['AccessToken'] === token));
    const b = body as Json;
    if (path === '/health') {
      if (this.jf.downProbes > 0) {
        this.jf.downProbes -= 1;
        return [503, 'Unhealthy'];
      }
      return [200, 'Healthy'];
    }
    if (path === '/System/Info/Public')
      return [200, { Id: 'x', Version: '10.11.2', StartupWizardCompleted: this.jf.wizardDone }];
    if (path.startsWith('/Startup/')) {
      if (this.jf.wizardDone) return [401, ''];
      if (path === '/Startup/User' && m === 'GET') this.jf.user ??= { name: 'abc', pw: '' };
      if (path === '/Startup/User' && m === 'POST')
        this.jf.user = { name: b['Name'] as string, pw: b['Password'] as string };
      if (path === '/Startup/Complete') this.jf.wizardDone = true;
      return [204, undefined];
    }
    if (path === '/QuickConnect/Enabled') return [200, this.jf.quickConnect];
    if (path === '/QuickConnect/Connect') {
      if (!this.jf.quickConnect) return [401, '"Quick connect is disabled"'];
      return q.get('secret') === 'own-secret'
        ? [200, { Authenticated: false, Secret: 'own-secret', Code: '123456' }]
        : [404, '"Unknown secret"'];
    }
    if (path === '/Users/AuthenticateByName') {
      if (this.jf.user?.name !== b['Username'] || this.jf.user?.pw !== b['Pw'])
        return [401, 'Error processing request.'];
      const session = `session-${this.jf.sessions.length + 1}-${this.jf.restores}`;
      this.jf.sessions.push(session);
      return [200, { AccessToken: session, User: { Id: this.jf.userId, Name: b['Username'] } }];
    }
    if (!authed) return [401, ''];
    if (path === '/System/Info') return [200, {}];
    if (path === '/System/Logs') {
      return [
        200,
        [
          {
            Name: 'log_20261101.log',
            DateModified: '2026-11-01T10:00:00Z',
            Size: this.jfLog.length,
          },
          { Name: 'FFmpeg.Transcode-x.log', DateModified: '2026-11-01T09:00:00Z', Size: 1 },
        ],
      ];
    }
    if (path === '/System/Logs/Log') {
      return q.get('name') === 'log_20261101.log' ? [200, this.jfLog] : [404, ''];
    }
    if (path === '/Backup/Create' && m === 'POST') {
      if (!this.jfBackupsDir) return [500, { message: 'Could not find a part of the path' }];
      const name = `jellyfin-backup-${Date.now()}-${this.jf.restores}.zip`;
      const data: Json = { ...this.jf };
      delete data['downProbes'];
      delete data['restores'];
      delete data['refreshes'];
      writeFileSync(
        `${this.jfBackupsDir}/${name}`,
        zipSync({ 'jellyfin.json': strToU8(JSON.stringify(data)) }),
      );
      return [200, { Path: `/config/data/data/backups/${name}`, ServerVersion: '10.11.2' }];
    }
    if (path === '/Backup/Restore' && m === 'POST') {
      const file = String(b['ArchiveFileName'] ?? '');
      if (!this.jfBackupsDir || !file.startsWith('/config/data/data/backups/')) return [404, ''];
      let restored: Json;
      try {
        const zip = unzipSync(
          readFileSync(`${this.jfBackupsDir}/${file.split('/').pop() as string}`),
        );
        restored = JSON.parse(strFromU8(zip['jellyfin.json'] as Uint8Array)) as Json;
      } catch {
        return [404, ''];
      }
      // ScheduleRestoreAndRestartServer: down while restoring, then the restored server.
      const before = this.jf.libs;
      Object.assign(this.jf, restored, { downProbes: 2, restores: this.jf.restores + 1 });
      // Same process: it goes on with the library options it has in memory (seen on Jellyfin 12.4).
      this.jfLibsOnDisk = this.jf.libs;
      this.jf.libs = this.jf.libs.map((l) => {
        const cached = before.find((o) => o['Name'] === l['Name'])?.['LibraryOptions'];
        return cached ? { ...l, LibraryOptions: cached } : l;
      });
      return [204, undefined];
    }
    if (path === '/System/Shutdown' && m === 'POST') {
      // The image's supervisor starts a new process, which reads the files again.
      this.jf.libs = this.jfLibsOnDisk ?? this.jf.libs;
      this.jf.downProbes = 2;
      return [204, undefined];
    }
    if (path === '/Items' && m === 'GET') return [200, { Items: this.jf.items }];
    const refresh = /^\/Items\/([^/]+)\/Refresh$/.exec(path);
    if (refresh && m === 'POST') {
      this.jf.refreshes.push({ id: refresh[1], ...Object.fromEntries(q) });
      return [204, undefined];
    }
    const img = /^\/Items\/([0-9a-f]{32})\/Images\/Primary$/.exec(path);
    if (img) return [200, FAKE_POSTER_SVG];
    if (path === '/Auth/Keys' && m === 'GET') return [200, { Items: this.jf.keys }];
    if (path === '/Auth/Keys') {
      this.jf.keys.push({
        AppName: q.get('app'),
        AccessToken: `jf-key-${this.jf.keys.length + 1}`,
        DateCreated: '2026-11-01',
      });
      return [204, undefined];
    }
    if (path === '/Users' && m === 'GET')
      return [200, this.jf.user ? [{ Id: this.jf.userId, Name: this.jf.user.name }] : []];
    // Seen on the real 12.4 image (2026-12-23): an API key needs no CurrentPw, a user's own token
    // does; afterwards every sign-in of that user is gone and API keys still work.
    if (path === '/Users/Password' && m === 'POST') {
      const byKey = this.jf.keys.some((k) => k['AccessToken'] === token);
      if (byKey && !q.get('userId')) return [400, 'Error processing request.'];
      if (q.get('userId') !== this.jf.userId || !this.jf.user)
        return [404, { title: 'Not Found', status: 404 }];
      if (!byKey && b['CurrentPw'] !== this.jf.user.pw)
        return [403, 'Invalid user or password entered.'];
      this.jf.user.pw = b['NewPw'] as string;
      this.jf.sessions = [];
      return [204, undefined];
    }
    if (path === `/Users/${this.jf.userId}` && m === 'GET')
      return [200, { Id: this.jf.userId, Configuration: this.jf.userConfig }];
    if (path === '/Users/Configuration' && m === 'POST') {
      if (q.get('userId') !== this.jf.userId) return [404, ''];
      this.jf.userConfig = b; // replaces the whole object, like Jellyfin
      return [204, undefined];
    }
    if (path === '/Library/VirtualFolders' && m === 'GET') return [200, this.jf.libs];
    if (path === '/Library/VirtualFolders') {
      let name = q.get('name') as string;
      while (this.jf.libs.some((l) => l['Name'] === name)) name += '2'; // Jellyfin renames duplicates
      this.jf.libs.push({
        Name: name,
        Locations: [q.get('paths')],
        CollectionType: q.get('collectionType'),
        ItemId: `lib-${name}`,
        LibraryOptions: {
          ...JELLYFIN_LIBRARY_OPTIONS,
          ...(b['LibraryOptions'] as Json),
          PathInfos: [{ Path: q.get('paths') }],
        },
      });
      return [204, undefined];
    }
    if (path === '/Library/VirtualFolders/LibraryOptions' && m === 'POST') {
      const lib = this.jf.libs.find((l) => l['ItemId'] === b['Id']);
      if (!lib) return [404, { title: 'Not Found', status: 404 }];
      // Replaces the whole object: what the body leaves out falls back to the defaults.
      lib['LibraryOptions'] = { ...JELLYFIN_LIBRARY_OPTIONS, ...(b['LibraryOptions'] as Json) };
      return [204, undefined];
    }
    if (path === '/System/Configuration/encoding') {
      if (m === 'GET') return [200, this.jf.encoding];
      this.jf.encoding = b;
      return [204, undefined];
    }
    if (path === '/System/Configuration/branding') {
      if (m === 'GET') return [200, this.jf.branding];
      this.jf.branding = b; // replaces the whole object, like Jellyfin
      return [204, undefined];
    }
    return undefined;
  };

  jellyseerr: Handler = (m, path, q, body, h) => {
    const b = body as Json;
    if (path === '/api/v1/settings/public')
      return [
        200,
        {
          initialized: this.seerr.initialized,
          mediaServerType: this.seerr.type,
          vapidPublic: this.seerr.install,
        },
      ];
    if (path === '/api/v1/auth/jellyfin/quickconnect/initiate' && m === 'POST') {
      if (this.seerr.type !== 2)
        return [403, { message: 'Quick Connect is only supported by Jellyfin.' }];
      if (this.seerr.foreign)
        return [
          200,
          { code: '654321', secret: this.seerr.relays ? 'own-secret' : 'foreign-secret' },
        ];
      return this.jf.quickConnect && this.seerr.jellyfin['ip'] !== ''
        ? [200, { code: '123456', secret: 'own-secret' }]
        : [500, { message: 'Failed to initiate quick connect.' }];
    }
    // Seerr v3.5.1 server/routes/auth.ts POST /jellyfin.
    if (path === '/api/v1/auth/jellyfin') {
      const sj = this.seerr.jellyfin;
      if (sj['ip'] !== '' && b['hostname'])
        return [500, { error: 'Jellyfin hostname already configured' }];
      if (sj['ip'] === '' && !b['hostname']) return [500, { error: 'No hostname provided.' }];
      if (this.seerr.foreign) {
        this.seerr.passwords.push(b['password']);
        return [401, { message: 'INVALID_CREDENTIALS' }];
      }
      if (this.jf.user?.name !== b['username'] || this.jf.user?.pw !== b['password'])
        return [401, { message: 'INVALID_CREDENTIALS' }];
      if (this.seerr.type === 4) {
        if (b['serverType'] !== 2) return [500, { message: 'NO_ADMIN_USER' }];
        // Creates (or edits) admin user 1, makes a Jellyfin API key "Seerr", stores the host
        // from the body (blank when none was sent).
        this.seerr.admin = {
          jellyfinUserId: this.jf.userId,
          jellyfinUsername: b['username'] as string,
        };
        const key = `jf-key-${this.jf.keys.length + 1}`;
        this.jf.keys.push({ AppName: 'Seerr', AccessToken: key, DateCreated: '2026-11-02' });
        this.seerr.jellyfin = {
          ...sj,
          ip: (b['hostname'] as string | undefined) ?? '',
          port: (b['port'] as number | undefined) ?? 8096,
          apiKey: key,
        };
        this.seerr.type = 2;
        this.seerr.session = 1;
        if (this.seerr.lostLogins > 0) {
          this.seerr.lostLogins--;
          return [504, { message: 'timeout' }];
        }
        return [200, { id: 1 }];
      }
      // Users are found by their Jellyfin user id; an unknown id becomes a new, non-admin user.
      this.seerr.session = this.seerr.admin?.jellyfinUserId === this.jf.userId ? 1 : 2;
      return [200, { id: this.seerr.session }];
    }
    const ok =
      (h.get('cookie') === 'connect.sid=abc' && this.seerr.session === 1) ||
      h.get('x-api-key') === this.seerr.apiKey;
    if (!ok) return [403, ''];
    if (path === '/api/v1/settings/logs') {
      const wanted = q.get('filter') === 'info' ? ['info', 'warn', 'error'] : [];
      const all = this.seerr.log.filter((l) => wanted.includes(l['level'] as string));
      return [200, { pageInfo: {}, results: all.slice(0, Number(q.get('take') ?? 25)) }];
    }
    const jfKeyOk = (key: unknown) => this.jf.keys.some((k) => k['AccessToken'] === key);
    if (path === '/api/v1/settings/main' && m === 'POST') {
      Object.assign(this.seerr, b['mediaServerType'] ? { type: b['mediaServerType'] } : {});
      return [200, {}];
    }
    if (path === '/api/v1/settings/jellyfin') {
      if (m === 'GET') return [200, this.seerr.jellyfin];
      if (this.seerr.slowJellyfinSaves > 0) {
        this.seerr.slowJellyfinSaves--;
        return [500, { message: 'timeout of 15000ms exceeded' }];
      }
      // Tests Jellyfin's /System/Info with the merged settings before it saves.
      const next = { ...this.seerr.jellyfin, ...b };
      if (next['ip'] === '' || !jfKeyOk(next['apiKey'])) return [401, { message: 'INVALID_URL' }];
      this.seerr.jellyfin = next;
      return [200, {}];
    }
    if (path === '/api/v1/user/1') return [200, { id: 1, ...this.seerr.admin }];
    if (path === '/api/v1/settings/main') {
      if (this.seerr.refuseSessions > 0 && !h.get('x-api-key')) {
        this.seerr.refuseSessions--;
        return [403, { message: 'You do not have permission to access this endpoint' }];
      }
      return [200, { apiKey: this.seerr.apiKey }];
    }
    if (path === '/api/v1/settings/jellyfin/library/sync') {
      if (!jfKeyOk(this.seerr.jellyfin['apiKey'])) return [401, { message: 'INVALID_AUTH_TOKEN' }];
      // Seerr reads only movie and show libraries (checked with v3.5.1 and Jellyfin 12.4).
      return this.seerr.libs.length > 0
        ? [200, this.seerr.libs]
        : [404, { message: 'SYNC_ERROR_NO_LIBRARIES' }];
    }
    if (path.startsWith('/api/v1/settings/jellyfin/library/')) {
      const lib = this.seerr.libs.find((l) => l['id'] === path.split('/').pop());
      if (lib) lib['enabled'] = true;
      return [200, lib];
    }
    const one = /^\/api\/v1\/settings\/(sonarr|radarr)\/(\d+)$/.exec(path);
    if (one && m === 'PUT') {
      const col = this.seerr[one[1] as 'sonarr' | 'radarr'];
      const i = col.items.findIndex((x) => x['id'] === Number(one[2]));
      if (i < 0) return [404, ''];
      // Seerr's OpenAPI validator (v3.5.1 seerr-api.yml): `id` is readOnly in Sonarr/RadarrSettings.
      if ('id' in b) return [400, { message: 'request/body/id is read-only' }];
      col.items[i] = { ...b, id: Number(one[2]) };
      return [200, col.items[i]];
    }
    const kind = /^\/api\/v1\/settings\/(sonarr|radarr)(\/test)?$/.exec(path);
    if (kind) {
      const col = this.seerr[kind[1] as 'sonarr' | 'radarr'];
      if (kind[2]) {
        const arr = this.arr[kind[1] as 'sonarr' | 'radarr'];
        if (b['apiKey'] !== arr.key || b['baseUrl'] !== `/apps/${kind[1]}`)
          return [500, { message: 'Failed to connect' }];
        return [
          200,
          { profiles: arr.coll('qualityprofile').items, rootFolders: arr.coll('rootfolder').items },
        ];
      }
      return m === 'GET' ? [200, col.items] : [201, col.add(b)];
    }
    if (path === '/api/v1/settings/initialize') {
      this.seerr.initialized = true;
      return [200, {}];
    }
    return undefined;
  };

  cleanuparr: Handler = (m, path, q, body, h) => {
    if (!path.startsWith('/apps/cleanuparr/')) return [404, ''];
    const p = path.slice('/apps/cleanuparr'.length);
    const b = body as Json;
    if (p === '/health') return [200, 'Healthy'];
    if (p === '/api/auth/status') return [200, { setupCompleted: this.cu.setup }];
    if (p === '/api/auth/setup/account') {
      if (this.cu.account) return [409, ''];
      this.cu.account = b;
      return [201, {}];
    }
    if (p === '/api/auth/setup/complete') {
      this.cu.setup = true;
      return [200, {}];
    }
    if (p === '/api/auth/login') {
      return b['password'] === this.cu.account?.['password']
        ? [200, { tokens: { accessToken: 'jwt' } }]
        : [401, ''];
    }
    if (!this.cu.setup) return [403, { error: 'Setup required' }];
    if (p === '/api/account/api-key')
      // Without credentials the address decides: every client here is a private address, like the
      // dashboard (TrustedNetworkAuthenticationHandler).
      return h.get('authorization') === 'Bearer jwt' ||
        (!h.has('authorization') &&
          !h.has('x-api-key') &&
          (this.cu.general['auth'] as Json)['disableAuthForLocalAddresses'] === true)
        ? [200, { apiKey: this.cu.apiKey }]
        : [401, ''];
    if (h.get('x-api-key') !== this.cu.apiKey) return [401, ''];
    if (p === '/api/status') return [200, { application: { version: '2.10.12.0' } }];
    // SignalR long polling (JSON protocol), as a real 2.10.12 answers it.
    if (p === '/api/hubs/app/negotiate')
      return [200, { negotiateVersion: 1, connectionId: 'c', connectionToken: 'conn/token+1' }];
    if (p === '/api/hubs/app') {
      if (q.get('id') !== 'conn/token+1') return [404, 'No Connection with that ID'];
      if (m === 'DELETE') return [202, undefined];
      if (m === 'GET') return [200, this.cu.frames.shift() ?? ''];
      const frame = JSON.parse(String(body).split('\u001e')[0] ?? '') as Json;
      if (frame['protocol'] === 'json') this.cu.frames = ['{}\u001e'];
      if (frame['target'] === 'GetRecentLogs')
        this.cu.frames.push(
          '{"type":1,"target":"AppStatusUpdated","arguments":[{}]}\u001e',
          `${JSON.stringify({ type: 1, target: 'LogsReceived', arguments: [this.cu.log] })}\u001e`,
        );
      return [200, ''];
    }
    if (p === '/api/configuration/general') {
      if (m === 'GET') return [200, this.cu.general];
      this.cu.general = b;
      return [200, {}];
    }
    const inst = /^\/api\/configuration\/(sonarr|radarr|lidarr)\/instances\/guid-\w+-(\d+)$/.exec(
      p,
    );
    if (inst && m === 'PUT') {
      const items = this.cu[inst[1] as 'sonarr'].items;
      const i = items.findIndex((x) => x['id'] === Number(inst[2]));
      if (i < 0) return [404, ''];
      items[i] = { ...items[i], ...b, id: Number(inst[2]) };
      return [200, { ...b, id: `guid-${String(inst[1])}-${String(inst[2])}`, apiKey: '••••••••' }];
    }
    const arr = /^\/api\/configuration\/(sonarr|radarr|lidarr)(\/instances)?$/.exec(p);
    if (arr) {
      const type = arr[1] as 'sonarr';
      const col = this.cu[type];
      if (m === 'GET')
        return [
          200,
          {
            instances: col.items.map((i) => ({
              ...i,
              id: `guid-${type}-${String(i['id'])}`,
              apiKey: '••••••••', // SensitiveDataHelper.cs
            })),
          },
        ];
      const made = col.add(b);
      return [201, { ...made, id: `guid-${type}-${String(made['id'])}` }];
    }
    if (p === '/api/configuration/queue_cleaner') {
      if (m === 'GET') return [200, this.cu.queueCleaner];
      this.cu.queueCleaner = b;
      return [200, {}];
    }
    if (p === '/api/queue-rules/stall') {
      const guid = (i: Json) => ({ ...i, id: `rule-${String(i['id'])}` });
      if (m === 'GET') return [200, this.cu.stall.items.map(guid)];
      if (this.cu.stall.items.some((r) => r['name'] === b['name'])) return [400, ''];
      return [201, guid(this.cu.stall.add(b))];
    }
    if (p === '/api/configuration/seeker') {
      // Only Sonarr/Radarr instances take part in the Seeker.
      const ids = (['sonarr', 'radarr'] as const).flatMap((t) =>
        this.cu[t].items.map((i) => `guid-${t}-${String(i['id'])}`),
      );
      if (m === 'GET')
        return [
          200,
          {
            ...this.cu.seeker,
            instances: ids.map((arrInstanceId) => ({
              arrInstanceId,
              enabled: false,
              minCycleTimeDays: 7,
              ...this.cu.seekerInstances[arrInstanceId],
            })),
          },
        ];
      const { instances, ...rest } = b as Json & { instances: Json[] };
      if (rest['proactiveSearchEnabled'] === true && !instances.some((i) => i['enabled']))
        return [400, ''];
      this.cu.seeker = rest;
      for (const i of instances) this.cu.seekerInstances[String(i['arrInstanceId'])] = i;
      return [200, {}];
    }
    if (p === '/api/configuration/download_client') {
      if (m === 'GET')
        return [
          200,
          { clients: this.cu.clients.items.map((i) => ({ ...i, id: `guid-${String(i['id'])}` })) },
        ];
      const made = this.cu.clients.add(b);
      return [201, { ...made, id: `guid-${String(made['id'])}` }];
    }
    return undefined;
  };

  flaresolverr: Handler = (_m, path) =>
    path === '/' ? [200, { msg: 'FlareSolverr is ready!', version: '3.5.2' }] : undefined;

  recyclarr: Handler = () => undefined;
  unpackerr: Handler = () => undefined;

  deps(): StepDeps {
    return {
      url: (id) => `http://${id}`,
      keys: async () => ({ ...this.keys }),
      saveKey: async (name, value) => {
        this.keys[name] = value;
      },
      account: async () => ({ username: this.accountName, password: 'correct horse' }),
      gpu: async () => ({ vendor: 'intel', device: '/dev/dri/renderD128' }),
      usenetSecret: async (kind, id) =>
        Object.hasOwn(this.usenetSecrets[kind], id) ? this.usenetSecrets[kind][id] : undefined,
      fetch: this.fetch,
      sleep: async () => undefined,
      recyclarr: {
        writeConfig: async (content) => {
          if (content !== this.recyclarrConfig) this.recyclarrPending = true;
          this.recyclarrConfig = content;
          return this.recyclarrPending;
        },
        sync: async () => {
          if (this.recyclarrFailures > 0) {
            this.recyclarrFailures -= 1;
            throw new Error('sync failed (exit 1)');
          }
          this.recyclarrPending = false;
          this.recyclarrSyncs += 1;
          const name = /name: (EasyArr[^\n]*)/.exec(this.recyclarrConfig)?.[1]?.trim();
          for (const a of [this.arr.sonarr, this.arr.radarr]) {
            // Only the apps in the config are synced.
            if (!this.recyclarrConfig.includes(`easyarr-${a.app}:`)) continue;
            const existing = a.coll('qualityprofile').items.find((p) => p['name'] === name);
            if (name && !existing) a.addProfile(name);
            // A sync puts the guide's profile language back.
            if (existing && a.app === 'radarr') existing['language'] = { id: -2, name: 'Original' };
          }
        },
      },
    };
  }
  recyclarrConfig = '';
}
