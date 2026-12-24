import '~/lib/i18n';
import {
  accountInputSchema,
  usenetAnswersSchema,
  usenetInputSchema,
  canOpenWizardStep,
  evaluateSystem,
  nextWizardStep,
  visibleWizardSteps,
  type SystemInfo,
  type VpnTestView,
  type WizardAnswers,
  type WizardView,
} from '@easyarr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { liveRegions } from '~/test/live-regions';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SetupIndex, WizardPage } from './wizard-page';

/** A tiny in-memory stand-in for the server's wizard API, using the same shared rules. */
const vpnTestOk: VpnTestView = {
  ok: true,
  at: '2026-10-31T12:00:00Z',
  code: null,
  publicIp: '185.159.157.10',
  country: 'Netherlands',
  homeIpHidden: true,
  portForwarding: { mode: 'auto', port: 51413, state: 'active' },
  problemLine: null,
};

function fakeServer(info: SystemInfo) {
  const db = {
    completed: [] as string[],
    answers: {} as WizardAnswers,
    account: null as null | { username: string },
    vpn: null as null | Record<string, unknown>,
    vpnConnection: 'connected' as string,
    vpnRunningFor: 5,
    settingsLost: false,
    diskError: null as 'disk_full' | 'disk_read_only' | null,
    /** The system check, the VPN configuration and the search sites wait for this. */
    reading: Promise.resolve(),
    /** Saving a VPN configuration waits for this. */
    vpnSaving: Promise.resolve(),
    vpnTest: 'ok' as 'ok' | 'unreachable' | 'http500' | 'disk_full',
    prowlarrCount: 0,
    /** Server-sent events the fake wiring run sends. */
    wiringEvents: [] as unknown[],
    wiringRunning: false,
    /** When set, a wiring run answers only once this resolves. */
    wiringHold: null as Promise<void> | null,
    secrets: { servers: [] as string[], indexers: [] as string[] },
  };
  const posts: { step: string; body: unknown }[] = [];
  const vpnPosts: { url: string; body: unknown }[] = [];
  const view = (): WizardView => ({
    steps: visibleWizardSteps(db.answers).map((id) => ({
      id,
      completed: db.completed.includes(id),
    })),
    next: nextWizardStep(db.answers, db.completed),
    answers: db.answers,
    account: db.account ? { ...db.account, hasPassword: true } : null,
    usenetSecrets: db.secrets,
    ...(db.settingsLost ? { settingsLost: true } : {}),
  });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (/^\/api\/(system-check|vpn\/config|prowlarr\/indexers)$/.test(url) && !init?.method) {
      await db.reading;
    }
    if (url === '/api/system-check') return json(evaluateSystem(info));
    if (url === '/api/wizard') return json(view());
    if (url === '/api/prowlarr/indexers')
      return json({
        reachable: true,
        count: db.prowlarrCount,
        torrent: db.prowlarrCount,
        sites: [],
      });
    if (url === '/api/usenet/test-server' || url === '/api/usenet/test-indexer') {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      vpnPosts.push({ url, body });
      if (String(body['host']).includes('/')) {
        const issues = [{ path: 'host', message: 'wizard.error.usenetHostInvalid' }];
        return json({ error: 'invalid', issues }, 400);
      }
      const secret = body['password'] ?? body['apiKey'];
      return json(
        secret === 'right'
          ? { ok: true, reason: 'ok' }
          : { ok: false, reason: 'auth', detail: 'Authentication failed' },
      );
    }
    if (url.startsWith('/api/diagnostics/ai-prompt')) {
      vpnPosts.push({ url, body: {} });
      return json({
        prompt: '[Context]\nI use EasyArr.\n[Question]\nWhat I was trying to do: ____',
        truncated: false,
      });
    }
    if (url === '/api/wiring') {
      return json({ running: db.wiringRunning, lastRun: null, ledger: [] });
    }
    if (url === '/api/wiring/run') {
      await db.wiringHold;
      const sse = db.wiringEvents.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join('');
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    if (url.startsWith('/api/vpn/')) {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      if (init?.method === 'POST') vpnPosts.push({ url, body });
      if (url === '/api/vpn/config' && init?.method === 'POST') {
        await db.vpnSaving;
        db.vpn = {
          provider: body['provider'],
          protocol: body['protocol'],
          locations: body['locations'],
          portForwarding: body['portForwarding'],
          forwardedPort: null,
          freePlan: false,
          fields: {},
          savedSecrets: ['wgPrivateKey'],
          lastTest: null,
          blocked: db.vpn?.['blocked'] ?? false,
        };
        return json({ config: db.vpn });
      }
      if (url === '/api/vpn/config') return json({ config: db.vpn });
      if (url === '/api/vpn/status') {
        return json({
          connection: db.vpnConnection,
          wrapper: 'running',
          provider: 'protonvpn',
          protocol: db.vpn?.['protocol'] ?? null,
          runningFor: db.vpnRunningFor,
        });
      }
      if (url === '/api/vpn/test' && db.vpnTest === 'disk_full') {
        return json({ error: 'disk_full' }, 507);
      }
      if (url === '/api/vpn/test' && db.vpnTest === 'http500') {
        return json({ error: 'internal' }, 500);
      }
      if (url === '/api/vpn/test' && db.vpnTest === 'unreachable') {
        return json({
          ok: false,
          at: '2026-10-31T12:00:00Z',
          code: 'unreachable',
          publicIp: null,
          country: null,
          homeIpHidden: null,
          portForwarding: { mode: 'auto', port: null, state: 'waiting' },
          problemLine: null,
        });
      }
      if (url === '/api/vpn/test') {
        if (db.vpn) Object.assign(db.vpn, { lastTest: vpnTestOk, blocked: false });
        return json(vpnTestOk);
      }
    }
    const step = url.replace('/api/wizard/', '') as keyof WizardAnswers;
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    posts.push({ step, body });
    if (db.diskError) return json({ error: db.diskError }, 507);
    if (!canOpenWizardStep(step, db.answers, db.completed)) {
      return json({ error: 'previous_steps_incomplete', issues: [] }, 409);
    }
    if (step === 'account') {
      const parsed = accountInputSchema.parse(body);
      db.account = { username: parsed.username };
      db.answers.account = { username: parsed.username };
    } else if (step === 'usenet') {
      const parsed = usenetInputSchema.parse(body);
      db.secrets = {
        servers: parsed.servers.map((x) => x.id),
        indexers: parsed.indexers.map((x) => x.id),
      };
      db.answers.usenet = usenetAnswersSchema.parse(parsed);
    } else {
      (db.answers as Record<string, unknown>)[step] = body;
    }
    if (!db.completed.includes(step)) db.completed.push(step);
    return json(view());
  });
  return { db, posts, vpnPosts, fetchMock };
}

