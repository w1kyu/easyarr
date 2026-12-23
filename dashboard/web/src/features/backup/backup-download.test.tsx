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
