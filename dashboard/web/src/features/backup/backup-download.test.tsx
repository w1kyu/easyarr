import '~/lib/i18n';
import { BACKUP_SKIPPED_HEADER, type BackupSettingsView } from '@easyarr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { liveRegions } from '~/test/live-regions';
import { BackupSettings } from './backup-settings';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('a refused download puts the focus on the wrong field, each time', () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => {})),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <BackupSettings />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const form = screen.getByTestId('backup-download');
  const password = within(form).getByLabelText('Backup password');
  const confirm = within(form).getByLabelText('Repeat the password');
  fireEvent.submit(form);
  expect(document.activeElement).toBe(password);
  fireEvent.change(password, { target: { value: 'a long password' } });
  fireEvent.submit(form);
  expect(document.activeElement).toBe(confirm);
  password.focus();
  fireEvent.submit(form);
  expect(document.activeElement).toBe(confirm);
});

it('says why the automatic backup and a delete did not work (D-132)', async () => {
  const name = 'easyarr-backup-2026-12-23-0400.easyarr';
  const lastAuto = { at: '2026-12-24T04:00:00Z', ok: false, error: 'disk_full' };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'DELETE'
        ? Response.json({ error: 'disk_read_only' }, { status: 507 })
        : Response.json({
            enabled: true,
            hour: 4,
            minute: 0,
            keep: 7,
            timeZone: 'Europe/Berlin',
            lastAuto,
            files: [{ name, sizeBytes: 1000, createdAt: '2026-12-23T04:00:00Z' }],
          }),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <BackupSettings />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const reason = await screen.findByText(/^The automatic backup on/);
  expect(reason.textContent).toMatch(/disk is full\. Delete something/);
  fireEvent.click(screen.getByRole('button', { name: `Delete ${name}` }));
  fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
  expect(await screen.findByText(/disk can't be written to right now/)).toBeTruthy();
});

const view: BackupSettingsView = {
  enabled: true,
  hour: 4,
  minute: 0,
  keep: 7,
  timeZone: 'Europe/Berlin',
  lastAuto: null,
  newestAuto: null,
  files: [],
};

function open(over: Partial<BackupSettingsView>, download?: Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' && download ? download : Response.json({ ...view, ...over }),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <BackupSettings />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it('a download without the backup of an app names the app, what is missing and what helps', async () => {
  URL.createObjectURL = () => 'blob:x';
  const skipped = [
    { part: 'jellyfin', reason: 'low_disk' },
    { part: 'sonarr', reason: 'sonarr: “not running”' },
  ];
  open(
    {},
    new Response('x', {
      headers: { [BACKUP_SKIPPED_HEADER]: encodeURIComponent(JSON.stringify(skipped)) },
    }),
  );
  const form = screen.getByTestId('backup-download');
  fireEvent.click(within(form).getByRole('switch'));
  fireEvent.submit(form);
  const text = await within(form).findByText(/^This backup is not complete/);
  expect(text.textContent).toMatch(/history and settings of Jellyfin, Sonarr are not in it/);
  // Jellyfin gives no reason, so both possible ones are named.
  expect(text.textContent).toMatch(/at least 6 GB are free.*Jellyfin may also have been busy/);
  expect(text.textContent).toMatch(/busy or not running/);
  expect(liveRegions(text)).toHaveLength(1);
});

it('a complete download shows no warning', async () => {
  URL.createObjectURL = () => 'blob:x';
  open({}, new Response('x'));
  const form = screen.getByTestId('backup-download');
  fireEvent.click(within(form).getByRole('switch'));
  fireEvent.submit(form);
  expect(await within(form).findByText(/^Done/)).toBeTruthy();
  expect(screen.queryByText(/is not complete/)).toBeNull();
});

it('names the apps that are missing in the newest automatic backup', async () => {
  const skipped = [{ part: 'jellyfin', reason: 'jellyfin: not running' }];
  open({ newestAuto: { createdAt: '2026-12-24T03:00:00Z', skipped } });
  const text = await screen.findByText(/^The automatic backup from .*2026.* is not complete/);
  expect(text.textContent).toMatch(/history and settings of Jellyfin/);
  expect(text.textContent).toMatch(/busy or not running/);
  expect(text.textContent).not.toMatch(/6 GB/);
});

it('promises no next backup when automatic backups are off', async () => {
  const lastAuto = { at: '2026-12-24T04:00:00Z', ok: false, error: 'disk_full' };
  open({ enabled: false, lastAuto });
  expect(await screen.findByText(/they are turned off/)).toBeTruthy();
  expect(screen.queryByText(/at the time above|next backup time/)).toBeNull();
});