function renderAt(path: string) {
  const router = createMemoryRouter(
    [
      { path: '/', element: <p>home</p> },
      { path: '/setup', element: <SetupIndex /> },
      { path: '/setup/:stepId', element: <WizardPage /> },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return router;
}

const GIB = 1024 ** 3;
const goodInfo: SystemInfo = {
  arch: 'x64',
  totalMemoryBytes: 24 * GIB,
  disk: { freeBytes: 5e12, totalBytes: 6e12 },
  gpu: { kind: 'dri', devices: ['/dev/dri/renderD128'] },
};

let server: ReturnType<typeof fakeServer>;
beforeEach(() => {
  server = fakeServer(goodInfo);
  vi.stubGlobal('fetch', server.fetchMock);
  window.scrollTo = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const next = () => fireEvent.click(screen.getByRole('button', { name: /^Next/ }));

/** Closes the open question with its "no" button: the focus must be back on `opener`. */
async function closesTo(opener: string | RegExp, no: string) {
  fireEvent.click(await screen.findByRole('button', { name: no }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const button = screen.getByRole('button', { name: opener });
  await waitFor(() => expect(document.activeElement).toBe(button));
}

describe('setup wizard', () => {
  it('walks through steps 1–5 and saves each one (VPN skipped)', async () => {
    const router = renderAt('/setup');
    await screen.findByRole('heading', { name: 'Welcome to EasyArr' });
    expect(screen.getByText('Step 1 of 7')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Restore from backup/ }).getAttribute('href')).toBe(
      '/restore',
    );
    fireEvent.click(screen.getByRole('button', { name: /Start setup/ }));

    await screen.findByRole('heading', { name: 'Checking your Umbrel' });
    await screen.findByText('Your Umbrel is ready for EasyArr.');
    expect(screen.getByTestId('system-memory').textContent).toContain('24.0 GB');
    next();

    await screen.findByRole('heading', { name: 'Create your account' });
    fireEvent.change(await screen.findByLabelText('Username'), { target: { value: 'kevin' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'summer-rain7' } });
    fireEvent.change(screen.getByLabelText('Repeat password'), {
      target: { value: 'summer-rain7' },
    });
    next();

    await screen.findByRole('heading', { name: 'How do you want to download?' });
    fireEvent.click(screen.getByRole('radio', { name: /Usenet/ }));
    next();

    await screen.findByRole('heading', { name: 'Protect your downloads with a VPN' });
    await screen.findByTestId('vpn-provider-protonvpn');
    fireEvent.click(await screen.findByRole('button', { name: /Skip for now/ }));
    await screen.findByRole('dialog');
    expect(server.posts.map((p) => p.step)).not.toContain('vpn');
    await closesTo(/Skip for now/, 'Set up a VPN now');
    fireEvent.click(screen.getByRole('button', { name: /Skip for now/ }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: /Skip — I'll set it up later/ }));

    // Usenet was chosen: step 6 comes next (8 steps now: no torrent indexer step).
    await waitFor(() => expect(router.state.location.pathname).toBe('/setup/usenet'));
    await screen.findByText('Step 6 of 8');
    expect(server.posts.map((p) => p.step)).toEqual([
      'welcome',
      'system',
      'account',
      'download',
      'vpn',
    ]);
    expect(server.posts[4]?.body).toEqual({ mode: 'skipped' });
    expect(server.posts[2]?.body).toEqual({ username: 'kevin', password: 'summer-rain7' });
    expect(server.db.answers.download).toEqual({ method: 'usenet' });
  });

  it('resumes where the user left off and refuses to skip ahead', async () => {
    server.db.completed = ['welcome', 'system'];
    server.db.answers = { welcome: { started: true }, system: { acknowledgedProblems: false } };
    const router = renderAt('/setup/download');
    await screen.findByRole('heading', { name: 'Create your account' });
    expect(router.state.location.pathname).toBe('/setup/account');
    expect(screen.getByText('Step 3 of 7')).toBeTruthy();
  });

  it('says why it asks again after a settings file was damaged (D-120)', async () => {
    server.db.settingsLost = true;
    renderAt('/setup');
    const notice = await screen.findByTestId('settings-lost');
    expect(notice.textContent).toContain('Use the same username and password as before');
    expect(within(notice).getByRole('link').getAttribute('href')).toBe('/restore');
  });

  it.each([
    ['disk_full', /Your Umbrel's disk is full/],
    ['disk_read_only', /Your Umbrel's disk can't be written to right now/],
  ] as const)('says %s when a step cannot be saved', async (code, text) => {
    server.db.diskError = code;
    renderAt('/setup');
    fireEvent.click(await screen.findByRole('button', { name: /Start setup/ }));
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('VPN step: pick a provider, connect, see the test result, continue', async () => {
    server.db.completed = ['welcome', 'system', 'account', 'download'];
    server.db.answers = { download: { method: 'torrents' } } as WizardAnswers;
    const router = renderAt('/setup/vpn');
    fireEvent.change(await screen.findByLabelText('Search VPN providers'), {
      target: { value: 'proton' },
    });
    expect(screen.queryByTestId('vpn-provider-mullvad')).toBeNull();
    fireEvent.click(screen.getByTestId('vpn-provider-protonvpn'));
    expect(document.activeElement).toBe(await screen.findByTestId('vpn-provider-name'));
    // WireGuard is pre-selected; Proton only needs the key.
    fireEvent.change(screen.getByLabelText('WireGuard private key'), {
      target: { value: 'wOEI9rqqbDwnN8/Bpp22sVz48T71vJ4fYmFWujulwUU=' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    const result = await screen.findByTestId('vpn-result', {}, { timeout: 5000 });
    expect(result.dataset['ok']).toBe('true');
    expect(result.textContent).toContain('185.159.157.10 (Netherlands)');
    expect(result.textContent).toContain('Your home IP is hidden');
    expect(result.textContent).toContain('port 51413');
    expect(server.vpnPosts[0]).toMatchObject({
      url: '/api/vpn/config',
      body: {
        provider: 'protonvpn',
        protocol: 'wireguard',
        portForwarding: true,
        fields: { wgPrivateKey: 'wOEI9rqqbDwnN8/Bpp22sVz48T71vJ4fYmFWujulwUU=' },
      },
    });
    await waitFor(() => expect(screen.getByRole('button', { name: /^Next/ })).toBeTruthy());
    next();
    await waitFor(() => expect(router.state.location.pathname).toBe('/setup/indexers'));
    expect(server.posts.at(-1)).toEqual({ step: 'vpn', body: { mode: 'configured' } });
  });

  it.each([
    ['unreachable', "Couldn't reach the VPN server"],
    ['http500', "The connection test didn't finish. Check that EasyArr is running and try again."],
    ['disk_full', /^Your Umbrel's disk is full/],
  ] as const)('VPN step: a failed test (%s) is announced once', async (vpnTest, text) => {
    server.db.completed = ['welcome', 'system', 'account', 'download'];
    server.db.answers = { download: { method: 'torrents' } } as WizardAnswers;
    server.db.vpnConnection = 'error';
    server.db.vpnTest = vpnTest;
    renderAt('/setup/vpn');
    fireEvent.click(await screen.findByTestId('vpn-provider-protonvpn'));
    fireEvent.change(await screen.findByLabelText('WireGuard private key'), {
      target: { value: 'wOEI9rqqbDwnN8/Bpp22sVz48T71vJ4fYmFWujulwUU=' },
    });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    const message = await screen.findByText(text, {}, { timeout: 5000 });
    const [region, ...outer] = liveRegions(message);
    expect(region?.getAttribute('role')).toBe('alert');
    expect(outer).toEqual([]);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('VPN step: after 30 s it hints at a wrong key and takes a new one at once (#14)', async () => {
    server.db.completed = ['welcome', 'system', 'account', 'download'];
    server.db.answers = { download: { method: 'torrents' } } as WizardAnswers;
    server.db.vpnConnection = 'connecting';
    renderAt('/setup/vpn');
    fireEvent.click(await screen.findByTestId('vpn-provider-protonvpn'));
    const key = await screen.findByLabelText('WireGuard private key');
    fireEvent.change(key, { target: { value: 'wOEI9rqqbDwnN8/Bpp22sVz48T71vJ4fYmFWujulwUU=' } });
    const connect = screen.getByRole<HTMLButtonElement>('button', { name: 'Connect' });
    fireEvent.click(connect);
    expect(liveRegions(await screen.findByTestId('vpn-connecting'))).toHaveLength(1);
    // Not read again every second.
    expect(screen.getByText(/^\(\d+ s\)$/).getAttribute('aria-hidden')).toBe('true');
    expect(connect.getAttribute('aria-disabled')).toBe('true');
    expect(connect.disabled).toBe(false); // or the browser takes the focus away
    expect(screen.queryByTestId('vpn-key-hint')).toBeNull();

    server.db.vpnRunningFor = 31;
    await screen.findByTestId('vpn-key-hint', {}, { timeout: 5000 });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(connect.getAttribute('aria-disabled')).toBeNull();

    server.db.vpnRunningFor = 1;
    fireEvent.change(key, { target: { value: 'yAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk=' } });
    fireEvent.click(connect);
    await waitFor(() => expect(screen.queryByTestId('vpn-key-hint')).toBeNull());
    const saved = server.vpnPosts.filter((x) => x.url === '/api/vpn/config');
    expect(
      saved.map((x) => (x.body as { fields: { wgPrivateKey: string } }).fields.wgPrivateKey[0]),
    ).toEqual(['w', 'y']);
    server.db.vpnConnection = 'connected';
    const result = await screen.findByTestId('vpn-result', {}, { timeout: 5000 });
    expect(result.dataset['ok']).toBe('true');
  }, 15_000);

  it('VPN step: while a new key is being saved, the old connection is not tested', async () => {
    server.db.completed = ['welcome', 'system', 'account', 'download'];
    server.db.answers = { download: { method: 'torrents' } } as WizardAnswers;
    server.db.vpnConnection = 'connecting';
    server.db.vpnRunningFor = 31;
    renderAt('/setup/vpn');
    fireEvent.click(await screen.findByTestId('vpn-provider-protonvpn'));
    const key = await screen.findByLabelText('WireGuard private key');
    fireEvent.change(key, { target: { value: 'wOEI9rqqbDwnN8/Bpp22sVz48T71vJ4fYmFWujulwUU=' } });
    const connect = screen.getByRole<HTMLButtonElement>('button', { name: 'Connect' });
    fireEvent.click(connect);
    await screen.findByTestId('vpn-key-hint', {}, { timeout: 5000 });

    let saved = () => {};
    server.db.vpnSaving = new Promise<void>((resolve) => (saved = resolve));
    fireEvent.click(connect);
    server.db.vpnConnection = 'error';
    const statusCalls = () =>
      server.fetchMock.mock.calls.filter(([url]) => url === '/api/vpn/status').length;
    const tests = () => server.vpnPosts.filter((x) => x.url === '/api/vpn/test').length;
    const before = statusCalls();
    // The second poll starts only after the page has seen the answer to the first one.
    await waitFor(() => expect(statusCalls()).toBeGreaterThan(before + 1), { timeout: 6000 });
    expect(tests()).toBe(0);

    server.db.vpnConnection = 'connected';
    saved();
    await screen.findByTestId('vpn-result', {}, { timeout: 5000 });
    expect(tests()).toBe(1);
  }, 20_000);

  it('validates the account form before sending anything', async () => {
    server.db.completed = ['welcome', 'system'];
    renderAt('/setup/account');
    await screen.findByRole('heading', { name: 'Create your account' });
    fireEvent.change(await screen.findByLabelText('Username'), { target: { value: 'k k' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Password123!' } });
    expect(screen.getByTestId('password-strength').dataset['score']).toBe('1');
    fireEvent.change(screen.getByLabelText('Repeat password'), { target: { value: 'other' } });
    next();
    await screen.findByText(/Use 2–32 letters/);
    expect(document.activeElement).toBe(screen.getByLabelText('Username'));
    expect(screen.getByText(/too easy to guess/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'summer-rain7' } });
    next();
    await screen.findByText("The passwords don't match.");
    expect(server.posts).toEqual([]);
  });

  it('Account step: a corrected field loses its red mark at once', async () => {
    server.db.completed = ['welcome', 'system'];
    renderAt('/setup/account');
    fireEvent.change(await screen.findByLabelText('Username'), { target: { value: 'k k' } });
    next();
    const username = screen.getByLabelText('Username');
    await waitFor(() => expect(username.getAttribute('aria-invalid')).toBe('true'));
    fireEvent.change(username, { target: { value: 'kevin' } });
    expect(username.getAttribute('aria-invalid')).toBeNull();
    expect(document.activeElement).toBe(username);
    expect(screen.getByLabelText('Password').getAttribute('aria-invalid')).toBe('true');
  });

  it('keeps a saved password when the fields stay empty', async () => {
    server.db.completed = ['welcome', 'system', 'account'];
    server.db.account = { username: 'kevin' };
    server.db.answers = { account: { username: 'kevin' } };
    renderAt('/setup/account');
    await screen.findByText(/isn't shown here for security reasons/);
    expect((screen.getByLabelText('Username') as HTMLInputElement).value).toBe('kevin');
    next();
    await waitFor(() =>
      expect(server.posts).toEqual([{ step: 'account', body: { username: 'kevin' } }]),
    );
  });

  it.each([
    ['system', 'Next', { acknowledgedProblems: false }],
    ['vpn', 'Skip for now', { mode: 'configured' }],
    ['indexers', 'Do this later', { mode: 'added' }],
  ] as const)('%s: a click before the state has loaded waits for it', async (step, name, body) => {
    doneUntil(step, 'torrents');
    server.db.vpn = {
      provider: 'pia',
      protocol: 'openvpn',
      locations: [],
      portForwarding: true,
      forwardedPort: null,
      freePlan: false,
      fields: {},
      savedSecrets: ['openvpnUser', 'openvpnPassword'],
      lastTest: vpnTestOk,
      blocked: false,
    };
    server.db.prowlarrCount = 1;
    let loaded = () => {};
    server.db.reading = new Promise((resolve) => (loaded = resolve));
    renderAt(`/setup/${step}`);
    const button = await screen.findByRole('button', { name });
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBeNull());
    fireEvent.click(button);
    loaded();
    await waitFor(() => expect(server.posts).toEqual([{ step, body }]));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('a ❌ in the system check needs "continue anyway"', async () => {
    server = fakeServer({ ...goodInfo, totalMemoryBytes: 2 * GIB });
    vi.stubGlobal('fetch', server.fetchMock);
    server.db.completed = ['welcome'];
    renderAt('/setup/system');
    await screen.findByText('Your Umbrel may struggle to run EasyArr.');
    expect(screen.getByTestId('system-memory').dataset['verdict']).toBe('error');
    next();
    await screen.findByText('Please confirm that you want to continue anyway.');
    expect(server.posts).toEqual([]);
    expect(document.activeElement).toBe(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('checkbox'));
    next();
    await waitFor(() =>
      expect(server.posts).toEqual([{ step: 'system', body: { acknowledgedProblems: true } }]),
    );
  });

  it('asks for a download method before continuing', async () => {
    server.db.completed = ['welcome', 'system', 'account'];
    renderAt('/setup/download');
    await screen.findByRole('heading', { name: 'How do you want to download?' });
    next();
    await screen.findByText('Please choose one of the options.');
    expect(server.posts).toEqual([]);
  });

  const doneUntil = (step: string, method: 'torrents' | 'usenet' | 'both') => {
    const all = [
      'welcome',
      'system',
      'account',
      'download',
      'vpn',
      'usenet',
      'indexers',
      'library',
    ];
    server.db.completed = all.slice(0, all.indexOf(step));
    server.db.answers = {
      welcome: { started: true },
      system: { acknowledgedProblems: false },
      account: { username: 'kevin' },
      download: { method },
      vpn: { mode: 'configured' },
    } as WizardAnswers;
  };

  it('Usenet step: explains provider vs indexer, tests, and sends secrets only when typed', async () => {
    doneUntil('usenet', 'usenet');
    renderAt('/setup/usenet');
    await screen.findByRole('heading', { name: 'Your Usenet accounts' });
    expect((await screen.findByTestId('usenet-explainer')).textContent).toContain('Provider');
    next();
    expect(await screen.findByText('Enter the server address from your provider.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Server address'));
    expect(screen.getByText("Enter the API key from the indexer's website.")).toBeTruthy();
    expect(server.posts.map((p) => p.step)).not.toContain('usenet');

    const card = within(screen.getByTestId('usenet-server-0'));
    fireEvent.change(card.getByLabelText('Server address'), {
      target: { value: 'https://news.example.com/' },
    });
    fireEvent.click(card.getByRole('button', { name: 'Test this provider' }));
    expect((await card.findByTestId('usenet-test-result')).textContent).toBe(
      'Enter only the server name, like news.example.com — no https:// and no slashes.',
    );
    fireEvent.change(card.getByLabelText('Server address'), {
      target: { value: 'news.example.com' },
    });
    fireEvent.change(card.getByLabelText('Username'), { target: { value: 'me' } });
    fireEvent.change(card.getByLabelText('Password'), { target: { value: 'wrong' } });
    fireEvent.click(card.getByRole('button', { name: 'Test this provider' }));
    expect((await card.findByTestId('usenet-test-result')).textContent).toContain('was refused');
    fireEvent.change(card.getByLabelText('Password'), { target: { value: 'right' } });
    // The old result was about the old password.
    await waitFor(() => expect(card.queryByTestId('usenet-test-result')).toBeNull());
    fireEvent.click(card.getByRole('button', { name: 'Test this provider' }));
    await waitFor(() =>
      expect(card.getByTestId('usenet-test-result').getAttribute('data-ok')).toBe('true'),
    );

    const ix = within(screen.getByTestId('usenet-indexer-0'));
    fireEvent.change(ix.getByLabelText('Indexer'), { target: { value: 'nzbgeek' } });
    expect((ix.getByLabelText('Address') as HTMLInputElement).value).toBe(
      'https://api.nzbgeek.info',
    );
    fireEvent.change(ix.getByLabelText('API key'), { target: { value: 'right' } });
    fireEvent.click(ix.getByRole('button', { name: 'Test this indexer' }));
    await ix.findByTestId('usenet-test-result');
    fireEvent.change(ix.getByLabelText('API key'), { target: { value: 'other' } });
    await waitFor(() => expect(ix.queryByTestId('usenet-test-result')).toBeNull());
    fireEvent.change(ix.getByLabelText('API key'), { target: { value: 'right' } });
    next();
    await waitFor(() => expect(server.posts.map((p) => p.step)).toContain('usenet'));
    const body = server.posts.find((p) => p.step === 'usenet')?.body as {
      servers: Record<string, unknown>[];
      indexers: Record<string, unknown>[];
    };
    expect(body.servers[0]).toMatchObject({
      host: 'news.example.com',
      port: 563,
      ssl: true,
      password: 'right',
    });
    expect(body.indexers[0]).toMatchObject({ preset: 'nzbgeek', name: 'NZBgeek', apiKey: 'right' });
  });

  it('Usenet step: a corrected field loses its red mark at once, and the focus stays', async () => {
    doneUntil('usenet', 'usenet');
    renderAt('/setup/usenet');
    fireEvent.click(await screen.findByRole('button', { name: 'Add another provider' }));
    next();
    const card = (n: number) => within(screen.getByTestId(`usenet-server-${n}`));
    const host = (n: number) => card(n).getByLabelText('Server address');
    await waitFor(() => expect(host(1).getAttribute('aria-invalid')).toBe('true'));
    const second = host(1);
    second.focus();
    fireEvent.change(second, { target: { value: 'news.example.com' } });
    expect(second.getAttribute('aria-invalid')).toBeNull();
    expect(document.activeElement).toBe(second);
    expect(host(0).getAttribute('aria-invalid')).toBe('true');
    // The second card moves up: it must not get the marks of the removed one.
    fireEvent.click(card(0).getByRole('button', { name: 'Remove' }));
    expect(host(0)).toBe(second);
    expect(second.getAttribute('aria-invalid')).toBeNull();
    expect(card(0).getByLabelText('Password').getAttribute('aria-invalid')).toBe('true');
  });

  it('Indexers step: "Do this later" until Prowlarr has one, then Next', async () => {
    doneUntil('indexers', 'torrents');
    const router = renderAt('/setup/indexers');
    await screen.findByRole('heading', { name: 'Add search sites for torrents' });
    expect(await screen.findByText('No search sites in Prowlarr yet.')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Open Prowlarr/ }).getAttribute('href')).toBe(
      '/apps/prowlarr/',
    );
    fireEvent.click(screen.getByRole('button', { name: /Do this later/ }));
    expect(await screen.findByText('Add search sites later?')).toBeTruthy();
    await closesTo(/Do this later/, 'Add them now');

    server.db.prowlarrCount = 2;
    fireEvent.click(screen.getByRole('button', { name: /Check again/ }));
    expect(await screen.findByText(/Prowlarr has 2 search sites/)).toBeTruthy();
    await waitFor(() => screen.getByRole('button', { name: /^Next/ }));
    next();
    await waitFor(() => expect(router.state.location.pathname).toBe('/setup/library'));
    expect(server.posts.at(-1)).toEqual({ step: 'indexers', body: { mode: 'added' } });
  });

  it('Indexers step: a failed question to Prowlarr is not "no search sites"', async () => {
    doneUntil('indexers', 'torrents');
    server.db.reading = Promise.reject(new Error('connection lost'));
    server.db.reading.catch(() => {});
    renderAt('/setup/indexers');
    expect(await screen.findByText(/Prowlarr isn't answering right now/)).toBeTruthy();
    server.db.reading = Promise.resolve();
    fireEvent.click(screen.getByRole('button', { name: /Check again/ }));
    expect(await screen.findByText('No search sites in Prowlarr yet.')).toBeTruthy();
  });

  it('What do you want?: at least one library, language and quality are saved', async () => {
    doneUntil('library', 'torrents');
    server.db.completed.push('indexers');
    renderAt('/setup/library');
    await screen.findByRole('heading', { name: 'What do you want?' });
    for (const name of ['Movies', 'TV shows', 'Music'])
      fireEvent.click(screen.getByRole('switch', { name }));
    next();
    expect(await screen.findByText('Choose at least one: movies, shows or music.')).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: 'Movies' }));
    // Audio default: Original, then English. Add German, move it to the top, make it a must-have.
    fireEvent.change(screen.getByLabelText('Add an audio language'), { target: { value: 'de' } });
    fireEvent.click(screen.getByRole('button', { name: 'Move German up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move German up' }));
    fireEvent.click(screen.getByRole('switch', { name: 'German is a must-have' }));
    const audio = screen.getByRole('list', { name: 'Audio languages, best first' });
    fireEvent.click(within(audio).getByRole('button', { name: 'Remove English' }));
    // Subtitles: drop the default English, add German.
    const subs = screen.getByRole('list', { name: 'Subtitle languages, best first' });
    fireEvent.click(within(subs).getByRole('button', { name: 'Remove English' }));
    expect(screen.getByText('No subtitles.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Add a subtitle language'), { target: { value: 'de' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Save space' }));
    expect(screen.getByRole('radio', { name: 'Balanced' }).getAttribute('aria-checked')).toBe(
      'false',
    );
    next();
    await waitFor(() => expect(server.posts.at(-1)?.step).toBe('library'));
    expect(server.posts.at(-1)?.body).toEqual({
      libraries: { movies: true, tv: false, music: false },
      audio: [
        { code: 'de', required: true },
        { code: 'original', required: false },
      ],
      subtitles: [{ code: 'de', required: false }],
      language: 'de',
      quality: 'small',
    });
  });

  it('What do you want?: the focus stays on the page when languages move or go', async () => {
    doneUntil('library', 'torrents');
    server.db.completed.push('indexers');
    renderAt('/setup/library');
    const press = (name: string) => {
      const button = screen.getByRole<HTMLButtonElement>('button', { name });
      button.focus();
      fireEvent.click(button);
      return button;
    };
    const audio = await screen.findByRole('list', { name: 'Audio languages, best first' });
    const order = () =>
      [...audio.querySelectorAll('li')].map((li) => li.getAttribute('data-language'));
    expect(order()).toEqual(['original', 'en']);
    const up = press('Move Original language up');
    expect(order()).toEqual(['original', 'en']);
    expect(up.disabled).toBe(false); // or the browser takes the focus away
    press('Move Original language down');
    expect(order()).toEqual(['en', 'original']);
    press('Remove Original language');
    expect(document.activeElement?.id).toBe('library-audio');
  });

  it('VPN step: "Test again" goes away, the focus goes to the progress in its place', async () => {
    server.db.completed = ['welcome', 'system', 'account', 'download'];
    server.db.answers = { download: { method: 'torrents' } } as WizardAnswers;
    renderAt('/setup/vpn');
    fireEvent.click(await screen.findByTestId('vpn-provider-protonvpn'));
    fireEvent.change(await screen.findByLabelText('WireGuard private key'), {
      target: { value: 'wOEI9rqqbDwnN8/Bpp22sVz48T71vJ4fYmFWujulwUU=' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    const again = await screen.findByRole('button', { name: /Test again/ }, { timeout: 5000 });
    again.focus();
    fireEvent.click(again);
    expect(again.isConnected).toBe(false);
    const place = document.activeElement as HTMLElement;
    expect(place).not.toBe(document.body);
    const next = await within(place).findByRole(
      'button',
      { name: /Test again/ },
      { timeout: 5000 },
    );
    expect(place.contains(next)).toBe(true);
  }, 15_000);

  const finishedSteps = () => {
    doneUntil('library', 'torrents');
    server.db.completed.push('indexers', 'library');
  };

  it('Finish: live checklist, then the "what now" tour and the dashboard', async () => {
    finishedSteps();
    server.db.wiringEvents = [
      { type: 'start', mode: 'run', steps: [{ id: 'sonarr.connect', service: 'sonarr' }] },
      { type: 'step', step: 'sonarr.connect', service: 'sonarr', state: 'done', changes: 2 },
      { type: 'end', ok: true, changes: 2 },
    ];
    const router = renderAt('/setup/finish');
    await screen.findByRole('heading', { name: 'Connect everything' });
    expect(screen.getByTestId('finish-summary')).toBeTruthy();
    expect(screen.getByTestId('finish-status').getAttribute('role')).toBe('status');
    fireEvent.click(screen.getByRole('button', { name: /^Connect everything/ }));
    expect((await screen.findByTestId('finish-tour')).textContent).toContain(
      'Everything is connected',
    );
    // The region was there before the run, so a screen reader says the result.
    expect(screen.getByTestId('finish-status').textContent).toBe('Everything is connected');
    expect(screen.getByRole('link', { name: /Open the request page/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Go to my dashboard/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(server.posts.at(-1)).toEqual({ step: 'finish', body: { result: 'ok' } });
  });

  it('Finish: a reload during a run shows its steps again, without a press', async () => {
    finishedSteps();
    server.db.wiringRunning = true;
    server.db.wiringEvents = [
      { type: 'start', mode: 'run', steps: [{ id: 'sonarr.connect', service: 'sonarr' }] },
      { type: 'step', step: 'sonarr.connect', service: 'sonarr', state: 'failed' },
      { type: 'end', ok: false, changes: 0 },
    ];
    renderAt('/setup/finish');
    expect(await screen.findByTestId('wiring-step-sonarr.connect')).toBeTruthy();
    expect(screen.queryByTestId('finish-summary')).toBeNull();
  });

  it('Finish: the end of a run someone left is not shown over the run they came back to', async () => {
    finishedSteps();
    server.db.wiringEvents = [{ type: 'end', ok: false, changes: 0 }];
    let end = () => {};
    server.db.wiringHold = new Promise((r) => (end = r));
    const router = renderAt('/setup/finish');
    fireEvent.click(await screen.findByRole('button', { name: /^Connect everything/ }));
    await act(() => router.navigate('/setup/library'));
    server.db.wiringRunning = true;
    server.db.wiringHold = new Promise(() => {});
    await act(() => router.navigate('/setup/finish'));
    const status = await screen.findByTestId('finish-status');
    await waitFor(() => expect(status.textContent).not.toBe(''));
    await act(async () => {
      end();
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByTestId('finish-failed')).toBeNull();
    expect(status.textContent).not.toBe('');
  });

  it('Finish with Music only: the tour names Lidarr, not the request page', async () => {
    finishedSteps();
    server.db.answers.library = {
      libraries: { movies: false, tv: false, music: true },
      language: 'en',
      audio: [{ code: 'en', required: false }],
      subtitles: [],
      quality: 'balanced',
    };
    server.db.wiringEvents = [{ type: 'end', ok: true, changes: 0 }];
    renderAt('/setup/finish');
    expect((await screen.findByTestId('finish-summary')).textContent).not.toContain('request page');
    fireEvent.click(screen.getByRole('button', { name: /^Connect everything/ }));
    await screen.findByTestId('finish-tour');
    expect(screen.queryByRole('link', { name: /Open the request page/ })).toBeNull();
    expect(screen.getByRole('link', { name: /Open Lidarr/ }).getAttribute('href')).toBe(
      '/apps/lidarr/',
    );
  });

  it('a VPN that shows the home address: the wizard says that downloads are stopped (D-147, D-156)', async () => {
    finishedSteps();
    server.db.vpn = {
      provider: 'custom',
      protocol: 'wireguard',
      locations: [],
      portForwarding: false,
      forwardedPort: null,
      freePlan: false,
      fields: {},
      savedSecrets: ['wgConfig'],
      // New settings after a test that saw the home address: not tested yet, still stopped.
      lastTest: null,
      blocked: true,
    };
    server.db.answers.vpn = { mode: 'skipped' };
    renderAt('/setup/vpn');
    await screen.findByTestId('vpn-skip-note');
    fireEvent.click(await screen.findByRole('button', { name: /Skip for now/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('EasyArr has stopped all downloads and searches');
    expect(dialog.textContent).not.toContain('Nothing leaks');
    expect(screen.getByTestId('vpn-skip-note').textContent).not.toContain('switched off');
    // The saved VPN still runs while another provider is only picked.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Set up a VPN now' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Other provider' }));
    fireEvent.click(await screen.findByRole('button', { name: /Mullvad/ }));
    await screen.findByRole('heading', { name: /Mullvad/ });
    expect(screen.getByTestId('vpn-skip-note').textContent).toContain(
      'EasyArr has stopped all downloads and searches',
    );
    cleanup();

    // Also when the VPN passed before and a later test saw the home address.
    server.db.vpn['lastTest'] = {
      ...vpnTestOk,
      ok: false,
      code: 'homeIpVisible',
      homeIpHidden: false,
    };
    server.db.answers.vpn = { mode: 'configured' };
    server.db.wiringEvents = [{ type: 'end', ok: true, changes: 0 }];
    renderAt('/setup/finish');
    fireEvent.click(await screen.findByRole('button', { name: /^Connect everything/ }));
    const tour = await screen.findByTestId('finish-tour');
    await waitFor(() =>
      expect(tour.textContent).toContain('EasyArr has stopped all downloads and searches'),
    );
    expect(tour.textContent).not.toContain('switched off');
  });

  it('Finish: an answer changed during the run: says so and offers to connect again', async () => {
    finishedSteps();
    server.db.wiringEvents = [{ type: 'end', ok: true, changes: 0 }];
    renderAt('/setup/finish');
    await screen.findByRole('heading', { name: 'Connect everything' });
    fireEvent.click(screen.getByRole('button', { name: /^Connect everything/ }));
    await screen.findByTestId('finish-tour');
    const answer = fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) =>
        input === '/api/wizard/finish'
          ? Response.json({ error: 'answers_changed' }, { status: 409 })
          : answer(input, init),
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: /Go to my dashboard/ }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/answer was changed/);
    expect(screen.getByRole('button', { name: /^Connect everything/ })).toBeTruthy();
  });

  it('Finish: a failed step is explained in plain words, with Retry and "Finish anyway"', async () => {
    finishedSteps();
    server.db.wiringEvents = [
      {
        type: 'start',
        mode: 'run',
        steps: [
          { id: 'recyclarr.sync', service: 'recyclarr' },
          { id: 'radarr.connect', service: 'radarr' },
          { id: 'sonarr.languages', service: 'sonarr' },
        ],
      },
      {
        type: 'step',
        step: 'sonarr.languages',
        service: 'sonarr',
        state: 'failed',
        error: {
          code: 'invalid_response',
          service: 'sonarr',
          message: 'quality profile not found',
          details: ['quality_profile_missing'],
        },
      },
      {
        type: 'step',
        step: 'recyclarr.sync',
        service: 'recyclarr',
        state: 'failed',
        error: { code: 'http', service: 'recyclarr', message: 'sync failed', details: [] },
      },
      {
        type: 'step',
        step: 'radarr.connect',
        service: 'radarr',
        state: 'failed',
        error: { code: 'unreachable', service: 'radarr', message: 'refused', details: [] },
      },
      { type: 'end', ok: false, changes: 0 },
    ];
    renderAt('/setup/finish');
    await screen.findByRole('heading', { name: 'Connect everything' });
    fireEvent.click(screen.getByRole('button', { name: /^Connect everything/ }));
    expect(await screen.findByTestId('finish-failed')).toBeTruthy();
    // A screen reader says each step once, with its name.
    const row = screen.getByTestId('wiring-step-radarr.connect');
    expect(row.getAttribute('aria-atomic')).toBe('true');
    expect(liveRegions(row)).toHaveLength(1);
    expect(liveRegions(screen.getByText(/Some steps didn't work/))).toHaveLength(1);
    expect(screen.getByText(/TRaSH guides/)).toBeTruthy();
    expect(screen.getByText(/Radarr isn't answering yet/)).toBeTruthy();
    expect(screen.getByText(/Sonarr has no quality profile yet/)).toBeTruthy();
    // Get help with AI: preview, the user's own words, copy, open a chat.
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    fireEvent.click(screen.getByRole('button', { name: /Get help with AI/ }));
    const preview = await screen.findByTestId('ai-help-preview');
    const asked = server.vpnPosts.find((p) => p.url.startsWith('/api/diagnostics/ai-prompt'));
    const q = new URL(asked?.url ?? '', 'http://x').searchParams;
    expect(q.get('context')).toBe('finish');
    expect(q.get('error')).toMatch(/Radarr.*refused/);
    expect((preview as HTMLTextAreaElement).value).toMatch(/What I was trying to do: ____$/);
    fireEvent.change(screen.getByLabelText('What I was trying to do'), {
      target: { value: 'finish setup, my mail is me@example.com' },
    });
    expect((preview as HTMLTextAreaElement).value).toMatch(
      /What I was trying to do: finish setup, my mail is \[REDACTED:email\]$/,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
    expect(execCommand).toHaveBeenCalledWith('copy');
    fireEvent.click(screen.getByRole('button', { name: 'Claude' }));
    expect(open).toHaveBeenCalledWith('https://claude.ai/new', '_blank', 'noopener,noreferrer');
    open.mockRestore();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('ai-help-dialog')).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Finish anyway' }));
    await closesTo('Finish anyway', 'Stay and fix it');
    fireEvent.click(screen.getByRole('button', { name: 'Finish anyway' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Finish anyway', hidden: false }));
    await waitFor(() =>
      expect(server.posts.at(-1)).toEqual({ step: 'finish', body: { result: 'problems' } }),
    );
  });
});
