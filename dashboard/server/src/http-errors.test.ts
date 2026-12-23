import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { useApiErrorHandler } from './http-errors.js';

it('tells a full disk apart from other errors', async () => {
  const app = Fastify();
  useApiErrorHandler(app);
  // As Node throws it when a write finds no space.
  app.get('/', () => {
    throw Object.assign(new Error('ENOSPC: no space left on device, write'), {
      errno: -28,
      code: 'ENOSPC',
      syscall: 'write',
    });
  });
  const res = await app.inject({ method: 'GET', url: '/' });
  expect(res.statusCode).toBe(507);
  expect(res.json()).toEqual({ error: 'disk_full' });
});
