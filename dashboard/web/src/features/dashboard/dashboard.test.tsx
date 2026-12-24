import '~/lib/i18n';
import type { StatusView } from '@easyarr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { Dashboard } from './dashboard';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A server that keeps its state; `answer` can take over a request. */
function open(over: Partial<StatusView>, answer: (url: string) => Response | undefined) {
  const view: StatusView = {
    at: '2026-12-24T05:00:00Z',
    version: '0.1.0',
    mode: 'simple',
    services: [],
    vpn: {
      connection: 'not_configured',
      provider: null,
      protocol: null,
      wrapper: 'unconfigured',
      runningFor: null,
      publicIp: null,
      portForwarding: { mode: 'off', port: null, state: 'off' },
      problem: null,
    },
    disk: null,
    downloads: { items: [], speedBps: 0, reachable: { qbittorrent: true, sabnzbd: true } },
    recent: [],
    warnings: [],
    stuck: [],
    ...over,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => answer(url) ?? Response.json(url === '/api/status' ? view : {})),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return view;
}

it('says so when Simple/Advanced could not be saved, and goes back to the saved one', async () => {
  open({}, (url) =>
    url === '/api/ui' ? Response.json({ error: 'disk_full' }, { status: 507 }) : undefined,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Advanced' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/disk is full/);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Simple' }).getAttribute('aria-pressed')).toBe(
      'true',
    ),
  );
});
