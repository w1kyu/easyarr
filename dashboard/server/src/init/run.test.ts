import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pino from 'pino';
import { parse, stringify } from 'yaml';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InitConfig } from '../config.js';
import { backupFileName, writeBackup } from '../backup/format.js';
import { secretsStore, stateStore, type Secrets, type State } from '../state/index.js';
import { fullDisk } from '../testing/disk.js';
import { DATA_TREE, runInit } from './run.js';

const log = pino({ level: 'silent' });
let root: string;
let cfg: InitConfig;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'easyarr-init-'));
  cfg = {
    logLevel: 'silent',
    dataRoot: path.join(root, 'data'),
    appDataDir: path.join(root, 'appdata'),
    networkIp: '10.21.0.0',
    uid: 1000,
    gid: 1000,
  };
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(root, { recursive: true, force: true });
});

const read = (rel: string) => fs.readFile(path.join(cfg.appDataDir, rel), 'utf8');
const secrets = async () =>
  JSON.parse(await read('easyarr/secrets.json')) as { apiKeys: Record<string, string> };

async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (d: string) => {
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        out[path.relative(root, p) + '/'] = '';
        await walk(p);
      } else out[path.relative(root, p)] = await fs.readFile(p, 'utf8');
    }
  };
  await walk(dir);
  return out;
}

