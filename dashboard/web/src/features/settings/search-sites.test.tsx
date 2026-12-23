import '~/lib/i18n';
import type { SearchSite, WizardView } from '@easyarr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { liveRegions } from '~/test/live-regions';
import { SearchSites } from './search-sites';

const site = (id: number, name: string, more: Partial<SearchSite> = {}): SearchSite => ({
  id,
  name,
  state: 'ok',
  until: null,
  since: null,
  fromUsenetForm: false,
  ...more,
});
const pause = { until: '2026-12-23T12:00:00Z', since: '2026-12-23T01:00:00Z' };

/** `sites: null` = Prowlarr isn't answering; `deleteStatus` = the server's answer to a removal. */
function setup(sites: SearchSite[] | null, { method = 'torrents', deleteStatus = 200 } = {}) {
  let current = sites;
  const deleted: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') {
        deleted.push(url);
        if (deleteStatus === 200)
          current = (current ?? []).filter((s) => !url.endsWith(`/${s.id}`));
        return new Response('{"ok":true}', { status: deleteStatus });
      }
      const count = current?.length ?? 0;
      return new Response(
        JSON.stringify({
          reachable: current !== null,
          count,
          torrent: count,
          sites: current ?? [],
        }),
      );
    }),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <SearchSites view={{ answers: { download: { method } } } as unknown as WizardView} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return deleted;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Settings → Search sites', () => {
  it('shows every site with its state in words', async () => {
    setup([
      site(1, 'Alpha'),
      site(2, 'Beta', { state: 'paused', ...pause }),
      site(3, 'Gamma', { state: 'failing', ...pause }),
      site(4, 'Delta', { state: 'off' }),
    ]);
    const rows = await screen.findAllByTestId('search-site');
    const text = rows.map((r) => r.textContent);
    expect(text[0]).toMatch(/^AlphaWorkingRemove$/);
    expect(text[1]).toMatch(/BetaPaused.*skips it until .*2026/);
    expect(text[2]).toMatch(/GammaFailing.*errors since .*2026/);
    expect(text[3]).toMatch(/DeltaOff.*Switched off in Prowlarr/);
    // The list takes the place of step 7's own check; the rest of the form is the same.
    expect(screen.queryByTestId('indexers-status')).toBeNull();
    expect(screen.getByRole('link', { name: /Open Prowlarr/ }).getAttribute('href')).toBe(
      '/apps/prowlarr/',
    );
  });

  it('asks before it removes a site, says so once, and moves the focus to the list', async () => {
    const deleted = setup([site(1, 'Alpha'), site(2, 'Beta')]);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Beta' }));
    let dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Beta will be removed from Prowlarr');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(deleted).toEqual([]);
    const button = screen.getByRole('button', { name: 'Remove Beta' });
    await waitFor(() => expect(document.activeElement).toBe(button));

    fireEvent.click(button);
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    const done = await screen.findByText('Beta is removed.');
    expect(liveRegions(done)).toHaveLength(1);
    expect(deleted).toEqual(['/api/prowlarr/indexers/2']);
    expect(screen.getAllByTestId('search-site')).toHaveLength(1);
    expect(document.activeElement?.textContent).toBe('Your search sites');
  });

  it('keeps the site and says so when the removal fails', async () => {
    setup([site(1, 'Alpha')], { deleteStatus: 502 });
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Alpha' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }),
    );
    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't remove Alpha");
    expect(screen.getAllByTestId('search-site')).toHaveLength(1);
  });

  it('no sites and "Prowlarr isn\'t answering" are different messages', async () => {
    setup([]);
    expect(await screen.findByText('No search sites in Prowlarr yet.')).toBeTruthy();
    cleanup();
    setup(null);
    expect(await screen.findByText(/Prowlarr isn't answering right now/)).toBeTruthy();
    expect(screen.queryByText('No search sites in Prowlarr yet.')).toBeNull();
  });

  it('a site from the Usenet form links there; Usenet only has no torrent guide', async () => {
    setup([site(1, 'EasyArr – NZBgeek', { fromUsenetForm: true })], { method: 'usenet' });
    const link = await screen.findByRole('link', { name: 'Change in Usenet: EasyArr – NZBgeek' });
    expect(link.getAttribute('href')).toBe('/settings/usenet');
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /Open Prowlarr/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Open Usenet' })).toBeTruthy();
  });
});
