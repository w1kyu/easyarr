import { promises as fs } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { loadServeConfig } from './config.js';
import { startServer } from './server.js';
import { ActivityGate } from './state/activity.js';

/** Starts the server; `stop` sends SIGTERM. `process.exit` stays mocked: a stopped server calls it again. */
async function start() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'easyarr-server-'));
  const probe = net.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => probe.once('listening', r));
  const { port } = probe.address() as net.AddressInfo;
  await new Promise((r) => probe.close(r));
  const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  const before = new Set([...process.listeners('SIGTERM'), ...process.listeners('SIGINT')]);
  await startServer({
    ...loadServeConfig({ EASYARR_STATE_DIR: dir, EASYARR_VPN_DIR: dir, LOG_LEVEL: 'silent' }),
    host: '127.0.0.1',
    port,
  });
  return {
    port,
    exit,
    stop: () =>
      process
        .listeners('SIGTERM')
        .find((l) => !before.has(l))
        ?.call(process, 'SIGTERM'),
    async cleanUp() {
      for (const s of ['SIGTERM', 'SIGINT'] as const)
        for (const l of process.listeners(s)) if (!before.has(l)) process.removeListener(s, l);
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}

it('stops within Docker’s 10 seconds although a phone vanished in the middle of a request', async () => {
  const server = await start();
  const phone = net.connect(server.port, '127.0.0.1');
  phone.on('error', () => undefined);
  phone.write(
    'POST /api/wizard/welcome HTTP/1.1\r\nHost: x\r\ncontent-type: application/json\r\ncontent-length: 500\r\n\r\n{',
  );
  await new Promise((r) => setTimeout(r, 200));
  try {
    server.stop();
    await vi.waitFor(() => expect(server.exit).toHaveBeenCalledWith(0), 6_000);
  } finally {
    phone.destroy();
    await server.cleanUp();
  }
}, 8_000);

it('lets a running backup finish at a stop, also when no page is open', async () => {
  const server = await start();
  const running = vi.spyOn(ActivityGate.prototype, 'current', 'get').mockReturnValue('backup');
  server.exit.mockClear();
  try {
    server.stop();
    await new Promise((r) => setTimeout(r, 1_000));
    expect(server.exit).not.toHaveBeenCalled();
    running.mockReturnValue(null);
    await vi.waitFor(() => expect(server.exit).toHaveBeenCalledWith(0), 6_000);
  } finally {
    running.mockRestore();
    await server.cleanUp();
  }
}, 10_000);
