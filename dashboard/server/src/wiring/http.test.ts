import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { HttpClient, ServiceError, waitUntilReady } from './http.js';
import { CleanuparrApi } from './services/cleanuparr.js';
import { JellyfinClient } from './services/jellyfin.js';

describe('HttpClient errors', () => {
  it('tells a slow answer (timeout) from a service that is not there (unreachable)', async () => {
    const slow = new HttpClient({
      service: 'jellyfin',
      baseUrl: 'http://jellyfin',
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
        }),
    });
    const err = await slow
      .json('/Library/VirtualFolders', undefined, { timeoutMs: 5 })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ServiceError);
    expect((err as ServiceError).code).toBe('timeout');

    const down = new HttpClient({
      service: 'jellyfin',
      baseUrl: 'http://jellyfin',
      fetch: () => Promise.reject(new TypeError('fetch failed')),
    });
    const err2 = await down.json('/System/Info/Public').catch((e: unknown) => e);
    expect((err2 as ServiceError).code).toBe('unreachable');
  });

  it('a connection that ends in the middle of the answer is a ServiceError too', async () => {
    const cut = (reason: Error) =>
      new HttpClient({
        service: 'sonarr',
        baseUrl: 'http://sonarr',
        fetch: async () =>
          new Response(
            new ReadableStream({
              pull(c) {
                c.error(reason);
              },
            }),
          ),
      })
        .json('/api/v3/tag')
        .catch((e: unknown) => e);
    expect(await cut(new TypeError('terminated'))).toMatchObject({
      name: 'ServiceError',
      code: 'unreachable',
      message: 'sonarr: GET /api/v3/tag: terminated',
    });
    expect(await cut(new DOMException('too slow', 'TimeoutError'))).toMatchObject({
      name: 'ServiceError',
      code: 'timeout',
    });
  });

  it.each([
    ['jellyfin', JellyfinClient],
    ['cleanuparr', CleanuparrApi],
  ])('%s: a /health answer that breaks off is a ServiceError', async (_name, Client) => {
    const cut = async () =>
      new Response(
        new ReadableStream({
          pull(c) {
            c.error(new TypeError('terminated'));
          },
        }),
      );
    await expect(new Client('http://service', cut).ready()).rejects.toMatchObject({
      name: 'ServiceError',
      code: 'unreachable',
    });
  });
});

describe('waitUntilReady', () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    ['forward', 5],
    ['back', -5],
  ])('waits as long as it should when the clock jumps %s', async (_name, hours) => {
    vi.useFakeTimers();
    const start = performance.now();
    const probe = async () => {
      vi.setSystemTime(Date.now() + hours * 3600_000);
      throw new ServiceError('sonarr', 'unreachable', 'ECONNREFUSED');
    };
    const waited = waitUntilReady(probe, { timeoutMs: 60_000 }).catch(
      () => (performance.now() - start) / 1000,
    );
    await vi.advanceTimersByTimeAsync(3600_000);
    expect(await waited).toBeGreaterThan(45);
    expect(await waited).toBeLessThanOrEqual(60);
  });

  it('waits while an app answers with a web page instead of JSON', async () => {
    const answers = ['<html>Starting…</html>', '{"status":"OK"}'];
    const http = new HttpClient({
      service: 'bazarr',
      baseUrl: 'http://bazarr',
      fetch: async () => new Response(answers.shift()),
    });
    const probe = () => http.json('/ping', z.object({ status: z.literal('OK') }));
    await expect(
      waitUntilReady(probe, { timeoutMs: 60_000, sleep: async () => undefined }),
    ).resolves.toEqual({ status: 'OK' });
  });
});
