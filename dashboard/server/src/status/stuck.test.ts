import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ServiceId } from '@easyarr/shared';
import { describe, expect, it, vi } from 'vitest';
import { stateStore } from '../state/index.js';
import { Mutex } from '../state/mutex.js';
import { NONE_YOU_NEED } from '../wiring/languages.js';
import {
  claimRequestRetry,
  classify,
  storedDismissals,
  REQUEST_RETRY_AFTER_MS,
  STUCK_AFTER_MS,
  StuckFinder,
  type StuckDeps,
} from './stuck.js';

const NOW = Date.parse('2026-11-10T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const DAY = 24 * 3600_000;

/** Release resources shaped like Radarr 6.4 / Sonarr 4.0 GET /api/v3/release. */
const release = (over: Record<string, unknown> = {}) => ({
  guid: 'g1',
  indexerId: 3,
  title: 'Sintel.2010.1080p.WEB-DL',
  rejected: false,
  temporarilyRejected: false,
  rejections: [] as string[],
  customFormats: [] as { name: string }[],
  languages: [{ name: 'English' }],
  quality: { quality: { name: 'WEBDL-1080p' } },
  size: 4e9,
  seeders: 12,
  protocol: 'torrent',
  ...over,
});
const languageRejected = (over: Record<string, unknown> = {}) =>
  release({
    rejected: true,
    customFormats: [{ name: NONE_YOU_NEED }],
    rejections: [
      "Custom Formats EasyArr – Language: none you need have score -10000 below Movie's profile minimum -20",
    ],
    ...over,
  });
const qualityRejected = (q = 'WEBDL-720p', over: Record<string, unknown> = {}) =>
  release({
    rejected: true,
    quality: { quality: { name: q } },
    rejections: [`${q} is not wanted in profile`],
    ...over,
  });

describe('classify', () => {
  it('nothing found, or something Radarr/Sonarr will take themselves', () => {
    expect(classify([])).toEqual({ kind: 'nothingFound' });
    expect(classify([release(), languageRejected()])).toBeNull();
    expect(classify([release({ rejected: true, temporarilyRejected: true })])).toBeNull();
  });

  it('offers another language or a lower quality, fewest compromises first', () => {
    const lang = languageRejected({ guid: 'lang' });
    const both = languageRejected({
      guid: 'both',
      quality: { quality: { name: 'WEBDL-720p' } },
      rejections: [
        'WEBDL-720p is not wanted in profile',
        "Custom Formats … below Movie's profile minimum -20",
      ],
    });
    expect(classify([both, lang])).toMatchObject({ kind: 'language', release: { guid: 'lang' } });
    expect(classify([both])).toMatchObject({ kind: 'languageQuality' });
    expect(classify([qualityRejected()])).toMatchObject({ kind: 'quality' });
  });

  it('never offers cinema recordings, dead torrents or other low scores', () => {
    expect(classify([qualityRejected('CAM')])).toEqual({ kind: 'nothingFound' });
    expect(classify([languageRejected({ seeders: 0 })])).toEqual({ kind: 'nothingFound' });
    // A low score that isn't about the language (e.g. a blocked release group) isn't offered.
    expect(
      classify([
        release({ rejected: true, rejections: ['Custom Formats x below profile minimum'] }),
      ]),
    ).toEqual({ kind: 'nothingFound' });
  });

  it('no seeders anywhere; everything blocklisted', () => {
    const dead = release({
      rejected: true,
      rejections: ['Not enough seeders: 0. Minimum seeders: 1'],
    });
    expect(classify([dead, dead])).toEqual({ kind: 'noSeeders' });
    const blocked = release({ rejected: true, rejections: ['Release is blocklisted'] });
    expect(classify([dead, blocked])).toMatchObject({ kind: 'blocklisted' });
  });
});

/**
 * What Seerr v3.5.1 answers on GET /settings/logs (newest first) after a request failed. Recorded
 * from the pinned Seerr, Radarr 6.4.4 and Sonarr 4.0.20 images; stack traces shortened. The line
 * with the request id has no reason; the reason is in the app's error line just before it.
 */
const seerrLine = (at: number, level: string, label: string, message: string, data: object) => ({
  timestamp: new Date(at).toISOString(),
  level,
  label,
  message,
  ...data,
  data,
});
const seerrFailure = (requestId: number, at: number, why: object, tmdbId = 9761) => {
  const options = { title: 'Elephants Dream', tmdbId, rootFolderPath: '/movies', searchNow: true };
  return [
    seerrLine(
      at,
      'warn',
      'Media Request',
      'Something went wrong sending movie request to Radarr, marking status as FAILED',
      { mediaId: 1, radarrMovieOptions: options, requestId },
    ),
    seerrLine(
      at - 4,
      'error',
      'Radarr',
      'Failed to add movie to Radarr. This might happen if the movie already exists, in which case you can safely ignore this error.',
      { options, ...why },
    ),
  ];
};
const seerrShowFailure = (requestId: number, at: number, why: object) => {
  const options = { title: 'Breaking Bad', tvdbid: 81189, seasons: [1], rootFolderPath: '/tv' };
  return [
    seerrLine(
      at,
      'warn',
      'Media Request',
      'Something went wrong sending series request to Sonarr, marking status as FAILED',
      { mediaId: 2, requestId, sonarrSeriesOptions: options },
    ),
    seerrLine(
      at - 4,
      'error',
      'Sonarr API',
      'Something went wrong while adding a series to Sonarr.',
      { options, ...why },
    ),
  ];
};
const arrDnsError = (host: string, term: string) => ({
  errorMessage: 'Request failed with status code 503',
  response: {
    message: `Search for '${term}' failed. Invalid response received from RadarrAPI. Resource temporarily unavailable (${host}:443)`,
    description: `NzbDrone.Core.MetadataSource.SkyHook.SkyHookException: Search for '${term}' failed. Invalid response received from RadarrAPI. Resource temporarily unavailable (${host}:443)\n ---> System.Net.Http.HttpRequestException: Resource temporarily unavailable (${host}:443)\n ---> System.Net.Sockets.SocketException (11): Resource temporarily unavailable\n   at System.Net.Sockets.Socket.AwaitableSocketAsyncEventArgs.ThrowException(SocketError error, CancellationToken cancellationToken)`,
  },
});
const DNS_ERROR = arrDnsError('api.radarr.video', 'tmdb:9761');
const ROOT_FOLDER_ERROR = {
  errorMessage: 'Request failed with status code 400',
  response: [
    {
      propertyName: 'RootFolderPath',
      errorMessage: "Root folder '/movies' does not exist",
      attemptedValue: '/movies',
      severity: 'error',
      errorCode: 'RootFolderExistsValidator',
    },
  ],
};

/** One page of a list, like the apps answer it. */
const pageOf = (url: string, list: unknown[]) => {
  const q = new URL(url).searchParams;
  const size = Number(q.get('pageSize'));
  const from = (Number(q.get('page') ?? 1) - 1) * size;
  return { records: list.slice(from, from + size), totalRecords: list.length };
};

function fakeArr() {
  const calls: string[] = [];
  const posts: { url: string; body: unknown }[] = [];
  const data = {
    radarrMissing: [] as Record<string, unknown>[],
    sonarrMissing: [] as Record<string, unknown>[],
    radarrQueue: [] as Record<string, unknown>[],
    releases: [] as unknown[],
    seerrFailed: [] as Record<string, unknown>[],
    seerrLogs: [] as unknown[],
  };
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url.replace(/^http:\/\/[a-z]+/, '')}`);
    const json = (b: unknown) => new Response(JSON.stringify(b));
    if (method !== 'GET')
      posts.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.includes('/request?filter=failed')) return json({ results: data.seerrFailed });
    if (url.includes('/settings/logs?')) return json({ results: data.seerrLogs });
    if (url.includes('/api/v1/movie/')) return json({ title: 'Elephants Dream' });
    if (url.includes('/request/') && url.endsWith('/retry')) return json({});
    if (url.includes('/queue?'))
      return json({ records: url.includes('radarr') ? data.radarrQueue : [] });
    if (url.includes('/wanted/missing'))
      return json(pageOf(url, url.includes('radarr') ? data.radarrMissing : data.sonarrMissing));
    if (url.includes('/release?')) return json(data.releases);
    return json({});
  }) as typeof fetch;
  return { fetchImpl, calls, posts, data };
}

function make(over: Partial<StuckDeps> = {}) {
  const arr = fakeArr();
  const claimed = new Set<string>();
  const finder = new StuckFinder({
    url: (id) => `http://${id}`,
    keys: async () => ({ radarr: 'r', sonarr: 's', jellyseerr: 'j' }),
    fetch: arr.fetchImpl,
    canReach: async () => true,
    sitesUsable: () => true,
    used: async () => new Set<ServiceId>(['radarr', 'sonarr', 'jellyseerr']),
    autoAccept: async () => false,
    claimRetry: async (key) => !claimed.has(key) && !!claimed.add(key),
    dismissals: { load: async () => ({}), save: async () => undefined },
    now: () => NOW,
    ...over,
  });
  return { finder, ...arr };
}

