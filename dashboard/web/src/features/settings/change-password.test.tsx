import '~/lib/i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { liveRegions } from '~/test/live-regions';
import { ChangePassword } from './change-password';

const NEW = 'new-purple-train-8';

function setup(status: number, body: unknown, pending = false) {
  const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ChangePassword username="owner" pending={pending} />
    </QueryClientProvider>,
  );
  return fetchMock;
}
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
function submit(password = NEW, confirm = password, current = 'old-river-lamp-3') {
  fireEvent.change(field('Current password'), { target: { value: current } });
  fireEvent.change(field('New password'), { target: { value: password } });
  fireEvent.change(field('Repeat new password'), { target: { value: confirm } });
  fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Settings → Account: change password', () => {
  it('checks the form before it sends anything', () => {
    const fetchMock = setup(200, {});
    submit('Password123!', 'other', '');
    expect(screen.getByText('Enter your current password.')).toBeTruthy();
    expect(document.activeElement).toBe(field('Current password'));
    expect(screen.getByText(/too easy to guess/)).toBeTruthy();
    submit(NEW, 'other');
    expect(screen.getByText("The passwords don't match.")).toBeTruthy();
    expect(field('Repeat new password').getAttribute('aria-invalid')).toBe('true');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('says it worked, once for screen readers, and empties the fields', async () => {
    const fetchMock = setup(200, { jellyfin: 'done', easyarr: 'done', jellyseerr: 'done' });
    submit();
    const line = await screen.findByText('Jellyfin: the new password counts now.');
    expect(liveRegions(line)).toHaveLength(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      current: 'old-river-lamp-3',
      password: NEW,
    });
    expect(field('Current password').value).toBe('');
    expect(field('New password').value).toBe('');
  });

  it('half way: says what happened per service and keeps the fields for a retry', async () => {
    setup(200, { jellyfin: 'unknown', easyarr: 'skipped', jellyseerr: 'skipped' }, true);
    expect(screen.getByText(/stopped half way/)).toBeTruthy();
    submit();
    expect(await screen.findByText(/Jellyfin didn't answer in time/)).toBeTruthy();
    expect(screen.getByTestId('password-result').children).toHaveLength(1);
    expect(field('New password').value).toBe(NEW);
  });

  it.each([
    [
      403,
      {
        error: 'wrong_password',
        issues: [{ path: 'current', message: 'settings.account.wrongCurrent' }],
      },
      /Jellyfin didn't accept this password/,
    ],
    [429, { error: 'too_many_tries' }, /Too many wrong passwords/],
    [502, { error: 'jellyfin_down' }, /EasyArr changed nothing/],
    [409, { error: 'restore_running' }, /A restore is running/],
    [500, { error: 'internal' }, /./],
  ])('HTTP %i is explained in plain words', async (status, body, text) => {
    setup(status, body);
    submit();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(text));
  });
});
