import '~/lib/i18n';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { Home } from './home';
import { Layout } from './layout';

afterEach(cleanup);

describe('Home', () => {
  it('lists every included service and the published apps', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByText('EasyArr is ready')).toBeTruthy();
    expect(screen.getByText('Review your answers').closest('a')?.getAttribute('href')).toBe(
      '/setup/welcome',
    );
    for (const name of ['Sonarr', 'Radarr', 'Jellyfin', 'qBittorrent', 'Unpackerr']) {
      expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    }
    expect(screen.getByText('Open Jellyfin').closest('a')?.getAttribute('href')).toMatch(/:39096$/);
  });

  it('links are named by their visible text, so voice control finds them', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <Routes>
            <Route element={<Layout />}>
              <Route index element={<Home />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(
      screen.getByRole('link', { name: /^EasyArr Your media, wired up for you/ }),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: /^Jellyfin .+/ })).toBeTruthy();
  });
});
