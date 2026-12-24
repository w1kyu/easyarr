import { lookup } from 'node:dns/promises';
import {
  APP_ID,
  compareVersions,
  DISK_WARNING_FREE_SHARE,
  GITHUB_OWNER,
  HOME_DOWNLOADS,
  HOME_STUCK,
  parseWizardAnswers,
  redactText,
  savedUsenetSecret,
  SERVICES,
  type DownloadItem,
  type LogLine,
  type LogSource,
  type StuckItem,
  type LogView,
  type ServiceId,
  type ServiceStatus,
  type StatusView,
  type StatusWarning,
  type VpnStatusView,
  usesUsenet,
} from '@easyarr/shared';
import { knownWithExtras } from '../support/known.js';
import type { IndexerHealth } from './indexer-health.js';
import type { Secrets, State } from '../state/index.js';
import {
  jellyfinImage,
  jellyfinRecent,
  bazarrMissingSubtitles,
  parseGluetunLog,
  probeService,
  qbittorrentQueue,
  sabnzbdQueue,
  searchSiteNames,
  serviceLog,
  type Probe,
  type ProbeDeps,
} from './collect.js';

export interface StatusServiceOptions extends ProbeDeps {
  version: string;
  /** Umbrel's APP_VERSION (the installed app version); null outside Umbrel. */
  appVersion: string | null;
  state(): Promise<State>;
  secrets(): Promise<Secrets>;
  vpn(): Promise<VpnStatusView>;
  disk(): Promise<{ freeBytes: number; totalBytes: number } | null>;
  /** Is the disk full or read-only (D-132)? */
  diskTrouble?: () => Promise<'diskReadOnly' | 'diskFull' | null>;
  /** Last lines of Gluetun's log. */
  vpnLog(): Promise<string[]>;
  /** EasyArr's own recent log lines (already redacted when written). */
  ownLog?: () => LogLine[];
  /** The store's manifest for the update check; null = unknown. */
  latestVersion?: () => Promise<string | null>;
  /** Is the official Umbrel Jellyfin app installed too? */
  officialJellyfin?: () => Promise<boolean>;
  /** The search-site check's last result (IndexerHealer). */
  indexerHealth?: () => IndexerHealth | null;
  /** Requests that need the user (StuckFinder, D-068). */
  stuck?: () => StuckItem[];
  now?: () => number;
}

/** The store manifest says which version Umbrel would update to (there are no GitHub releases). */
export const STORE_MANIFEST_URL = `https://raw.githubusercontent.com/${GITHUB_OWNER}/umbrel-app-store/master/${APP_ID}/umbrel-app.yml`;

export async function fetchStoreVersion(f: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await f(STORE_MANIFEST_URL, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const m = /^version:\s*['"]?([0-9][^'"\s]*)['"]?\s*$/m.exec(await res.text());
    return m?.[1] ?? null;
  } catch {
    return null;
  }
}

/** The official Jellyfin app's container (umbrel-apps/jellyfin: APP_HOST jellyfin_server_1). */
export async function officialJellyfinInstalled(): Promise<boolean> {
  try {
    await lookup('jellyfin_server_1');
    return true;
  } catch {
    return false;
  }
}

/** A value cached for `ttlMs`; concurrent callers share one fetch. */
class Cached<T> {
  private value: { at: number; v: T } | null = null;
  private pending: Promise<T> | null = null;
  /**
   * @param nullTtlMs how long a `null` answer ("service not answering yet") is kept. Short, so a
   *   service that just started shows up at once instead of after a full TTL (owner test
   *   2026-11-27: no posters for a minute after Jellyfin had started).
   */
  constructor(
    private readonly ttlMs: number,
    private readonly load: () => Promise<T>,
    private readonly now: () => number,
    private readonly nullTtlMs = ttlMs,
  ) {}
  async get(): Promise<T> {
    const ttl = this.value?.v === null ? this.nullTtlMs : this.ttlMs;
    // abs: after the clock went back, an old answer must not stay until the clock is there again.
    if (this.value && Math.abs(this.now() - this.value.at) < ttl) return this.value.v;
    this.pending ??= this.load().then(
      (v) => {
        this.value = { at: this.now(), v };
        this.pending = null;
        return v;
      },
      (err: unknown) => {
        this.pending = null;
        throw err;
      },
    );
    return this.pending;
  }
}

/** Which services the user's setup needs; unused ones are shown but never warn. */
export function usedServices(state: State): Set<ServiceId> {
  const answers = parseWizardAnswers(state.wizard.answers);
  const method = answers.download?.method ?? 'torrents';
  const libs = answers.library?.libraries ?? { movies: true, tv: true, music: true };
  const used = new Set<ServiceId>(['jellyfin', 'jellyseerr', 'prowlarr', 'recyclarr', 'bazarr']);
  if (method !== 'usenet') used.add('qbittorrent').add('flaresolverr');
  if (method !== 'torrents') used.add('sabnzbd');
  used.add('unpackerr').add('cleanuparr');
  if (libs.tv) used.add('sonarr');
  if (libs.movies) used.add('radarr');
  if (libs.music) used.add('lidarr');
  return used;
}

