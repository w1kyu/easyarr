import { describe, expect, it } from 'vitest';
import { HttpClient, ServiceError } from './http.js';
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
