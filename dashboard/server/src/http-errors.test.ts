import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { useApiErrorHandler } from './http-errors.js';

// As Node throws them when a write finds no space, or a disk that can only be read.
it.each([
  ['disk_full', 'ENOSPC', -28, 'ENOSPC: no space left on device, write'],
  ['disk_read_only', 'EROFS', -30, "EROFS: read-only file system, open '/easyarr/x'"],
])('tells %s apart from other errors', async (error, code, errno, message) => {
  const app = Fastify();
  useApiErrorHandler(app);
  app.get('/', () => {
    throw Object.assign(new Error(message), { errno, code });
  });
  const res = await app.inject({ method: 'GET', url: '/' });
  expect(res.statusCode).toBe(507);
  expect(res.json()).toEqual({ error });
});
