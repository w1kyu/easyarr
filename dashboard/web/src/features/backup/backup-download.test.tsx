import '~/lib/i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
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
