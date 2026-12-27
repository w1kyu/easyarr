import '~/lib/i18n';
import type { BackupSettingsView, RestoreSummary } from '@easyarr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { BackupSettings } from './backup/backup-settings';
import { RestorePage } from './backup/restore-page';
import { WhatsThis } from './docs/whats-this';
import { AiHelpButton } from './support/ai-help';

const backup = (day: number) => ({
  name: `easyarr-backup-2026-12-${day}-0400.easyarr`,
  size: 2048,
  createdAt: `2026-12-${day}T03:00:00Z`,
});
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

function show(page: ReactNode, path = '/') {
  let files = [backup(22), backup(21)];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') {
        // Like a real server, not faster than the dialog can close.
        await new Promise((r) => setTimeout(r, 20));
        files = files.filter((f) => !url.endsWith(f.name));
        return new Response('{"ok":true}');
      }
      if (url === '/api/backup/inspect') return new Response(JSON.stringify(summary));
      if (url === '/api/backup')
        return new Response(
          JSON.stringify({
            enabled: true,
            hour: 4,
            minute: 0,
            keep: 7,
            timeZone: 'Europe/Berlin',
            lastAuto: null,
            newestAuto: null,
            files,
          } satisfies BackupSettingsView),
        );
      return new Response('{"prompt":"help","truncated":false}');
    }),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[path]}>{page}</MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([
  ['delete a backup', <BackupSettings />, `Delete ${backup(21).name}`, 'Cancel'],
  ['restore', <RestorePage />, 'Restore this backup', 'Cancel'],
  ['help page', <WhatsThis slug="indexers" />, "What's this?", 'Escape'],
  ['AI help', <AiHelpButton context={{ area: 'finish' }} />, 'Get help with AI', 'Escape'],
])('%s: closing the dialog puts the focus back on its button', async (_, page, opener, close) => {
  show(page, `/restore?file=${backup(21).name}`);
  const button = await screen.findByRole('button', { name: opener });
  button.focus();
  fireEvent.click(button);
  const dialog = await screen.findByRole('dialog');
  if (close === 'Escape') fireEvent.keyDown(dialog, { key: 'Escape' });
  else fireEvent.click(within(dialog).getByRole('button', { name: close }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(button));
});

it('a deleted backup leaves the list and the focus moves to the heading above it', async () => {
  show(<BackupSettings />);
  fireEvent.click(await screen.findByRole('button', { name: `Delete ${backup(21).name}` }));
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }),
  );
  await waitFor(() =>
    expect(screen.getAllByRole('button', { name: /^Delete easy/ })).toHaveLength(1),
  );
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Automatic backups'));
});
