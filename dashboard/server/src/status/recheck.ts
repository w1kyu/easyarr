import type { ServiceId } from '@easyarr/shared';
import type { Logger } from 'pino';
import type { ProbeDeps } from './collect.js';

const APPS = {
  radarr: '/apps/radarr/api/v3',
  sonarr: '/apps/sonarr/api/v3',
} as const satisfies Partial<Record<ServiceId, string>>;
export type App = keyof typeof APPS;

/** Searches started per app per check; checks run every 10 min → at most 18 per hour per app. */
export const MAX_SEARCHES_PER_CHECK = 3;
/** Sonarr asks the search sites once per episode of an EpisodeSearch: a long show must not flood them. */
export const MAX_EPISODES_PER_CHECK = 50;
/** Pause between two searches, so indexers see a trickle, not a burst. */
export const SEARCH_GAP_MS = 20_000;
/** The apps set no upper limit; 1000 films are 2.5 MB and a second of work for Radarr. */
const PAGE_SIZE = 1000;
/**
 * A season search only asks the search sites for the whole season ("S01"); Sonarr never falls
 * back to single episodes. When episodes are still missing this long after a search (and nothing
 * is downloading), EasyArr searches them one by one.
 */
export const EPISODE_FALLBACK_AFTER_MS = 20 * 60_000;

/**
 * Monitored items without a file, the longest-unsearched first, page by page. All of them: films that
 * are not out yet and waiting downloads are never searched, so they collect at the front (D-148).
 */
export async function* missingPages<T>(
  app: App,
  get: (path: string) => Promise<{ records?: T[] }>,
  include = '',
): AsyncGenerator<T[]> {
  const sortKey = app === 'radarr' ? 'movies.lastSearchTime' : 'episodes.lastSearchTime';
  for (let page = 1; ; page++) {
    const { records = [] } = await get(
      `/wanted/missing?monitored=true&page=${page}&pageSize=${PAGE_SIZE}&sortKey=${sortKey}&sortDirection=ascending${include}`,
    );
    yield records;
    if (records.length < PAGE_SIZE) return;
  }
}

