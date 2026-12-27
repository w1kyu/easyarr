import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { readFileIfExists, writeFilesAtomic, type FileToWrite } from '../fs-util.js';

/**
 * Files shared with the VPN wrapper (vpn/rootfs/easyarr/wrapper.sh) in ${APP_DATA_DIR}/data/vpn,
 * mounted at /vpn here and at /gluetun in the vpn container.
 */
export const CONTAINER_EASYARR_DIR = '/gluetun/easyarr';
export const CUSTOM_OVPN_NAME = 'custom/client.ovpn';

export const wrapperStatusSchema = z.object({
  state: z.enum(['unconfigured', 'running', 'stopping', 'crashed', 'stopped']),
  since: z.number(),
  pid: z.number().nullable(),
  exitCode: z.number().nullable(),
  restarts: z.number(),
  retryAt: z.number().nullable(),
  reloadId: z.string().optional(),
});
export type WrapperStatus = z.infer<typeof wrapperStatusSchema>;

/**
 * The wrapper truncates gluetun.log above 5 MB (LOG_MAX_BYTES in wrapper.sh). The log viewer reads
 * all of it: once connected, Gluetun logs one line per status check of the dashboard (several every
 * 30 s), so any small tail holds nothing else (seen on a real install: 1 other line in 64 KB).
 */
export const VPN_LOG_MAX_BYTES = 6 * 1024 * 1024;

export class VpnFiles {
  constructor(private readonly vpnDir: string) {}

  get dir(): string {
    return path.join(this.vpnDir, 'easyarr');
  }

  private file(name: string): string {
    return path.join(this.dir, name);
  }

  /** For saveTogether() (atomic, chmod 600): a half-written vpn.env would make the wrapper restart Gluetun twice. */
  env(content: string): FileToWrite {
    return { file: this.file('vpn.env'), data: content, mode: 0o600 };
  }

  async removeEnv(): Promise<void> {
    await fs.rm(this.file('vpn.env'), { force: true });
  }

  /** False when vpn.env is missing, or empty, cut off or full of zeros after a power loss. */
  async envIntact(): Promise<boolean> {
    const raw = await readFileIfExists(this.file('vpn.env'));
    return raw !== undefined && raw.endsWith('\n') && !raw.includes('\0');
  }

  customOvpn(content: string): FileToWrite {
    return { file: this.file(CUSTOM_OVPN_NAME), data: content, mode: 0o600 };
  }

  async removeCustomOvpn(): Promise<void> {
    await fs.rm(this.file(CUSTOM_OVPN_NAME), { force: true });
  }

  /**
   * While this file exists, the wrapper keeps all app traffic out of the tunnel (D-156). Empty: it can
   * still be created on a nearly full disk.
   */
  block(): FileToWrite {
    return { file: this.file('blocked'), data: '', mode: 0o600 };
  }

  async isBlocked(): Promise<boolean> {
    return (await readFileIfExists(this.file('blocked'))) !== undefined;
  }

  async unblock(): Promise<void> {
    await fs.rm(this.file('blocked'), { force: true });
  }

  /** The wrapper echoes this id only after it has stopped the previous connection. */
  reload(at = Date.now()): FileToWrite {
    const id = `${at}-${randomBytes(8).toString('hex')}`;
    return { file: this.file('reload'), data: `${id}\n`, mode: 0o600 };
  }

  async reloadId(): Promise<string> {
    return (await readFileIfExists(this.file('reload')))?.trim() ?? '';
  }

  async requestReload(): Promise<void> {
    await writeFilesAtomic([this.reload()]);
  }

  async readStatus(): Promise<WrapperStatus | null> {
    const raw = await readFileIfExists(this.file('status.json'));
    if (raw === undefined) return null;
    try {
      const parsed = wrapperStatusSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  /** Last lines of Gluetun's output since its last start. */
  async readLogTail(maxBytes = 64 * 1024): Promise<string[]> {
    let handle: fs.FileHandle | undefined;
    try {
      handle = await fs.open(this.file('gluetun.log'), 'r');
      const { size } = await handle.stat();
      const start = Math.max(0, size - maxBytes);
      const buf = Buffer.alloc(size - start);
      await handle.read(buf, 0, buf.length, start);
      const lines = buf.toString('utf8').split('\n');
      if (start > 0) lines.shift(); // probably cut in the middle
      return lines.filter((l) => l.trim() !== '');
    } catch {
      return [];
    } finally {
      await handle?.close();
    }
  }
}
