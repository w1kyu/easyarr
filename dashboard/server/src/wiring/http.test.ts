import { describe, expect, it } from 'vitest';
import { HttpClient, ServiceError } from './http.js';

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
});
