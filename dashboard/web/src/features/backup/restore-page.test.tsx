import '~/lib/i18n';
import type { RestoreSummary } from '@easyarr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { RestorePage } from './restore-page';

const summary: RestoreSummary = {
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
    expect(screen.getByTestId('restore-step-wiring')).toBeTruthy();
    expect(screen.queryByText('Restoring…')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Restore this backup' })).toBeNull();
  },
);
