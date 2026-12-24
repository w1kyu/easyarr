import { promises as fs } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { loadServeConfig } from './config.js';
import { startServer } from './server.js';

afterEach(() => vi.restoreAllMocks());

it('stops within Docker’s 10 seconds although a phone vanished in the middle of a request', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'easyarr-server-'));
  const probe = net.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => probe.once('listening', r));
  const { port } = probe.address() as net.AddressInfo;
  await new Promise((r) => probe.close(r));
  const exited = new Promise((resolve) => {
    vi.spyOn(process, 'exit').mockImplementation(((code: number) => resolve(code)) as never);
  });
  const before = new Set([...process.listeners('SIGTERM'), ...process.listeners('SIGINT')]);
  await startServer({
    ...loadServeConfig({ EASYARR_STATE_DIR: dir, EASYARR_VPN_DIR: dir, LOG_LEVEL: 'silent' }),
    host: '127.0.0.1',
    port,
  });
  const phone = net.connect(port, '127.0.0.1');
  phone.on('error', () => undefined);
  phone.write(
    'POST /api/wizard/welcome HTTP/1.1\r\nHost: x\r\ncontent-type: application/json\r\ncontent-length: 500\r\n\r\n{',
  );
  await new Promise((r) => setTimeout(r, 200));
  try {
    process
      .listeners('SIGTERM')
      .find((l) => !before.has(l))
      ?.call(process, 'SIGTERM');
    expect(await exited).toBe(0);
  } finally {
    phone.destroy();
    for (const s of ['SIGTERM', 'SIGINT'] as const)
      for (const l of process.listeners(s)) if (!before.has(l)) process.removeListener(s, l);
    await fs.rm(dir, { recursive: true, force: true });
  }
}, 8_000);
