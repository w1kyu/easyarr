import '~/lib/i18n';
import type { RestoreSummary } from '@easyarr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { liveRegions } from '~/test/live-regions';
import { RestorePage } from './restore-page';

const summary: RestoreSummary = {
  backupId: 'a'.repeat(64),
  createdAt: '2026-12-21T03:00:00Z',
  appVersion: '0.1.0',
  kind: 'automatic',
  encrypted: false,
  unlocked: true,
  native: [],
  skipped: [],
  setup: {
    account: 'sam',
    downloadMethod: 'torrents',
    vpnProvider: 'skipped',
    libraries: ['movies'],
    finished: true,
  },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(['is cut', 'just stops'])(
  'when the progress stream %s, it says so and keeps the steps',
  async (how) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/backup/inspect') return new Response(JSON.stringify(summary));
        let sent = false;
        return new Response(
          new ReadableStream<Uint8Array>({
            pull(c) {
              if (!sent)
                c.enqueue(
                  new TextEncoder().encode(
                    'data: {"type":"start","steps":["easyarr","wiring"]}\n\n',
                  ),
                );
              else if (how === 'is cut') c.error(new TypeError('network error'));
              else c.close();
              sent = true;
            },
          }),
        );
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/restore?file=a.easyarr']}>
          <RestorePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this backup' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/connection.*was lost/);
    const row = screen.getByTestId('restore-step-wiring');
    // One announcement per change, with the name of the step.
    expect(liveRegions(within(row).getByText('Waiting'))).toHaveLength(1);
    expect(row.getAttribute('aria-atomic')).toBe('true');
    expect(screen.queryByText('Restoring…')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Restore this backup' })).toBeNull();
  },
);

it.each(['before an answer', 'after the headers'])(
  'when the connection drops %s, it says what may have happened and offers the start again',
  async (when) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/backup/inspect') return new Response(JSON.stringify(summary));
        if (when === 'before an answer') throw new TypeError('Failed to fetch');
        return new Response(
          new ReadableStream({ pull: (c) => c.error(new TypeError('network error')) }),
        );
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/restore?file=a.easyarr']}>
          <RestorePage />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Restore this backup' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
    const text = (await screen.findByRole('alert')).textContent;
    expect(text).toMatch(/nothing was changed, or the restore is already running/);
    expect(text).toMatch(/Try again/);
    expect(screen.getByRole('button', { name: 'Restore this backup' })).toBeTruthy();
  },
);

it('offers the start again when another job began in the same moment', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === '/api/backup/inspect'
        ? new Response(JSON.stringify(summary))
        : new Response('data: {"error":"wiring_running"}\n\n'),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/restore?file=a.easyarr']}>
        <RestorePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Restore this backup' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/setting up the apps/);
  expect(screen.getByRole('button', { name: 'Restore this backup' })).toBeTruthy();
});

it('says that the disk was the reason, in the step and for the whole restore (D-132)', async () => {
  const events = [
    { type: 'start', steps: ['easyarr', 'connections', 'wiring'] },
    { type: 'step', step: 'connections', state: 'failed', note: 'disk_read_only' },
    { error: 'restore_stopped' },
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === '/api/backup/inspect'
        ? new Response(JSON.stringify(summary))
        : new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/restore?file=a.easyarr']}>
        <RestorePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Restore this backup' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/restore stopped before the end/);
  const row = screen.getByTestId('restore-step-connections');
  expect(row.textContent).toMatch(/disk can't be written to right now/);
});

it.each([
  ['', true, /without the history and settings of Jellyfin/],
  [', also when a step failed', false, /not everything worked.*settings of Jellyfin are not/],
])('a restore names an app without a backup at the end%s', async (_name, ok, text) => {
  const events = [
    { type: 'start', steps: ['easyarr', 'sonarr', 'wiring'] },
    { type: 'step', step: 'sonarr', state: 'failed', note: 'fallback' },
    { type: 'end', ok },
  ];
  const skipped = [{ part: 'jellyfin', reason: 'low_disk' }];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === '/api/backup/inspect'
        ? new Response(JSON.stringify({ ...summary, native: ['sonarr'], skipped }))
        : new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/restore?file=a.easyarr']}>
        <RestorePage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByText(/^The history and settings of Jellyfin are not/)).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: 'Restore this backup' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Restore' }));
  const result = await screen.findByTestId('restore-result');
  expect(result.textContent).toMatch(text);
  // The backup had Sonarr's file: restoring it failed, not making it.
  expect(screen.getByTestId('restore-step-sonarr').textContent).toMatch(
    /couldn't restore the backup of Sonarr/,
  );
});
