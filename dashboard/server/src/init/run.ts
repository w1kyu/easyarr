import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { getService, containerName, type ServiceId } from '@easyarr/shared';
import type { Logger } from 'pino';
import { parse as parseYaml } from 'yaml';
import { AUTO_NAME, BACKUP_EXTENSION } from '../backup/format.js';
import type { InitConfig } from '../config.js';
import {
  chownIfRoot,
  readFileIfExists,
  removeStaleTemps,
  writeFileAtomic,
  writeFilesAtomic,
} from '../fs-util.js';
import { registerSecrets } from '../logger.js';
import { NewerFileError, secretsStore, stateStore, type Secrets } from '../state/index.js';
import { IniFile } from './ini.js';
import { loadOwnFiles } from './own-files.js';
import { seedBazarrConfig } from './bazarr-config.js';
import { parseServarrConfig, serializeServarrConfig } from './servarr-config.js';
import { unpackerrConfig } from './unpackerr-config.js';
import { CUSTOM_OVPN_NAME, VpnFiles } from '../vpn/files.js';
import { stripOvpnScripts } from '../vpn/ovpn.js';

/** The shared media tree (SPEC §6). Parents are listed before children. */
export const DATA_TREE = [
  'downloads',
  'downloads/torrents',
  'downloads/torrents/movies',
  'downloads/torrents/tv',
  'downloads/torrents/music',
  'downloads/usenet',
  'downloads/usenet/incomplete',
  'downloads/usenet/complete',
  'downloads/usenet/complete/movies',
  'downloads/usenet/complete/tv',
  'downloads/usenet/complete/music',
  'media',
  'media/movies',
  'media/tv',
  'media/music',
  'backups',
] as const;

const SERVARR: readonly ServiceId[] = ['sonarr', 'radarr', 'lidarr', 'prowlarr'];

export interface InitReport {
  /** Human-readable list of what changed. Empty on a second run (idempotency). */
  changes: string[];
}

/** Routes of Gluetun's control server the dashboard uses (everything else stays locked). */
export const GLUETUN_ROUTES = [
  'GET /v1/version',
  'GET /v1/vpn/status',
  'GET /v1/publicip/ip',
  'GET /v1/portforward',
] as const;

export function gluetunAuthConfig(apiKey: string): string {
  return [
    '# Written by EasyArr init — changes are overwritten.',
    '[[roles]]',
    'name = "easyarr-dashboard"',
    'auth = "apikey"',
    `apikey = "${apiKey}"`,
    `routes = [${GLUETUN_ROUTES.map((r) => `"${r}"`).join(', ')}]`,
    '',
  ].join('\n');
}

export function generateApiKey(): string {
  return randomBytes(16).toString('hex');
}

/**
 * One-shot init (SPEC §7.4): folders, API keys, minimal service configs.
 * Idempotent. Never overwrites a value the user may have changed, except the keys EasyArr
 * owns and documents (ports, url bases, Docker-network access) — those are needed for the
 * stack to work and are re-applied if they drift.
 */
