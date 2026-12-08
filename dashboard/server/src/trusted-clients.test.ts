import { promises as fs } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';

/**
 * The trusted-client guard (D-041, D-045, D-097) against the real app: the router decodes and
 * matches paths in its own way, so every spelling that reaches an /api or /apps handler must be
 * refused for other containers, and every spelling that is refused must not reach a handler.
 */

const UNTRUSTED = '10.21.0.99';
let tmp: string;
let app: FastifyInstance;
let upstream: http.Server;
let upstreamHits = 0;
let upstreamUrl: string;

beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'easyarr-trust-'));
  await fs.writeFile(path.join(tmp, 'index.html'), '<!doctype html><title>spa</title>');
  upstream = http.createServer((_req, res) => {
    upstreamHits += 1;
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"upstream":true}');
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
  upstreamUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  app = await buildApp({
    config: {
      version: '1.0.0',
      webDir: tmp,
      licensesDir: '/nonexistent',
      stateDir: path.join(tmp, 'state'),
      dataDir: tmp,
      vpnDir: path.join(tmp, 'vpn'),
      serviceUrls: { sonarr: upstreamUrl, qbittorrent: upstreamUrl },
    },
  });
});

afterAll(async () => {
  await app.close();
  await new Promise((r) => upstream.close(r));
  await fs.rm(tmp, { recursive: true, force: true });
});

/** Paths that a naive `startsWith('/api/')` on the raw URL gets wrong, or nearly wrong. */
const API_SPELLINGS = [
  '/api/wizard',
  '/%61pi/wizard',
  '/%61%70%69/wizard',
  '/%41pi/wizard',
  '/a%70i/wizard',
  '/api/%77izard',
  '/%2561pi/wizard',
  '/API/wizard',
  '/api/wizard/',
  '/api//wizard',
  '//api/wizard',
  '/./api/wizard',
  '/x/../api/wizard',
  '/%2e/api/wizard',
  '/%2e%2e/api/wizard',
  '/api%2fwizard',
  '/api%2Fwizard',
  '/api/./wizard',
  '/api/health/../wizard',
  '/api/health%2f..%2fwizard',
  '/%61pi/health/../wizard',
  '/api/wizard?x=/api/health',
  '/api/wizard#/api/health',
  '/%61pi/backup',
  '/%61pi/wiring',
  '/%61pi/vpn/config',
];

const APP_SPELLINGS = [
  '/apps/sonarr/',
  '/%61pps/sonarr/',
  '/%61pps/sonarr/api/v3/system/status',
  '/apps/%73onarr/',
  '/%2561pps/sonarr/',
  '/APPS/sonarr/',
  '/apps%2fsonarr/',
  '//apps/sonarr/',
  '/x/../apps/sonarr/',
  '/apps/sonarr/../qbittorrent/',
  '/%61pps/qbittorrent/api/v2/app/version',
];

/** "Reached a handler" = anything but the guard's 403 or a plain 404 / the SPA page. */
function reachedHandler(res: { statusCode: number; body: string }): boolean {
  if (res.statusCode === 403) return false;
  if (res.statusCode === 404) return false;
  if (res.statusCode === 200 && res.body.includes('<title>spa</title>')) return false;
  return true;
}

describe('trusted-client guard: encoded and odd paths (D-097)', () => {
  it.each([...API_SPELLINGS, ...APP_SPELLINGS])(
    'GET %s from another container never reaches a handler',
    async (url) => {
      const before = upstreamHits;
      const res = await app.inject({ method: 'GET', url, remoteAddress: UNTRUSTED });
      expect(reachedHandler(res), `${res.statusCode} ${res.body.slice(0, 120)}`).toBe(false);
      expect(upstreamHits).toBe(before);
    },
  );

  it('over a real socket (no URL normalising by the test client) nothing gets through either', async () => {
    // Nobody but 10.21.0.1 is trusted here, so loopback counts as "another container".
    const strict = await buildApp({
      config: {
        version: '1.0.0',
        webDir: tmp,
        licensesDir: '/nonexistent',
        stateDir: path.join(tmp, 'state'),
        dataDir: tmp,
        vpnDir: path.join(tmp, 'vpn'),
        trustedClients: ['10.21.0.1'],
        serviceUrls: { sonarr: upstreamUrl, qbittorrent: upstreamUrl },
      },
    });
    await strict.listen({ port: 0, host: '127.0.0.1' });
    const port = (strict.server.address() as AddressInfo).port;
    const get = (rawPath: string) =>
      new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: rawPath }, (res) => {
          let body = '';
          res.on('data', (c: Buffer) => (body += c.toString()));
          res.on('end', () => resolve({ statusCode: res.statusCode ?? 0, body }));
        });
        req.on('error', reject);
        req.end();
      });
    try {
      const before = upstreamHits;
      for (const url of [...API_SPELLINGS, ...APP_SPELLINGS]) {
        const res = await get(url);
        expect(reachedHandler(res), `${url}: ${res.statusCode} ${res.body.slice(0, 120)}`).toBe(
          false,
        );
      }
      expect(upstreamHits).toBe(before);
      expect((await get('/api/health')).statusCode).toBe(200);
    } finally {
      await strict.close();
    }
  });

  it('the matrix is real: from loopback the decoded spellings do reach the API and the proxy', async () => {
    const reached = async (url: string) =>
      reachedHandler(await app.inject({ method: 'GET', url, remoteAddress: '127.0.0.1' }));
    expect(await reached('/api/wizard')).toBe(true);
    expect(await reached('/%61pi/wizard')).toBe(true);
    expect(await reached('/%61%70%69/wizard')).toBe(true);
    expect(await reached('/api/%77izard')).toBe(true);
    const before = upstreamHits;
    expect(await reached('/%61pps/sonarr/')).toBe(true);
    expect(upstreamHits).toBe(before + 1);
  });

  it('state-changing calls with an encoded path are refused (403) and never change anything', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/%61pi/settings/recheck',
      remoteAddress: UNTRUSTED,
      payload: { hours: 24 },
    });
    expect(res.statusCode).toBe(403);
    const recheck = await app.inject({ method: 'GET', url: '/api/settings/recheck' });
    expect(recheck.json()).toEqual({ hours: 6 });
  });

  it('the JSON-only CSRF check also holds for encoded paths from a trusted address', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/%61pi/settings/recheck',
      headers: { 'content-type': 'text/plain' },
      payload: '{"hours":12}',
    });
    expect(res.statusCode).toBe(415);
  });

  it('health and the web app stay open to everyone', async () => {
    const health = await app.inject({
      method: 'GET',
      url: '/api/health',
      remoteAddress: UNTRUSTED,
    });
    expect(health.statusCode).toBe(200);
    const page = await app.inject({ method: 'GET', url: '/settings', remoteAddress: UNTRUSTED });
    expect(page.statusCode).toBe(200);
    // Unknown API paths stay a refusal for other containers, as before.
    const nope = await app.inject({ method: 'GET', url: '/api/nope', remoteAddress: UNTRUSTED });
    expect(nope.statusCode).toBe(403);
  });
});
