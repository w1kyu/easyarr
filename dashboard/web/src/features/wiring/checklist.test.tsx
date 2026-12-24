import '~/lib/i18n';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { WiringChecklist } from './checklist';

afterEach(cleanup);

it('Jellyfin with another account: also says what to do when the name exists there', () => {
  render(
    <WiringChecklist
      rows={[
        {
          id: 'jellyfin.libraries',
          service: 'jellyfin',
          state: 'failed',
          error: {
            code: 'auth',
            service: 'jellyfin',
            message: 'Jellyfin was already set up with a different account',
            details: ['jellyfin_other_account'],
          },
        },
      ]}
    />,
  );
  const text = screen.getByText(/different account or password/).textContent;
  expect(text).toMatch(/If your EasyArr name is already there, give that user/);
  expect(text).toMatch(/If not, create/);
});

const failed = (
  id: string,
  code: 'auth' | 'disk_full' | 'disk_read_only',
  details: string[] = [],
) =>
  render(
    <WiringChecklist
      rows={[
        {
          id,
          service: 'cleanuparr',
          state: 'failed',
          error: { code, service: 'cleanuparr', message: 'x', details },
        },
      ]}
    />,
  );

it("Cleanuparr's lost password: says what helps, and that is not a restart (D-132)", () => {
  failed('cleanuparr.setup', 'auth', ['cleanuparr_password_lost']);
  const text = screen.getByText(/right password for Cleanuparr/).textContent;
  expect(text).toMatch(/backup from before this problem, restore it/);
  expect(text).toMatch(/If not, download a backup there, uninstall EasyArr/);
  expect(text).not.toMatch(/[Rr]estart/);
});

it.each([
  ['disk_full', /disk is full/],
  ['disk_read_only', /disk can't be written to/],
] as const)('%s is said as such, also in the steps with a text of their own', (code, text) => {
  failed('recyclarr.sync', code);
  expect(screen.getByText(text)).toBeTruthy();
});
