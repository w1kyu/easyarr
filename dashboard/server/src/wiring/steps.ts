import { createHmac, randomBytes } from 'node:crypto';
import { z } from 'zod';
import {
  containerName,
  QUALITY_PRESETS,
  languageCountry,
  primaryLanguage,
  type LanguageCode,
  type MediaLanguage,
  type ServiceId,
} from '@easyarr/shared';
import type { StepContext, WiringPlan, WiringStep } from './engine.js';
import { fixConnectionKeys } from '../backup/native.js';
import { ServiceError } from './http.js';
import {
  applyPlaybackLanguages,
  desiredLanguageFormats,
  LANGUAGE_FORMAT_PREFIX,
  RADARR_ANY_LANGUAGE,
  sameSpecifications,
} from './languages.js';
import { BazarrClient, languageProfile, profileValue } from './services/bazarr.js';
import { CleanuparrApi, type CleanuparrArr } from './services/cleanuparr.js';
import {
  hardwareAcceleration,
  JELLYFIN_LOGIN_HINT,
  JellyfinClient,
  type GpuVendor,
  type JellyfinCollection,
} from './services/jellyfin.js';
import { QBITTORRENT_DEFAULTS, QbittorrentApi } from './services/qbittorrent.js';
import { qualityProfileName, recyclarrConfig, type RecyclarrFiles } from './services/recyclarr.js';
import { SabnzbdApi } from './services/sabnzbd.js';
import {
  JELLYFIN,
  MEDIA_SERVER_NOT_CONFIGURED,
  linkedToOwn,
  requireOwnJellyfin,
  SEERR_INSTALL,
  SeerrClient,
} from './services/seerr.js';
import { usenetIndexerPreset, usenetProviderPreset } from '@easyarr/shared';
import {
  fieldValue,
  indexerTemplateSchema,
  lidarrQualityProfile,
  newznabIndexerBody,
  prowlarrApplicationBody,
  qbittorrentClientBody,
  sabnzbdClientBody,
  ServarrClient,
  type ServarrApp,
} from './services/servarr.js';

/** What the steps need from the outside world (injected so tests can fake every service). */
export interface StepDeps {
  /** Base URL of a service's HTTP port as seen from the dashboard (no URL base). */
  url(id: ServiceId): string;
  /** API keys and other credentials from secrets.json. */
  keys(): Promise<Record<string, string>>;
  /** Stores a credential EasyArr obtained (Jellyfin/Seerr/Cleanuparr API keys). */
  saveKey(name: string, value: string): Promise<void>;
  /** The wizard account (step 3). */
  account(): Promise<{ username: string; password: string }>;
  recyclarr: Pick<RecyclarrFiles, 'writeConfig' | 'sync'>;
  /** GPU for Jellyfin: vendor + render device, or null. */
  gpu(): Promise<{ vendor: GpuVendor; device: string } | null>;
  /** Wizard step 6 secrets: a Usenet server's password / an indexer's API key, by entry id. */
  usenetSecret(kind: 'servers' | 'indexers', id: string): Promise<string | undefined>;
  fetch?: typeof fetch;
  /**
   * The dashboard as the user's browser reaches it (e.g. http://umbrel.local:39000). Seerr's
   * "Open in Sonarr/Radarr" links point at its /apps/<name> proxy.
   */
  publicUrl?: string;
  /** Pauses between retries (tests make them instant). */
  sleep?: (ms: number) => Promise<void>;
  /** Waiting for Recyclarr's sync (tests make it instant). */
  recyclarrTimeoutMs?: number;
}

type Arr = Exclude<ServarrApp, 'prowlarr'>;

/** Library → app, folders and category names (SPEC §6, §10.1). */
export const LIBRARIES: {
  lib: keyof WiringPlan['libraries'];
  app: Arr;
  category: string;
  jellyfin: JellyfinCollection;
  name: string;
}[] = [
  { lib: 'tv', app: 'sonarr', category: 'tv', jellyfin: 'tvshows', name: 'Shows' },
  { lib: 'movies', app: 'radarr', category: 'movies', jellyfin: 'movies', name: 'Movies' },
  { lib: 'music', app: 'lidarr', category: 'music', jellyfin: 'music', name: 'Music' },
];

export const URL_BASE: Record<ServarrApp, string> = {
  sonarr: '/apps/sonarr',
  radarr: '/apps/radarr',
  lidarr: '/apps/lidarr',
  prowlarr: '/apps/prowlarr',
};
const PORT: Record<ServarrApp, number> = {
  sonarr: 8989,
  radarr: 7878,
  lidarr: 8686,
  prowlarr: 9696,
};
/** How apps in the VPN namespace reach each other. */
const STALL_RULE = 'EasyArr – stalled downloads';
const local = (app: ServarrApp) => `http://localhost:${PORT[app]}${URL_BASE[app]}`;

/** The naming config's "rename files" switch per app (`NamingConfigResource`). */
const RENAME_FIELD = {
  sonarr: 'renameEpisodes',
  radarr: 'renameMovies',
  lidarr: 'renameTracks',
} as const;

const EASYARR_PROFILES: readonly string[] = QUALITY_PRESETS.map(qualityProfileName);

interface NamedProfile {
  id: number;
  name: string;
}

/** The preset's profile, else the app's own `fallback` (Recyclarr's sync may have failed). */
const presetProfile = (profiles: NamedProfile[], plan: WiringPlan, fallback: string) =>
  profiles.find((p) => p.name === qualityProfileName(plan.quality)) ??
  profiles.find((p) => p.name === fallback) ??
  profiles[0];

/**
 * Brings a stored profile id in line with the preset (D-137), once the preset's profile exists.
 * v0.1.0 noted no value: it always wrote the profile of the first setup, and that is EasyArr's oldest.
 */
const followPreset = async (
  ctx: StepContext,
  key: string,
  profiles: NamedProfile[],
  current: unknown,
  write: (profile: NamedProfile) => Promise<unknown>,
) => {
  const wanted = profiles.find((p) => p.name === qualityProfileName(ctx.plan.quality));
  if (!wanted) return;
  const ours = profiles.filter((p) => EASYARR_PROFILES.includes(p.name)).map((p) => p.id);
  await ctx.follow(
    key,
    String(current),
    String(wanted.id),
    async () => void (await write(wanted)),
    current === Math.min(...ours),
  );
};

const libsFor = (plan: WiringPlan) => LIBRARIES.filter((l) => plan.libraries[l.lib]);
const anyTorrentOrUsenet = (plan: WiringPlan) => plan.torrents || plan.usenet;