export async function runInit(cfg: InitConfig, log: Logger): Promise<InitReport> {
  const changes: string[] = [];
  const own = (p: string) => chownIfRoot(p, cfg.uid, cfg.gid);

  // 1. Shared media tree.
  await ensureDir(cfg.dataRoot, 0o2775, own, changes, cfg.dataRoot);
  for (const rel of DATA_TREE) {
    const dir = path.join(cfg.dataRoot, rel);
    await ensureDir(dir, 0o2775, own, changes, cfg.dataRoot);
    // Jellyfin doesn't watch a library folder that was empty at its last scan, so the first film
    // would only show up with the next scan, up to 12 hours later (D-127). Best effort.
    if (rel.startsWith('media/') && (await fs.readdir(dir)).length === 0) {
      const marker = path.join(dir, '.easyarr');
      const note = 'Keeps this folder from being empty: Jellyfin does not watch empty folders.\n';
      await writeService(marker, note, own).catch(() => undefined);
    }
  }

  // Jellyfin's backups folder is shared with the dashboard (D-070). Docker creates a missing
  // bind-mount source as root, which would lock Jellyfin out of its own data folder: make both
  // folders exist and belong to the app user before Jellyfin starts.
  await ensureDir(
    path.join(cfg.appDataDir, 'jellyfin', 'data'),
    0o755,
    own,
    changes,
    cfg.appDataDir,
  );
  // Jellyfin's data path is <--datadir>/data, so its backups live in jellyfin/data/data/backups.
  await ensureDir(
    path.join(cfg.appDataDir, 'jellyfin', 'data', 'data'),
    0o755,
    own,
    changes,
    cfg.appDataDir,
  );
  await ensureDir(
    path.join(cfg.appDataDir, 'jellyfin', 'data', 'data', 'backups'),
    0o750,
    own,
    changes,
    cfg.appDataDir,
  );

  // 2. EasyArr state + secrets.
  const stateDir = path.join(cfg.appDataDir, 'easyarr');
  await ensureDir(stateDir, 0o700, own, changes, cfg.appDataDir);
  const authFile = path.join(cfg.appDataDir, 'vpn', 'auth', 'config.toml');
  let secrets: Secrets;
  try {
    secrets = await loadOwnFiles({
      stateDir,
      backupsDir: path.join(cfg.dataRoot, 'backups'),
      gluetunKey: /^apikey = "([a-f0-9]{32})"$/m.exec(
        (await readFileIfExists(authFile)) ?? '',
      )?.[1],
      changes,
    });
  } catch (err) {
    if (!(err instanceof NewerFileError)) throw err;
    // The dashboard only starts after init succeeds, and only it can tell the user to update (D-121).
    log.error(`init changed no settings: ${err.message}`);
    return { changes };
  }
  const apiKeys = { ...secrets.apiKeys };
  await removeLeftovers(cfg, changes);

  // 3. Servarr apps: config.xml with our owned keys + an API key we know.
  for (const id of SERVARR) {
    const svc = getService(id);
    const file = path.join(cfg.appDataDir, id, 'config.xml');
    const raw = await readConfig(file, parseServarrConfig, changes, cfg.appDataDir);
    const xml = raw === undefined ? new Map<string, string>() : parseServarrConfig(raw);
    const before = raw === undefined ? undefined : serializeServarrConfig(xml);

    // API key: the config file wins (the user may have regenerated it), else ours, else new.
    const existing = xml.get('ApiKey');
    const apiKey =
      existing && /^[a-f0-9]{32}$/i.test(existing) ? existing : (apiKeys[id] ?? generateApiKey());
    xml.set('ApiKey', apiKey);
    apiKeys[id] = apiKey;
    // Owned keys (D-031).
    xml.set('Port', String(svc.port));
    xml.set('UrlBase', svc.urlBase ?? '');
    xml.set('BindAddress', '*');
    // No anonymous usage statistics to the Servarr developers (on by default upstream, D-081).
    // Only while the key is absent: once the user switches it in the app, their choice stays.
    if (!xml.has('AnalyticsEnabled')) xml.set('AnalyticsEnabled', 'False');
    // Defaults only on first creation.
    if (raw === undefined) {
      xml.set('AuthenticationMethod', 'External');
      xml.set('AuthenticationRequired', 'DisabledForLocalAddresses');
      xml.set('UpdateMechanism', 'Docker');
      xml.set('LogLevel', 'info');
    }
    const after = serializeServarrConfig(xml);
    if (after !== before) {
      await writeService(file, after, own);
      changes.push(`${raw === undefined ? 'created' : 'updated'} ${id}/config.xml`);
    }
  }

  // 4. qBittorrent (linuxserver layout: /config/qBittorrent/qBittorrent.conf).
  {
    const file = path.join(cfg.appDataDir, 'qbittorrent', 'qBittorrent', 'qBittorrent.conf');
    const { text, incomplete } = await readIni(file, changes, cfg.appDataDir);
    const ini = new IniFile(text);
    let changed = false;
    const changedKeys: string[] = [];
    // qBittorrent ≥ 5 keeps web-UI settings in [WebUI] (it migrated them out of
    // [Preferences] WebUI\\* once, gated by [Meta] MigrationVersion). Old-style keys are ignored
    // after that migration — or, before it, would overwrite ours — so drop legacy duplicates.
    const own_ = (key: string, value: string) => {
      const legacy = ini.remove('Preferences', `WebUI\\${key}`);
      if (ini.set('WebUI', key, value) || legacy) {
        changed = true;
        changedKeys.push(`WebUI/${key}`);
      }
    };
    // Owned: port + access from the Umbrel Docker network (dashboard proxy, *arr apps).
    own_('Port', '8090');
    own_('AuthSubnetWhitelistEnabled', 'true');
    own_('AuthSubnetWhitelist', `${cfg.networkIp}/16`);
    own_('HostHeaderValidation', 'false');
    // Sonarr/Radarr/Lidarr/Cleanuparr reach qBittorrent on localhost (shared VPN namespace) without
    // a password; the inbound allowlist (D-046) keeps everyone else out.
    own_('LocalHostAuth', 'false');
    // With reverse-proxy support on, X-Forwarded-For would replace the dashboard's address in the
    // subnet-whitelist check (research: downloaders.md §1.4).
    own_('ReverseProxySupportEnabled', 'false');
    // Defaults, only on first creation: qBittorrent rewrites and migrates its file on start, so
    // re-adding defaults it dropped would flip-flop on every start (idempotency).
    if (incomplete) {
      ini.setDefault('BitTorrent', 'Session\\DefaultSavePath', '/data/downloads/torrents');
      ini.setDefault('BitTorrent', 'Session\\TempPathEnabled', 'false');
      changed = true;
    }
    if (changed) {
      await ensureDir(path.dirname(file), 0o755, own, [], cfg.appDataDir);
      await writeService(file, ini.toString(), own);
      changes.push(
        incomplete
          ? 'created qbittorrent/qBittorrent/qBittorrent.conf'
          : `updated qbittorrent/qBittorrent/qBittorrent.conf (${changedKeys.join(', ')})`,
      );
    }
  }

  // 5. SABnzbd (/config/sabnzbd.ini, configobj format `key = value`).
  {
    const file = path.join(cfg.appDataDir, 'sabnzbd', 'sabnzbd.ini');
    const { text, incomplete } = await readIni(file, changes, cfg.appDataDir);
    const ini = new IniFile(text);
    let changed = false;
    const sep = ' = ';
    const apiKey = ini.get('misc', 'api_key') || apiKeys['sabnzbd'] || generateApiKey();
    const nzbKey = ini.get('misc', 'nzb_key') || apiKeys['sabnzbd-nzb'] || generateApiKey();
    apiKeys['sabnzbd'] = apiKey;
    apiKeys['sabnzbd-nzb'] = nzbKey;
    changed = ini.set('misc', 'api_key', apiKey, sep) || changed;
    changed = ini.set('misc', 'nzb_key', nzbKey, sep) || changed;
    // Owned: port + accept requests addressed to the vpn container name (D-031).
    changed = ini.set('misc', 'port', '8080', sep) || changed;
    // Owned: the dashboard proxies the UI under /apps/sabnzbd without stripping it (D-045). Seeded
    // here: changing url_base through SABnzbd's API makes it restart itself.
    changed = ini.set('misc', 'url_base', '/apps/sabnzbd', sep) || changed;
    // SABnzbd writes lists configobj-style ("a, b" or "a," for one item): only touch it when a
    // host is actually missing, never just to reformat (idempotency).
    const whitelist = (ini.get('misc', 'host_whitelist') ?? '')
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean);
    const missing = [containerName('vpn')].filter((h) => !whitelist.includes(h));
    if (missing.length) {
      changed =
        ini.set('misc', 'host_whitelist', [...whitelist, ...missing].join(', '), sep) || changed;
    }
    // Defaults, only on first creation.
    if (incomplete) {
      ini.setDefault('misc', 'download_dir', '/data/downloads/usenet/incomplete', sep);
      ini.setDefault('misc', 'complete_dir', '/data/downloads/usenet/complete', sep);
      changed = true;
    }
    if (changed) {
      await writeService(file, ini.toString(), own);
      changes.push(`${incomplete ? 'created' : 'updated'} sabnzbd/sabnzbd.ini`);
    }
  }

  // 5b. Bazarr (/config/config/config.yaml). Bazarr rewrites the whole file with every default on
  //     start, so only parsed values of owned keys are compared (never the text).
  {
    const file = path.join(cfg.appDataDir, 'bazarr', 'config', 'config.yaml');
    const raw = await readConfig(file, parseYaml, changes, cfg.appDataDir);
    const result = seedBazarrConfig(raw, {
      apiKey: apiKeys['bazarr'],
      sonarrKey: apiKeys['sonarr'] as string,
      radarrKey: apiKeys['radarr'] as string,
    });
    apiKeys['bazarr'] = result.apiKey;
    if (result.content !== null) {
      await ensureDir(path.join(cfg.appDataDir, 'bazarr'), 0o755, own, [], cfg.appDataDir);
      await ensureDir(path.dirname(file), 0o755, own, [], cfg.appDataDir);
      await writeService(file, result.content, own);
      changes.push(`${raw === undefined ? 'created' : 'updated'} bazarr/config/config.yaml`);
    }
  }

  // 5c. Unpackerr (/config/unpackerr.conf): EasyArr's file entirely. Read once at start; its web UI
  //     is off, because with it on Unpackerr rewrites the file to store a generated password.
  {
    const file = path.join(cfg.appDataDir, 'unpackerr', 'unpackerr.conf');
    const desired = unpackerrConfig({
      sonarr: apiKeys['sonarr'] as string,
      radarr: apiKeys['radarr'] as string,
      lidarr: apiKeys['lidarr'] as string,
    });
    const raw = await readFileIfExists(file);
    if (raw !== desired) {
      await ensureDir(path.join(cfg.appDataDir, 'unpackerr'), 0o755, own, [], cfg.appDataDir);
      await writeService(file, desired, own);
      changes.push(`${raw === undefined ? 'created' : 'updated'} unpackerr/unpackerr.conf`);
    }
  }

  // 5d. Recyclarr: the dashboard writes recyclarr.yml and asks for syncs through .easyarr/ (D-048).
  await ensureDir(path.join(cfg.appDataDir, 'recyclarr'), 0o755, own, changes, cfg.appDataDir);
  await ensureDir(
    path.join(cfg.appDataDir, 'recyclarr', '.easyarr'),
    0o755,
    own,
    changes,
    cfg.appDataDir,
  );

  // 6. VPN folder (D-041): EasyArr's files for the wrapper (vpn.env, status, custom configs) and the
  //    API key the dashboard uses for Gluetun's control server. Gluetun reads the auth file when it
  //    starts; without it every control-server route stays locked.
  {
    const vpnDir = path.join(cfg.appDataDir, 'vpn');
    await ensureDir(path.join(vpnDir, 'easyarr'), 0o700, own, changes, cfg.appDataDir);
    await ensureDir(path.join(vpnDir, 'easyarr', 'custom'), 0o700, own, changes, cfg.appDataDir);
    await ensureDir(path.join(vpnDir, 'auth'), 0o700, own, changes, cfg.appDataDir);
    const key =
      apiKeys['gluetun'] && /^[a-f0-9]{32}$/.test(apiKeys['gluetun'])
        ? apiKeys['gluetun']
        : generateApiKey();
    apiKeys['gluetun'] = key;
    const desired = gluetunAuthConfig(key);
    if ((await readFileIfExists(authFile)) !== desired) {
      await writeFileAtomic(authFile, desired, 0o600);
      await own(authFile);
      changes.push('wrote vpn/auth/config.toml');
    }
    // A custom .ovpn saved before D-103 may still hold lines that run programs as root in the VPN
    // container. Clean it once and ask the wrapper to restart Gluetun with it (the vpn container
    // doesn't wait for init, so it may already run the old file).
    const ovpnFile = path.join(vpnDir, 'easyarr', CUSTOM_OVPN_NAME);
    const ovpn = await readFileIfExists(ovpnFile);
    if (ovpn !== undefined) {
      const cleaned = stripOvpnScripts(ovpn);
      if (cleaned.removed.length) {
        await writeFileAtomic(ovpnFile, cleaned.text, 0o600);
        await own(ovpnFile);
        await writeFileAtomic(path.join(vpnDir, 'easyarr', 'reload'), `${Date.now()}\n`, 0o600);
        await own(path.join(vpnDir, 'easyarr', 'reload'));
        changes.push(`removed ${cleaned.removed.join(', ')} from the custom OpenVPN file`);
      }
    }
    // A leak found by a version that only warned about it, or a lost file (D-156). The download apps
    // wait for init, so they don't get out before.
    const { lastTest } = (await stateStore(stateDir).load()).value.vpn ?? {};
    const blocked = new VpnFiles(vpnDir).block();
    if (lastTest?.homeIpHidden === false && (await readFileIfExists(blocked.file)) === undefined) {
      await writeFilesAtomic([blocked]);
      await own(blocked.file);
      changes.push('stopped downloads: the last VPN test saw the home address');
    }
  }

  // 7. Persist keys (only if something changed).
  const keysChanged = JSON.stringify(apiKeys) !== JSON.stringify(secrets.apiKeys);
  if (keysChanged) {
    await secretsStore(stateDir).save({ ...secrets, apiKeys });
    changes.push('updated easyarr/secrets.json');
  }
  await own(path.join(stateDir, 'state.json'));
  await own(path.join(stateDir, 'secrets.json'));
  registerSecrets(Object.values(apiKeys));

  if (changes.length) log.info({ changes }, 'init made changes');
  else log.info('init: everything already in place');
  return { changes };
}

