import '~/lib/i18n';
import type { VpnConfigView, WizardView } from '@easyarr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { STEP_UI } from '~/features/wizard/steps';
import { VpnStep } from '~/features/wizard/steps/vpn';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const config: VpnConfigView = {
  provider: 'mullvad',
  protocol: 'wireguard',
  locations: [],
  portForwarding: false,
  forwardedPort: null,
  freePlan: false,
  fields: {},
  savedSecrets: ['wgPrivateKey'],
  lastTest: {
    ok: true,
    at: '2026-12-24T05:00:00Z',
    code: null,
    publicIp: '203.0.113.7',
    country: 'Sweden',
    homeIpHidden: true,
    portForwarding: { mode: 'off', port: null, state: 'off' },
    problemLine: null,
  },
  blocked: false,
};
const failed = () => Response.json({ error: 'internal' }, { status: 500 });

function open(answer: (url: string) => Response, inSettings: boolean) {
  const calls = vi.fn<typeof fetch>(async (url) => answer(String(url)));
  vi.stubGlobal('fetch', calls);
  const Label = STEP_UI.vpn.NextLabel;
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <TooltipProvider>
        <MemoryRouter>
          <VpnStep
            formId="f"
            view={{} as WizardView}
            onSaved={() => undefined}
            inSettings={inSettings}
          />
          <button type="submit" form="f" data-testid="next">
            {Label && <Label />}
          </button>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return calls;
}

it('does not offer to skip a VPN whose settings could not be loaded', async () => {
  let down = true;
  const calls = open((url) => {
    if (url !== '/api/vpn/config') return Response.json({});
    return down ? failed() : Response.json({ config });
  }, false);
  const next = screen.getByTestId('next');
  expect((await screen.findByRole('alert')).textContent).toMatch(/Couldn't load your VPN settings/);
  expect(screen.queryByTestId('vpn-skip-note')).toBeNull();
  expect(next.textContent).toBe('Try again');
  await act(async () => void fireEvent.click(next));
  await screen.findByRole('alert');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  // It answers again: "Try again" loads the settings and saves nothing yet.
  down = false;
  await act(async () => void fireEvent.click(next));
  await waitFor(() => expect(next.textContent).toBe('Next'));
  expect(calls.mock.calls.some(([url]) => url === '/api/wizard/vpn')).toBe(false);
  // The VPN that works is then saved as such, not as skipped.
  fireEvent.click(next);
  await waitFor(() =>
    expect(calls.mock.calls.find(([url]) => url === '/api/wizard/vpn')?.[1]?.body).toMatch(
      /"mode":"configured"/,
    ),
  );
});

it('says so when EasyArr stops answering while the VPN connects', async () => {
  let down = true;
  open((url) => {
    if (url === '/api/vpn/config') return Response.json({ config });
    if (url === '/api/vpn/status' && down) return failed();
    return Response.json({ connection: 'connecting', wrapper: 'running', problem: null });
  }, true);
  expect((await screen.findByRole('alert')).textContent).toMatch(/isn't answering/);
  // It asks again every 2 seconds, and the message goes when an answer comes.
  down = false;
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull(), { timeout: 4000 });
});

it('says so when the chosen VPN file is too big, and keeps what is there', async () => {
  open(
    (url) =>
      Response.json(
        url === '/api/vpn/config'
          ? {
              config: {
                ...config,
                provider: 'custom',
                fields: { wgConfig: '[Interface]' },
                savedSecrets: [],
                lastTest: null,
              },
            }
          : {},
      ),
    true,
  );
  const text = await screen.findByLabelText<HTMLTextAreaElement>('WireGuard file (.conf)');
  const input = screen.getByLabelText<HTMLInputElement>('Choose a file instead');
  const pick = (content: string) =>
    fireEvent.change(input, { target: { files: [new File([content], 'vpn.conf')] } });
  pick('x'.repeat(200_001));
  expect((await screen.findByRole('alert')).textContent).toMatch(/too big/);
  expect(text.value).toBe('[Interface]');
  pick('[Interface]\n[Peer]');
  await waitFor(() => expect(text.value).toBe('[Interface]\n[Peer]'));
  expect(screen.queryByRole('alert')).toBeNull();
});