export function buildSteps(deps: StepDeps): {
  steps: WiringStep[];
  health: Partial<Record<ServiceId, () => Promise<unknown>>>;
} {
  const f = deps.fetch;
  const key = async (name: string) => {
    const k = (await deps.keys())[name];
    if (!k)
      throw new ServiceError(name, 'auth', `EasyArr has no API key for ${name} (did init run?)`);
    return k;
  };
  /**
   * Tells later whether a secret changed, without storing it. Keyed, so the ledger alone can't be
   * used to guess it; with Gluetun's key, because that one never changes (D-120).
   */
  const seal = async (secret: string) =>
    createHmac('sha256', await key('gluetun'))
      .update(secret)
      .digest('hex');
  const servarr = async (app: ServarrApp) =>
    new ServarrClient(app, deps.url(app), URL_BASE[app], await key(app), f);
  const qbit = () => new QbittorrentApi(deps.url('qbittorrent'), f);
  const sab = async () => new SabnzbdApi(deps.url('sabnzbd'), await key('sabnzbd'), f);
  const bazarr = async () =>
    new BazarrClient(`${deps.url('bazarr')}/apps/bazarr`, await key('bazarr'), f);
  const jellyfin = () => new JellyfinClient(deps.url('jellyfin'), f);
  const seerr = () => new SeerrClient(deps.url('jellyseerr'), f);
  const publicUrl = (deps.publicUrl ?? 'http://umbrel.local:39000').replace(/\/+$/, '');
  const cleanuparr = () => new CleanuparrApi(`${deps.url('cleanuparr')}/apps/cleanuparr`, f);

  const health: Partial<Record<ServiceId, () => Promise<unknown>>> = {
    sonarr: async () => (await servarr('sonarr')).ready(),
    radarr: async () => (await servarr('radarr')).ready(),
    lidarr: async () => (await servarr('lidarr')).ready(),
    prowlarr: async () => (await servarr('prowlarr')).ready(),
    qbittorrent: () => qbit().ready(),
    sabnzbd: async () => (await sab()).ready(),
    bazarr: async () => (await bazarr()).ready(),
    jellyfin: () => jellyfin().ready(),
    jellyseerr: () => seerr().publicSettings(),
    cleanuparr: () => cleanuparr().ready(),
  };

  // --- download clients -------------------------------------------------------------------------

  const qbittorrentSetup: WiringStep = {
    id: 'qbittorrent.setup',
    service: 'qbittorrent',
    needs: ['qbittorrent'],
    enabled: (p) => p.torrents,
    async run(ctx) {
      const q = qbit();
      // Categories first: the *arr apps would otherwise create them without a folder.
      for (const l of libsFor(ctx.plan)) {
        await ctx.resource({
          key: `qbittorrent.category.${l.category}`,
          kind: 'category',
          name: l.category,
          exists: async (id) => id in (await q.categories()),
          find: async () => (l.category in (await q.categories()) ? l.category : null),
          create: async () => {
            await q.createCategory(l.category, `/data/downloads/torrents/${l.category}`);
            return l.category;
          },
        });
      }
      await ctx.keepAfterLoss('qbittorrent.category.', 'qbittorrent.preferences');
      await ctx.once('qbittorrent.preferences', async () => {
        await q.setPreferences(QBITTORRENT_DEFAULTS);
        return true;
      });
    },
  };

  const sabnzbdSetup: WiringStep = {
    id: 'sabnzbd.setup',
    service: 'sabnzbd',
    needs: ['sabnzbd'],
    enabled: (p) => p.usenet,
    async run(ctx) {
      const s = await sab();
      for (const l of libsFor(ctx.plan)) {
        const category = async () => (await s.categories()).find((c) => c.name === l.category);
        await ctx.resource({
          key: `sabnzbd.category.${l.category}`,
          kind: 'category',
          name: l.category,
          exists: async () => (await category()) !== undefined,
          // SABnzbd's own suggestions have no folder: those still need EasyArr's.
          find: async () => ((await category())?.dir ? l.category : null),
          create: async () => {
            await s.setCategory(l.category, l.category);
            return l.category;
          },
        });
      }
      // News servers from wizard step 6. SABnzbd names a server after its host by default; a
      // server the user added by hand for the same host is adopted, not duplicated.
      const servers = ctx.plan.usenetServers;
      const serverKey = (id: string) => `sabnzbd.server.${id}`;
      const fingerprint = (name: string) => s.serverFingerprint(name);
      // The wizard needs at least one server, so an empty list means "unknown", not "remove all".
      if (servers.length > 0) {
        await ctx.prune(
          serverKey(''),
          new Map(servers.map((x) => [serverKey(x.id), x.host.toLowerCase()])),
          {
            fingerprint,
            remove: (name) => s.deleteServer(name),
            targetOf: (name) => name.toLowerCase(), // create() names a server after its host
          },
        );
      }
      for (const server of servers) {
        const host = server.host.toLowerCase();
        const label = usenetProviderPreset(server.preset)?.name ?? server.host;
        const password = await deps.usenetSecret('servers', server.id);
        const answers = {
          port: String(server.port),
          ssl: server.ssl ? '1' : '0',
          username: server.username,
          connections: String(server.connections),
          password: await seal(password ?? ''),
        };
        const id = await ctx.resource({
          key: serverKey(server.id),
          kind: 'server',
          name: label,
          target: host,
          written: JSON.stringify(answers),
          fingerprint,
          exists: async (id) => (await s.servers()).some((x) => x.name === id),
          // By name too: creating a server under a name that is taken would overwrite that one.
          find: async () =>
            (await s.servers()).find(
              (x) => (x.host ?? '').toLowerCase() === host || x.name.toLowerCase() === host,
            )?.name ?? null,
          create: async () => {
            if (!password)
              throw new ServiceError('sabnzbd', 'rejected', `no password saved for ${label}`, 400, [
                'usenet_secret_missing',
              ]);
            await s.setServer(server.host, { ...server, password, displayname: label });
            return server.host;
          },
        });
        const have = (await s.servers()).find((x) => x.name === id);
        if (!have || !password) continue;
        await ctx.followValues(
          serverKey(server.id),
          {
            port: String(have.port),
            ssl: String(Number(have['ssl'])),
            username: String(have['username']),
            connections: String(have['connections']),
          },
          answers,
          (changed) =>
            s.updateServer(
              have.name,
              Object.fromEntries(
                Object.entries({ ...answers, password }).filter(([k]) => changed.includes(k)),
              ),
            ),
          () => fingerprint(have.name),
        );
      }
    },
  };

  // --- Lidarr profile (before its root folder, which needs a default profile) --------------------

  const lidarrProfile: WiringStep = {
    id: 'lidarr.profile',
    service: 'lidarr',
    needs: ['lidarr'],
    enabled: (p) => p.libraries.music,
    async run(ctx) {
      const l = await servarr('lidarr');
      const name = qualityProfileName(ctx.plan.quality);
      const byName = async () => (await l.qualityProfiles()).find((p) => p.name === name);
      await ctx.resource({
        key: `lidarr.qualityprofile.${ctx.plan.quality}`,
        kind: 'qualityprofile',
        name,
        exists: async (id) => (await l.qualityProfiles()).some((p) => String(p.id) === id),
        find: async () => {
          const p = await byName();
          return p ? String(p.id) : null;
        },
        create: async () => {
          const schema = await l.get(
            '/qualityprofile/schema',
            z.looseObject({ items: z.array(z.any()) }),
          );
          const created = await l.post(
            '/qualityprofile',
            lidarrQualityProfile(schema, name, ctx.plan.quality),
            z.looseObject({ id: z.number() }),
          );
          return String(created.id);
        },
      });
    },
  };

  // --- each *arr app: root folder, download clients, settings -----------------------------------

  const arrMedia = (
    app: Arr,
    lib: keyof WiringPlan['libraries'],
    category: string,
  ): WiringStep => ({
    id: `${app}.connect`,
    service: app,
    // Adding a download client makes the app test it, so the client must be up too.
    needs: (p) => [
      app,
      ...(p.torrents ? (['qbittorrent'] as const) : []),
      ...(p.usenet ? (['sabnzbd'] as const) : []),
    ],
    enabled: (p) => p.libraries[lib],
    async run(ctx) {
      const a = await servarr(app);
      const path = `/data/media/${category}`;
      // Only Lidarr's folder has a default profile.
      const profiles = app === 'lidarr' ? await a.qualityProfiles() : [];
      const quality = presetProfile(profiles, ctx.plan, 'Standard');
      const folder = await ctx.resource({
        key: `${app}.rootfolder`,
        kind: 'rootfolder',
        name: path,
        ...(quality ? { written: String(quality.id) } : {}),
        exists: async (id) => (await a.rootFolders()).some((r) => String(r.id) === id),
        find: () => a.rootFolderByPath(path),
        create: async () => {
          let body: Record<string, unknown> = { path };
          if (app === 'lidarr') {
            const metadata = (await a.metadataProfiles()).find((p) => p.name === 'Standard');
            if (!quality || !metadata)
              throw new ServiceError('lidarr', 'starting', 'default profiles missing');
            body = {
              ...body,
              name: 'Music',
              defaultQualityProfileId: quality.id,
              defaultMetadataProfileId: metadata.id,
              defaultMonitorOption: 'all',
              defaultNewItemMonitorOption: 'all',
              defaultTags: [],
            };
          }
          const created = await a.post('/rootfolder', body, z.looseObject({ id: z.number() }));
          return String(created.id);
        },
      });
      if (app === 'lidarr') {
        const have = (await a.rootFolders()).find((r) => String(r.id) === folder);
        if (have) {
          await followPreset(
            ctx,
            `${app}.rootfolder`,
            profiles,
            have['defaultQualityProfileId'],
            (p) => a.put(`/rootfolder/${have.id}`, { ...have, defaultQualityProfileId: p.id }),
          );
        }
      }

      const client = async (
        impl: 'QBittorrent' | 'Sabnzbd',
        name: string,
        body: () => Promise<Record<string, unknown>>,
      ) =>
        ctx.resource({
          key: `${app}.downloadclient.${impl.toLowerCase()}`,
          kind: 'downloadclient',
          name,
          exists: (id) => a.providerExists('downloadclient', id),
          find: async () => {
            const port = impl === 'QBittorrent' ? 8090 : 8080;
            const found = (await a.providers('downloadclient')).find(
              (p) =>
                p.implementation === impl &&
                Number(fieldValue(p, 'port')) === port &&
                ['localhost', '127.0.0.1'].includes(String(fieldValue(p, 'host'))),
            );
            return found ? String(found.id) : null;
          },
          create: async () => a.createProvider('downloadclient', await body()),
        });
      if (ctx.plan.torrents) {
        await client('QBittorrent', 'EasyArr – qBittorrent', async () =>
          qbittorrentClientBody(app, 'EasyArr – qBittorrent', category),
        );
      }
      if (ctx.plan.usenet) {
        await client('Sabnzbd', 'EasyArr – SABnzbd', async () =>
          sabnzbdClientBody(app, 'EasyArr – SABnzbd', category, await key('sabnzbd')),
        );
      }

      // Hardlinks (instant moves, no double disk space) and completed download handling: on by
      // default, made sure of once; afterwards they're the user's.
      await ctx.keepAfterLoss(
        `${app}.rootfolder`,
        `${app}.hardlinks`,
        `${app}.rename`,
        `${app}.completedDownloadHandling`,
      );
      await ctx.once(`${app}.hardlinks`, () =>
        a.updateConfig('mediamanagement', (c) => {
          if (c['copyUsingHardlinks'] === true) return false;
          c['copyUsingHardlinks'] = true;
          return true;
        }),
      );
      // Renaming: files get clean names ("Movie (2024) Bluray-1080p.mkv") instead of the release
      // name with site tags. Off by default in the apps; on once, then the user's (D-087).
      await ctx.once(`${app}.rename`, () =>
        a.updateConfig('naming', (c) => {
          if (c[RENAME_FIELD[app]] === true) return false;
          c[RENAME_FIELD[app]] = true;
          return true;
        }),
      );
      await ctx.once(`${app}.completedDownloadHandling`, () =>
        a.updateConfig('downloadclient', (c) => {
          if (c['enableCompletedDownloadHandling'] === true) return false;
          c['enableCompletedDownloadHandling'] = true;
          return true;
        }),
      );
    },
  });

  // --- Prowlarr ---------------------------------------------------------------------------------

  const prowlarrApps: WiringStep = {
    id: 'prowlarr.apps',
    service: 'prowlarr',
    needs: (p) => ['prowlarr', ...libsFor(p).map((l) => l.app)],
    enabled: anyTorrentOrUsenet,
    async run(ctx) {
      const p = await servarr('prowlarr');
      for (const l of libsFor(ctx.plan)) {
        const impl = l.app.charAt(0).toUpperCase() + l.app.slice(1);
        const name = `EasyArr – ${impl}`;
        await ctx.resource({
          key: `prowlarr.application.${l.app}`,
          kind: 'application',
          name,
          exists: (id) => p.providerExists('applications', id),
          find: async () => {
            const found = (await p.providers('applications')).find(
              (a) =>
                a.implementation === impl &&
                String(fieldValue(a, 'baseUrl')).replace(/\/$/, '') === local(l.app),
            );
            return found ? String(found.id) : null;
          },
          create: async () =>
            p.createProvider(
              'applications',
              prowlarrApplicationBody(
                l.app,
                name,
                local(l.app),
                await key(l.app),
                local('prowlarr'),
              ),
            ),
        });
      }
      // "Repair connections" also makes Prowlarr write every search site into the apps again.
      // A restore whose sync could not reach them leaves the backup's Prowlarr key there, and
      // every search gets 401 (D-091, D-096). A key that was reset in an app is still the old one
      // in the others, and they hide it: write the current keys again (D-126). Not counted as a
      // change: nobody can tell if the keys were different.
      if (ctx.mode === 'repair') {
        const apps: Partial<Record<ServarrApp, ServarrClient>> = { prowlarr: p };
        for (const l of libsFor(ctx.plan)) apps[l.app] = await servarr(l.app);
        await fixConnectionKeys(apps, await deps.keys(), p);
      }
    },
  };

  /** Usenet indexers from wizard step 6 (Prowlarr then hands them to Sonarr/Radarr/Lidarr). */
  const prowlarrUsenetIndexers: WiringStep = {
    id: 'prowlarr.indexers',
    service: 'prowlarr',
    needs: (p) => ['prowlarr', ...libsFor(p).map((l) => l.app)],
    enabled: (p) => p.usenet && p.usenetIndexers.length > 0,
    async run(ctx) {
      const p = await servarr('prowlarr');
      const norm = (url: unknown) =>
        String(url ?? '')
          .replace(/\/+$/, '')
          .toLowerCase();
      const indexerKey = (id: string) => `prowlarr.indexer.${id}`;
      const fingerprint = (id: string) => p.indexerFingerprint(id);
      // Prowlarr removes a deleted indexer from Sonarr/Radarr/Lidarr itself.
      await ctx.prune(
        indexerKey(''),
        new Map(ctx.plan.usenetIndexers.map((x) => [indexerKey(x.id), norm(x.url)])),
        { fingerprint, remove: (id) => p.deleteProvider('indexer', id) },
      );
      for (const x of ctx.plan.usenetIndexers) {
        const name = `EasyArr – ${x.name}`;
        const apiKey = await deps.usenetSecret('indexers', x.id);
        const answers = { name, apiPath: x.apiPath, apiKey: await seal(apiKey ?? '') };
        const id = await ctx.resource({
          key: indexerKey(x.id),
          kind: 'indexer',
          name,
          target: norm(x.url),
          written: JSON.stringify(answers),
          fingerprint,
          exists: (id) => p.providerExists('indexer', id),
          find: async () => {
            const found = (await p.providers('indexer')).find(
              (i) =>
                i.implementation === 'Newznab' && norm(fieldValue(i, 'baseUrl')) === norm(x.url),
            );
            return found ? String(found.id) : null;
          },
          create: async () => {
            if (!apiKey)
              throw new ServiceError(
                'prowlarr',
                'rejected',
                `no API key saved for ${x.name}`,
                400,
                ['usenet_secret_missing'],
              );
            const templates = await p.get('/indexer/schema', z.array(indexerTemplateSchema));
            const profiles = await p.get('/appprofile', z.array(z.looseObject({ id: z.number() })));
            // Names are unique in Prowlarr, and an entry EasyArr had to keep may still have this one.
            const taken = (await p.providers('indexer')).map((i) => i.name?.toLowerCase());
            let free = name;
            for (let n = 2; taken.includes(free.toLowerCase()); n++) free = `${name} (${n})`;
            // Saving makes Prowlarr test the indexer through the VPN; a wrong key or no VPN fails
            // here with Prowlarr's own message (shown in the checklist).
            return p.createProvider(
              'indexer',
              newznabIndexerBody(
                templates,
                usenetIndexerPreset(x.preset)?.name ?? null,
                { name: free, url: x.url, apiPath: x.apiPath, apiKey },
                profiles[0]?.id ?? 1,
              ),
            );
          },
        });
        const have = (await p.providers('indexer')).find((i) => String(i.id) === id);
        if (!have || !apiKey) continue;
        await ctx.followValues(
          indexerKey(x.id),
          { name: String(have.name), apiPath: String(fieldValue(have, 'apiPath')) },
          answers,
          async (changed) => {
            const values: Record<string, string> = { apiPath: x.apiPath, apiKey };
            // Without forceSave: Prowlarr tests the indexer, so a wrong key fails with its reason.
            await p.put(`/indexer/${have.id}`, {
              ...have,
              ...(changed.includes('name') ? { name } : {}),
              fields: have.fields.map((f) =>
                changed.includes(f.name) ? { ...f, value: values[f.name] } : f,
              ),
            });
          },
          () => fingerprint(String(have.id)),
        );
      }
    },
  };

  const prowlarrFlaresolverr: WiringStep = {
    id: 'prowlarr.flaresolverr',
    service: 'prowlarr',
    needs: ['prowlarr'],
    enabled: anyTorrentOrUsenet,
    async run(ctx) {
      const p = await servarr('prowlarr');
      const fields = [
        { name: 'host', value: 'http://localhost:8191/' },
        { name: 'requestTimeout', value: 60 },
      ];
      const base = {
        name: 'EasyArr – FlareSolverr',
        implementation: 'FlareSolverr',
        configContract: 'FlareSolverrSettings',
        fields,
      };
      const addTag = async (proxy: { id: number }) => {
        const tags = [await p.tag('flaresolverr')];
        await p.put(`/indexerproxy/${proxy.id}`, { ...proxy, tags }, undefined, {
          forceSave: true,
        });
      };
      await ctx.resource({
        key: 'prowlarr.indexerproxy.flaresolverr',
        kind: 'indexerproxy',
        name: base.name,
        exists: (id) => p.providerExists('indexerproxy', id),
        find: async () => {
          const found = (await p.providers('indexerproxy')).find(
            (x) => x.implementation === 'FlareSolverr',
          );
          if (!found) return null;
          // Ours without a tag: an earlier run stopped between the two calls of create().
          if (found.name === base.name && !found.tags?.length) await addTag(found);
          return String(found.id);
        },
        create: async () => {
          // A proxy only works for indexers with its tag. Saving it with a tag makes Prowlarr test
          // it through the internet, which fails while the VPN is down — so save it untagged
          // (no test), then add the tag without the test (research: servarr.md §6.3).
          const id = await p.createProvider('indexerproxy', { ...base, tags: [] });
          await addTag({ ...base, id: Number(id) });
          return id;
        },
      });
    },
  };

  // --- Recyclarr (Sonarr/Radarr quality profiles) -------------------------------------------------

  const recyclarrSync: WiringStep = {
    id: 'recyclarr.sync',
    service: 'recyclarr',
    needs: (p) => [
      ...(p.libraries.tv ? (['sonarr'] as const) : []),
      ...(p.libraries.movies ? (['radarr'] as const) : []),
    ],
    enabled: (p) => p.libraries.tv || p.libraries.movies,
    async run(ctx) {
      const keys = await deps.keys();
      const content = recyclarrConfig(ctx.plan.quality, {
        ...(ctx.plan.libraries.tv && keys['sonarr']
          ? { sonarr: { baseUrl: local('sonarr'), apiKey: keys['sonarr'] } }
          : {}),
        ...(ctx.plan.libraries.movies && keys['radarr']
          ? { radarr: { baseUrl: local('radarr'), apiKey: keys['radarr'] } }
          : {}),
      });
      const due = await deps.recyclarr.writeConfig(content);
      const name = qualityProfileName(ctx.plan.quality);
      const missing = async () => {
        for (const l of libsFor(ctx.plan).filter((x) => x.app !== 'lidarr')) {
          const a = await servarr(l.app);
          if (!(await a.qualityProfiles()).some((p) => p.name === name)) return true;
        }
        return false;
      };
      // Sync only when the config changed (or no sync of it succeeded yet, D-101) or its profiles
      // aren't there yet: every sync resets EasyArr's profiles to the guide (D-048).
      if (due || (await missing())) {
        await deps.recyclarr.sync(
          deps.recyclarrTimeoutMs !== undefined
            ? { timeoutMs: deps.recyclarrTimeoutMs, pollMs: 10 }
            : {},
        );
        ctx.changed();
      }
    },
  };

  // --- Media languages (Sonarr/Radarr custom formats, D-066) --------------------------------------

  const formatSchema = z.looseObject({
    id: z.number(),
    name: z.string(),
    specifications: z.array(z.unknown()),
  });
  const profileSchema = z.looseObject({
    id: z.number(),
    name: z.string(),
    formatItems: z.array(z.looseObject({ format: z.number(), score: z.number() })),
    language: z.looseObject({ id: z.number() }).optional(),
  });

  /**
   * Keeps EasyArr's language formats in line with the wizard's list and scores them in EasyArr's
   * quality profile; Radarr's profile language becomes "Any". Runs after recyclarr.sync (the profile
   * must exist; a sync puts the guide's "Original" back). The formats are EasyArr's own, like the
   * Recyclarr profile: they're kept matching the wizard (formats of languages no longer chosen
   * score 0) and come back if deleted, since downloads depend on them.
   */
  const arrLanguages = (app: 'sonarr' | 'radarr', lib: 'tv' | 'movies'): WiringStep => ({
    id: `${app}.languages`,
    service: app,
    needs: [app],
    enabled: (p) => p.libraries[lib],
    async run(ctx) {
      const a = await servarr(app);
      const desired = desiredLanguageFormats(ctx.plan.audio);
      let formats = await a.get('/customformat', z.array(formatSchema));
      for (const d of desired) {
        const body = {
          name: d.name,
          includeCustomFormatWhenRenaming: false,
          specifications: d.specifications,
        };
        const have = formats.find((f) => f.name === d.name);
        if (!have) {
          await a.post('/customformat', body);
          ctx.changed();
        } else if (!sameSpecifications(have.specifications, d.specifications)) {
          await a.put(`/customformat/${have.id}`, { ...body, id: have.id });
          ctx.changed();
        }
      }
      formats = await a.get('/customformat', z.array(formatSchema));
      const wanted = new Map(desired.map((d) => [d.name, d.score]));
      const scoreFor = new Map<number, number>();
      for (const f of formats) {
        if (f.name.startsWith(LANGUAGE_FORMAT_PREFIX)) scoreFor.set(f.id, wanted.get(f.name) ?? 0);
      }
      const name = qualityProfileName(ctx.plan.quality);
      // Titles added under an earlier preset keep its profile, so all of EasyArr's are scored (D-138).
      const profiles = (await a.get('/qualityprofile', z.array(profileSchema))).filter((p) =>
        EASYARR_PROFILES.includes(p.name),
      );
      if (!profiles.some((p) => p.name === name)) {
        // Made by recyclarr.sync; if that failed, its error says why.
        throw new ServiceError(
          app,
          'invalid_response',
          `quality profile "${name}" not found (made by the Recyclarr step)`,
          undefined,
          ['quality_profile_missing'],
        );
      }
      for (const profile of profiles) {
        let dirty = false;
        const items = profile.formatItems.map((i) => {
          const score = scoreFor.get(i.format);
          if (score === undefined || score === i.score) return i;
          dirty = true;
          return { ...i, score };
        });
        for (const [format, score] of scoreFor) {
          if (!items.some((i) => i.format === format)) {
            items.push({ format, score, name: formats.find((f) => f.id === format)?.name ?? '' });
            dirty = true;
          }
        }
        const next: Record<string, unknown> = { ...profile, formatItems: items };
        if (app === 'radarr' && profile.language?.id !== RADARR_ANY_LANGUAGE.id) {
          next['language'] = RADARR_ANY_LANGUAGE;
          dirty = true;
        }
        if (dirty) {
          await a.put(`/qualityprofile/${profile.id}`, next);
          ctx.changed();
        }
      }
    },
  });

  /**
   * The language lists EasyArr applied, oldest first, read from once()'s keys: the only trace of what
   * versions before #7 wrote. Empty when a key from before D-100 (it named no languages) shows that
   * older changes may be missing: then nobody can tell who set a value, and it stays.
   */
  const appliedLanguages = (ctx: StepContext, prefix: string) =>
    ctx.applied('bazarr.languageProfile') ? [] : ctx.appliedAfter(prefix);

  // --- Bazarr -----------------------------------------------------------------------------------

  /** Subtitles in these languages, best first. No languages = a profile that asks for none. */
  const subtitleProfile = (profileId: number, codes: readonly string[]) => {
    const names = new Intl.DisplayNames(['en'], { type: 'language' });
    const name = codes.map((c) => names.of(c) ?? c).join(', ') || 'No subtitles';
    return languageProfile(profileId, name, codes);
  };

  const bazarrSetup: WiringStep = {
    id: 'bazarr.setup',
    service: 'bazarr',
    needs: (p) => [
      'bazarr',
      ...(p.libraries.tv ? (['sonarr'] as const) : []),
      ...(p.libraries.movies ? (['radarr'] as const) : []),
    ],
    enabled: (p) => p.libraries.tv || p.libraries.movies,
    async run(ctx) {
      const b = await bazarr();
      // Each key is applied once, then the setting is the user's. The keys name the library and
      // the language list, so a library or languages chosen later still get set up (D-100).
      // The default profile must exist before Sonarr/Radarr are switched on (first sync assigns it).
      const codes = ctx.plan.subtitles.map((l) => l.code);
      const own = {
        key: 'bazarr.languageprofile',
        kind: 'languageprofile',
        name: 'Subtitle languages',
      };
      const profiles = await b.languageProfiles();
      const before = appliedLanguages(ctx, 'bazarr.languageProfile:').map((l) =>
        profileValue(subtitleProfile(1, l.split(','))),
      );
      if (!ctx.entry(own.key) && profiles[0]) {
        // Not recorded yet: EasyArr's if it is exactly what an older version wrote, else the user's.
        const written = before[0];
        const mine = profiles.find((p) => profileValue(p) === written);
        await ctx.record(
          { ...own, ...(written ? { written } : {}) },
          String((mine ?? profiles[0]).profileId),
          !mine,
        );
      }
      const mine = profiles.find((p) => String(p.profileId) === ctx.entry(own.key)?.id);
      if (mine) {
        // Same id, so movies, shows and the default setting keep pointing at it.
        const next = subtitleProfile(mine.profileId, codes);
        await ctx.follow(
          own.key,
          profileValue(mine),
          profileValue(next),
          async () => {
            const enabled = new Set([...(await b.enabledLanguages()), ...codes]);
            await b.saveSettings([
              ...[...enabled].map((c): [string, string] => ['languages-enabled', c]),
              ['languages-profiles', JSON.stringify(profiles.map((p) => (p === mine ? next : p)))],
            ]);
          },
          // A rollback to v0.1.0 drops the note of what was written, but keeps the entry.
          [...before, profileValue(subtitleProfile(1, []))].includes(profileValue(mine)),
        );
      }
      let created = false;
      // No subtitle languages → no profile, no subtitles; nothing is marked, so adding some works.
      if (codes.length > 0) {
        created = await ctx.once(`bazarr.languageProfile:${codes.join(',')}`, async () => {
          if (profiles.length > 0) return false; // never replace the user's
          const profile = subtitleProfile(1, codes);
          // Noted first: a save that times out can still land (#7).
          await ctx.record({ ...own, written: profileValue(profile) }, '1', false);
          await b.saveSettings([
            ...codes.map((c): [string, string] => ['languages-enabled', c]),
            ['languages-profiles', JSON.stringify([profile])],
          ]);
          return true;
        });
      }
      // Installs wired before D-100 set the defaults with the old 'bazarr.connect' key when a
      // profile existed then; only a profile EasyArr creates now sets them again.
      const legacy = ctx.applied('bazarr.connect');
      await ctx.keepAfterLoss('bazarr.languageprofile', 'bazarr.defaultProfile');
      if (!ctx.applied('bazarr.defaultProfile') && (created || !legacy)) {
        const profileId = (await b.languageProfiles())[0]?.profileId;
        if (profileId !== undefined) {
          await ctx.once('bazarr.defaultProfile', async () => {
            await b.saveSettings([
              ['settings-general-serie_default_enabled', 'true'],
              ['settings-general-serie_default_profile', String(profileId)],
              ['settings-general-movie_default_enabled', 'true'],
              ['settings-general-movie_default_profile', String(profileId)],
            ]);
            return true;
          });
        }
      }
      const apps = [
        ...(ctx.plan.libraries.tv ? (['sonarr'] as const) : []),
        ...(ctx.plan.libraries.movies ? (['radarr'] as const) : []),
      ];
      for (const app of apps) {
        await ctx.once(`bazarr.connect.${app}`, async () => {
          await b.saveSettings([[`settings-general-use_${app}`, 'true']]);
          return true;
        });
      }
    },
  };

  // --- Jellyfin ---------------------------------------------------------------------------------

  /** EasyArr's Jellyfin API key; completes the first-run wizard with the user's account if needed. */
  const jellyfinKey = async (ctx: StepContext): Promise<string> => {
    const j = jellyfin();
    const stored = (await deps.keys())['jellyfin'];
    if (stored && (await j.keyWorks(stored))) return stored;
    const { username, password } = await deps.account();
    if (!(await j.publicInfo()).StartupWizardCompleted) {
      await j.completeStartup(username, password);
      ctx.changed();
    }
    let session: { token: string };
    try {
      session = await j.login(username, password);
    } catch (err) {
      if (err instanceof ServiceError && err.code === 'auth') {
        throw new ServiceError(
          'jellyfin',
          'auth',
          'Jellyfin was already set up with a different account',
          401,
          ['jellyfin_other_account'],
        );
      }
      throw err;
    }
    const { key: apiKey, created } = await j.ensureApiKey(session.token);
    if (created) ctx.changed();
    await deps.saveKey('jellyfin', apiKey);
    return apiKey;
  };

  const metadataValue = (language?: string | null, country?: string | null) =>
    `${language ?? ''}-${country ?? ''}`;
  /** The two lists of a "jellyfin.languages:<audio>|<subtitles>" key. */
  const listsOfKey = (lists: string) => {
    const [audio = [], subtitles = []] = lists.split('|').map((l) =>
      l
        .split(',')
        .filter(Boolean)
        .map((code) => ({ code })),
    );
    return { audio, subtitles };
  };
  /** The metadata language EasyArr derived from such a key. */
  const metadataOfKey = (lists: string) => {
    const { audio, subtitles } = listsOfKey(lists);
    const language = primaryLanguage(
      audio as { code: MediaLanguage }[],
      subtitles as { code: LanguageCode }[],
    );
    return metadataValue(language, languageCountry(language));
  };

  const jellyfinSetup: WiringStep = {
    id: 'jellyfin.setup',
    service: 'jellyfin',
    needs: ['jellyfin'],
    enabled: () => true,
    async run(ctx) {
      const apiKey = await jellyfinKey(ctx);
      const j = jellyfin();
      const metadata = metadataValue(ctx.plan.language, ctx.plan.country);
      const before = appliedLanguages(ctx, 'jellyfin.languages:').map(metadataOfKey);
      for (const l of libsFor(ctx.plan)) {
        const path = `/data/media/${l.category}`;
        const key = `jellyfin.library.${l.category}`;
        const id = await ctx.resource({
          key,
          kind: 'library',
          name: l.name,
          written: metadata,
          exists: async (id) => (await j.libraries(apiKey)).some((f) => f.ItemId === id),
          find: async () => (await j.libraryByPath(apiKey, path))?.ItemId ?? null,
          create: async () => {
            await j.addLibrary(apiKey, l.name, l.jellyfin, path, {
              language: ctx.plan.language,
              country: ctx.plan.country,
            });
            const made = await j.libraryByPath(apiKey, path);
            if (!made)
              throw new ServiceError(
                'jellyfin',
                'invalid_response',
                `library for ${path} not found after adding it`,
              );
            return made.ItemId;
          },
        });
        const options = (await j.libraries(apiKey)).find((f) => f.ItemId === id)?.LibraryOptions;
        if (!id || !options) continue;
        const current = metadataValue(
          options.PreferredMetadataLanguage,
          options.MetadataCountryCode,
        );
        await ctx.follow(
          key,
          current,
          metadata,
          () =>
            j.setLibraryOptions(apiKey, id, {
              ...options,
              PreferredMetadataLanguage: ctx.plan.language,
              MetadataCountryCode: ctx.plan.country,
            }),
          // An older version's library: EasyArr's value if the language never changed since.
          before.length > 0 && before.every((v) => v === current),
        );
      }
      // Preferred audio + subtitle language on the owner's account. Re-applied only when the
      // wizard's list changes, so a choice made in Jellyfin later stays.
      const langKey = [ctx.plan.audio, ctx.plan.subtitles]
        .map((l) => l.map((x) => x.code).join(','))
        .join('|');
      await ctx.onChange('jellyfin.languages:', langKey, async (last, again) => {
        const { username } = await deps.account();
        const user = await j.userByName(apiKey, username);
        if (!user) return false;
        const old = listsOfKey(last ?? '');
        return j.updateUserConfiguration(apiKey, user.Id, (c) => {
          // An earlier choice that comes back only replaces what EasyArr set last.
          if (again && applyPlaybackLanguages({ ...c }, old.audio, old.subtitles)) return false;
          return applyPlaybackLanguages(c, ctx.plan.audio, ctx.plan.subtitles, old.subtitles);
        });
      });
      await ctx.keepAfterLoss('jellyfin.library.', 'jellyfin.loginHint');
      // A hint under Jellyfin's sign-in form: the login is the account from the setup, not the
      // app's name (owner test 2026-12-06: "EasyArr" was typed as the username). Public page, so
      // no username in it. Set once; a text the user wrote stays.
      await ctx.once('jellyfin.loginHint', async () => {
        const current = await j.branding(apiKey);
        if (current.LoginDisclaimer?.trim()) return false;
        await j.setBranding(apiKey, { ...current, LoginDisclaimer: JELLYFIN_LOGIN_HINT });
        return true;
      });
      if (ctx.plan.gpu) {
        await ctx.keepAfterLoss('jellyfin.library.', 'jellyfin.hardwareAcceleration');
        await ctx.once('jellyfin.hardwareAcceleration', async () => {
          const gpu = await deps.gpu();
          if (!gpu) return false;
          const current = await j.encoding(apiKey);
          if (current.HardwareAccelerationType !== 'none') return false; // the user chose already
          await j.setEncoding(apiKey, {
            ...current,
            ...hardwareAcceleration(gpu.vendor, gpu.device),
          });
          return true;
        });
      }
    },
  };

  // --- Jellyseerr (request page) ------------------------------------------------------------------

  const seerrKey = async (ctx: StepContext): Promise<string> => {
    const s = seerr();
    const keys = await deps.keys();
    const stored = keys['jellyseerr'];
    const pub = await s.publicSettings();
    const remember = () => deps.saveKey(SEERR_INSTALL, pub.vapidPublic ?? '');
    if (
      stored &&
      pub.mediaServerType !== MEDIA_SERVER_NOT_CONFIGURED &&
      (await s.keyWorks(stored))
    ) {
      // Installs from before D-155's record, and restored ones.
      if (keys[SEERR_INSTALL] !== pub.vapidPublic && (await linkedToOwn(s, stored)))
        await remember();
      return stored;
    }
    const { username, password } = await deps.account();
    const firstRun = pub.mediaServerType === MEDIA_SERVER_NOT_CONFIGURED;
    if (!firstRun) await requireOwnJellyfin(s, jellyfin(), keys);
    // 403 when Seerr was set up already: EasyArr's account is not an administrator there.
    const explain = (err: unknown) =>
      !firstRun && err instanceof ServiceError && err.status === 403
        ? new ServiceError(
            'jellyseerr',
            'auth',
            'Jellyseerr was already set up by another account',
            403,
            ['jellyseerr_other_admin'],
          )
        : err;
    let session: string;
    try {
      session = await s.loginWithJellyfin(
        username,
        password,
        firstRun ? { hostname: containerName('jellyfin'), port: 8096 } : null,
      );
    } catch (err) {
      throw explain(err);
    }
    if (firstRun) {
      await remember();
      ctx.changed();
    }
    // Seen in CI right after Seerr's very first sign-in (fresh Seerr after a restore): Seerr
    // refused the new admin's session, sometimes also the session of a sign-in 2 s later. Probably
    // the session that was not saved yet (D-128, fixed). Up to 4 more sign-ins, ~37 s in total.
    const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const waits = firstRun ? [2000, 5000, 10_000, 20_000] : [];
    let apiKey: string;
    for (let attempt = 0; ; attempt++) {
      try {
        apiKey = await s.apiKey(session);
        break;
      } catch (err) {
        const wait = waits[attempt];
        if (wait === undefined || !(err instanceof ServiceError && err.code === 'auth'))
          throw explain(err);
        ctx.log?.warn(`Seerr refused the session; signing in again in ${wait / 1000} s`);
        await sleep(wait);
        session = await s.loginWithJellyfin(username, password, null);
      }
    }
    await deps.saveKey('jellyseerr', apiKey);
    return apiKey;
  };

  /**
   * Seerr's link to Jellyfin after a restore onto a set-up install (owner test 2026-11-27, D-090).
   * The restored Jellyfin database has the backup's users and API keys, so (1) Seerr's admin still
   * points to the Jellyfin user id of the install before, and (2) the "Seerr" API key Seerr uses
   * is gone: Jellyfin refuses it, and every library sync fails with 401 INVALID_AUTH_TOKEN.
   * (1) Seerr has no route to change a user's Jellyfin id; its setup login does it ("editing admin
   *     user") while the media server type is "not configured". That login also makes a new
   *     Jellyfin API key and clears Seerr's Jellyfin host, which EasyArr then writes back.
   * (2) A key Jellyfin refuses is replaced with Jellyfin's newest "Seerr" key (made if missing).
   * Only for Seerr's link to EasyArr's Jellyfin; (1) only when the admin's Jellyfin user is gone
   * (an admin the user linked to another existing Jellyfin user stays as it is).
   * (3) An empty host is a relink that broke after the login (the write-back timed out, or the
   *     login finished in Seerr but not for EasyArr): EasyArr writes its Jellyfin back first, with
   *     a working key, and goes on (D-099). With Jellyfin as the media server, nobody else leaves
   *     the host empty; Seerr can't sync like that.
   */
  const repairSeerrJellyfin = async (ctx: StepContext, apiKey: string): Promise<void> => {
    const s = seerr();
    const j = jellyfin();
    let linked = await s.jellyfinSettings(apiKey);
    // Only while Seerr uses Jellyfin: a Seerr the user moved to Plex keeps an empty host.
    if (linked.ip === '' && (await s.publicSettings()).mediaServerType === JELLYFIN) {
      ctx.log?.warn('Seerr has no Jellyfin address (an earlier relink broke); writing it back');
      const jfKey = await jellyfinKey(ctx);
      const key =
        linked.apiKey && (await j.keyWorks(linked.apiKey))
          ? linked.apiKey
          : (await j.ensureApiKey(jfKey, 'Seerr')).key;
      const host = {
        ip: containerName('jellyfin'),
        port: linked.port || 8096,
        useSsl: linked.useSsl ?? false,
        urlBase: linked.urlBase ?? '',
        apiKey: key,
      };
      await s.setJellyfinSettings(apiKey, host);
      linked = { ...linked, ...host };
      ctx.changed();
    }
    if (linked.ip !== containerName('jellyfin')) return; // pointed elsewhere by the user
    const jfKey = await jellyfinKey(ctx);
    const { username, password } = await deps.account();
    const admin = await s.user(apiKey, 1);
    const users = await j.users(jfKey);
    const norm = (id: string) => id.replace(/-/g, '').toLowerCase();
    const adminId = admin.jellyfinUserId ? norm(admin.jellyfinUserId) : null;
    if (
      adminId &&
      !users.some((u) => norm(u.Id) === adminId) &&
      users.some((u) => u.Name.toLowerCase() === username.toLowerCase())
    ) {
      ctx.log?.warn(
        "Seerr's admin points to a Jellyfin user from before the restore; linking again",
      );
      await s.setMediaServerType(apiKey, MEDIA_SERVER_NOT_CONFIGURED);
      try {
        await s.loginWithJellyfin(username, password, 'relink');
      } catch (err) {
        // Restore the media server type so Seerr keeps working; never hide the original error.
        await s.setMediaServerType(apiKey, JELLYFIN).catch(() => undefined);
        throw err;
      }
      await s.setJellyfinSettings(apiKey, {
        ip: linked.ip,
        port: linked.port,
        useSsl: linked.useSsl ?? false,
        urlBase: linked.urlBase ?? '',
      });
      ctx.changed();
      return;
    }
    if (linked.apiKey && (await j.keyWorks(linked.apiKey))) return;
    ctx.log?.warn('Jellyfin refuses the API key Seerr uses; giving Seerr a working one');
    const { key } = await j.ensureApiKey(jfKey, 'Seerr');
    await s.setJellyfinSettings(apiKey, { apiKey: key });
    ctx.changed();
  };

  const jellyseerrSetup: WiringStep = {
    id: 'jellyseerr.setup',
    service: 'jellyseerr',
    needs: (p) => [
      'jellyseerr',
      'jellyfin',
      ...(p.libraries.tv ? (['sonarr'] as const) : []),
      ...(p.libraries.movies ? (['radarr'] as const) : []),
    ],
    // Also for music only (D-154).
    enabled: () => true,
    async run(ctx) {
      const apiKey = await seerrKey(ctx);
      const s = seerr();
      await repairSeerrJellyfin(ctx, apiKey);
      // Movies + shows libraries: enabled once each; a library the user switches off stays off.
      const setUpBefore =
        ctx.historyLost &&
        !ctx.applied('jellyseerr.initialize') &&
        (await s.publicSettings()).initialized;
      // Without a movie or show library in Jellyfin Seerr answers 404 (SYNC_ERROR_NO_LIBRARIES).
      const videos = ctx.plan.libraries.tv || ctx.plan.libraries.movies;
      for (const lib of videos ? await s.syncLibraries(apiKey) : []) {
        await ctx.once(`jellyseerr.library.${lib.id}`, async () => {
          if (lib.enabled) return false;
          // After a loss of the ledger only a library that this run made is new (D-124).
          const isNew = libsFor(ctx.plan).some((l) => {
            const made = ctx.entry(`jellyfin.library.${l.category}`);
            return made?.id === lib.id && !made.adopted;
          });
          if (setUpBefore && !isNew) return false;
          await s.enableLibrary(apiKey, lib.id);
          return true;
        });
      }
      const keys = await deps.keys();
      for (const l of libsFor(ctx.plan).filter((x) => x.app !== 'lidarr')) {
        const kind = l.app as 'sonarr' | 'radarr';
        const target = {
          hostname: containerName('vpn'),
          port: PORT[kind],
          apiKey: keys[kind] ?? '',
          baseUrl: URL_BASE[kind],
        };
        const externalUrl = `${publicUrl}${URL_BASE[kind]}`;
        const profiles = await (await servarr(kind)).qualityProfiles();
        const profile = presetProfile(profiles, ctx.plan, 'HD-1080p');
        const id = await ctx.resource({
          key: `jellyseerr.${kind}`,
          kind: 'server',
          ...(profile ? { written: String(profile.id) } : {}),
          name: l.app === 'sonarr' ? 'Sonarr' : 'Radarr',
          exists: async (id) => (await s.list(apiKey, kind)).some((x) => String(x.id) === id),
          find: async () => {
            const found = (await s.list(apiKey, kind)).find(
              (x) => x.hostname === target.hostname && x.port === target.port,
            );
            return found ? String(found.id) : null;
          },
          create: async () => {
            const test = await s.test(apiKey, kind, target);
            const folder =
              test.rootFolders.find(
                (r) => r.path.replace(/\/$/, '') === `/data/media/${l.category}`,
              ) ?? test.rootFolders[0];
            if (!profile || !folder) {
              throw new ServiceError(
                'jellyseerr',
                'rejected',
                `${l.app} has no quality profile or root folder yet`,
              );
            }
            const common = {
              name: l.app === 'sonarr' ? 'Sonarr' : 'Radarr',
              ...target,
              useSsl: false,
              activeProfileId: profile.id,
              activeProfileName: profile.name,
              activeDirectory: folder.path,
              tags: [],
              is4k: false,
              isDefault: true,
              syncEnabled: true,
              preventSearch: false,
              tagRequests: false,
              externalUrl,
            };
            const body =
              kind === 'sonarr'
                ? {
                    ...common,
                    seriesType: 'standard',
                    animeSeriesType: 'anime',
                    animeTags: [],
                    enableSeasonFolders: true,
                    monitorNewItems: 'all',
                  }
                : { ...common, minimumAvailability: 'released' };
            return String(await s.add(apiKey, kind, body));
          },
        });
        const server = (await s.list(apiKey, kind)).find((x) => String(x.id) === id);
        if (server) {
          // Two presets can share one guide profile (Sonarr: Balanced and Save space). Recyclarr then
          // renames it: the id stays, and Seerr would show the old name.
          const active = profiles.find((p) => p.id === server['activeProfileId']);
          if (active && active.name !== server['activeProfileName']) {
            server['activeProfileName'] = active.name;
            await s.update(apiKey, kind, server.id, server);
            ctx.changed();
          }
          await followPreset(ctx, `jellyseerr.${kind}`, profiles, server['activeProfileId'], (p) =>
            s.update(apiKey, kind, server.id, {
              ...server,
              activeProfileId: p.id,
              activeProfileName: p.name,
            }),
          );
        }
        if (ctx.mode === 'repair') {
          // The app's key was reset (D-126).
          for (const x of await s.list(apiKey, kind)) {
            if (x.hostname !== target.hostname || x.port !== target.port) continue;
            if (x['apiKey'] === target.apiKey) continue;
            await s.update(apiKey, kind, x.id, { ...x, apiKey: target.apiKey });
            ctx.changed();
          }
        }
        // Without an external URL Seerr links to hostname:port — the container name, which no
        // browser can open (installs before v0.0.11). Filled in once; a URL the user set is kept.
        await ctx.once(`jellyseerr.${kind}.externalUrl`, async () => {
          const found = (await s.list(apiKey, kind)).find(
            (x) => x.hostname === target.hostname && x.port === target.port,
          );
          if (!found || found.externalUrl) return false;
          await s.update(apiKey, kind, found.id, { ...found, externalUrl });
          return true;
        });
      }
      await ctx.once('jellyseerr.initialize', async () => {
        if ((await s.publicSettings()).initialized) return false;
        await s.initialize(apiKey);
        return true;
      });
    },
  };

  // --- Cleanuparr -------------------------------------------------------------------------------

  const cleanuparrSetup: WiringStep = {
    id: 'cleanuparr.setup',
    service: 'cleanuparr',
    needs: (p) => ['cleanuparr', ...libsFor(p).map((l) => l.app)],
    enabled: anyTorrentOrUsenet,
    async run(ctx) {
      const c = cleanuparr();
      const keys = await deps.keys();
      let apiKey = keys['cleanuparr'];
      if (!apiKey || !(await c.keyWorks(apiKey))) {
        const done = await c.setupCompleted();
        // EasyArr may have lost its key and password (D-120).
        apiKey = (done && (await c.apiKeyAsTrusted())) || undefined;
        if (!apiKey) {
          let password = keys['cleanuparr-password'];
          if (done) {
            // Nobody else knows the random password, so a new one could never work (D-132).
            const lost = () =>
              new ServiceError('cleanuparr', 'auth', 'password lost', undefined, [
                'cleanuparr_password_lost',
              ]);
            if (!password) throw lost();
            apiKey = await c.apiKeyByLogin('easyarr', password).catch((err: unknown) => {
              throw err instanceof ServiceError && err.code === 'auth' ? lost() : err;
            });
          } else {
            if (!password) {
              password = randomBytes(18).toString('base64url');
              await deps.saveKey('cleanuparr-password', password);
            }
            apiKey = await c.completeSetup('easyarr', password);
          }
        }
        await deps.saveKey('cleanuparr', apiKey);
        ctx.changed();
      }
      c.useKey(apiKey);
      const version: Record<Arr, number> = { sonarr: 4, radarr: 6, lidarr: 3 };
      for (const l of libsFor(ctx.plan)) {
        const type = l.app as CleanuparrArr;
        await ctx.resource({
          key: `cleanuparr.${type}`,
          kind: 'instance',
          name: `EasyArr – ${l.app}`,
          exists: async (id) => (await c.instances(type)).some((i) => i.id === id),
          find: async () =>
            (await c.instances(type)).find((i) => i.url.replace(/\/$/, '') === local(l.app))?.id ??
            null,
          create: async () =>
            c.addInstance(type, {
              enabled: true,
              name: `EasyArr – ${l.app}`,
              url: local(l.app),
              apiKey: await key(l.app),
              version: version[l.app],
              externalUrl: null,
            }),
        });
        // Cleanuparr hides the key it has, so write the current one again (D-126).
        if (ctx.mode === 'repair') {
          for (const i of await c.instances(type)) {
            if (i.url.replace(/\/$/, '') !== local(l.app)) continue;
            await c.updateInstance(type, i.id, { ...i, apiKey: await key(l.app) });
          }
        }
      }
      await ctx.keepAfterLoss('cleanuparr.', 'cleanuparr.trustLocal');
      await ctx.once('cleanuparr.trustLocal', () => c.trustLocalAddresses());
      if (ctx.plan.torrents) {
        await ctx.resource({
          key: 'cleanuparr.downloadclient.qbittorrent',
          kind: 'downloadclient',
          name: 'EasyArr – qBittorrent',
          exists: async (id) => (await c.downloadClients()).some((d) => d.id === id),
          find: async () =>
            (await c.downloadClients()).find((d) => d.typeName === 'qBittorrent')?.id ?? null,
          create: () =>
            c.addDownloadClient({
              enabled: true,
              name: 'EasyArr – qBittorrent',
              typeName: 'qBittorrent',
              host: 'http://localhost:8090',
              urlBase: '',
              username: '',
              password: '',
              apiKey: null,
              externalUrl: null,
              downloadDirectorySource: null,
              downloadDirectoryTarget: null,
            }),
        });
        // Queue Cleaner (off in a fresh Cleanuparr, D-057): every 5 min a torrent stuck on
        // "downloading metadata", stalled without peers or errored earns a strike; at the limit
        // Cleanuparr removes it through Sonarr/Radarr with a blocklist entry and its Seeker
        // searches for another release. Only public torrents — private trackers have own rules.
        await ctx.keepAfterLoss('cleanuparr.downloadclient.', 'cleanuparr.queueCleaner');
        await ctx.once('cleanuparr.queueCleaner', async () => {
          const qc = await c.queueCleaner();
          if (qc.enabled) return false;
          const errored = (qc['errored'] ?? {}) as Record<string, unknown>;
          await c.setQueueCleaner({
            ...qc,
            enabled: true,
            cronExpression: '0 0/5 * * * ?',
            useAdvancedScheduling: false,
            // 3 strikes × 5 min ≈ 15 min without metadata.
            downloadingMetadataMaxStrikes: 3,
            errored: { ...errored, maxStrikes: 3, ignorePrivate: true },
          });
          return true;
        });
        await ctx.resource({
          key: 'cleanuparr.stallrule',
          kind: 'rule',
          name: STALL_RULE,
          exists: async (rid) => (await c.stallRules()).some((r) => r.id === rid),
          find: async () => (await c.stallRules()).find((r) => r.name === STALL_RULE)?.id ?? null,
          create: () =>
            c.addStallRule({
              name: STALL_RULE,
              enabled: true,
              // 6 strikes × 5 min ≈ 30 min with no progress; any progress resets the count.
              maxStrikes: 6,
              privacyType: 'Public',
              minCompletionPercentage: 0,
              maxCompletionPercentage: 100,
              resetStrikesOnProgress: true,
              deletePrivateTorrentsFromClient: false,
              changeCategory: false,
            }),
        });
      }
      // Proactive search: a request no indexer had a release for yet is searched again later
      // instead of staying "missing" forever (Sonarr/Radarr only search once, when it's added).
      // Only mark applied once Seeker actually has Sonarr/Radarr instances (a Music-only setup
      // has none yet; enabling Movies/Shows later must still turn Seeker on).
      if (!ctx.applied('cleanuparr.seeker')) {
        const sk = await c.seeker();
        if (sk.instances.length > 0) {
          await ctx.keepAfterLoss('cleanuparr.sonarr', 'cleanuparr.seeker');
          await ctx.keepAfterLoss('cleanuparr.radarr', 'cleanuparr.seeker');
          await ctx.once('cleanuparr.seeker', async () => {
            if (sk.proactiveSearchEnabled) return false;
            await c.setSeeker({
              ...sk,
              searchEnabled: true,
              searchInterval: 5,
              proactiveSearchEnabled: true,
              instances: sk.instances.map((i) => ({
                ...i,
                enabled: true,
                monitoredOnly: true,
                minCycleTimeDays: 1,
              })),
            });
            return true;
          });
        }
      }
      // A library switched on later: Cleanuparr adds its app with the search off (D-140). An app
      // that was there from the start got it above; if it is off now, the user did that. Installs of
      // older versions tell the two apart by the order in which the keys were applied.
      const order = ctx.appliedAfter('');
      for (const app of ['sonarr', 'radarr'] as const) {
        const instance = ctx.entry(`cleanuparr.${app}`)?.id;
        // Without the app's own settings (its step failed) the order says nothing yet.
        if (!instance || !['cleanuparr.seeker', `${app}.hardlinks`].every((k) => ctx.applied(k)))
          continue;
        await ctx.once(`cleanuparr.seeker.${app}`, async () => {
          const later = order.indexOf(`${app}.hardlinks`) > order.indexOf('cleanuparr.seeker');
          const sk = await c.seeker();
          const mine = sk.instances.find((i) => i.arrInstanceId === instance);
          if (!later || !sk.proactiveSearchEnabled || !mine || mine.enabled) return false;
          const on = { enabled: true, monitoredOnly: true, minCycleTimeDays: 1 };
          await c.setSeeker({
            ...sk,
            instances: sk.instances.map((i) => (i === mine ? { ...i, ...on } : i)),
          });
          return true;
        });
      }
    },
  };

  const steps: WiringStep[] = [
    qbittorrentSetup,
    sabnzbdSetup,
    lidarrProfile,
    arrMedia('sonarr', 'tv', 'tv'),
    arrMedia('radarr', 'movies', 'movies'),
    arrMedia('lidarr', 'music', 'music'),
    prowlarrApps,
    prowlarrUsenetIndexers,
    prowlarrFlaresolverr,
    recyclarrSync,
    arrLanguages('sonarr', 'tv'),
    arrLanguages('radarr', 'movies'),
    bazarrSetup,
    jellyfinSetup,
    jellyseerrSetup,
    cleanuparrSetup,
  ];
  return { steps, health };
}
