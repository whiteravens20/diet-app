// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminApi, type LibraryRecipe } from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import { wholeText } from '@/testing/spaces';
import messages from '../../../messages/en.json';
import { LibraryRecipesCard } from './library-recipes-card';

const text = messages.admin.curation;

const RECIPE: LibraryRecipe = {
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'oat-bowl',
  locales: ['en', 'pl'],
  titles: { en: 'Oat bowl', pl: 'Owsianka' },
  descriptions: { en: 'Oats with a banana.', pl: 'Płatki z bananem.' },
  steps: { en: ['Stir in the oats.'], pl: ['Wmieszaj płatki.'] },
  servings: 1,
  mealTypes: ['breakfast'],
  prepMinutes: 5,
  cookMinutes: 5,
  difficulty: 'easy',
  cuisine: null,
  traits: null,
  ingredients: [{ slug: 'rolled-oats', quantity: 60, unit: 'g', note: null }],
  caloriesPerServing: 310,
  proteinPerServing: 9,
  fatPerServing: 6,
  carbsPerServing: 52,
  allergens: ['gluten'],
  dietTags: ['vegan'],
  source: null,
  plans: 2,
  updatedAt: '2026-12-07T10:00:00.000Z',
};

const oats = (quantity: number) => ({
  ingredients: [{ slug: 'rolled-oats', quantity, unit: 'g' as const, note: null }],
});

describe('a recipe of the instance’s library looked at before it is saved', () => {
  const patch = vi.spyOn(adminApi, 'patchLibraryRecipe');

  /** The recipe opened to be changed, with that much of its oats typed in. */
  const typed = async (amount: string) => {
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <LibraryRecipesCard opened={null} onClosed={() => undefined} />
      </NextIntlClientProvider>,
    );
    await userEvent.click(await screen.findByRole('button', { name: /^Oat bowl/ }));
    await userEvent.click(screen.getByRole('button', { name: text.edit }));
    // Servings, minutes of two kinds, and then the amounts.
    const field = screen.getAllByRole('spinbutton')[3]!;
    await userEvent.clear(field);
    await userEvent.type(field, amount);
    return field;
  };

  beforeEach(() => {
    vi.spyOn(adminApi, 'listLibraryRecipes').mockResolvedValue({
      items: [RECIPE],
      total: 1,
      page: 1,
      pageSize: 20,
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('shows what it would come to, its allergens too, and saves nothing', async () => {
    patch.mockResolvedValue({
      recipe: { ...RECIPE, ...oats(90), caloriesPerServing: 421, allergens: ['gluten', 'dairy'] },
      filesError: null,
    });
    await typed('90');

    await userEvent.click(screen.getByRole('button', { name: text.recompute }));

    expect(await screen.findByText(wholeText('421 kcal · P 9g · F 6g · C 52g'))).toBeVisible();
    expect(screen.getByText('Allergens: Gluten, Dairy')).toBeVisible();
    expect(patch).toHaveBeenCalledExactlyOnceWith(
      RECIPE.id,
      expect.objectContaining(oats(90)),
      true,
    );
  });

  it('is shown as it is again once the change is put aside', async () => {
    patch.mockResolvedValue({
      recipe: { ...RECIPE, caloriesPerServing: 421 },
      filesError: null,
    });
    await typed('90');
    await userEvent.click(screen.getByRole('button', { name: text.recompute }));
    await screen.findByText(wholeText('421 kcal · P 9g · F 6g · C 52g'));

    await userEvent.click(screen.getByRole('button', { name: text.cancel }));

    expect(screen.getByText(wholeText('310 kcal · P 9g · F 6g · C 52g'))).toBeVisible();
  });

  it('says why it cannot be, and keeps what was typed', async () => {
    patch.mockRejectedValue(
      new ApiClientError(400, 'LIBRARY_RECIPE_INVALID', 'No.', undefined, undefined, {
        problems: [{ path: 'ingredients[0].quantity', rule: 'quantity-too-large' }],
      }),
    );
    const field = await typed('90000');

    await userEvent.click(screen.getByRole('button', { name: text.recompute }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not saved. Ingredient 1: has more than one serving can hold',
    );
    expect(field).toHaveValue(90000);
  });
});