/** Every file EasyArr writes below the app data folder, as `<folder>/<file>`. */
const WRITTEN_FILES = [
  'easyarr/state.json',
  'easyarr/secrets.json',
  `easyarr/restore/upload${BACKUP_EXTENSION}`,
  'vpn/auth/config.toml',
  'vpn/easyarr/vpn.env',
  'vpn/easyarr/reload',
  'vpn/easyarr/allowed-clients',
  'vpn/easyarr/blocked',
  `vpn/easyarr/${CUSTOM_OVPN_NAME}`,
  'recyclarr/recyclarr.yml',
  'recyclarr/.easyarr/sync-pending',
  'recyclarr/.easyarr/sync-request',
  ...SERVARR.map((id) => `${id}/config.xml`),
  'qbittorrent/qBittorrent/qBittorrent.conf',
  'sabnzbd/sabnzbd.ini',
  'bazarr/config/config.yaml',
  'unpackerr/unpackerr.conf',
];

/**
 * A power loss during a write leaves EasyArr's temp file behind, often with keys and passwords in it
 * (D-132). Only here: the dashboard, which writes most of them, waits for init.
 */
async function removeLeftovers(cfg: InitConfig, changes: string[]): Promise<void> {
  const removed: string[] = [];
  for (const rel of WRITTEN_FILES)
    removed.push(...(await removeStaleTemps(path.join(cfg.appDataDir, rel))));
  const inDir = async (dir: string, own: (name: string) => boolean) => {
    for (const name of (await fs.readdir(dir).catch(() => [])).filter(own))
      await fs.rm(path.join(dir, name)).then(
        () => removed.push(name),
        () => undefined,
      );
  };
  // Automatic backups have the time in their name; a Jellyfin restore gets its archive this way.
  await inDir(path.join(cfg.dataRoot, 'backups'), (n) => {
    const m = /^\.(.+)\.\d+\.[0-9a-f]{8}\.tmp$/.exec(n);
    return m !== null && AUTO_NAME.test(m[1] as string);
  });
  await inDir(path.join(cfg.appDataDir, 'jellyfin', 'data', 'data', 'backups'), (n) =>
    /^easyarr-restore-\d+\.zip$/.test(n),
  );
  if (removed.length) changes.push(`removed ${removed.length} unfinished file(s)`);
}

