import '~/lib/i18n';
import type { StatusView, StuckItem } from '@easyarr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { Dashboard } from './dashboard';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const stuck: StuckItem = {
  id: 'radarr:movie:7',
  kind: 'nothingFound',
  type: 'movie',
  title: 'Sintel (2010)',
  since: '2026-11-09T10:00:00Z',
  actions: ['retry', 'dismiss'],
};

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
      blocked: false,
    },
    disk: null,
    downloads: {
      items: [],
      more: 0,
      active: 0,
      speedBps: 0,
      reachable: { qbittorrent: true, sabnzbd: true },
    },
    recent: [],
    warnings: [],
    stuck: [],
    stuckMore: 0,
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

it('does not say "Protected" while the VPN shows the home address (D-147)', async () => {
  const vpn: StatusView['vpn'] = {
    connection: 'connected',
    provider: 'custom',
    protocol: 'wireguard',
    wrapper: 'running',
    runningFor: 60,
    publicIp: { ip: '203.0.113.7', country: 'Germany', city: null },
    portForwarding: { mode: 'off', port: null, state: 'off' },
    problem: null,
    blocked: false,
  };
  open({ vpn, warnings: [{ code: 'vpnHomeIpVisible' }] }, () => undefined);
  const strip = await screen.findByTestId('status-strip');
  expect(strip.textContent).toContain('Downloads stopped');
  expect(strip.textContent).not.toContain('Protected · Germany');
  expect(screen.getByTestId('warnings').textContent).toContain('Your home IP is NOT hidden');
});

it('keeps the focus on the page when the last "Needs your attention" item goes away', async () => {
  const view = open({ stuck: [stuck] }, (url) => {
    if (!url.startsWith('/api/stuck/')) return undefined;
    view.stuck = [];
    return Response.json({ result: 'ok' });
  });
  const dismiss = await screen.findByRole('button', { name: 'Not now' });
  dismiss.focus();
  fireEvent.click(dismiss);
  await waitFor(() => expect(screen.queryByTestId('stuck')).toBeNull());
  await waitFor(() => expect(document.activeElement).not.toBe(document.body));
});

it('offers the request page only when there are movies or shows to ask for', async () => {
  const app = (id: 'radarr' | 'lidarr', used: boolean): StatusView['services'][number] => ({
    id,
    state: 'ok',
    version: null,
    used,
  });
  open({ services: [app('radarr', false), app('lidarr', true)] }, () => undefined);
  await screen.findByTestId('tile-watch');
  expect(screen.queryByTestId('tile-request')).toBeNull();
  cleanup();
  open({ services: [app('radarr', true)] }, () => undefined);
  await screen.findByTestId('tile-request');
});

it('says that the download app does not answer, also when only the unused one does', async () => {
  const downloads = { items: [], more: 0, active: 0, speedBps: 0 };
  open(
    {
      services: [
        { id: 'qbittorrent', state: 'down', version: null, used: true },
        { id: 'sabnzbd', state: 'ok', version: null, used: false },
      ],
      downloads: { ...downloads, reachable: { qbittorrent: false, sabnzbd: true } },
    },
    () => undefined,
  );
  expect((await screen.findByTestId('downloads')).textContent).toContain(
    "qBittorrent isn't answering",
  );
});

it('names the download app that does not answer instead of "Nothing downloading"', async () => {
  const downloads: StatusView['downloads'] = {
    items: [],
    more: 0,
    active: 0,
    speedBps: 0,
    reachable: { qbittorrent: false, sabnzbd: true },
  };
  open({ downloads }, () => undefined);
  const strip = await screen.findByTestId('status-strip');
  expect(strip.textContent).toContain('Not answering');
  expect(strip.textContent).not.toContain('Nothing downloading');
  expect(screen.getByTestId('downloads').textContent).toContain("qBittorrent isn't answering");
});
