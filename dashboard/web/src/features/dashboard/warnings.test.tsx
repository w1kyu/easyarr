import '~/lib/i18n';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, it } from 'vitest';
import { WarningsBanner } from './warnings';

afterEach(cleanup);

it.each([
  ['diskFull', 'The disk is full', /Delete things you don't need/],
  ['diskReadOnly', "The disk can't be written to", /restart your Umbrel/],
] as const)('%s: says what is wrong, what to do, and offers help', (code, title, todo) => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <WarningsBanner warnings={[{ code }]} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const alert = screen.getByRole('alert');
  expect(alert.textContent).toContain(title);
  expect(alert.textContent).toMatch(todo);
  expect(screen.getByRole('button', { name: /AI/ })).toBeTruthy();
});