describe('init', () => {
  it('creates the media tree and service configs on a fresh install', async () => {
    const report = await runInit(cfg, log);
    expect(report.changes.length).toBeGreaterThan(0);
    for (const rel of DATA_TREE) {
      const st = await fs.stat(path.join(cfg.dataRoot, rel));
      expect(st.isDirectory()).toBe(true);
      expect(st.mode & 0o7777).toBe(0o2775);
    }
    // Jellyfin's backups folder, shared with the dashboard (D-070).
    const jfBackups = await fs.stat(path.join(cfg.appDataDir, 'jellyfin/data/data/backups'));
    expect(jfBackups.isDirectory()).toBe(true);
    expect(jfBackups.mode & 0o7777).toBe(0o750);
    const sonarr = await read('sonarr/config.xml');
    const keys = (await secrets()).apiKeys;
    expect(sonarr).toContain('<UrlBase>/apps/sonarr</UrlBase>');
    expect(sonarr).toContain('<Port>8989</Port>');
    expect(sonarr).toContain(`<ApiKey>${keys['sonarr']}</ApiKey>`);
    expect(sonarr).toContain('<AnalyticsEnabled>False</AnalyticsEnabled>');
    expect(keys['sonarr']).toMatch(/^[a-f0-9]{32}$/);
    expect(new Set(Object.values(keys)).size).toBe(Object.values(keys).length);
    const qbt = await read('qbittorrent/qBittorrent/qBittorrent.conf');
    expect(qbt).toMatch(/\[WebUI\][^[]*AuthSubnetWhitelist=10\.21\.0\.0\/16/);
    expect(qbt).toMatch(/\[WebUI\][^[]*\nPort=8090/);
    expect(qbt).not.toContain('WebUI\\Port');
    const sab = await read('sabnzbd/sabnzbd.ini');
    expect(sab).toContain(`api_key = ${keys['sabnzbd']}`);
    expect(sab).toContain('host_whitelist = w1kyu-easyarr_vpn_1');
    const st = await fs.stat(path.join(cfg.appDataDir, 'easyarr/secrets.json'));
    expect(st.mode & 0o777).toBe(0o600);
  });

  it("prepares the VPN folder and locks Gluetun's control server to the dashboard key", async () => {
    await runInit(cfg, log);
    const key = (await secrets()).apiKeys['gluetun'];
    expect(key).toMatch(/^[a-f0-9]{32}$/);
    const toml = await read('vpn/auth/config.toml');
    expect(toml).toContain(`apikey = "${key}"`);
    expect(toml).toContain('auth = "apikey"');
    expect(toml).not.toContain('"none"');
    expect(toml).toContain('"GET /v1/publicip/ip"');
    expect(toml).not.toContain('PUT');
    const mode = async (rel: string) =>
      (await fs.stat(path.join(cfg.appDataDir, rel))).mode & 0o777;
    expect(await mode('vpn/auth/config.toml')).toBe(0o600);
    expect(await mode('vpn/easyarr')).toBe(0o700);
    expect(await mode('vpn/easyarr/custom')).toBe(0o700);
    // A lock file the VPN wrapper wrote earlier is replaced by ours.
    await fs.writeFile(path.join(cfg.appDataDir, 'vpn/auth/config.toml'), 'locked');
    expect((await runInit(cfg, log)).changes).toEqual(['wrote vpn/auth/config.toml']);
  });

  it('removes script lines from a custom .ovpn saved before D-103 and reloads the VPN', async () => {
    await runInit(cfg, log);
    const ovpn = path.join(cfg.appDataDir, 'vpn/easyarr/custom/client.ovpn');
    const reload = path.join(cfg.appDataDir, 'vpn/easyarr/reload');
    await fs.writeFile(ovpn, 'client\nremote 192.0.2.1 1194\n');
    expect((await runInit(cfg, log)).changes).toEqual([]);
    await expect(fs.stat(reload)).rejects.toThrow();

    await fs.writeFile(ovpn, 'client\nscript-security 2\nremote 192.0.2.1 1194\nup /x\n');
    expect((await runInit(cfg, log)).changes).toEqual([
      'removed script-security, up from the custom OpenVPN file',
    ]);
    expect(await read('vpn/easyarr/custom/client.ovpn')).toBe('client\nremote 192.0.2.1 1194\n');
    expect((await fs.stat(ovpn)).mode & 0o777).toBe(0o600);
    expect(await read('vpn/easyarr/reload')).toMatch(/^\d+\n$/);
    expect((await runInit(cfg, log)).changes).toEqual([]);
  });

  it('is idempotent: a second run changes nothing', async () => {
    await runInit(cfg, log);
    const before = await snapshot(root);
    const report = await runInit(cfg, log);
    expect(report.changes).toEqual([]);
    expect(await snapshot(root)).toEqual(before);
  });

  it('adopts existing API keys and keeps user settings, but re-applies owned keys', async () => {
    const userKey = 'abcdefabcdefabcdefabcdefabcdef12';
    await fs.mkdir(path.join(cfg.appDataDir, 'radarr'), { recursive: true });
    await fs.writeFile(
      path.join(cfg.appDataDir, 'radarr/config.xml'),
      `<Config>\n  <Port>1234</Port>\n  <ApiKey>${userKey}</ApiKey>\n  <AuthenticationMethod>Forms</AuthenticationMethod>\n  <InstanceName>Movies</InstanceName>\n  <AnalyticsEnabled>True</AnalyticsEnabled>\n</Config>\n`,
    );
    await fs.mkdir(path.join(cfg.appDataDir, 'sabnzbd'), { recursive: true });
    await fs.writeFile(
      path.join(cfg.appDataDir, 'sabnzbd/sabnzbd.ini'),
      '[misc]\nhost_whitelist = mybox.local\ncomplete_dir = /data/elsewhere\n',
    );
    await runInit(cfg, log);
    const radarr = await read('radarr/config.xml');
    expect(radarr).toContain(`<ApiKey>${userKey}</ApiKey>`);
    expect(radarr).toContain('<Port>7878</Port>'); // owned
    expect(radarr).toContain('<AuthenticationMethod>Forms</AuthenticationMethod>'); // user's choice kept
    expect(radarr).toContain('<InstanceName>Movies</InstanceName>');
    expect(radarr).toContain('<AnalyticsEnabled>True</AnalyticsEnabled>'); // user turned it on
    expect((await secrets()).apiKeys['radarr']).toBe(userKey);
    const sab = await read('sabnzbd/sabnzbd.ini');
    expect(sab).toContain('host_whitelist = mybox.local, w1kyu-easyarr_vpn_1');
    expect(sab).toContain('complete_dir = /data/elsewhere');
  });

  it('stays idempotent after services rewrite their own config files', async () => {
    await runInit(cfg, log);
    // SABnzbd (configobj) writes one-element lists with a trailing comma and may drop keys;
    // qBittorrent drops/migrates keys it no longer uses.
    const sabFile = path.join(cfg.appDataDir, 'sabnzbd/sabnzbd.ini');
    const sab = (await fs.readFile(sabFile, 'utf8'))
      .replace('host_whitelist = w1kyu-easyarr_vpn_1', 'host_whitelist = w1kyu-easyarr_vpn_1,')
      .replace(/^download_dir = .*\n/m, '');
    await fs.writeFile(sabFile, sab);
    const qbtFile = path.join(cfg.appDataDir, 'qbittorrent/qBittorrent/qBittorrent.conf');
    const qbt = (await fs.readFile(qbtFile, 'utf8')).replace(/^Session\\TempPathEnabled=.*\n/m, '');
    expect(qbt).not.toContain('TempPathEnabled');
    await fs.writeFile(qbtFile, qbt);
    const before = await snapshot(root);
    const report = await runInit(cfg, log);
    expect(report.changes).toEqual([]);
    expect(await snapshot(root)).toEqual(before);
  });

  it('moves legacy qBittorrent 4.x web-UI keys to [WebUI] and keeps other settings', async () => {
    const qbtFile = path.join(cfg.appDataDir, 'qbittorrent/qBittorrent/qBittorrent.conf');
    await fs.mkdir(path.dirname(qbtFile), { recursive: true });
    await fs.writeFile(
      qbtFile,
      '[Preferences]\nWebUI\\Port=8080\nWebUI\\Address=*\nConnection\\UPnP=false\n',
    );
    await runInit(cfg, log);
    const qbt = await fs.readFile(qbtFile, 'utf8');
    expect(qbt).not.toContain('WebUI\\Port');
    expect(qbt).toContain('WebUI\\Address=*');
    expect(qbt).toContain('Connection\\UPnP=false');
    expect(qbt).toMatch(/\[WebUI\][^[]*\nPort=8090/);
    expect((await runInit(cfg, log)).changes).toEqual([]);
  });

  it('accepts the file qBittorrent 5 writes back (sorted sections)', async () => {
    await runInit(cfg, log);
    const qbtFile = path.join(cfg.appDataDir, 'qbittorrent/qBittorrent/qBittorrent.conf');
    await fs.writeFile(
      qbtFile,
      [
        '[BitTorrent]',
        'Session\\DefaultSavePath=/data/downloads/torrents',
        '',
        '[Meta]',
        'MigrationVersion=12',
        '',
        '[WebUI]',
        'AuthSubnetWhitelist=10.21.0.0/16',
        'AuthSubnetWhitelistEnabled=true',
        'HostHeaderValidation=false',
        'LocalHostAuth=false',
        'Port=8090',
        'ReverseProxySupportEnabled=false',
        '',
      ].join('\n'),
    );
    expect((await runInit(cfg, log)).changes).toEqual([]);
  });

  it.each([
    ['sonarr/config.xml', 'empty', () => ''],
    ['sonarr/config.xml', 'cut off', (t: string) => t.slice(0, 80)],
    ['qbittorrent/qBittorrent/qBittorrent.conf', 'empty', () => ''],
    ['sabnzbd/sabnzbd.ini', 'full of zeros', (t: string) => '\0'.repeat(t.length)],
    ['bazarr/config/config.yaml', 'empty', () => ''],
    ['bazarr/config/config.yaml', 'cut off', (t: string) => t.slice(0, t.indexOf('base_url') + 4)],
  ])('writes %s again when a power loss left it %s', async (rel, _, damage) => {
    await runInit(cfg, log);
    const fresh = await read(rel);
    const keys = await secrets();
    const damaged = damage(fresh);
    await fs.writeFile(path.join(cfg.appDataDir, rel), damaged);
    await runInit(cfg, log);
    expect(await read(rel)).toBe(fresh);
    expect(await secrets()).toEqual(keys);
    expect(await read(`${rel}.broken`)).toBe(damaged);
    expect((await runInit(cfg, log)).changes).toEqual([]);
  });

  // Both apps end the file with a newline (checked with the pinned images).
  it('repairs a cut-off sabnzbd.ini from the copy SABnzbd keeps', async () => {
    await runInit(cfg, log);
    const rel = 'sabnzbd/sabnzbd.ini';
    const file = path.join(cfg.appDataDir, rel);
    const good = `${await read(rel)}cache_limit = 1G\n[servers]\n[[news]]\nhost = news.example.com\n`;
    await fs.writeFile(`${file}.bak`, good);
    const damaged = good.slice(0, good.indexOf('1G') + 1);
    await fs.writeFile(file, damaged);
    const { changes } = await runInit(cfg, log);
    expect(changes).toContain('sabnzbd/sabnzbd.ini was damaged: kept as sabnzbd.ini.broken');
    expect(changes).toContain('repaired sabnzbd/sabnzbd.ini from sabnzbd.ini.bak');
    expect(await read(rel)).toBe(good);
    expect(await read(`${rel}.broken`)).toBe(damaged);
    expect((await runInit(cfg, log)).changes).toEqual([]);
  });

  it('repairs a damaged file at the next start when the disk was full (D-132)', async () => {
    await runInit(cfg, log);
    const rel = 'sabnzbd/sabnzbd.ini';
    const file = path.join(cfg.appDataDir, rel);
    const good = `${await read(rel)}cache_limit = 1G\n[servers]\n[[news]]\nhost = news.example.com\n`;
    await fs.writeFile(`${file}.bak`, good);
    const damaged = good.slice(0, good.indexOf('1G') + 1);
    await fs.writeFile(file, damaged);
    fullDisk(/sabnzbd\.ini/);
    await expect(runInit(cfg, log)).rejects.toMatchObject({ code: 'ENOSPC' });
    vi.restoreAllMocks();
    await runInit(cfg, log);
    expect(await read(rel)).toBe(good);
    expect(await read(`${rel}.broken`)).toBe(damaged);
  });

  it('removes what a power loss left of its own writes, and nothing else (D-132)', async () => {
    await runInit(cfg, log);
    const own = [
      'appdata/easyarr/.secrets.json.1.0a1b2c3d.tmp',
      'appdata/easyarr/.state.json.1.0a1b2c3d.tmp',
      'appdata/easyarr/restore/.upload.easyarr.1.0a1b2c3d.tmp',
      'appdata/vpn/easyarr/.vpn.env.17.0a1b2c3d.tmp',
      'appdata/vpn/easyarr/custom/.client.ovpn.17.0a1b2c3d.tmp',
      'appdata/sonarr/.config.xml.1.0a1b2c3d.tmp',
      'appdata/jellyfin/data/data/backups/easyarr-restore-1766500000000.zip',
      'data/backups/.easyarr-backup-2026-12-24-0400.easyarr.17.0a1b2c3d.tmp',
    ];
    const foreign = [
      'appdata/sonarr/.other.xml.1.0a1b2c3d.tmp',
      'appdata/easyarr/notes.tmp',
      'appdata/jellyfin/data/data/backups/jellyfin-backup-20261224040000.zip',
      'data/backups/.my-copy.easyarr.17.0a1b2c3d.tmp',
      'data/backups/easyarr-backup-2026-12-24-0400.easyarr',
    ];
    for (const f of [...own, ...foreign]) {
      await fs.mkdir(path.dirname(path.join(root, f)), { recursive: true });
      await fs.writeFile(path.join(root, f), 'x');
    }
    const { changes } = await runInit(cfg, log);
    expect(changes).toEqual([`removed ${own.length} unfinished file(s)`]);
    const left = Object.keys(await snapshot(root));
    for (const f of own) expect(left).not.toContain(f);
    for (const f of foreign) expect(left).toContain(f);
  });

  it('keeps the complete lines of a cut-off config file without a good copy', async () => {
    await runInit(cfg, log);
    const sab = path.join(cfg.appDataDir, 'sabnzbd/sabnzbd.ini');
    await fs.writeFile(sab, '[misc]\ncache_limit = 512M\ncomplete_dir = /data/els');
    await fs.writeFile(`${sab}.bak`, '[misc]\ncache_li');
    const qbt = path.join(cfg.appDataDir, 'qbittorrent/qBittorrent/qBittorrent.conf');
    const cut = '[BitTorrent]\nSession\\Port=6999\nSession\\DefaultSavePath=/data/dow';
    await fs.writeFile(qbt, `${cut}${'\0'.repeat(50)}`);
    const { changes } = await runInit(cfg, log);
    expect(changes.filter((c) => c.includes('was damaged'))).toHaveLength(2);
    expect(await fs.readFile(sab, 'utf8')).toContain('cache_limit = 512M\n');
    expect(await fs.readFile(sab, 'utf8')).toContain(
      'complete_dir = /data/downloads/usenet/complete\n',
    );
    expect(await fs.readFile(qbt, 'utf8')).toContain('Session\\Port=6999\n');
    expect(await fs.readFile(qbt, 'utf8')).toContain(
      'Session\\DefaultSavePath=/data/downloads/torrents\n',
    );
    expect(await fs.readFile(`${qbt}.broken`, 'utf8')).toContain('/data/dow');
    expect((await runInit(cfg, log)).changes).toEqual([]);
  });

  describe("EasyArr's own files (D-120)", () => {
    const easyarr = (name: string) => path.join(cfg.appDataDir, 'easyarr', name);
    const mullvad = {
      provider: 'mullvad',
      protocol: 'wireguard' as const,
      locations: [],
      portForwarding: false,
      forwardedPort: null,
      freePlan: false,
      fields: {},
      configuredAt: '2026-11-01T10:00:00.000Z',
      lastTest: null,
    };

    /** An install with a finished setup. Returns the texts of both files. */
    async function finished() {
      await runInit(cfg, log);
      const dir = path.join(cfg.appDataDir, 'easyarr');
      const state = (await stateStore(dir).load()).value;
      await stateStore(dir).save({
        ...state,
        wizard: {
          completedSteps: ['welcome', 'system', 'account', 'download', 'vpn', 'usenet', 'finish'],
          answers: { download: { method: 'torrents' } },
        },
        account: { username: 'owner', passwordHash: 'x', updatedAt: state.createdAt },
        vpn: mullvad,
      });
      const secret = (await secretsStore(dir).load()).value;
      await secretsStore(dir).save({
        ...secret,
        apiKeys: { ...secret.apiKeys, jellyfin: 'c'.repeat(32) },
        account: { password: 'test-password' },
        vpn: { fields: { wgPrivateKey: 'test-value' } },
      });
      return {
        state: await read('easyarr/state.json'),
        secrets: await read('easyarr/secrets.json'),
      };
    }

    it('a leak found before the update stops downloads; everything else goes on (D-156)', async () => {
      await finished();
      const store = stateStore(path.join(cfg.appDataDir, 'easyarr'));
      const { value } = await store.load();
      const marker = path.join(cfg.appDataDir, 'vpn', 'easyarr', 'blocked');
      for (const homeIpHidden of [null, true, false]) {
        const lastTest = {
          ok: homeIpHidden !== false,
          at: '2026-12-24T10:00:00.000Z',
          code: null,
          publicIp: '203.0.113.7',
          country: null,
          homeIpHidden,
        };
        await store.save({ ...value, vpn: { ...mullvad, lastTest } });
        await runInit(cfg, log);
        const exists = await fs.access(marker).then(
          () => true,
          () => false,
        );
        expect(exists).toBe(homeIpHidden === false);
      }
      expect((await runInit(cfg, log)).changes).toEqual([]);
    });

    /** What the automatic backup writes (backup/service.ts). */
    async function backup(
      day: number,
      files: { state: string; secrets: string },
      kind: 'automatic' | 'manual' = 'automatic',
    ) {
      const createdAt = new Date(Date.UTC(2026, 10, day, 4));
      const data = await writeBackup({
        createdAt,
        app: { name: 'EasyArr', version: '0.1.0' },
        kind,
        parts: ['easyarr'],
        skipped: [],
        files: [
          { name: 'easyarr/state.json', data: Buffer.from(files.state) },
          { name: 'easyarr/secrets.json', data: Buffer.from(files.secrets) },
        ],
      });
      const file = path.join(cfg.dataRoot, 'backups', backupFileName(createdAt));
      await fs.writeFile(file, data);
      return { file, createdAt: createdAt.toISOString() };
    }

    const damages: [string, (good: string) => string][] = [
      ['empty', () => ''],
      ['cut off', (good) => good.slice(0, good.length / 2)],
      ['full of zeros', (good) => '\0'.repeat(good.length)],
      ['of the wrong shape', () => '{}'],
    ];
    it.each(damages)('a file that is %s comes back from the newest backup', async (_, damage) => {
      const good = await finished();
      const { createdAt } = await backup(2, good);
      // Newer, but one is damaged and one belongs to an earlier install.
      await fs.writeFile((await backup(3, good)).file, 'x');
      const other = JSON.parse(good.secrets) as { apiKeys: Record<string, string> };
      other.apiKeys['gluetun'] = 'f'.repeat(32);
      await backup(4, { ...good, secrets: JSON.stringify(other) });
      // A downloaded backup copied into Files has the same name pattern.
      await backup(5, good, 'manual');

      for (const [name, before] of [
        ['state.json', good.state],
        ['secrets.json', good.secrets],
      ] as const) {
        await fs.writeFile(easyarr(name), damage(before));
        await runInit(cfg, log);
        const { recovered, ...state } = JSON.parse(await read('easyarr/state.json')) as State;
        expect(state).toEqual(JSON.parse(good.state));
        expect(recovered?.backup).toBe(createdAt);
        expect(await read('easyarr/secrets.json')).toBe(good.secrets);
        expect(await read(`easyarr/${name}.broken`)).toBe(damage(before));
        expect((await runInit(cfg, log)).changes).toEqual([]);
      }
    });

    it('without a backup it keeps the keys the apps use and asks for the password again', async () => {
      const good = await finished();
      const auth = await read('vpn/auth/config.toml');
      await fs.writeFile(easyarr('secrets.json'), '');
      await runInit(cfg, log);
      const appKeys = { ...(JSON.parse(good.secrets) as Secrets).apiKeys };
      delete appKeys['jellyfin'];
      expect((await secrets()).apiKeys).toEqual(appKeys);
      expect(await read('vpn/auth/config.toml')).toBe(auth);
      const state = JSON.parse(await read('easyarr/state.json')) as State;
      expect(state.recovered?.backup).toBeNull();
      expect(state.account).toMatchObject({ username: 'owner', passwordHash: '' });
      expect(state.wizard.completedSteps).toEqual(['welcome', 'system', 'download', 'vpn']);
      expect(state.vpn).toEqual(mullvad);

      // Damaged a second time: the first damaged file stays.
      await fs.writeFile(easyarr('secrets.json'), '[]');
      await runInit(cfg, log);
      expect(await read('easyarr/secrets.json.broken')).toBe('');
      const kept = (await fs.readdir(path.join(cfg.appDataDir, 'easyarr'))).filter((f) =>
        f.startsWith('secrets.json.broken-'),
      );
      expect(kept).toHaveLength(1);
      expect(await read(`easyarr/${kept[0]}`)).toBe('[]');

      // The wiring must know that its empty ledger is not a new install (D-124).
      expect(state.wiring.historyLost).toBeUndefined();
      await fs.writeFile(easyarr('state.json'), '');
      await runInit(cfg, log);
      expect(JSON.parse(await read('easyarr/state.json'))).toMatchObject({
        wiring: { ledger: [], applied: [], historyLost: true },
      });
    });

    it('a missing file comes back too, but a new install gets no old settings', async () => {
      const good = await finished();
      await backup(2, good);
      await fs.rm(easyarr('state.json'));
      await fs.rm(easyarr('secrets.json'));
      await runInit(cfg, log);
      expect(await read('easyarr/secrets.json')).toBe(good.secrets);

      await fs.rm(cfg.appDataDir, { recursive: true });
      await runInit(cfg, log);
      const state = JSON.parse(await read('easyarr/state.json')) as State;
      expect(state.account).toBeNull();
      expect(state.recovered).toBeUndefined();
    });

    it("finds the backup when Gluetun's key file is damaged too", async () => {
      const good = await finished();
      const { createdAt } = await backup(2, good);
      // The VPN container locks a missing or empty file with a random key (wrapper.sh).
      const locked = 'auth = "apikey"\napikey = "' + 'd'.repeat(64) + '"\n';
      for (const auth of ['', locked]) {
        await fs.writeFile(path.join(cfg.appDataDir, 'vpn', 'auth', 'config.toml'), auth);
        await fs.rm(easyarr('state.json'));
        await runInit(cfg, log);
        const { recovered, ...state } = JSON.parse(await read('easyarr/state.json')) as State;
        expect(recovered?.backup).toBe(createdAt);
        expect(state).toEqual(JSON.parse(good.state));
        expect(await read('easyarr/secrets.json')).toBe(good.secrets);
      }
    });

    it('makes files with wrong permissions readable again', async () => {
      const good = await finished();
      for (const name of ['state.json', 'secrets.json']) await fs.chmod(easyarr(name), 0o000);
      expect((await runInit(cfg, log)).changes).toEqual([]);
      expect(await read('easyarr/state.json')).toBe(good.state);
      expect(await read('easyarr/secrets.json')).toBe(good.secrets);
      expect((await fs.stat(easyarr('secrets.json'))).mode & 0o777).toBe(0o600);
    });

    it('leaves files from a newer EasyArr alone', async () => {
      const good = await finished();
      await backup(2, good);
      const newer = JSON.stringify({ ...JSON.parse(good.state), schemaVersion: 99 });
      await fs.writeFile(easyarr('state.json'), newer);
      await fs.writeFile(easyarr('secrets.json'), '');
      const app = await read('sonarr/config.xml');
      // It must not fail: the dashboard only starts after init, and tells the user to update (D-121).
      expect((await runInit(cfg, log)).changes).toEqual([]);
      expect(await read('sonarr/config.xml')).toBe(app);
      expect(await read('easyarr/state.json')).toBe(newer);
      expect(await read('easyarr/secrets.json')).toBe('');
    });
  });

  it('keeps empty media folders from being empty, so Jellyfin watches them', async () => {
    const list = (rel: string) => fs.readdir(path.join(cfg.dataRoot, rel));
    await fs.mkdir(path.join(cfg.dataRoot, 'media/tv'), { recursive: true });
    await fs.writeFile(path.join(cfg.dataRoot, 'media/tv/show.mkv'), 'x');
    await runInit(cfg, log);
    expect(await list('media/movies')).toEqual(['.easyarr']);
    expect(await list('media/music')).toEqual(['.easyarr']);
    expect(await list('media/tv')).toEqual(['show.mkv']);
    expect(await list('downloads/usenet/complete/tv')).toEqual([]);
  });

  it('never touches files inside the media folders', async () => {
    await runInit(cfg, log);
    const movie = path.join(cfg.dataRoot, 'media/movies/film.mkv');
    await fs.writeFile(movie, 'x');
    await fs.chmod(movie, 0o600);
    await runInit(cfg, log);
    expect((await fs.stat(movie)).mode & 0o777).toBe(0o600);
  });

  it('seeds Bazarr (url base, keys) once and keeps values Bazarr wrote', async () => {
    await runInit(cfg, log);
    const file = path.join(cfg.appDataDir, 'bazarr/config/config.yaml');
    const doc = parse(await fs.readFile(file, 'utf8')) as Record<string, Record<string, unknown>>;
    expect(doc['general']).toMatchObject({
      base_url: '/apps/bazarr',
      port: 6767,
      use_sonarr: false,
    });
    const secrets = JSON.parse(
      await fs.readFile(path.join(cfg.appDataDir, 'easyarr/secrets.json'), 'utf8'),
    );
    expect(doc['auth']?.['apikey']).toBe(secrets.apiKeys.bazarr);
    expect(doc['sonarr']?.['apikey']).toBe(secrets.apiKeys.sonarr);
    // Bazarr rewrites the file with all its defaults + the user switches Sonarr on: init leaves it.
    doc['general'] = { ...doc['general'], use_sonarr: true, minimum_score: 90 };
    await fs.writeFile(file, stringify(doc));
    expect((await runInit(cfg, log)).changes).toEqual([]);
    // An owned value that drifted is put back.
    doc['general'] = { ...doc['general'], base_url: '' };
    await fs.writeFile(file, stringify(doc));
    expect((await runInit(cfg, log)).changes).toEqual(['updated bazarr/config/config.yaml']);
    const again = parse(await fs.readFile(file, 'utf8')) as Record<string, Record<string, unknown>>;
    expect(again['general']).toMatchObject({ base_url: '/apps/bazarr', use_sonarr: true });
  });

  it("writes Unpackerr's config with the app keys and the web UI off", async () => {
    await runInit(cfg, log);
    const conf = await fs.readFile(path.join(cfg.appDataDir, 'unpackerr/unpackerr.conf'), 'utf8');
    const secrets = JSON.parse(
      await fs.readFile(path.join(cfg.appDataDir, 'easyarr/secrets.json'), 'utf8'),
    );
    expect(conf).toContain('listen_addr = ""');
    expect(conf).toContain('url = "http://localhost:8989/apps/sonarr"');
    expect(conf).toContain(`api_key = "${secrets.apiKeys.lidarr}"`);
  });

  it('seeds the SABnzbd url base and qBittorrent localhost access', async () => {
    await runInit(cfg, log);
    const sab = await fs.readFile(path.join(cfg.appDataDir, 'sabnzbd/sabnzbd.ini'), 'utf8');
    expect(sab).toContain('url_base = /apps/sabnzbd');
    const qbt = await fs.readFile(
      path.join(cfg.appDataDir, 'qbittorrent/qBittorrent/qBittorrent.conf'),
      'utf8',
    );
    expect(qbt).toContain('LocalHostAuth=false');
    expect(qbt).toContain('ReverseProxySupportEnabled=false');
  });
});
