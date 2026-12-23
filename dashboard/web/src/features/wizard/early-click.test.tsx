import '~/lib/i18n';
import { nextWizardStep, visibleWizardSteps, type WizardView } from '@easyarr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { SettingsPage } from '~/features/settings/settings-page';
import { TooltipProvider } from '@/components/ui/tooltip';
import { WizardPage } from './wizard-page';

// The code of these steps loads when they open; here it waits for the test.
const code = vi.hoisted(() => {
  const gate = () => {
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => (arrive = resolve));
    return { arrived, arrive };
  };
  return { account: gate(), vpn: gate() };
});
vi.mock('./steps/account', async (original) => {
  await code.account.arrived;
  return original();
});
vi.mock('./steps/vpn', async (original) => {
  await code.vpn.arrived;
  return original();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderAt(path: string, completed: string[]) {
  const answers = { download: { method: 'torrents' } } as WizardView['answers'];
  const view = {
    steps: visibleWizardSteps(answers).map((id) => ({ id, completed: completed.includes(id) })),
    next: nextWizardStep(answers, completed),
    answers,
    account: null,
    usenetSecrets: { servers: [], indexers: [] },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      Response.json(
        url === '/api/wizard' ? view : url === '/api/vpn/config' ? { config: null } : {},
      ),
    ),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <RouterProvider
          router={createMemoryRouter(
            [
              { path: '/setup/:stepId', element: <WizardPage /> },
              { path: '/settings/:section', element: <SettingsPage /> },
            ],
            { initialEntries: [path] },
          )}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

const off = (b: HTMLButtonElement) => b.disabled || b.ariaDisabled === 'true';
const button = (name: string) => screen.findByRole<HTMLButtonElement>('button', { name });

it('the main button waits for the form of its step, or an early click would be lost', async () => {
  renderAt('/setup/account', ['welcome', 'system']);
  expect(off(await button('Next'))).toBe(true);
  await act(async () => code.account.arrive());
  await waitFor(async () => expect(off(await button('Next'))).toBe(false));
  expect((await button('Next')).form).not.toBeNull();
});

it('Settings: "Save" waits for the form too', async () => {
  renderAt('/settings/vpn', ['welcome', 'system', 'account', 'download']);
  expect(off(await button('Save'))).toBe(true);
  await act(async () => code.vpn.arrive());
  await waitFor(async () => expect(off(await button('Save'))).toBe(false));
  expect((await button('Save')).form).not.toBeNull();
});