export interface RecheckDeps extends ProbeDeps {
  /** 0 = off. */
  hours(): Promise<number>;
  /** False while the VPN is down: searches would only fail and get the indexers paused. */
  canReach(): Promise<boolean>;
  /** False while every search site is paused (searching then only extends the pause). */
  sitesUsable(): boolean;
  /** Which of Sonarr/Radarr the setup uses. */
  used(): Promise<Set<ServiceId>>;
  log?: Pick<Logger, 'info' | 'warn'>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** 'failed': EasyArr's own state or secrets could not be read (logged; the next run tries again). */
export type RecheckResult = 'off' | 'skipped' | 'failed' | { searched: number };

interface Missing {
  id: number;
  lastSearchTime?: string | null;
  isAvailable?: boolean;
  seriesId?: number;
  seasonNumber?: number;
}

/**
 * Owner's item 10 (D-067): Sonarr/Radarr search a monitored item once when it's added and then only
 * watch new releases (RSS), so a request that found nothing stays "Missing" for good. Every
 * `hours`, EasyArr asks them to search again, through their own commands (MoviesSearch,
 * SeasonSearch, EpisodeSearch): the longest-unsearched first (`lastSearchTime`, which every search
 * updates, Cleanuparr's included), skipping what's already downloading, movies not released yet,
 * and anything searched within `hours`. A few per check with gaps in between, so indexers aren't
 * flooded. Several missing episodes of one season become one season search, which also finds
 * whole-season packs (item 9). If that finds nothing, the episodes are searched one by one 20 min
 * later (Sonarr has no such fallback itself, D-073).
 */
export class MissingRecheck {
  private running = false;
  /** Episode id → when EasyArr last searched it on its own (the season-pack fallback). */
  private readonly episodeFallback = new Map<number, number>();
  private timer: NodeJS.Timeout | undefined;
  private first: NodeJS.Timeout | undefined;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly deps: RecheckDeps) {
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async runOnce(): Promise<RecheckResult> {
    if (this.running) return 'skipped';
    this.running = true;
    try {
      const setting = await this.deps.hours();
      // Off = no regular re-search; the season-pack → episodes fallback still runs, once.
      const hours = setting > 0 ? setting : Number.POSITIVE_INFINITY;
      if (!(await this.deps.canReach()) || !this.deps.sitesUsable()) return 'skipped';
      const keys = await this.deps.keys();
      const used = await this.deps.used();
      if (setting <= 0) used.delete('radarr');
      let searched = 0;
      for (const app of Object.keys(APPS) as App[]) {
        if (!used.has(app)) continue;
        try {
          searched += await this.recheck(app, keys[app] ?? '', hours);
        } catch (err) {
          this.deps.log?.warn({ app, err: (err as Error).message }, 'missing re-search failed');
        }
      }
      if (searched > 0) this.deps.log?.info({ searched }, 'searched again for missing items');
      return setting <= 0 && searched === 0 ? 'off' : { searched };
    } catch (err) {
      // Runs from a timer: a rejection here would end the process (unhandled rejection).
      this.deps.log?.warn({ err: (err as Error).message }, 'missing re-search could not start');
      return 'failed';
    } finally {
      this.running = false;
    }
  }

  private async recheck(app: App, key: string, hours: number): Promise<number> {
    const queue = await this.call<{ records?: Record<string, unknown>[] }>(
      app,
      key,
      'GET',
      '/queue?pageSize=1000',
    );
    const busy = new Set(
      (queue.records ?? []).map((r) => Number(r[app === 'radarr' ? 'movieId' : 'episodeId'])),
    );
    let batch: Record<string, unknown>[] = [];
    const missing: Missing[] = [];
    for await (const page of missingPages<Missing>(app, (p) => this.call(app, key, 'GET', p))) {
      missing.push(...page);
      batch = this.commandsFor(app, missing, busy, hours);
      if (batch.length >= MAX_SEARCHES_PER_CHECK) break;
    }
    batch.splice(MAX_SEARCHES_PER_CHECK);
    for (const [i, body] of batch.entries()) {
      if (i > 0) await this.sleep(SEARCH_GAP_MS);
      await this.call(app, key, 'POST', '/command', body);
      if (body['name'] === 'EpisodeSearch') {
        for (const id of body['episodeIds'] as number[]) this.episodeFallback.set(id, this.now());
      }
    }
    return batch.length;
  }

  /** What to search for among the missing items read so far. */
  private commandsFor(app: App, all: Missing[], busy: Set<number>, hours: number) {
    const cutoff = this.now() - hours * 3600_000;
    const due = (m: Missing) =>
      Number.isFinite(hours) && (!m.lastSearchTime || Date.parse(m.lastSearchTime) < cutoff);
    const missing = all.filter(
      (m) => !busy.has(m.id) && due(m) && (app === 'sonarr' || m.isAvailable !== false),
    );
    const commands: Record<string, unknown>[] = [];
    if (app === 'radarr') {
      for (const m of missing) commands.push({ name: 'MoviesSearch', movieIds: [m.id] });
    } else {
      // 1. Season pack not found: the episodes one by one (first, it's the most urgent).
      const now = this.now();
      for (const [id, at] of this.episodeFallback) {
        // Off: "once" means once, so the note stays.
        if (Number.isFinite(hours) && now - at > 7 * 24 * 3600_000) this.episodeFallback.delete(id);
      }
      const fallback = new Map<string, Missing[]>();
      for (const m of all) {
        if (busy.has(m.id) || !m.lastSearchTime) continue;
        const searchedAt = Date.parse(m.lastSearchTime);
        const ownAt = this.episodeFallback.get(m.id);
        if (now - searchedAt < EPISODE_FALLBACK_AFTER_MS) continue;
        // Already ours, no newer search. The app notes the time at the end of the search.
        if (ownAt !== undefined && searchedAt < ownAt + EPISODE_FALLBACK_AFTER_MS) continue;
        if (ownAt !== undefined && now - ownAt < hours * 3600_000) continue;
        const k = `${m.seriesId}:${m.seasonNumber}`;
        fallback.set(k, [...(fallback.get(k) ?? []), m]);
      }
      const handled = new Set<number>();
      for (const eps of fallback.values()) {
        const ids = eps
          .map((e) => e.id)
          .slice(0, Math.max(0, MAX_EPISODES_PER_CHECK - handled.size));
        if (ids.length > 0) commands.push({ name: 'EpisodeSearch', episodeIds: ids });
        // The rest of the season waits for the next check, too.
        for (const e of eps) handled.add(e.id);
      }
      // 2. The regular re-search: a season pack first, again.
      const due2 = missing.filter((m) => !handled.has(m.id));
      const seasons = new Map<string, Missing[]>();
      for (const m of due2) {
        const k = `${m.seriesId}:${m.seasonNumber}`;
        seasons.set(k, [...(seasons.get(k) ?? []), m]);
      }
      for (const eps of seasons.values()) {
        const [first] = eps;
        if (!first) continue;
        commands.push(
          eps.length > 1
            ? { name: 'SeasonSearch', seriesId: first.seriesId, seasonNumber: first.seasonNumber }
            : { name: 'EpisodeSearch', episodeIds: [first.id] },
        );
      }
    }
    return commands;
  }

  private async call<T>(app: App, key: string, method: string, path: string, body?: unknown) {
    const f = this.deps.fetch ?? fetch;
    const res = await f(`${this.deps.url(app)}${APPS[app]}${path}`, {
      method,
      headers: {
        'x-api-key': key,
        accept: 'application/json',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(this.deps.timeoutMs ?? 15_000),
    });
    if (!res.ok) throw new Error(`${app} ${method} ${path.split('?')[0]}: HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  start(intervalMs = 10 * 60_000, firstAfterMs = 3 * 60_000): void {
    this.stop();
    this.first = setTimeout(() => void this.runOnce(), firstAfterMs);
    this.timer = setInterval(() => void this.runOnce(), intervalMs);
    this.first.unref();
    this.timer.unref();
  }

  stop(): void {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
    this.first = undefined;
    this.timer = undefined;
  }
}
