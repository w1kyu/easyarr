import type {
  DownloadItem,
  DownloadState,
  LogLine,
  LogSource,
  RecentItem,
  ServiceId,
  ServiceState,
} from '@easyarr/shared';
import { CLIENT } from '../wiring/services/jellyfin.js';

/**
 * Read-only probes for the dashboard home (SPEC §12): health + version of every service, the
 * download queues, Jellyfin's recently added items and the services' own logs. Each call has a
 * short timeout; a service that doesn't answer is "down", never an error for the whole page.
 * Endpoints: docs/dev/research/{servarr,downloaders,jellyfin-seerr,bazarr-recyclarr}.md.
 */
export interface ProbeDeps {
  /** Base URL of a service's HTTP port as seen from the dashboard (no URL base). */
  url(id: ServiceId): string;
  keys(): Promise<Record<string, string>>;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

type Fetched = { status: number; body: unknown; text: string } | null;

async function get(deps: ProbeDeps, url: string, headers: Record<string, string> = {}) {
  const f = deps.fetch ?? fetch;
  try {
    const res = await f(url, {
      headers: { accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(deps.timeoutMs ?? 4000),
    });
    const text = await res.text();
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    return { status: res.status, body, text } satisfies Fetched;
  } catch {
    return null;
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function stateOf(r: Fetched): ServiceState {
  if (!r) return 'down';
  if (r.status >= 200 && r.status < 300) return 'ok';
  // 502/503 while starting (Jellyfin, Servarr migrations); 401/403 still means it's up.
  if (r.status === 502 || r.status === 503) return 'starting';
  if (r.status === 401 || r.status === 403) return 'ok';
  return 'down';
}

const SERVARR_API: Partial<Record<ServiceId, string>> = {
  sonarr: '/apps/sonarr/api/v3',
  radarr: '/apps/radarr/api/v3',
  lidarr: '/apps/lidarr/api/v1',
  prowlarr: '/apps/prowlarr/api/v1',
};

export interface Probe {
  state: ServiceState;
  version: string | null;
  /** It answers, but not to EasyArr's API key: the key was made new in the app (D-143). */
  keyRefused?: boolean;
}

const keyRefused = (r: Fetched) => (r?.status === 401 ? { keyRefused: true } : {});

/** Health + version of one service. */
export async function probeService(id: ServiceId, deps: ProbeDeps): Promise<Probe> {
  if (id === 'recyclarr' || id === 'unpackerr') return { state: 'headless', version: null };
  const base = deps.url(id);
  const keys = await deps.keys();
  const servarr = SERVARR_API[id];
  if (servarr) {
    const r = await get(deps, `${base}${servarr}/system/status`, { 'x-api-key': keys[id] ?? '' });
    return { state: stateOf(r), version: str(obj(r?.body)['version']), ...keyRefused(r) };
  }
  switch (id) {
    case 'qbittorrent': {
      const r = await get(deps, `${base}/api/v2/app/version`);
      const v = r && r.status === 200 ? r.text.trim() : null;
      return { state: stateOf(r), version: v ? v.replace(/^v/, '') : null };
    }
    case 'sabnzbd': {
      const r = await get(
        deps,
        // Not mode=version: that one answers with any key.
        `${base}/api?mode=queue&limit=1&output=json&apikey=${encodeURIComponent(keys['sabnzbd'] ?? '')}`,
      );
      return {
        state: stateOf(r),
        version: str(obj(obj(r?.body)['queue'])['version']),
        ...(r?.status === 403 && /api key/i.test(r.text) ? { keyRefused: true } : {}),
      };
    }
    case 'bazarr': {
      const r = await get(deps, `${base}/apps/bazarr/api/system/status`, {
        'x-api-key': keys['bazarr'] ?? '',
      });
      return {
        state: stateOf(r),
        version: str(obj(obj(r?.body)['data'])['bazarr_version']),
        ...keyRefused(r),
      };
    }
    case 'jellyfin': {
      const r = await get(deps, `${base}/System/Info/Public`);
      return { state: stateOf(r), version: str(obj(r?.body)['Version']) };
    }
    case 'jellyseerr': {
      // /api/v1/status would ask GitHub on every call (research: jellyfin-seerr.md §7).
      const r = await get(deps, `${base}/api/v1/settings/public`);
      return { state: stateOf(r), version: null };
    }
    case 'cleanuparr': {
      const key = keys['cleanuparr'];
      if (!key) {
        const r = await get(deps, `${base}/apps/cleanuparr/health`);
        return { state: stateOf(r), version: null };
      }
      const r = await get(deps, `${base}/apps/cleanuparr/api/status`, { 'x-api-key': key });
      const v = str(obj(obj(r?.body)['application'])['version']);
      // .NET assembly versions have four parts ("2.10.12.0").
      return { state: stateOf(r), version: v ? v.replace(/\.0$/, '') : null, ...keyRefused(r) };
    }
    case 'flaresolverr': {
      const r = await get(deps, `${base}/`);
      return { state: stateOf(r), version: str(obj(r?.body)['version']) };
    }
    default:
      return { state: 'headless', version: null };
  }
}

// --- downloads --------------------------------------------------------------------------------

const QBIT_STATE: Record<string, DownloadState> = {
  downloading: 'downloading',
  forcedDL: 'downloading',
  metaDL: 'metadata',
  forcedMetaDL: 'metadata',
  stalledDL: 'stalled',
  queuedDL: 'queued',
  pausedDL: 'paused',
  stoppedDL: 'paused',
  checkingDL: 'checking',
  checkingResumeData: 'checking',
  allocating: 'checking',
  moving: 'checking',
  error: 'error',
  missingFiles: 'error',
};

/** Unfinished torrents (seeding ones are done for the user). null = qBittorrent didn't answer. */
export async function qbittorrentQueue(deps: ProbeDeps): Promise<DownloadItem[] | null> {
  const r = await get(deps, `${deps.url('qbittorrent')}/api/v2/torrents/info`);
  if (!r || r.status !== 200 || !Array.isArray(r.body)) return null;
  const out: DownloadItem[] = [];
  for (const raw of r.body) {
    const t = obj(raw);
    const state = QBIT_STATE[String(t['state'])];
    if (!state) continue;
    const eta = num(t['eta']);
    out.push({
      id: String(t['hash'] ?? ''),
      client: 'qbittorrent',
      name: String(t['name'] ?? ''),
      progress: Math.min(1, Math.max(0, num(t['progress']))),
      speedBps: num(t['dlspeed']),
      // qBittorrent reports 8640000 (100 days) for "infinite".
      etaSeconds: eta > 0 && eta < 8640000 ? eta : null,
      state,
      category: str(t['category']),
      sizeBytes: num(t['size']),
    });
  }
  return out;
}

const SAB_STATE: Record<string, DownloadState> = {
  Downloading: 'downloading',
  Fetching: 'metadata',
  Grabbing: 'metadata',
  Queued: 'queued',
  Paused: 'paused',
  Checking: 'checking',
  QuickCheck: 'checking',
  Verifying: 'checking',
  Repairing: 'checking',
  Extracting: 'checking',
  Moving: 'checking',
  Failed: 'error',
};

/** "1:02:03" → 3723 */
function hms(v: unknown): number | null {
  if (typeof v !== 'string') return null;
  const parts = v.split(':').map((p) => Number.parseInt(p, 10));
  if (parts.some((p) => Number.isNaN(p))) return null;
  const seconds = parts.reduce((acc, p) => acc * 60 + p, 0);
  return seconds > 0 ? seconds : null;
}

export async function sabnzbdQueue(deps: ProbeDeps): Promise<DownloadItem[] | null> {
  const key = (await deps.keys())['sabnzbd'] ?? '';
  const r = await get(
    deps,
    `${deps.url('sabnzbd')}/api?mode=queue&output=json&apikey=${encodeURIComponent(key)}`,
  );
  const queue = obj(obj(r?.body)['queue']);
  if (!r || r.status !== 200 || !Array.isArray(queue['slots'])) return null;
  const total = Number.parseFloat(String(queue['kbpersec'] ?? '0')) * 1024 || 0;
  let speedGiven = false;
  return arr(queue['slots']).map((raw) => {
    const s = obj(raw);
    const state = SAB_STATE[String(s['status'])] ?? 'queued';
    const mb = Number.parseFloat(String(s['mb'] ?? '0')) || 0;
    // SABnzbd downloads one job at a time: the whole speed belongs to the first active one.
    const speed = state === 'downloading' && !speedGiven ? total : 0;
    if (speed > 0) speedGiven = true;
    return {
      id: String(s['nzo_id'] ?? ''),
      client: 'sabnzbd' as const,
      name: String(s['filename'] ?? ''),
      progress: Math.min(1, Math.max(0, (Number.parseFloat(String(s['percentage'])) || 0) / 100)),
      speedBps: speed,
      etaSeconds: state === 'downloading' ? hms(s['timeleft']) : null,
      state,
      category: str(s['cat']),
      sizeBytes: Math.round(mb * 1024 * 1024),
    };
  });
}

// --- Jellyfin ---------------------------------------------------------------------------------

export const JELLYFIN_ITEM_ID = /^[0-9a-f]{32}$/;

/**
 * Movies/episodes still missing a must-have subtitle language (D-066), from Bazarr's "wanted" lists
 * (Bazarr v1.6.2 `api/movies/wanted.py`, `api/episodes/wanted.py`: `missing_subtitles[].code2`).
 * null = Bazarr didn't answer.
 */
export async function bazarrMissingSubtitles(
  deps: ProbeDeps,
  codes: readonly string[],
): Promise<{ count: number; names: string[]; languages: string[] } | null> {
  if (codes.length === 0) return { count: 0, names: [], languages: [] };
  const key = (await deps.keys())['bazarr'] ?? '';
  const base = `${deps.url('bazarr')}/apps/bazarr/api`;
  const lists = await Promise.all(
    ['movies', 'episodes'].map((kind) =>
      get(deps, `${base}/${kind}/wanted?start=0&length=-1`, { 'x-api-key': key }),
    ),
  );
  if (lists.some((r) => !r || r.status !== 200)) return null;
  const names: string[] = [];
  const languages = new Set<string>();
  for (const r of lists) {
    for (const item of arr(obj(r?.body)['data'])) {
      const o = obj(item);
      const missing = arr(o['missing_subtitles'])
        .map((m) => str(obj(m)['code2']))
        .filter((c): c is string => c !== null && codes.includes(c));
      if (missing.length === 0) continue;
      for (const c of missing) languages.add(c);
      const series = str(o['seriesTitle']);
      const ep = str(o['episode_number']);
      names.push(series ? `${series}${ep ? ` ${ep}` : ''}` : (str(o['title']) ?? '?'));
    }
  }
  return { count: names.length, names, languages: codes.filter((c) => languages.has(c)) };
}

function jellyfinAuth(key: string): Record<string, string> {
  return { authorization: `MediaBrowser ${CLIENT}, Token="${key}"` };
}

const RECENT_TYPE: Record<string, RecentItem['type']> = {
  Movie: 'movie',
  Series: 'series',
  MusicAlbum: 'album',
};

/** The newest movies, shows and albums. null = Jellyfin not set up or not answering. */
export async function jellyfinRecent(deps: ProbeDeps, limit = 12): Promise<RecentItem[] | null> {
  const key = (await deps.keys())['jellyfin'];
  if (!key) return null;
  const q = new URLSearchParams({
    SortBy: 'DateCreated',
    SortOrder: 'Descending',
    IncludeItemTypes: 'Movie,Series,MusicAlbum',
    Recursive: 'true',
    Limit: String(limit),
    Fields: 'DateCreated',
    EnableImageTypes: 'Primary',
    ImageTypeLimit: '1',
  });
  const r = await get(deps, `${deps.url('jellyfin')}/Items?${q.toString()}`, jellyfinAuth(key));
  if (!r || r.status !== 200) return null;
  const out: RecentItem[] = [];
  for (const raw of arr(obj(r.body)['Items'])) {
    const i = obj(raw);
    const id = String(i['Id'] ?? '');
    const type = RECENT_TYPE[String(i['Type'])];
    if (!JELLYFIN_ITEM_ID.test(id) || !type) continue;
    const year = num(i['ProductionYear']);
    out.push({
      id,
      name: String(i['Name'] ?? ''),
      type,
      year: year > 0 ? year : null,
      addedAt: str(i['DateCreated']),
      hasImage: str(obj(i['ImageTags'])['Primary']) !== null,
    });
  }
  return out;
}

/** A poster through the dashboard (keeps the CSP at 'self'; Jellyfin's port may differ). */
export async function jellyfinImage(
  deps: ProbeDeps,
  id: string,
): Promise<{ type: string; body: ArrayBuffer } | null> {
  if (!JELLYFIN_ITEM_ID.test(id)) return null;
  const key = (await deps.keys())['jellyfin'];
  if (!key) return null;
  const f = deps.fetch ?? fetch;
  try {
    const res = await f(
      `${deps.url('jellyfin')}/Items/${id}/Images/Primary?fillHeight=360&quality=85`,
      { headers: jellyfinAuth(key), signal: AbortSignal.timeout(deps.timeoutMs ?? 8000) },
    );
    const type = (res.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (!res.ok || !type.startsWith('image/')) return null;
    return { type, body: await res.arrayBuffer() };
  } catch {
    return null;
  }
}

// --- logs -------------------------------------------------------------------------------------

function level(v: unknown): LogLine['level'] {
  const s = String(v).toLowerCase();
  if (s.startsWith('err') || s === 'fatal' || s === 'critical' || s === '8') return 'error';
  if (s.startsWith('warn') || s === '4') return 'warn';
  if (s === 'debug' || s === 'trace') return 'debug';
  return 'info';
}

/** The names of the user's search sites; the apps know them as "Name (Prowlarr)". */
export async function searchSiteNames(deps: ProbeDeps): Promise<string[]> {
  const keys = await deps.keys();
  const lists = await Promise.all(
    (Object.keys(SERVARR_API) as ServiceId[]).map(async (id) => {
      const url = `${deps.url(id)}${SERVARR_API[id] ?? ''}/indexer`;
      return arr((await get(deps, url, { 'x-api-key': keys[id] ?? '' }))?.body);
    }),
  );
  const names = lists.flat().map((i) => str(obj(i)['name'])?.replace(/ \(Prowlarr\)$/, '') ?? '');
  return [...new Set(names)];
}

/** The newest log lines a service shows in its own UI (Servarr log table, qBittorrent log). */
export async function serviceLog(
  source: Exclude<LogSource, 'vpn' | 'easyarr'>,
  deps: ProbeDeps,
  limit = 200,
): Promise<LogLine[] | null> {
  if (source === 'sabnzbd') return sabnzbdLog(deps, limit);
  if (source === 'jellyfin') return jellyfinLog(deps, limit);
  if (source === 'bazarr') return bazarrLog(deps, limit);
  if (source === 'jellyseerr') return seerrLog(deps, limit);
  if (source === 'cleanuparr') return cleanuparrLog(deps, limit);
  if (source === 'qbittorrent') {
    const r = await get(deps, `${deps.url('qbittorrent')}/api/v2/log/main?last_known_id=-1`);
    if (!r || r.status !== 200 || !Array.isArray(r.body)) return null;
    // type bit flags: 1 normal, 2 info, 4 warning, 8 critical.
    return r.body.slice(-limit).map((raw) => {
      const l = obj(raw);
      const ts = num(l['timestamp']);
      return {
        time: ts ? new Date(ts * 1000).toISOString() : null,
        level: level(num(l['type']) & 8 ? '8' : num(l['type']) & 4 ? '4' : 'info'),
        message: String(l['message'] ?? ''),
      };
    });
  }
  const api = SERVARR_API[source];
  if (!api) return null;
  const key = (await deps.keys())[source] ?? '';
  const q = `page=1&pageSize=${String(limit)}&sortKey=time&sortDirection=descending`;
  const r = await get(deps, `${deps.url(source)}${api}/log?${q}`, { 'x-api-key': key });
  const records = arr(obj(r?.body)['records']);
  if (!r || r.status !== 200) return null;
  return records.reverse().map((raw) => {
    const l = obj(raw);
    const exception = str(l['exception']);
    return {
      time: str(l['time']),
      level: level(l['level']),
      message: `${String(l['message'] ?? '')}${exception ? `\n${exception}` : ''}`,
    };
  });
}

/**
 * SABnzbd keeps its recent warnings and errors in memory for its own UI: `mode=warnings` →
 * `{"warnings":[{type,text,time,origin}]}` (SABnzbd 5.1.3 `SABnzbd.py` GUIHandler, api.py
 * `_api_warnings`). The full log file is not exposed in a parseable way.
 */
async function sabnzbdLog(deps: ProbeDeps, limit: number): Promise<LogLine[] | null> {
  const key = (await deps.keys())['sabnzbd'] ?? '';
  const r = await get(
    deps,
    `${deps.url('sabnzbd')}/api?mode=warnings&output=json&apikey=${encodeURIComponent(key)}`,
  );
  if (!r || r.status !== 200) return null;
  return arr(obj(r.body)['warnings'])
    .slice(-limit)
    .map((raw) => {
      const l = obj(raw);
      const t = num(l['time']);
      return {
        time: t ? new Date(t * 1000).toISOString() : null,
        level: level(String(l['type'] ?? 'WARNING')),
        message: String(l['text'] ?? ''),
      };
    });
}

const firstLine = (s: string): string => s.trim().split('\n', 1)[0] ?? '';

/**
 * Bazarr: `GET /api/system/logs` returns today's file, newest first, times in the container's zone
 * without an offset. The dashboard gets the same TZ (D-114). `exception` is a Python repr of the traceback; its last line is the actual error.
 * Debug lines are left out: the subtitle providers write cookies and request bodies there.
 */
async function bazarrLog(deps: ProbeDeps, limit: number): Promise<LogLine[] | null> {
  const key = (await deps.keys())['bazarr'];
  if (!key) return null;
  const r = await get(deps, `${deps.url('bazarr')}/apps/bazarr/api/system/logs`, {
    'x-api-key': key,
  });
  const data = obj(r?.body)['data'];
  if (!r || r.status !== 200 || !Array.isArray(data)) return null;
  return data
    .map((raw): LogLine => {
      const l = obj(raw);
      const t = new Date(String(l['timestamp']).trim().replace(' ', 'T'));
      const cause = (str(l['exception']) ?? '')
        .replace(/\\([n'"\\]|$)/g, (_m, c: string) => (c === 'n' ? '\n' : c))
        .trim()
        .split('\n')
        .at(-1);
      return {
        time: Number.isNaN(t.getTime()) ? null : t.toISOString(),
        level: level(String(l['type']).trim()),
        message: `${firstLine(String(l['message'] ?? ''))}${cause ? `\n${cause}` : ''}`,
      };
    })
    .filter((l) => l.level !== 'debug')
    .slice(0, limit)
    .reverse();
}

/** The only fields of a Seerr log line's `data` that are shown; others hold users, IPs, settings. */
const SEERR_DATA = ['errorMessage', 'error', 'status', 'statusCode'];

/** Seerr: `GET /api/v1/settings/logs`, newest first; `filter=info` means info and worse. */
async function seerrLog(deps: ProbeDeps, limit: number): Promise<LogLine[] | null> {
  const key = (await deps.keys())['jellyseerr'];
  if (!key) return null;
  const r = await get(
    deps,
    `${deps.url('jellyseerr')}/api/v1/settings/logs?take=${String(limit)}&skip=0&filter=info`,
    { 'x-api-key': key },
  );
  const results = obj(r?.body)['results'];
  if (!r || r.status !== 200 || !Array.isArray(results)) return null;
  return results.reverse().map((raw) => {
    const l = obj(raw);
    const data = obj(l['data']);
    const label = str(l['label']);
    const details = SEERR_DATA.filter((k) => ['string', 'number'].includes(typeof data[k]))
      .map((k) => `${k}: ${firstLine(String(data[k]))}`)
      .join(', ');
    return {
      time: str(l['timestamp']),
      level: level(l['level']),
      message: `${label ? `[${label}] ` : ''}${firstLine(String(l['message'] ?? ''))}${details ? ` (${details})` : ''}`,
    };
  });
}

/**
 * Cleanuparr has no REST endpoint for its log. Its own page asks the SignalR hub for the last 100
 * lines (`GetRecentLogs` → `LogsReceived`, oldest first); this does the same over long polling,
 * which is plain HTTP: negotiate, open, handshake, invoke, then poll until the answer arrives.
 * Frames are JSON, each ended by U+001E.
 */
async function cleanuparrLog(deps: ProbeDeps, limit: number): Promise<LogLine[] | null> {
  const key = (await deps.keys())['cleanuparr'];
  if (!key) return null;
  const f = deps.fetch ?? fetch;
  const hub = `${deps.url('cleanuparr')}/apps/cleanuparr/api/hubs/app`;
  // One deadline for the whole exchange: a poll without news would stay open for 90 s.
  const signal = AbortSignal.timeout(deps.timeoutMs ?? 4000);
  const call = async (method: string, url: string, frame?: object): Promise<string> => {
    const res = await f(url, {
      method,
      headers: { 'x-api-key': key, 'content-type': 'text/plain;charset=UTF-8' },
      ...(frame ? { body: `${JSON.stringify(frame)}\u001e` } : {}),
      signal,
    });
    if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
    return res.text();
  };
  let session: string | null = null;
  try {
    const hello = obj(JSON.parse(await call('POST', `${hub}/negotiate?negotiateVersion=1`)));
    const token = str(hello['connectionToken']);
    if (!token) return null;
    session = `${hub}?id=${encodeURIComponent(token)}`;
    await call('GET', session);
    await call('POST', session, { protocol: 'json', version: 1 });
    await call('POST', session, { type: 1, target: 'GetRecentLogs', arguments: [] });
    // Handshake answer and the app status usually come first, each in its own poll.
    for (let i = 0; i < 10; i++) {
      for (const frame of (await call('GET', session)).split('\u001e').filter(Boolean)) {
        const msg = obj(JSON.parse(frame));
        if (msg['target'] !== 'LogsReceived') continue;
        return arr(arr(msg['arguments'])[0])
          .map(cleanuparrLine)
          .filter((l) => l.level !== 'debug')
          .slice(-limit);
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    if (session) {
      void f(session, {
        method: 'DELETE',
        headers: { 'x-api-key': key },
        signal: AbortSignal.timeout(deps.timeoutMs ?? 4000),
      }).catch(() => undefined);
    }
  }
}

function cleanuparrLine(raw: unknown): LogLine {
  const l = obj(raw);
  // A .NET exception: keep the error and its causes ("--->"), not the stack trace.
  const cause = (str(l['exception']) ?? '')
    .split('\n')
    .filter((s, i) => i === 0 || s.trimStart().startsWith('--->'))
    .map((s) => s.trim())
    .join('\n');
  // Sent with the container's offset; the AI prompt sorts the lines of all sources as text.
  const t = new Date(String(l['timestamp']));
  return {
    time: Number.isNaN(t.getTime()) ? null : t.toISOString(),
    level: l['level'] === 'Verbose' ? 'debug' : level(l['level']),
    message: `${firstLine(String(l['message'] ?? ''))}${cause ? `\n${cause}` : ''}`,
  };
}

/**
 * Jellyfin: `GET /System/Logs` lists the log files (newest first), `GET /System/Logs/Log?name=`
 * returns one as text; both need an admin token (Jellyfin `SystemController.cs`). Lines look like
 * `[2026-11-07 19:47:26.123 +00:00] [WRN] [12] Emby.Server…: message`.
 */
async function jellyfinLog(deps: ProbeDeps, limit: number): Promise<LogLine[] | null> {
  const key = (await deps.keys())['jellyfin'];
  if (!key) return null;
  const base = deps.url('jellyfin');
  const files = await get(deps, `${base}/System/Logs`, jellyfinAuth(key));
  if (!files || files.status !== 200) return null;
  const newest = arr(files.body)
    .map((f) => str(obj(f)['Name']))
    .find((n): n is string => n !== null && /^log_.*\.log$/.test(n));
  if (!newest) return [];
  const r = await get(
    deps,
    `${base}/System/Logs/Log?name=${encodeURIComponent(newest)}`,
    jellyfinAuth(key),
  );
  if (!r || r.status !== 200) return null;
  return parseJellyfinLog(r.text, limit);
}

const JELLYFIN_LEVELS: Record<string, LogLine['level']> = {
  ERR: 'error',
  FTL: 'error',
  WRN: 'warn',
  DBG: 'debug',
  VRB: 'debug',
};

export function parseJellyfinLog(text: string, limit = 200): LogLine[] {
  const out: LogLine[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const m =
      /^\[(\d{4}-\d{2}-\d{2} [\d:.]+ [+-]\d{2}:\d{2})\] \[(\w{3})\] (?:\[\d+\] )?(.*)$/.exec(line);
    const last = out.at(-1);
    if (m) {
      const t = new Date((m[1] ?? '').replace(' ', 'T').replace(' ', ''));
      out.push({
        time: Number.isNaN(t.getTime()) ? null : t.toISOString(),
        level: JELLYFIN_LEVELS[m[2] ?? ''] ?? 'info',
        message: m[3] ?? '',
      });
    } else if (last) {
      // Stack traces continue the previous entry.
      last.message += `\n${line}`;
    }
  }
  return out.slice(-limit);
}

/** Gluetun's log as the VPN wrapper writes it: "2026-11-07T19:47:26Z INFO [vpn] …". */
export function parseGluetunLog(text: string, limit = 200): LogLine[] {
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  return lines.slice(-limit).map((line) => {
    const m = /^(\d{4}-\d{2}-\d{2}T\S+)\s+(INFO|WARN|ERROR|DEBUG)\s+(.*)$/.exec(line);
    if (!m) return { time: null, level: 'info' as const, message: line };
    return { time: m[1] ?? null, level: level(m[2]), message: m[3] ?? '' };
  });
}