/** The first `limit` items; when there are more, the ones with the lowest `rank` stay. */
function shorten<T>(items: T[], limit: number, rank: (item: T) => number): T[] {
  if (items.length <= limit) return items;
  const kept = new Set([...items].sort((a, b) => rank(a) - rank(b)).slice(0, limit));
  return items.filter((i) => kept.has(i));
}

const downloadRank = (i: DownloadItem) =>
  i.state === 'downloading' ? 0 : i.state === 'error' ? 1 : 2;
/** EasyArr keeps looking for these by itself; the others wait for the user. */
const stuckRank = (i: StuckItem) => (i.kind === 'nothingFound' || i.kind === 'noSeeders' ? 1 : 0);

/** Every secret value EasyArr knows, for masking inside log text. */
export function secretValues(s: Secrets): string[] {
  return [
    ...Object.values(s.apiKeys),
    ...(s.account ? [s.account.password] : []),
    ...(s.account?.pending !== undefined ? [s.account.pending] : []),
    ...Object.values(s.vpn?.fields ?? {}),
    ...Object.values(s.usenet?.servers ?? {}),
    ...Object.values(s.usenet?.indexers ?? {}),
  ];
}

/**
 * GET /api/status (SPEC §12): one poll for the whole home screen. Service health is cached a few
 * seconds (the page polls every 5 s and several tabs may be open); versions and the update check
 * change rarely and are cached much longer.
 */
export class StatusService {
  private readonly now: () => number;
  private readonly probes: Cached<Record<string, Probe>>;
  private readonly versions = new Map<ServiceId, string>();
  private readonly latest: Cached<string | null>;
  private readonly official: Cached<boolean>;
  private readonly recent: Cached<StatusView['recent']>;
  private readonly sites: Cached<string[]>;
  private readonly subtitles: Cached<Awaited<ReturnType<typeof bazarrMissingSubtitles>>>;

  constructor(private readonly opts: StatusServiceOptions) {
    this.now = opts.now ?? Date.now;
    this.probes = new Cached(4_000, () => this.probeAll(), this.now);
    this.latest = new Cached(6 * 3600_000, opts.latestVersion ?? (async () => null), this.now);
    this.official = new Cached(10 * 60_000, opts.officialJellyfin ?? (async () => false), this.now);
    this.recent = new Cached(60_000, () => jellyfinRecent(opts), this.now, 5_000);
    this.sites = new Cached(60_000, () => searchSiteNames(opts), this.now);
    this.subtitles = new Cached(
      10 * 60_000,
      async () => {
        const lib = parseWizardAnswers((await opts.state()).wizard.answers).library;
        const codes = (lib?.subtitles ?? []).filter((x) => x.required).map((x) => x.code);
        return bazarrMissingSubtitles(opts, codes);
      },
      this.now,
    );
  }

  private async probeAll(): Promise<Record<string, Probe>> {
    const entries = await Promise.all(
      SERVICES.map(async (s) => [s.id, await probeService(s.id, this.opts)] as const),
    );
    return Object.fromEntries(entries);
  }

  async view(): Promise<StatusView> {
    const [state, secrets, probes, vpn, disk, trouble, qbit, sab, recent, latest, official, subs] =
      await Promise.all([
        this.opts.state(),
        this.opts.secrets(),
        this.probes.get(),
        this.opts.vpn(),
        this.opts.disk(),
        this.opts.diskTrouble?.() ?? null,
        qbittorrentQueue(this.opts),
        sabnzbdQueue(this.opts),
        this.recent.get().catch(() => null),
        this.latest.get().catch(() => null),
        this.official.get().catch(() => false),
        this.subtitles.get().catch(() => null),
      ]);
    const used = usedServices(state);
    const services: ServiceStatus[] = SERVICES.map((s) => {
      const p = probes[s.id] ?? { state: 'down' as const, version: null };
      // Keep the last known version while a service restarts.
      if (p.version) this.versions.set(s.id, p.version);
      return {
        id: s.id,
        state: p.state,
        version: p.version ?? this.versions.get(s.id) ?? null,
        used: used.has(s.id),
      };
    });
    const all: DownloadItem[] = [...(qbit ?? []), ...(sab ?? [])];
    const items = shorten(all, HOME_DOWNLOADS, downloadRank);
    const allStuck = this.opts.stuck?.() ?? [];
    const stuck = shorten(allStuck, HOME_STUCK, stuckRank);
    const refused = SERVICES.filter((s) => used.has(s.id) && probes[s.id]?.keyRefused);
    const warnings = this.warnings(state, secrets, services, vpn, disk, latest, official);
    if (refused.length > 0) {
      warnings.push({ code: 'keyRefused', services: refused.map((s) => s.id) });
    }
    // First: it is the cause of most other problems. "Almost full" says nothing new then.
    if (trouble) {
      warnings.unshift({ code: trouble });
      const low = warnings.findIndex((w) => w.code === 'diskLow');
      if (low > 0 && trouble === 'diskFull') warnings.splice(low, 1);
    }
    // Must-have subtitles Bazarr hasn't found yet (D-066): it keeps looking, the user should know.
    if (subs && subs.count > 0) {
      warnings.push({
        code: 'subtitlesMissing',
        count: subs.count,
        names: subs.names.slice(0, 3),
        languages: subs.languages,
      });
    }
    return {
      at: new Date(this.now()).toISOString(),
      version: this.opts.appVersion ?? this.opts.version,
      mode: state.ui.mode,
      services,
      vpn,
      downloads: {
        items,
        more: all.length - items.length,
        active: all.filter((i) => i.state === 'downloading').length,
        speedBps: all.reduce((n, i) => n + i.speedBps, 0),
        reachable: { qbittorrent: qbit !== null, sabnzbd: sab !== null },
      },
      disk,
      recent,
      warnings,
      stuck,
      stuckMore: allStuck.length - stuck.length,
    };
  }

