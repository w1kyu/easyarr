import '~/lib/i18n';
import type { WizardView } from '@easyarr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SettingsPage } from './settings-page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function open(path: string) {
  const view = {
    steps: [{ id: 'download', completed: true }],
    next: 'finish',
    answers: { download: { method: 'torrents' } },
    account: null,
    usenetSecrets: { servers: [], indexers: [] },
  } as unknown as WizardView;
  let endRun = () => {};
  const run = new Promise<void>((resolve) => (endRun = resolve));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.startsWith('/api/wiring/')) {
        await run;
        return new Response('event: x\ndata: {"type":"end","ok":true,"changes":0}\n\n');
      }
      return Response.json(url.startsWith('/api/wizard') ? view : {});
    }),
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <TooltipProvider>
        <RouterProvider
          router={createMemoryRouter([{ path: '/settings/:section', element: <SettingsPage /> }], {
            initialEntries: [path],
          })}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return endRun;
}

const press = (button: HTMLElement) => {
  button.focus();
  fireEvent.click(button);
};

it('"Repair connections" keeps the focus while it runs, and does not run twice', async () => {
  const endRun = open('/settings/advanced');
  const repair = await screen.findByRole<HTMLButtonElement>('button', {
    name: 'Repair connections',
  });
  press(repair);
  await waitFor(() => expect(repair.getAttribute('aria-disabled')).toBe('true'));
  expect(repair.disabled).toBe(false); // or the browser takes the focus away
  press(repair);
  const runs = vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/wiring/repair');
  expect(runs).toHaveLength(1);
  endRun();
  await waitFor(() => expect(repair.getAttribute('aria-disabled')).toBeNull());
});

it('after "Save" and back, the focus is on the heading of the section', async () => {
  const endRun = open('/settings/download');
  press(await screen.findByRole('button', { name: 'Save' }));
  await screen.findByTestId('settings-apply');
  const heading = screen.getByRole('heading', { level: 2 });
  expect(document.activeElement).toBe(heading);
  endRun();
  press(await screen.findByRole('button', { name: 'Change something else' }));
  expect(document.activeElement).toBe(heading);
});

it.each([
  ['auto-accept', 'switch', '/api/settings/auto-accept', { enabled: true }],
  ['recheck', 'combobox', '/api/settings/recheck', { hours: 24 }],
])(
  'a setting that did not load (%s) shows no value and can be tried again',
  async (id, role, url, saved) => {
    open('/settings/advanced');
    const answer = fetch;
    let down = true;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        if (input !== url) return answer(input, init);
        return down ? Response.json({ error: 'internal' }, { status: 500 }) : Response.json(saved);
      }),
    );
    const part = within(await screen.findByTestId(id));
    expect((await part.findByRole('alert')).textContent).toMatch(/couldn't load this setting/);
    expect(part.queryByRole(role)).toBeNull();
    down = false;
    fireEvent.click(part.getByRole('button', { name: 'Try again' }));
    expect(document.activeElement).toBe(screen.getByTestId(id));
    const control = await part.findByRole<HTMLSelectElement>(role);
    await waitFor(() =>
      expect(role === 'switch' ? control.ariaChecked : control.value).toBe(
        role === 'switch' ? 'true' : '24',
      ),
    );
  },
);

it.each([
  ['another job runs', '/api/wiring/run', 'wiring_running', 409, /already connecting the apps/],
  ['the end is not saved', '/api/wizard/finish', 'disk_full', 507, /disk is full/],
])('says why a saved change was not applied when %s', async (_, url, error, status, reason) => {
  const endRun = open('/settings/download');
  const answer = fetch;
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) =>
      input === url ? Response.json({ error }, { status }) : answer(input, init),
    ),
  );
  endRun();
  press(await screen.findByRole('button', { name: 'Save' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(reason);
  // There is no list with a failed step to look at.
  expect(screen.getByTestId('settings-apply').textContent).not.toMatch(/list below/);
});

it('keeps what the user typed when the connection drops for a moment', async () => {
  open('/settings/download');
  const usenet = await screen.findByRole('radio', { name: 'Usenet' });
  fireEvent.click(usenet);
  expect(usenet.getAttribute('aria-checked') ?? String((usenet as HTMLInputElement).checked)).toBe(
    'true',
  );
  // The laptop wakes up: the browser is online again, but the Umbrel isn't reachable yet.
  const down = vi.fn(async () => Promise.reject(new TypeError('Failed to fetch')));
  vi.stubGlobal('fetch', down);
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
  act(() => {
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
  });
  await waitFor(() => expect(down).toHaveBeenCalled());
  await act(async () => new Promise((r) => setTimeout(r, 20)));
  expect(screen.queryByText(/couldn't load your setup progress/)).toBeNull();
  expect(screen.getByRole('radio', { name: 'Usenet' })).toBe(usenet);
});
