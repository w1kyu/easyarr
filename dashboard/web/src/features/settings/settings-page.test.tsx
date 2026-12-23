import '~/lib/i18n';
import type { WizardView } from '@easyarr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SettingsPage } from './settings-page';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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
    <QueryClientProvider client={new QueryClient()}>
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
