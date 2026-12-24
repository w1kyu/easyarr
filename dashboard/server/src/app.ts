import { existsSync } from 'node:fs';
import path from 'node:path';
import helmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import { APP_NAME, parseWizardAnswers, RECHECK_DEFAULT_HOURS, serviceUrl } from '@easyarr/shared';
import Fastify, { LogController, type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { Logger } from 'pino';
import type { SystemInfo } from '@easyarr/shared';
import { accountRoutes } from './auth/change-password.js';
import type { ServeConfig } from './config.js';
import { secretsStore, stateStore } from './state/index.js';
import { statusRoutes } from './status/routes.js';
import { MissingRecheck } from './status/recheck.js';
import { claimRequestRetry, storedDismissals, StuckFinder } from './status/stuck.js';
import { IndexerHealer } from './status/indexer-health.js';
import {
  fetchStoreVersion,
  officialJellyfinInstalled,
  StatusService,
  usedServices,
} from './status/service.js';
import { Mutex } from './state/mutex.js';
import { collectSystemInfo, diskSpace, diskTrouble } from './system/check.js';
import { VPN_LOG_MAX_BYTES, VpnFiles } from './vpn/files.js';
import { GluetunClient } from './vpn/gluetun.js';
import { proxyRoutes } from './proxy/routes.js';
import { PortForwardRetry } from './vpn/pf-retry.js';
import { PortSync, QbittorrentClient } from './vpn/port-sync.js';
import { vpnRoutes } from './vpn/routes.js';
import { VpnService } from './vpn/service.js';
import { createWiring } from './wiring/index.js';
import { RecyclarrFiles } from './wiring/services/recyclarr.js';
import type { WiringEngine } from './wiring/engine.js';
import { wiringRoutes } from './wiring/routes.js';
import { wizardRoutes } from './wizard/routes.js';
import { backupRoutes, UPLOAD_HEADER, UPLOAD_PATH } from './backup/routes.js';
import { BackupService } from './backup/service.js';
import { realNativeOps } from './backup/native-ops.js';
import { usenetRoutes } from './usenet/routes.js';
import { DiagnosticsService } from './support/diagnostics.js';
import { supportRoutes } from './support/routes.js';
import type { LogBuffer } from './logger.js';
import { UsenetService } from './usenet/service.js';

export type AppConfig = Pick<
  ServeConfig,
  'version' | 'webDir' | 'licensesDir' | 'stateDir' | 'dataDir'
> &
  Partial<
    Pick<
      ServeConfig,
      | 'vpnDir'
      | 'gluetunUrl'
      | 'qbittorrentUrl'
      | 'homeIpUrls'
      | 'trustedClients'
      | 'serviceUrls'
      | 'publicUrl'
      | 'appVersion'
      | 'recyclarrDir'
      | 'backupsDir'
      | 'jellyfinBackupsDir'
    >
  >;

export interface Services {
  lock: Mutex;
  vpn: VpnService;
  portSync: PortSync;
  pfRetry?: PortForwardRetry;
  /** Un-pauses search sites after an outage (server.ts starts its timer). */
  indexers?: IndexerHealer;
  /** Searches again for missing movies/episodes (server.ts starts its timer, D-067). */
  recheck?: MissingRecheck;
  /** Finds out why requests don't arrive and offers a way out (D-068). */
  stuck?: StuckFinder;
  /** Built from the config when left out (tests that only exercise other routes). */
  wiring?: WiringEngine;
  /** Backup & restore + the daily automatic backup (server.ts starts its timer). */
  backup?: BackupService;
}

const recyclarrDir = (config: AppConfig) =>
  config.recyclarrDir ?? path.join(config.stateDir, 'recyclarr');

function wiringFor(
  config: AppConfig,
  lock: Mutex,
  collect: () => Promise<SystemInfo>,
  logger?: Logger,
): WiringEngine {
  return createWiring({
    stateDir: config.stateDir,
    recyclarrDir: recyclarrDir(config),
    lock,
    serviceUrls: config.serviceUrls ?? {},
    ...(config.publicUrl ? { publicUrl: config.publicUrl } : {}),
    collectSystemInfo: collect,
    ...(logger ? { log: logger } : {}),
  });
}

/** Long-lived services, built once per process (server.ts starts the port-sync timer). */
export function createServices(
  config: AppConfig,
  logger?: Logger,
  lock = new Mutex(),
  collect: () => Promise<SystemInfo> = () => collectSystemInfo({ dataDir: config.dataDir }),
): Services {
  const gluetun = new GluetunClient({
    baseUrl: config.gluetunUrl ?? 'http://127.0.0.1:8000',
    apiKey: async () => (await secretsStore(config.stateDir).load()).value.apiKeys['gluetun'],
  });
  const vpnFiles = new VpnFiles(config.vpnDir ?? path.join(config.stateDir, 'vpn'));
  const vpn = new VpnService({
    stateDir: config.stateDir,
    files: vpnFiles,
    gluetun,
    lock,
    homeIpUrls: config.homeIpUrls ?? [],
    ...(logger ? { log: logger } : {}),
  });
  const portSync = new PortSync(
    () => vpn.desiredListenPort(),
    new QbittorrentClient(config.qbittorrentUrl ?? 'http://127.0.0.1:8090'),
    logger,
  );
  const pfRetry = new PortForwardRetry({
    status: () => vpn.status(),
    reload: () => vpnFiles.requestReload(),
    ...(logger ? { log: logger } : {}),
  });
  const canReach = async () => {
    const { connection, blocked } = await vpn.status();
    if (connection === 'connected') return !blocked;
    if (connection !== 'not_configured') return false;
    // Without a VPN (the user skipped it) the apps go out directly.
    const state = (await stateStore(config.stateDir).load()).value;
    return parseWizardAnswers(state.wizard.answers).vpn?.mode === 'skipped';
  };
  const indexers = new IndexerHealer({
    url: (id) => config.serviceUrls?.[id] ?? serviceUrl(id),
    keys: async () => (await secretsStore(config.stateDir).load()).value.apiKeys,
    canReach,
    used: async () => usedServices((await stateStore(config.stateDir).load()).value),
    ...(logger ? { log: logger } : {}),
  });
  const recheck = new MissingRecheck({
    url: (id) => config.serviceUrls?.[id] ?? serviceUrl(id),
    keys: async () => (await secretsStore(config.stateDir).load()).value.apiKeys,
    hours: async () =>
      (await stateStore(config.stateDir).load()).value.searches?.recheckHours ??
      RECHECK_DEFAULT_HOURS,
    canReach,
    sitesUsable: () => {
      const h = indexers.last();
      return !h || h.total === 0 || h.blocked < h.total;
    },
    used: async () => usedServices((await stateStore(config.stateDir).load()).value),
    ...(logger ? { log: logger } : {}),
  });
  const stuck = new StuckFinder({
    url: (id) => config.serviceUrls?.[id] ?? serviceUrl(id),
    keys: async () => (await secretsStore(config.stateDir).load()).value.apiKeys,
    canReach,
    sitesUsable: () => {
      const h = indexers.last();
      return !h || h.total === 0 || h.blocked < h.total;
    },
    used: async () => usedServices((await stateStore(config.stateDir).load()).value),
    autoAccept: async () =>
      (await stateStore(config.stateDir).load()).value.searches?.autoAccept ?? false,
    // Not while a restore, backup or wiring run restarts the apps: the retry would be wasted.
    claimRetry: async (key) =>
      wiring.gate.current === null && (await claimRequestRetry(config.stateDir, lock, key)),
    dismissals: storedDismissals(config.stateDir, lock),
    ...(logger ? { log: logger } : {}),
  });
  const wiring = wiringFor(config, lock, collect, logger);
  const url = (id: Parameters<typeof serviceUrl>[0]) => config.serviceUrls?.[id] ?? serviceUrl(id);
  const backup = new BackupService({
    stateDir: config.stateDir,
    backupsDir: config.backupsDir ?? path.join(config.stateDir, 'backups'),
    version: config.version,
    lock,
    native: realNativeOps({
      url,
      jellyfinBackupsDir:
        config.jellyfinBackupsDir ?? path.join(config.stateDir, 'jellyfin-backups'),
    }),
    vpn,
    wiring,
    recyclarr: new RecyclarrFiles(recyclarrDir(config)),
    collectSystemInfo: collect,
    ...(logger ? { log: logger } : {}),
  });
  return { lock, vpn, portSync, pfRetry, indexers, recheck, stuck, wiring, backup };
}

export interface BuildAppOptions {
  config: AppConfig;
  logger?: Logger;
  /** Override hardware detection (tests, e2e). */
  collectSystemInfo?: () => Promise<SystemInfo>;
  services?: Services;
  /** EasyArr's own recent log lines (log viewer + diagnostics). */
  logBuffer?: LogBuffer;
  /** A newer EasyArr wrote state.json or secrets.json: refuse the API, so nothing is overwritten. */
  newerFiles?: boolean;
}

/** "::ffff:10.21.0.1" → "10.21.0.1" */
const normalizeIp = (ip: string | undefined) => (ip ?? '').replace(/^::ffff:/i, '');

type GuardedArea = 'api' | 'apps';

const areaOf = (pathname: string): GuardedArea | null => {
  if (pathname.startsWith('/apps/')) return 'apps';
  if (pathname.startsWith('/api/') && pathname !== '/api/health') return 'api';
  return null;
};

/**
 * Which guarded area a request belongs to: the API (except health) or the proxied service UIs.
 * The route the router matched decides (its pattern, e.g. "/api/backup/files/:name"): the router
 * decodes the path before it matches, so "/%61pi/wizard" reaches the "/api/wizard" handler
 * although the raw URL doesn't start with "/api/" (D-097). The raw path only adds to that: it
 * keeps unknown /api and /apps paths (404, or the static files' catch-all route) a refusal for
 * other containers.
 */
export function guardedArea(route: string | undefined, rawUrl: string): GuardedArea | null {
  return (route === undefined ? null : areaOf(route)) ?? areaOf(rawUrl.split('?')[0] ?? '');
}

export async function buildApp({
  config,
  logger,
  collectSystemInfo: collect,
  services,
  logBuffer,
  newerFiles = false,
}: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    ...(logger ? { loggerInstance: logger as FastifyBaseLogger } : { logger: false }),
    logController: new LogController({ disableRequestLogging: true }),
    trustProxy: true,
    // Fastify's default is no limit: half-sent requests of phones that vanished would pile up for
    // months. An hour is enough for a big backup over a slow connection.
    requestTimeout: 3600_000,
  });
  const systemInfo = collect ?? (() => collectSystemInfo({ dataDir: config.dataDir }));
  const svc = services ?? createServices(config, logger, undefined, systemInfo);
  const trusted = new Set(config.trustedClients ?? ['127.0.0.1', '::1']);

  await app.register(helmet, {
    // Umbrel serves apps over plain HTTP *and* HTTPS on the same host. HSTS would force HTTPS for
    // every app on umbrel.local, and upgrade-insecure-requests would break HTTP access (D-032).
    hsts: false,
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'upgrade-insecure-requests': null,
        // Radix/motion set inline styles.
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:'],
        'frame-ancestors': ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  });

  app.addHook('onRequest', async (request, reply) => {
    const area = guardedArea(request.routeOptions.url, request.url);
    if (area === null) return;
    const isApp = area === 'apps';
    // Only Umbrel's app gateway (behind the Umbrel login) and loopback may use the API and the
    // proxied service UIs. Every Umbrel app shares one Docker network, so without this any other app
    // could read or change EasyArr's settings or reach Sonarr & co. through us. The socket address
    // is used on purpose: X-Forwarded-For can be forged (D-041, D-045).
    const remote = normalizeIp(request.socket.remoteAddress);
    if (!trusted.has(remote)) {
      request.log.warn({ remote }, 'API request from an untrusted address refused');
      return reply.code(403).send({ error: 'forbidden' });
    }
    if (newerFiles && !isApp) return reply.code(409).send({ error: 'newer_version' });
    if (isApp) return; // the services bring their own body formats; CSRF is checked by the proxy
    // State-changing API calls must be JSON. Browsers only send JSON cross-site after a CORS
    // preflight, which we never answer, so other sites can't post to the API behind the user's
    // Umbrel login (simple form posts use text/plain or form encodings) (D-038).
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return;
    const type = String(request.headers['content-type'] ?? '')
      .split(';')[0]
      ?.trim();
    // Backup uploads are raw bytes. The custom header needs a CORS preflight too, so the
    // cross-site protection above still holds (D-072).
    if (
      request.method === 'POST' &&
      request.routeOptions.url === UPLOAD_PATH &&
      type === 'application/octet-stream' &&
      request.headers[UPLOAD_HEADER] === '1'
    ) {
      return;
    }
    // No form can send a DELETE, and a script needs a CORS preflight for it even without a body.
    if (request.method === 'DELETE' && !type) return;
    if (type !== 'application/json') {
      return reply.code(415).send({ error: 'unsupported_media_type' });
    }
  });

  app.get('/api/health', async () => ({
    status: 'ok',
    name: APP_NAME,
    version: config.version,
    ...(newerFiles ? { newerFiles } : {}),
  }));

  const usenet = new UsenetService({
    stateDir: config.stateDir,
    serviceUrls: config.serviceUrls ?? {},
    vpnConnected: async () => {
      const { connection, blocked } = await svc.vpn.status();
      return connection === 'connected' && !blocked;
    },
  });
  await app.register(wizardRoutes, {
    stateDir: config.stateDir,
    collectSystemInfo: systemInfo,
    lock: svc.lock,
    prowlarrIndexers: () => usenet.prowlarrIndexers(),
  });
  await app.register(usenetRoutes, { usenet });
  const engine = svc.wiring ?? wiringFor(config, svc.lock, systemInfo, logger);
  await app.register(accountRoutes, {
    stateDir: config.stateDir,
    lock: svc.lock,
    gate: engine.gate,
    serviceUrls: config.serviceUrls ?? {},
    ...(logger ? { log: logger } : {}),
  });
  await app.register(wiringRoutes, {
    engine,
    stateDir: config.stateDir,
    lock: svc.lock,
    collectSystemInfo: systemInfo,
  });
  await app.register(vpnRoutes, { vpn: svc.vpn, portSync: svc.portSync });
  await app.register(proxyRoutes, { serviceUrls: config.serviceUrls ?? {} });
  if (svc.backup) await app.register(backupRoutes, { backup: svc.backup });

  const vpnFiles = new VpnFiles(config.vpnDir ?? path.join(config.stateDir, 'vpn'));
  // The update check and the second-Jellyfin probe only make sense on a real Umbrel.
  const onUmbrel = Boolean(config.appVersion);
  const status = new StatusService({
    url: (id) => config.serviceUrls?.[id] ?? serviceUrl(id),
    keys: async () => (await secretsStore(config.stateDir).load()).value.apiKeys,
    version: config.version,
    appVersion: config.appVersion ?? null,
    state: async () => (await stateStore(config.stateDir).load()).value,
    secrets: async () => (await secretsStore(config.stateDir).load()).value,
    vpn: () => svc.vpn.status(),
    disk: () => diskSpace(config.dataDir),
    diskTrouble: () =>
      diskTrouble(
        [config.stateDir, ...(config.backupsDir ? [config.backupsDir] : [])],
        config.dataDir,
      ),
    vpnLog: () => vpnFiles.readLogTail(VPN_LOG_MAX_BYTES),
    ...(logBuffer ? { ownLog: () => logBuffer.lines() } : {}),
    indexerHealth: () => svc.indexers?.last() ?? null,
    stuck: () => svc.stuck?.list() ?? [],
    ...(onUmbrel
      ? { latestVersion: () => fetchStoreVersion(), officialJellyfin: officialJellyfinInstalled }
      : {}),
  });
  await app.register(statusRoutes, {
    status,
    stateDir: config.stateDir,
    lock: svc.lock,
    ...(svc.stuck ? { stuck: svc.stuck } : {}),
  });

  await app.register(supportRoutes, {
    diagnostics: new DiagnosticsService({
      version: config.version,
      appVersion: config.appVersion ?? null,
      state: async () => (await stateStore(config.stateDir).load()).value,
      secrets: async () => (await secretsStore(config.stateDir).load()).value,
      systemInfo,
      status: () => status.view(),
      log: (source) => status.log(source),
      searchSites: () => status.searchSites(),
    }),
  });

  // License notices shipped in the image (SPEC §14.1), linked from the About page.
  if (existsSync(config.licensesDir)) {
    await app.register(fastifyStatic, {
      root: config.licensesDir,
      prefix: '/licenses/',
      decorateReply: false,
      index: false,
    });
  }

  const hasWeb = existsSync(path.join(config.webDir, 'index.html'));
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: config.webDir,
      prefix: '/',
      // Vite puts a content hash in every name under assets/, so those never change. Everything
      // else (index.html) keeps the default max-age=0: a reload after an update gets the new build.
      setHeaders: (reply, file) => {
        if (file.startsWith(path.join(config.webDir, 'assets') + path.sep))
          void reply.header('cache-control', 'public, max-age=31536000, immutable');
      },
    });
  }

  app.setNotFoundHandler(async (request, reply) => {
    const pathname = request.url.split('?')[0] ?? '';
    // API routes and missing files (anything with an extension) are real 404s.
    if (
      pathname.startsWith('/api/') ||
      pathname.startsWith('/apps/') ||
      /\.[a-z0-9]+$/i.test(pathname) ||
      request.method !== 'GET' ||
      !hasWeb
    ) {
      return reply.code(404).send({ error: 'not_found' });
    }
    // Single-page app: let the client router handle the path.
    return reply.type('text/html').sendFile('index.html', config.webDir);
  });

  return app;
}