const sintel = {
  id: 7,
  title: 'Sintel',
  year: 2010,
  isAvailable: true,
  added: ago(2 * DAY),
  lastSearchTime: ago(DAY),
};

describe('StuckFinder (D-068)', () => {
  it.each([
    ['the secrets file', { keys: () => Promise.reject(new Error('secrets.json: bad JSON')) }],
    ['the app list', { used: () => Promise.reject(new Error('state.json: bad JSON')) }],
    ['the reach check', { canReach: () => Promise.reject(new Error('state.json: bad JSON')) }],
  ])('a timer run whose read of %s fails resolves "failed" (no crash)', async (_, over) => {
    const warn = vi.fn();
    const { finder } = make({
      ...over,
      log: { warn, info: vi.fn() } as unknown as NonNullable<StuckDeps['log']>,
    });
    await expect(finder.runOnce()).resolves.toBe('failed');
    expect(warn).toHaveBeenCalledOnce();
    await expect(finder.runOnce()).resolves.toBe('failed');
  });

  it('asks Radarr why a missing movie has no download and offers English after confirmation', async () => {
    const { finder, data, posts, calls } = make();
    data.radarrMissing = [sintel];
    data.releases = [languageRejected()];
    await finder.runOnce();
    expect(finder.list()).toMatchObject([
      {
        id: 'radarr:movie:7',
        kind: 'language',
        title: 'Sintel (2010)',
        offer: { languages: ['English'], quality: 'WEBDL-1080p', seeders: 12 },
        actions: ['accept', 'dismiss'],
      },
    ]);
    expect(posts).toEqual([]); // nothing grabbed without the user
    expect(await finder.act('radarr:movie:7', 'accept')).toBe('ok');
    // Searched again (the app forgets results after 30 min), then grabbed exactly that release.
    expect(calls.filter((c) => c.includes('/release?movieId=7'))).toHaveLength(2);
    expect(posts).toEqual([
      { url: 'http://radarr/apps/radarr/api/v3/release', body: { guid: 'g1', indexerId: 3 } },
    ]);
    expect(finder.list()).toEqual([]);
  });

  it('"accept" when the offer is gone reports a change instead of grabbing something else', async () => {
    const { finder, data, posts } = make();
    data.radarrMissing = [sintel];
    data.releases = [languageRejected()];
    await finder.runOnce();
    data.releases = [qualityRejected('WEBDL-720p', { guid: 'other' })];
    expect(await finder.act('radarr:movie:7', 'accept')).toBe('changed');
    expect(posts).toEqual([]);
    expect(finder.list()[0]).toMatchObject({ kind: 'quality' });
  });

  it('has the app take a release that it accepts, and asks about the item again only after hours (D-149)', async () => {
    let now = NOW;
    const { finder, data, posts, calls } = make({ now: () => now });
    data.radarrMissing = [sintel, { ...sintel, id: 8 }];
    data.releases = [release()];
    for (let i = 0; i < 6; i++, now += 10 * 60_000) await finder.runOnce();
    expect(calls.filter((c) => c.includes('/release?'))).toEqual([
      expect.stringContaining('movieId=7'),
      expect.stringContaining('movieId=8'),
    ]);
    expect(posts.map((p) => p.body)).toEqual([
      { name: 'MoviesSearch', movieIds: [7] },
      { name: 'MoviesSearch', movieIds: [8] },
    ]);
    expect(finder.list()).toEqual([]);
  });

  it('keeps what it found when more than 100 items are missing (D-148)', async () => {
    let now = NOW;
    const { finder, data } = make({ now: () => now });
    data.radarrMissing = Array.from({ length: 1200 }, (_, i) => ({ ...sintel, id: i + 1 }));
    for (let i = 0; i < 6; i++, now += 10 * 60_000) {
      await finder.runOnce();
      // Radarr notes the search, so the item is the last one of the list now.
      data.radarrMissing.push(...data.radarrMissing.splice(0, 1));
    }
    expect(finder.list()).toHaveLength(6);
  });

  it('an item whose search always fails does not block the next one', async () => {
    let now = NOW;
    const { data, calls, fetchImpl } = make();
    const { finder } = make({
      now: () => now,
      fetch: (async (url: string, init?: RequestInit) => {
        if (url.includes('movieId=7')) throw new Error('The operation was aborted due to timeout');
        return fetchImpl(url, init);
      }) as typeof fetch,
    });
    data.radarrMissing = [sintel, { ...sintel, id: 8 }];
    await finder.runOnce();
    now += 10 * 60_000;
    await finder.runOnce();
    expect(calls.filter((c) => c.includes('/release?movieId=8'))).toHaveLength(1);
  });

  it('only looks at items searched at least once and missing for a while', async () => {
    const { finder, data, calls } = make();
    data.radarrMissing = [
      { ...sintel, id: 1, lastSearchTime: null },
      { ...sintel, id: 2, added: ago(STUCK_AFTER_MS / 2) },
      { ...sintel, id: 3, isAvailable: false },
    ];
    await finder.runOnce();
    expect(calls.some((c) => c.includes('/release?'))).toBe(false);
  });

  it('a stuck download can be replaced by another release', async () => {
    const { finder, data, posts } = make();
    data.radarrQueue = [
      {
        id: 91,
        movieId: 7,
        movie: { title: 'Sintel', year: 2010 },
        trackedDownloadState: 'importBlocked',
        trackedDownloadStatus: 'warning',
        statusMessages: [{ title: 'x', messages: ['No files found are eligible for import'] }],
      },
    ];
    await finder.runOnce();
    expect(finder.list()).toMatchObject([
      {
        id: 'radarr:queue:91',
        kind: 'downloadProblem',
        detail: 'No files found are eligible for import',
        actions: ['replace', 'dismiss'],
      },
    ]);
    await finder.act('radarr:queue:91', 'replace');
    expect(posts[0]?.url).toBe(
      'http://radarr/apps/radarr/api/v3/queue/91?removeFromClient=true&blocklist=true&skipRedownload=false',
    );
  });

  it('season searches for several missing episodes, episode searches for one; "retry" searches now', async () => {
    const { finder, data, calls, posts } = make();
    const ep = (id: number, season: number, episode: number) => ({
      id,
      seriesId: 4,
      seasonNumber: season,
      episodeNumber: episode,
      series: { title: 'Pioneer One' },
      airDateUtc: ago(30 * DAY),
      lastSearchTime: ago(DAY),
    });
    data.sonarrMissing = [ep(10, 2, 1), ep(11, 2, 2), ep(12, 3, 5)];
    data.releases = [];
    await finder.runOnce(); // one search per check
    await finder.runOnce();
    expect(calls.filter((c) => c.includes('/release?'))).toEqual([
      'GET /apps/sonarr/api/v3/release?seriesId=4&seasonNumber=2',
      'GET /apps/sonarr/api/v3/release?episodeId=12',
    ]);
    expect(finder.list().map((i) => [i.title, i.kind])).toEqual([
      ['Pioneer One – season 2', 'nothingFound'],
      ['Pioneer One S03E05', 'nothingFound'],
    ]);
    await finder.act('sonarr:season:4:2', 'retry');
    expect(posts.at(-1)?.body).toEqual({ name: 'SeasonSearch', seriesId: 4, seasonNumber: 2 });
  });

  it('with "accept alternatives automatically" it grabs the offer and just tells the user', async () => {
    const { finder, data, posts } = make({ autoAccept: async () => true });
    data.radarrMissing = [sintel];
    data.releases = [languageRejected()];
    await finder.runOnce();
    expect(posts).toHaveLength(1);
    expect(finder.list()).toMatchObject([{ kind: 'autoAccepted', actions: ['dismiss'] }]);
  });

  it('failed requests on the request page can be sent again; "not now" hides an item', async () => {
    const { finder, data, posts } = make({ canReach: async () => false });
    data.seerrFailed = [{ id: 5, type: 'movie', media: { tmdbId: 9761 }, createdAt: ago(DAY) }];
    await finder.runOnce();
    expect(finder.list()).toMatchObject([
      { id: 'seerr:request:5', kind: 'requestFailed', title: 'Elephants Dream' },
    ]);
    expect(await finder.act('seerr:request:5', 'dismiss')).toBe('ok');
    expect(finder.list()).toEqual([]);
    await finder.runOnce();
    expect(finder.list()).toEqual([]); // still hidden
    expect(posts).toEqual([]);
  });

  describe('sends a request that failed on a network error again by itself, once (D-105)', () => {
    const LATER = NOW - REQUEST_RETRY_AFTER_MS;
    const failed = (id: number, type = 'movie') => ({
      id,
      status: 4,
      type,
      media: { tmdbId: 9761 },
      createdAt: ago(DAY),
    });
    const retries = (posts: { url: string }[]) =>
      posts.map((p) => p.url.replace('http://jellyseerr/api/v1', ''));

    it.each([
      ['Radarr could not resolve its metadata server', seerrFailure(5, LATER, DNS_ERROR)],
      [
        'Radarr ran into a timeout',
        seerrFailure(5, LATER, {
          errorMessage: 'Request failed with status code 503',
          response: {
            message: "Search for 'tmdb:9761' failed. Unable to communicate with RadarrAPI.",
            description:
              'NzbDrone.Core.MetadataSource.SkyHook.SkyHookException: …\n ---> System.Net.WebException: Http request timed out',
          },
        }),
      ],
      [
        'Radarr was restarting',
        seerrFailure(5, LATER, { errorMessage: 'connect ECONNREFUSED 172.18.0.2:7878' }),
      ],
      [
        'Sonarr could not resolve its metadata server',
        seerrShowFailure(5, LATER, arrDnsError('skyhook.sonarr.tv', 'tvdb:81189')),
      ],
      [
        'Seerr could not reach TMDB',
        [
          seerrLine(
            LATER,
            'warn',
            'Media Request',
            'Failed to send movie request to Radarr due to connection or configuration error, marking status as FAILED',
            {
              requestId: 5,
              mediaId: 1,
              errorMessage:
                '[TMDB] Failed to fetch movie details: getaddrinfo EAI_AGAIN api.themoviedb.org',
            },
          ),
        ],
      ],
    ])('%s', async (_name, logs) => {
      const { finder, data, posts } = make();
      data.seerrFailed = [failed(5)];
      data.seerrLogs = logs;
      await finder.runOnce();
      expect(retries(posts)).toEqual(['/request/5/retry']);
      expect(finder.list()).toEqual([]);
      // It failed again: back on the home screen with the button, but no second automatic retry.
      await finder.runOnce();
      expect(retries(posts)).toHaveLength(1);
      expect(finder.list()).toMatchObject([
        { id: 'seerr:request:5', actions: ['retry', 'dismiss'] },
      ]);
    });

    it.each([
      ['a permanent error', seerrFailure(5, LATER, ROOT_FOLDER_ERROR)],
      ['not found', seerrFailure(5, LATER, { errorMessage: 'Movie not found' })],
      [
        'a wrong key',
        seerrFailure(5, LATER, {
          errorMessage: 'Request failed with status code 401',
          response: '',
        }),
      ],
      [
        'a permanent error after an earlier network error',
        [
          ...seerrFailure(5, LATER, ROOT_FOLDER_ERROR),
          ...seerrFailure(5, LATER - 60_000, DNS_ERROR),
        ],
      ],
      [
        "another request's network error",
        [
          ...seerrFailure(6, LATER, DNS_ERROR, 45745),
          ...seerrFailure(5, LATER - 60_000, ROOT_FOLDER_ERROR),
        ],
      ],
      ['no reason in the log', seerrFailure(5, LATER, DNS_ERROR).slice(0, 1)],
      ['an empty log', []],
      ['a failure only just now', seerrFailure(5, LATER + 1000, DNS_ERROR)],
    ])('not for %s', async (_name, logs) => {
      const { finder, data, posts } = make();
      data.seerrFailed = [failed(5)];
      data.seerrLogs = logs;
      await finder.runOnce();
      expect(posts).toEqual([]);
      expect(finder.list()).toMatchObject([{ id: 'seerr:request:5', kind: 'requestFailed' }]);
    });

    it('not after "Not now"', async () => {
      const { finder, data, posts } = make();
      data.seerrFailed = [failed(5)];
      await finder.runOnce();
      await finder.act('seerr:request:5', 'dismiss');
      data.seerrLogs = seerrFailure(5, LATER, DNS_ERROR);
      await finder.runOnce();
      expect(posts).toEqual([]);
    });

    it('waits while the VPN is down, without using up the retry', async () => {
      let up = false;
      const { finder, data, posts } = make({ canReach: async () => up });
      data.seerrFailed = [failed(5)];
      data.seerrLogs = seerrFailure(5, LATER, DNS_ERROR);
      await finder.runOnce();
      expect(posts).toEqual([]);
      up = true;
      await finder.runOnce();
      expect(retries(posts)).toEqual(['/request/5/retry']);
    });

    it('remembers the retry across a restart', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'easyarr-stuck-'));
      try {
        for (const expected of [['/request/5/retry'], []]) {
          // A new finder and lock on the same state folder = the server after a restart.
          const lock = new Mutex();
          const { finder, data, posts } = make({
            claimRetry: (key) => claimRequestRetry(dir, lock, key),
          });
          data.seerrFailed = [failed(5)];
          data.seerrLogs = seerrFailure(5, LATER, DNS_ERROR);
          await finder.runOnce();
          expect(retries(posts)).toEqual(expected);
        }
        expect((await stateStore(dir).load()).value.requestRetries).toHaveLength(1);
      } finally {
        await fs.rm(dir, { recursive: true, force: true });
      }
    });
  });

  const importBlocked = (message: string) => ({
    id: 99,
    movieId: 7,
    title: 'Sintel.2010.1080p.WEB-DL',
    movie: { title: 'Sintel', year: 2010 },
    trackedDownloadState: 'importBlocked',
    trackedDownloadStatus: 'warning',
    statusMessages: [{ title: 'Sintel', messages: [message] }],
  });

  it('forgets the items of an app that is no longer used', async () => {
    const used = new Set<ServiceId>(['radarr', 'sonarr', 'jellyseerr']);
    const { finder, data } = make({ used: async () => used });
    data.radarrMissing = [sintel];
    await finder.runOnce();
    expect(finder.list()).toHaveLength(1);
    used.delete('radarr');
    await finder.runOnce();
    expect(finder.list()).toEqual([]);
  });

  it('shows the current reason of a stuck download, with the time it began', async () => {
    let now = NOW;
    const { finder, data } = make({ now: () => now });
    data.radarrQueue = [importBlocked('No files found are eligible for import')];
    await finder.runOnce();
    now += 3600_000;
    data.radarrQueue = [importBlocked('Not enough free space')];
    await finder.runOnce();
    expect(finder.list()).toMatchObject([{ detail: 'Not enough free space', since: ago(0) }]);
  });

  it('looks up the title of a failed request again when Seerr could not say it', async () => {
    let offline = true;
    const arr = fakeArr();
    const { finder } = make({
      fetch: (async (url, init) =>
        offline && String(url).includes('/api/v1/movie/')
          ? Response.json({ message: 'Unable to retrieve movie.' }, { status: 500 })
          : arr.fetchImpl(url, init)) as typeof fetch,
    });
    arr.data.seerrFailed = [{ id: 5, type: 'movie', media: { tmdbId: 9761 }, createdAt: ago(DAY) }];
    await finder.runOnce();
    offline = false;
    await finder.runOnce();
    expect(finder.list()).toMatchObject([{ title: 'Elephants Dream' }]);
  });

  it('a button for something that is gone in the app removes it from the list', async () => {
    const arr = fakeArr();
    // Radarr's and Seerr's answers for an id they no longer have.
    const { finder } = make({
      fetch: (async (url, init) =>
        init?.method === 'DELETE' || init?.method === 'POST'
          ? Response.json({ message: 'NotFound' }, { status: 404 })
          : arr.fetchImpl(url, init)) as typeof fetch,
    });
    arr.data.radarrQueue = [importBlocked('Not enough free space')];
    arr.data.seerrFailed = [{ id: 5, type: 'movie', media: { tmdbId: 9761 }, createdAt: ago(DAY) }];
    await finder.runOnce();
    expect(finder.list()).toHaveLength(2);
    expect(await finder.act('radarr:queue:99', 'replace')).toBe('unknown');
    expect(await finder.act('seerr:request:5', 'retry')).toBe('unknown');
    expect(finder.list()).toEqual([]);
  });

  it('"Not now" still holds after a restart, until its week is over', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'easyarr-stuck-'));
    try {
      const start = (now: number) => {
        const it = make({ now: () => now, dismissals: storedDismissals(dir, new Mutex()) });
        it.data.radarrMissing = [sintel];
        return it.finder;
      };
      const before = start(NOW);
      await before.runOnce();
      await before.act('radarr:movie:7', 'dismiss');
      const after = start(NOW + DAY);
      await after.runOnce();
      expect(after.list()).toEqual([]);
      const later = start(NOW + 8 * DAY);
      await later.runOnce();
      expect(later.list()).toHaveLength(1);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('"Not now" of a clock that ran years ahead does not hide the item for years', async () => {
    const load = async () => ({ 'radarr:movie:7': NOW + 5 * 365 * DAY });
    const { finder, data } = make({
      now: () => NOW,
      dismissals: { load, save: async () => undefined },
    });
    data.radarrMissing = [sintel];
    await finder.runOnce();
    expect(finder.list()).toHaveLength(1);
  });

  it('stays quiet while the VPN is down or every search site is paused', async () => {
    for (const over of [{ canReach: async () => false }, { sitesUsable: () => false }]) {
      const { finder, data, calls } = make(over);
      data.radarrMissing = [sintel];
      expect(await finder.runOnce()).toBe('skipped');
      expect(calls.some((c) => c.includes('radarr'))).toBe(false);
    }
  });
});