  private warnings(
    state: State,
    secrets: Secrets,
    services: ServiceStatus[],
    vpn: VpnStatusView,
    disk: StatusView['disk'],
    latest: string | null,
    official: boolean,
  ): StatusWarning[] {
    const out: StatusWarning[] = [];
    const vpnSkipped = parseWizardAnswers(state.wizard.answers).vpn?.mode === 'skipped';
    if (vpn.connection === 'not_configured') {
      if (!vpnSkipped) out.push({ code: 'vpnNotConfigured' });
    } else if (vpn.connection === 'error') {
      out.push({ code: 'vpnDown' });
    } else if (vpn.connection === 'connected' && state.vpn?.lastTest?.homeIpHidden === false) {
      // Also with another address since then: many home addresses change every day. New settings
      // clear the test, and a new test clears the warning (D-147).
      out.push({ code: 'vpnHomeIpVisible' });
    }
    if (disk && disk.totalBytes > 0 && disk.freeBytes / disk.totalBytes < DISK_WARNING_FREE_SHARE) {
      out.push({
        code: 'diskLow',
        freePercent: Math.floor((disk.freeBytes / disk.totalBytes) * 100),
      });
    }
    // Behind the VPN everything is "down" while the VPN is down; one warning is enough then.
    const vpnBlocked = vpn.connection === 'error' || vpn.connection === 'connecting';
    const down = services
      .filter((s) => s.used && s.state === 'down')
      .filter((s) => !(vpnBlocked && SERVICES.find((x) => x.id === s.id)?.network === 'vpn'))
      .map((s) => s.id);
    if (down.length > 0) out.push({ code: 'serviceDown', services: down });
    // Every search site paused: nothing new can be found. Not while the VPN is down (that warning
    // already says it) or Prowlarr itself is down.
    const sites = this.opts.indexerHealth?.() ?? null;
    if (
      sites &&
      sites.total > 0 &&
      sites.blocked === sites.total &&
      !vpnBlocked &&
      !down.includes('prowlarr')
    ) {
      out.push({ code: 'indexersDown' });
    }
    // For a week: long enough to be seen, and nothing has to be clicked away.
    if (state.recovered?.backup && this.now() - Date.parse(state.recovered.at) < 7 * 86_400_000) {
      out.push({ code: 'settingsRestored', date: state.recovered.backup });
    }
    // Added after the backup that secrets.json came back from (D-120): the wiring needs it.
    const answers = parseWizardAnswers(state.wizard.answers);
    const usenet = usesUsenet(answers) ? answers.usenet : undefined;
    const names = [
      ...(usenet?.servers ?? [])
        .filter((s) => !savedUsenetSecret(secrets.usenet?.servers, s.id))
        .map((s) => s.host),
      ...(usenet?.indexers ?? [])
        .filter((x) => !savedUsenetSecret(secrets.usenet?.indexers, x.id))
        .map((x) => x.name),
    ];
    if (names.length > 0) out.push({ code: 'usenetSecretMissing', names });
    if (official) out.push({ code: 'officialJellyfin' });
    if (state.wiring.lastRun && !state.wiring.lastRun.ok) out.push({ code: 'wiringProblems' });
    const installed = this.opts.appVersion;
    if (installed && latest && compareVersions(latest, installed) > 0) {
      out.push({ code: 'updateAvailable', version: latest });
    }
    return out;
  }

  async image(id: string) {
    return jellyfinImage(this.opts, id);
  }

  /** The names of the search sites, for the support file. */
  searchSites(): Promise<string[]> {
    return this.sites.get();
  }

  /** Redacted log lines for the advanced mode's log viewer. */
  async log(source: LogSource): Promise<LogView> {
    const known = knownWithExtras(await this.opts.state(), await this.opts.secrets());
    let lines =
      source === 'easyarr'
        ? (this.opts.ownLog?.() ?? null)
        : source === 'vpn'
          ? parseGluetunLog(
              (await this.opts.vpnLog())
                // The dashboard's own status checks every 30 s would bury everything else.
                .filter((l) => !/\[http server\] \d{3} GET \/v1\//.test(l))
                .join('\n'),
            )
          : await serviceLog(source, this.opts);
    const available = lines !== null;
    lines ??= [];
    return {
      source,
      available,
      lines: lines.map((l) => ({ ...l, message: redactText(l.message, { known }) })),
    };
  }
}