/**
 * A service's config file; undefined when it has to be written new. The apps don't flush these files,
 * so a power loss can leave one empty, full of zeros or cut off. The app can't start with it (Sonarr:
 * "delete the config file"), and an error here would stop all of EasyArr. The damaged file is kept.
 */
async function readConfig(
  file: string,
  parse: (raw: string) => unknown,
  changes: string[],
  relativeTo: string,
): Promise<string | undefined> {
  const raw = await readFileIfExists(file);
  if (raw === undefined) return undefined;
  try {
    if (!raw.trim() || raw.includes('\0')) throw new Error('empty');
    parse(raw);
    return raw;
  } catch {
    // A second name, not a rename: if the disk is full, the new file can't be written now, and the
    // next start must still find the damaged one to repair it (D-132).
    await fs.rm(`${file}.broken`, { force: true });
    await fs.link(file, `${file}.broken`);
    const rel = path.relative(relativeTo, file);
    changes.push(`${rel} was damaged: kept as ${path.basename(file)}.broken`);
    return undefined;
  }
}

/** Both apps end the file with a newline: without one, it was cut off. */
function checkIni(raw: string): void {
  if (!raw.trim() || raw.includes('\0') || !raw.endsWith('\n')) throw new Error('cut off');
}

/**
 * qBittorrent.conf or sabnzbd.ini. A damaged one is repaired: from the copy SABnzbd makes before each
 * save, else from its complete lines. `incomplete`: the file has to be written, with the defaults.
 */
