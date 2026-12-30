// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ADAM, aHouseholdList, aRow, EWA } from '@/testing/household-list';
import { plain } from '@/testing/spaces';
import messages from '../../../../messages/en.json';
import { HouseholdLists } from './household-lists';

const texts = messages.shoppingLists;
const far = messages.farBeyond;

/** Spinach by the handful of 30 g: 7 needed, 2 of them at home. */
const spinach = aRow({
  name: 'Spinach',
  category: 'vegetables',
  totalQuantity: 7,
  unit: 'piece',
  displayUnit: 'handful',
  gramsPerPiece: 30,
  alreadyHaveQuantity: 2,
  toBuyQuantity: 5,
  shares: [],
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('an amount far beyond a row, typed in grams and put right once the row is closed', () => {
  it('leaves what is at home as the server has it', async () => {
    const list = aHouseholdList([spinach]);
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      Promise.resolve((path === '/household-lists' ? [list] : { items: [] }) as never),
    );
    const patch = vi.spyOn(api, 'patch').mockResolvedValue(list as never);
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <HouseholdLists
            profiles={[ADAM, EWA] as Profile[]}
            open
            onFold={() => undefined}
            opened={list.id}
            onOpen={() => undefined}
          />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    const pencil = await screen.findByRole('button', { name: 'Amounts of Spinach' });
    const row = () => plain(pencil.closest('li')!.textContent);
    expect(row()).toContain('at home 2 handfuls');
    await userEvent.click(pencil);
    await userEvent.click(
      within(screen.getByRole('group', { name: texts.amountsIn })).getByRole('button', {
        name: 'g',
      }),
    );
    await userEvent.type(
      screen.getByRole('spinbutton', { name: new RegExp(`^${texts.bought}`) }),
      '7500',
    );
    // The pencil closes the row; the field left asks about what it holds.
    await userEvent.click(pencil);
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: far.title })).getByRole('button', {
        name: far.change,
      }),
    );

    expect(patch).not.toHaveBeenCalled();
    expect(row()).toContain('at home 2 handfuls');
    // Nor does a tick send anything of the amounts.
    await userEvent.click(screen.getByRole('checkbox', { name: 'Spinach' }));
    expect(patch).toHaveBeenCalledExactlyOnceWith(expect.any(String), { checked: true });
  });
});
