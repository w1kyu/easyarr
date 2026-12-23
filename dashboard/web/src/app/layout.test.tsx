import '~/lib/i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { Layout } from './layout';

afterEach(() => vi.unstubAllGlobals());

it('settings from a newer EasyArr: every page says to update, and which version runs', async () => {
  vi.stubGlobal('fetch', () =>
    Promise.resolve(
      Response.json({ status: 'ok', name: 'EasyArr', version: '0.1.0', newerFiles: true }),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<p>page</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('Update EasyArr to continue');
  expect(alert.textContent).toContain('0.1.0');
  expect(screen.queryByText('page')).toBeNull();
});
