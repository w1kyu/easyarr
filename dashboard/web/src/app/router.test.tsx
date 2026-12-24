import '~/lib/i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RouterProvider } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WhatsThis } from '~/features/docs/whats-this';
import { router } from './router';

// What the browser reports when an old tab asks for a file the updated EasyArr no longer has.
const missing = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
vi.mock('~/features/settings/settings-page', () => missing());
vi.mock('~/features/docs/docs', async (original) => ({
  ...(await original<typeof import('~/features/docs/docs')>()),
  loadDoc: (slug: string) => (slug === 'indexers' ? missing() : Promise.resolve('# Loaded')),
}));

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

beforeEach(() => {
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
  vi.stubGlobal('scrollTo', () => undefined);
  // React logs every error a boundary catches.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("a page whose code can't load offers a reload; the header and other pages keep working", async () => {
  render(
    <QueryClientProvider client={client()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await act(() => router.navigate('/settings'));
  expect((await screen.findByRole('alert')).textContent).toContain('EasyArr may have been updated');
  expect(screen.getByRole('button', { name: 'Reload page' })).toBeTruthy();
  expect(screen.getByTestId('help-link')).toBeTruthy();

  await act(() => router.navigate('/help'));
  expect(await screen.findByTestId('docs-search')).toBeTruthy();
  expect(screen.queryByTestId('load-failed')).toBeNull();
});

it('a guide whose text can\'t load offers a reload inside its dialog, not "doesn\'t exist"', async () => {
  render(
    <QueryClientProvider client={client()}>
      <input aria-label="unsaved" defaultValue="typed" />
      <WhatsThis slug="indexers" />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: "What's this?" }));
  expect(await screen.findByTestId('load-failed')).toBeTruthy();
  expect(screen.queryByText(/doesn't exist/)).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>('unsaved').value).toBe('typed');
});

it("after a guide that can't load, the next guide still opens", async () => {
  render(
    <QueryClientProvider client={client()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await act(() => router.navigate('/help/indexers'));
  expect(await screen.findByTestId('load-failed')).toBeTruthy();
  await act(() => router.navigate('/help/usenet-101'));
  expect(await screen.findByRole('heading', { name: 'Loaded' })).toBeTruthy();
});

it("a search in guides that can't load says so instead of showing nothing", async () => {
  render(
    <QueryClientProvider client={client()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  await act(() => router.navigate('/help'));
  fireEvent.change(await screen.findByTestId('docs-search'), { target: { value: 'usenet' } });
  expect(await screen.findByTestId('load-failed')).toBeTruthy();
});
