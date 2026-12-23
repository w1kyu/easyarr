import '~/lib/i18n';
import type { WizardView } from '@easyarr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import { RouterProvider } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { router } from './router';

afterEach(() => vi.unstubAllGlobals());

it('the browser tab says where you are, page name first', async () => {
  const view = {
    steps: ['welcome', 'system', 'account', 'download'].map((id) => ({ id, completed: true })),
    next: 'download',
    answers: { download: { method: 'torrents' } },
    account: null,
    usenetSecrets: { servers: [], indexers: [] },
  } as unknown as WizardView;
  vi.stubGlobal('scrollTo', () => undefined);
  vi.stubGlobal('fetch', (url: string) =>
    Promise.resolve(Response.json(url === '/api/wizard' ? view : {})),
  );
  document.title = 'EasyArr';
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  for (const [path, title] of [
    ['/setup/welcome', 'Welcome to EasyArr'],
    ['/setup/account', 'Create your account'],
    ['/settings', 'Settings'],
    ['/settings/about', 'About'],
    ['/restore', 'Restore from a backup'],
    ['/help', 'Help'],
    ['/help/usenet-101', 'Usenet 101'],
    ['/unavailable/sonarr', "Sonarr isn't answering right now"],
    ['/nope', 'Page not found'],
  ] as const) {
    await act(() => router.navigate(path));
    // The first pages load their code on demand, which is slow on a busy machine.
    await waitFor(() => expect(document.title).toBe(`${title} · EasyArr`), { timeout: 10_000 });
  }
}, 30_000);
