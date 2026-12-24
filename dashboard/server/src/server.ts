import type { ServeConfig } from './config.js';
import { buildApp, createServices } from './app.js';
import pino from 'pino';
import { createLogger, LogBuffer } from './logger.js';
import { NewerFileError, secretsStore, stateStore } from './state/index.js';
import { ClientAllowlist } from './vpn/allowlist.js';
import { collectSystemInfo } from './system/check.js';
import { startupWiring } from './wiring/startup.js';

export async function startServer(config: ServeConfig): Promise<void> {
  // Lines go to stdout (docker logs) and to a small buffer for the log viewer and diagnostics.
  const logBuffer = new LogBuffer();
  const log = createLogger(
    config.logLevel,
    pino.multistream([
      { level: config.logLevel as pino.Level, stream: process.stdout },
      { level: config.logLevel as pino.Level, stream: logBuffer },
    ]),
  );
  // Load state early so a broken file is reported at startup. Loading also hands every stored
  // secret, username and host to the redactor (support/known.ts).
  let newerFiles = false;
  try {
    await stateStore(config.stateDir).load();
    await secretsStore(config.stateDir).load();
  } catch (err) {
    if (!(err instanceof NewerFileError)) throw err;
    log.error(err.message);
    newerFiles = true;
  }

  const services = createServices(config, log);
  const app = await buildApp({ config, logger: log, services, logBuffer, newerFiles });
  if (!newerFiles) {
    services.vpn
      .repairEnv()
      .catch((err: unknown) => log.error({ err }, 'could not write vpn.env again'));
    // Keep qBittorrent's port equal to the VPN's forwarded port (SPEC §5.4).
    services.portSync.start();
    services.pfRetry?.start();
    // Search sites paused after an outage come back within minutes, not hours.
    services.indexers?.start();
    // Monitored movies/episodes that never started downloading get searched again (D-067).
    services.recheck?.start();
    // Why didn't it download? Finds out and offers a way out on the home screen (D-068).
    services.stuck?.start();
    // Daily automatic backup (SPEC §11).
    services.backup?.start();
  }
  // Only this dashboard and the request page may connect to the VPN-side services (D-046).
  const allowlist = new ClientAllowlist({ vpnDir: config.vpnDir, log });
  allowlist.start();
  // Run the wiring again in the background once the services are up (SPEC §10).
  const startup =
    services.wiring && !newerFiles
      ? startupWiring({
          engine: services.wiring,
          stateDir: config.stateDir,
          lock: services.lock,
          collectSystemInfo: () => collectSystemInfo({ dataDir: config.dataDir }),
          log,
        })
      : undefined;
  startup?.start();
  let closing = false;
  const close = async (signal: string) => {
    if (closing) return;
    closing = true;
    log.info({ signal }, 'shutting down');
    services.portSync.stop();
    services.pfRetry?.stop();
    services.indexers?.stop();
    services.recheck?.stop();
    services.stuck?.stop();
    services.backup?.stop();
    allowlist.stop();
    startup?.stop();
    // A phone that vanished in the middle of a request or with an app open never ends its connection.
    // A running setup, backup or restore gets the time that Docker leaves (10 s).
    const exitWhenIdle = () => {
      if (!services.wiring?.gate.current) process.exit(0);
    };
    setInterval(exitWhenIdle, 3_000);
    await app.close();
    exitWhenIdle();
  };
  process.on('SIGTERM', () => void close('SIGTERM'));
  process.on('SIGINT', () => void close('SIGINT'));

  await app.listen({ host: config.host, port: config.port });
  log.info({ port: config.port, version: config.version }, 'dashboard listening');
}
