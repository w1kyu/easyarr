import '~/lib/i18n';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { WiringChecklist } from './checklist';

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
