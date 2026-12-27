import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BACKUP_SKIPPED_HEADER } from '@easyarr/shared';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { fullDisk, readOnlyDisk } from '../testing/disk.js';
import { backupRoutes } from './routes.js';
import type { BackupService } from './service.js';

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'easyarr-backup-routes-'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

const make = () =>
  buildApp({
    config: {
      version: '1.2.3',
      webDir: dir,
      licensesDir: '/nonexistent',
      stateDir: path.join(dir, 'state'),
      dataDir: dir,
      backupsDir: path.join(dir, 'backups'),
      jellyfinBackupsDir: path.join(dir, 'jf'),
    },
  });

describe('/api/backup', () => {
  it('refuses to restore a different upload from the one the user checked', async () => {
    const app = await make();
    const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload });
    const upload = async () => {
      const backup = await post('/api/backup', {});
      return app.inject({
        method: 'POST',
        url: '/api/backup/upload',
        headers: { 'content-type': 'application/octet-stream', 'x-easyarr-upload': '1' },
        payload: backup.rawPayload,
      });
    };
    const first = await upload();
    expect(first.json().setup).toMatchObject({ finished: false });
    expect((await post('/api/wizard/welcome', { started: true })).statusCode).toBe(200);
    const second = await upload();
    expect(second.statusCode).toBe(200);
    const restore = await post('/api/backup/restore', {
      source: { kind: 'upload' },
      backupId: first.json().backupId,
    });
    expect(restore.statusCode).toBe(409);
    expect(restore.json()).toMatchObject({ error: 'backup_changed' });
  });

  it('removes the old tunnel settings when a backup has no VPN', async () => {
    const app = await make();
    const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload });
    const backup = await post('/api/backup', {});
    const up = await app.inject({
      method: 'POST',
      url: '/api/backup/upload',
      headers: { 'content-type': 'application/octet-stream', 'x-easyarr-upload': '1' },
      payload: backup.rawPayload,
    });
    const vpn = path.join(dir, 'state', 'vpn', 'easyarr');
    const config = await post('/api/vpn/config', {
      provider: 'custom',
      protocol: 'openvpn',
      fields: { ovpnConfig: 'client\nremote 198.51.100.9 1194\n' },
    });
    expect(config.statusCode).toBe(200);
    await fs.writeFile(path.join(vpn, 'blocked'), '');
    const restore = await post('/api/backup/restore', {
      source: { kind: 'upload' },
      backupId: up.json().backupId,
    });
    expect(restore.body).toContain('vpn_skipped');
    expect((await app.inject('/api/vpn/config')).json()).toEqual({ config: null });
    expect(await fs.readdir(vpn)).not.toContain('vpn.env');
    expect(await fs.readdir(path.join(vpn, 'custom'))).not.toContain('client.ovpn');
    expect(await fs.readdir(vpn)).toContain('blocked');
  });

  it('deletes a stored backup with the request the web app sends (no body, no content type)', async () => {
    const app = await make();
    const name = 'easyarr-auto-2026-12-01-0300.easyarr';
    await fs.mkdir(path.join(dir, 'backups'), { recursive: true });
    await fs.writeFile(path.join(dir, 'backups', name), 'x');
    const url = `/api/backup/files/${name}`;
    // A DELETE that brings a body still has to be JSON.
    const text = await app.inject({
      method: 'DELETE',
      url,
      headers: { 'content-type': 'text/plain' },
      payload: 'x',
    });
    expect(text.statusCode).toBe(415);
    const res = await app.inject({ method: 'DELETE', url });
    expect(res.statusCode).toBe(200);
    expect(await fs.readdir(path.join(dir, 'backups'))).not.toContain(name);
  });

  it('downloads a backup as a file and takes it back as an upload', async () => {
    const app = await make();
    const res = await app.inject({
      method: 'POST',
      url: '/api/backup',
      headers: { 'content-type': 'application/json' },
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(String(res.headers['content-disposition'])).toMatch(
      /^attachment; filename="easyarr-backup-\d{4}-\d{2}-\d{2}-\d{4}\.easyarr"$/,
    );
    const file = res.rawPayload;

    // Raw uploads need EasyArr's header: a cross-site form/fetch can't add it without a preflight.
    const plain = await app.inject({
      method: 'POST',
      url: '/api/backup/upload',
      headers: { 'content-type': 'application/octet-stream' },
      payload: file,
    });
    expect(plain.statusCode).toBe(415);
    const up = await app.inject({
      method: 'POST',
      url: '/api/backup/upload',
      headers: { 'content-type': 'application/octet-stream', 'x-easyarr-upload': '1' },
      payload: file,
    });
    expect(up.statusCode).toBe(200);
    // Without a password there is nothing to unlock: the summary comes right away.
    expect(up.json()).toMatchObject({
      encrypted: false,
      unlocked: true,
      native: [],
      setup: { finished: false },
    });

    const inspect = await app.inject({
      method: 'POST',
      url: '/api/backup/inspect',
      headers: { 'content-type': 'application/json' },
      payload: { source: { kind: 'upload' } },
    });
    expect(inspect.json()).toMatchObject({ unlocked: true, setup: { finished: false } });

    const junk = await app.inject({
      method: 'POST',
      url: '/api/backup/upload',
      headers: { 'content-type': 'application/octet-stream', 'x-easyarr-upload': '1' },
      payload: Buffer.from('hello'),
    });
    expect(junk.statusCode).toBe(400);
    expect(junk.json()).toMatchObject({ error: 'not_a_backup' });
  });

  it('says why an upload or a restore cannot be saved (D-132)', async () => {
    const app = await make();
    const json = { 'content-type': 'application/json' };
    const file = (
      await app.inject({ method: 'POST', url: '/api/backup', headers: json, payload: {} })
    ).rawPayload;
    const upload = () =>
      app.inject({
        method: 'POST',
        url: '/api/backup/upload',
        headers: { 'content-type': 'application/octet-stream', 'x-easyarr-upload': '1' },
        payload: file,
      });
    readOnlyDisk(dir);
    const refused = await upload();
    expect(refused.statusCode).toBe(507);
    expect(refused.json()).toEqual({ error: 'disk_read_only' });
    vi.restoreAllMocks();

    const uploaded = await upload();
    expect(uploaded.statusCode).toBe(200);
    fullDisk();
    const res = await app.inject({
      method: 'POST',
      url: '/api/backup/restore',
      headers: json,
      payload: { source: { kind: 'upload' }, backupId: uploaded.json().backupId },
    });
    expect(res.body).toContain('event: error\ndata: {"error":"disk_full"}');
  });

  it('names the apps that are missing in a download', async () => {
    const skipped = [{ part: 'jellyfin', reason: 'jellyfin: “not\nrunning”' }];
    const app = Fastify();
    let missing: typeof skipped = skipped;
    const create = async () => ({
      name: 'x',
      data: Buffer.from('x'),
      manifest: { skipped: missing },
    });
    await app.register(backupRoutes, { backup: { create } as unknown as BackupService });
    const post = async () =>
      (await app.inject({ method: 'POST', url: '/api/backup', payload: {} })).headers[
        BACKUP_SKIPPED_HEADER
      ];
    expect(JSON.parse(decodeURIComponent(String(await post())))).toEqual(skipped);
    missing = [];
    expect(await post()).toBeUndefined();
  });

  it('refuses short passwords and bad settings', async () => {
    const app = await make();
    const res = await app.inject({
      method: 'POST',
      url: '/api/backup',
      headers: { 'content-type': 'application/json' },
      payload: { password: 'short' },
    });
    expect(res.statusCode).toBe(400);
    const settings = await app.inject({
      method: 'PUT',
      url: '/api/backup/settings',
      headers: { 'content-type': 'application/json' },
      payload: { enabled: true, hour: 25, minute: 0, keep: 7, timeZone: 'UTC' },
    });
    expect(settings.statusCode).toBe(400);
    const view = await app.inject({ method: 'GET', url: '/api/backup' });
    expect(view.json()).toMatchObject({ enabled: true, hour: 4, minute: 0, keep: 7, files: [] });
  });
});