async function readIni(
  file: string,
  changes: string[],
  relativeTo: string,
): Promise<{ text: string; incomplete: boolean }> {
  const found = await readFileIfExists(file);
  const raw = await readConfig(file, checkIni, changes, relativeTo);
  if (raw !== undefined) return { text: raw, incomplete: false };
  if (found === undefined) return { text: '', incomplete: true };
  const copy = await readFileIfExists(`${file}.bak`);
  try {
    if (copy !== undefined) {
      checkIni(copy);
      changes.push(`repaired ${path.relative(relativeTo, file)} from ${path.basename(file)}.bak`);
      return { text: copy, incomplete: true };
    }
  } catch {
    // The copy is damaged too.
  }
  const intact = found.split('\0')[0] ?? '';
  return { text: intact.slice(0, intact.lastIndexOf('\n') + 1), incomplete: true };
}

async function ensureDir(
  dir: string,
  mode: number,
  own: (p: string) => Promise<void>,
  changes: string[],
  relativeTo: string,
): Promise<void> {
  let created = false;
  try {
    const st = await fs.stat(dir);
    if (!st.isDirectory()) throw new Error(`${dir} exists but is not a directory`);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    await fs.mkdir(dir, { recursive: true });
    created = true;
  }
  // Only fix mode/owner of folders EasyArr manages — never recurse into user files.
  const st = await fs.stat(dir);
  if ((st.mode & 0o7777) !== mode) await fs.chmod(dir, mode);
  await own(dir);
  if (created) changes.push(`created ${path.relative(relativeTo, dir) || '.'}/`);
}

async function writeService(
  file: string,
  content: string,
  own: (p: string) => Promise<void>,
): Promise<void> {
  await writeFileAtomic(file, content, 0o644);
  await own(file);
}
