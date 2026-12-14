// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ingredient } from '@diet-app/shared';
import { api } from '@/lib/api';
import { aPublicConfig } from '@/testing/public-config';
import en from '../../../../messages/en.json';
import { AddEntryDialog } from './add-entry-dialog';

const texts = en.diary;
const NBSP = '\u00a0';

const SPINACH = {
  id: '44444444-4444-4444-8444-444444444444',
  name: 'Spinach',
  canonicalUnit: 'g',
  caloriesPer100: 23,
  gramsPerPiece: 30,
  displayUnit: 'handful',
  recipeUnits: ['g', 'piece'],
} as Ingredient;

const EGG = {
  id: '66666666-6666-4666-8666-666666666666',
  name: 'Egg',
  canonicalUnit: 'g',
  caloriesPer100: 143,
  gramsPerPiece: 57,
  displayUnit: 'piece',
  recipeUnits: ['g', 'piece'],
} as Ingredient;

const RICE = {
  id: '55555555-5555-4555-8555-555555555555',
  name: 'White rice',
  canonicalUnit: 'g',
  caloriesPer100: 130,
  gramsPerPiece: null,
  displayUnit: null,
  recipeUnits: ['g'],
} as Ingredient;

afterEach(() => {
  vi.restoreAllMocks();
});

/** The diary's window on an ingredient found by `typed`, the catalogue answering with spinach and rice. */
async function onIngredient(name: string, typed: string) {
  vi.spyOn(api, 'get').mockImplementation((path: string) =>
    Promise.resolve(
      (path.startsWith('/ingredients?search=') ? [SPINACH, EGG, RICE] : { items: [] }) as never,
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['config'], aPublicConfig());
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <QueryClientProvider client={client}>
        <AddEntryDialog
          profileId="11111111-1111-4111-8111-111111111111"
          meal="lunch"
          date="2026-11-02"
          busy={false}
          error={null}
          onClose={vi.fn()}
          onSubmit={vi.fn()}
        />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  const window = within(screen.getByRole('dialog'));
  const user = userEvent.setup();
  await user.click(window.getByRole('radio', { name: texts.kindIngredient }));
  await user.type(window.getByRole('searchbox'), typed);
  await user.click(await window.findByRole('button', { name: new RegExp(`^${name}`) }));
  return {
    window,
    user,
    quantity: window.getByRole('spinbutton', { name: texts.quantity }),
    unit: window.getByRole('combobox', { name: texts.unit }),
  };
}

describe('an amount of an ingredient in the diary, counted in pieces', () => {
  it('says what the typed pieces weigh, and goes once the amount is in grams', async () => {
    const { window, user, quantity, unit } = await onIngredient('Spinach', 'spin');

    await user.selectOptions(unit, 'piece');
    await user.type(quantity, '7');

    expect(window.getByText('7 handfuls (210 g)')).toBeInTheDocument();
    expect(quantity).toHaveAccessibleDescription(`7${NBSP}handfuls (210${NBSP}g)`);

    await user.selectOptions(unit, 'g');
    expect(window.queryByText(/handfuls \(/)).toBeNull();
    expect(quantity).not.toHaveAccessibleDescription();
  });

  it('weighs the pieces as the diary shows the entry once it is kept: to 5 g above 10 g', async () => {
    const { window, user, quantity, unit } = await onIngredient('Egg', 'egg');
    await user.selectOptions(unit, 'piece');

    // One and a half eggs of 57 g are 85.5 g, which the entry says as 85 g.
    await user.type(quantity, '1.5');
    expect(window.getByText('1.5 pieces (85 g)')).toBeInTheDocument();
    await user.clear(quantity);
    await user.type(quantity, '0.5');
    expect(window.getByText('0.5 pieces (30 g)')).toBeInTheDocument();
  });

  it('says nothing before an amount is typed, nor of a food weighed in grams alone', async () => {
    const spinach = await onIngredient('Spinach', 'spin');
    await spinach.user.selectOptions(spinach.unit, 'piece');
    expect(spinach.window.queryByText(/handfuls \(/)).toBeNull();
  });

  it('says nothing of an ingredient whose pieces have no weight', async () => {
    const { window, user, quantity } = await onIngredient('White rice', 'rice');
    await user.type(quantity, '250');
    expect(window.queryByText(/\(250 g\)/)).toBeNull();
    expect(quantity).not.toHaveAccessibleDescription();
  });
});
