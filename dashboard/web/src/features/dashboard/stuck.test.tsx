import '~/lib/i18n';
import type { StuckItem } from '@easyarr/shared';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { liveRegions } from '~/test/live-regions';
import { StuckList } from './stuck';

const item = (over: Partial<StuckItem>): StuckItem => ({
  id: 'radarr:movie:7',
  kind: 'language',
  type: 'movie',
  title: 'Sintel (2010)',
  since: '2026-11-09T10:00:00Z',
  actions: ['accept', 'dismiss'],
  offer: { languages: ['English'], quality: 'WEBDL-1080p', sizeBytes: 4e9, seeders: 12 },
  ...over,
});

function renderList(items: StuckItem[], more = 0) {
  const posts: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      posts.push({ url, body: JSON.parse(String(init?.body ?? 'null')) });
      return new Response(JSON.stringify({ result: 'ok' }), {
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <StuckList items={items} more={more} />
    </QueryClientProvider>,
  );
  return posts;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Needs your attention (D-068)', () => {
  it('counts the ones that are not in the list (D-151)', () => {
    renderList([item({})], 4980);
    expect(screen.getByTestId('stuck-count').textContent).toBe('4981');
    expect(screen.getByText(/^And 4980 more\./)).toBeTruthy();
  });

  it('says why in plain words and only acts on a click', async () => {
    const posts = renderList([
      item({}),
      {
        id: 'radarr:queue:9',
        type: 'movie',
        since: '2026-11-09T11:00:00Z',
        kind: 'downloadProblem',
        title: 'Elephants Dream (2006)',
        detail: 'No files found are eligible for import',
        actions: ['replace', 'dismiss'],
      },
    ]);
    expect(screen.getByRole('heading', { name: /Needs your attention/ })).toBeTruthy();
    expect(
      screen.getByText(
        /Not available yet in the audio languages you need. There is a version in English/,
      ),
    ).toBeTruthy();
    expect(screen.getByText('12 people sharing it')).toBeTruthy();
    expect(screen.getByText(/No files found are eligible for import/)).toBeTruthy();
    expect(posts).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Download in English' }));
    await waitFor(() =>
      expect(posts).toEqual([{ url: '/api/stuck/radarr%3Amovie%3A7', body: { action: 'accept' } }]),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try another version' }));
    await waitFor(() => expect(posts.at(-1)?.body).toEqual({ action: 'replace' }));
  });

  it('announces a failed action once, without reading the whole list again', async () => {
    renderList([item({})]);
    expect(screen.getByRole('alert').textContent).toContain('Needs your attention');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'internal' }), { status: 500 })),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Download in English' }));
    const regions = liveRegions(
      await screen.findByText("That didn't work. The app didn't answer; try again in a minute."),
    );
    expect(regions).toHaveLength(1);
    expect(regions[0]?.textContent).toBe(
      "That didn't work. The app didn't answer; try again in a minute.",
    );
  });

  it('announces that an offer is gone', async () => {
    renderList([item({})]);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ result: 'changed' }), {
            headers: { 'content-type': 'application/json' },
          }),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Download in English' }));
    expect(liveRegions(await screen.findByText(/Something changed since/))).toHaveLength(1);
  });

  it('a click on something that is already gone only loads the list again', async () => {
    renderList([item({})]);
    const calls = vi.fn(async () => Response.json({ error: 'not_found' }, { status: 404 }));
    vi.stubGlobal('fetch', calls);
    fireEvent.click(screen.getByRole('button', { name: 'Download in English' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('region', { name: /Needs your/ })),
    );
    expect(calls).toHaveBeenCalledOnce();
    expect(screen.queryByText(/That didn't work/)).toBeNull();
  });

  it('shows nothing when nothing is stuck', () => {
    renderList([]);
    expect(screen.queryByRole('heading', { name: /Needs your attention/ })).toBeNull();
  });
});
