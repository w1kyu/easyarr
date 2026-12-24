import '~/lib/i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '~/lib/api';
import { Layout } from './layout';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = (page: ReactNode) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={page} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

it('settings from a newer EasyArr: every page says to update, and which version runs', async () => {
  vi.stubGlobal('fetch', () =>
    Promise.resolve(
      Response.json({ status: 'ok', name: 'EasyArr', version: '0.1.0', newerFiles: true }),
    ),
  );
  open(<p>page</p>);
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Update EasyArr to continue');
  expect(alert.textContent).toContain('0.1.0');
  expect(screen.queryByText('page')).toBeNull();
});

it('says so when Umbrel signed the browser out, until it is signed in again', async () => {
  let signedOut = true;
  // Umbrel's gateway answers with a redirect to its sign-in on another port. With
  // `redirect: 'manual'` the browser gives this; else it follows, and CORS makes it a TypeError.
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    if (!signedOut)
      return Response.json({ status: 'ok', name: 'EasyArr', version: '0.1.0', mode: 'simple' });
    if (init?.redirect !== 'manual') throw new TypeError('Failed to fetch');
    return { type: 'opaqueredirect', status: 0, ok: false, body: null } as Response;
  });
  open(<p>page</p>);
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Umbrel signed you out');
  expect(screen.getByRole('button', { name: 'Reload page' })).toBeTruthy();
  // What the user typed stays on the page.
  expect(screen.getByText('page')).toBeTruthy();
  signedOut = false; // signed in again in another tab
  await api.setMode('simple');
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});
