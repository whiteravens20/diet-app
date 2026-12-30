// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ingredient, OwnRecipePreview } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import messages from '../../messages/en.json';
import { EMPTY_RECIPE, OwnRecipeForm, type OwnRecipeDraft } from './own-recipe-form';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));

const text = messages.ownRecipe;
const food = (id: string, name: string) =>
  ({ id, name, canonicalUnit: 'g', recipeUnits: ['g'] }) as Ingredient;
const RECIPE: OwnRecipeDraft = {
  ...EMPTY_RECIPE,
  title: 'Rice bowl',
  description: 'Rice for lunch.',
  steps: ['Cook the rice.'],
  mealTypes: ['lunch'],
  ingredients: [
    { ingredient: food('i-rice', 'White rice'), quantity: 80, unit: 'g', note: null },
    { ingredient: food('i-tofu', 'Tofu'), quantity: 120, unit: 'g', note: 'pressed' },
  ],
};
const PREVIEW: OwnRecipePreview = {
  nutritionPerServing: { calories: 412, protein: 20, fat: 11, carbs: 58 },
  labelPerServing: { fiber: null, sugars: null, salt: null, saturatedFat: null },
  allergens: [],
  dietTags: [],
  traits: { taste: 'savoury', form: 'plate', starchBase: 'rice' },
};

const post = vi.spyOn(api, 'post');
const put = vi.spyOn(api, 'put');

const opened = async () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <OwnRecipeForm initial={RECIPE} editing="r1" />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  // What the dish is, as its ingredients and name suggest it.
  await waitFor(() => expect(list(text.fieldTaste)).toHaveValue('savoury'));
};
const list = (name: string) => screen.getByRole('combobox', { name });
const write = (name: string, value: string) =>
  fireEvent.change(screen.getByRole('spinbutton', { name }), { target: { value } });
const save = () => userEvent.click(screen.getByRole('button', { name: text.save }));
/** What was sent for the recipe to be kept as. */
const sent = () => put.mock.calls.at(-1)![1] as Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(api, 'get').mockResolvedValue([]);
  post.mockResolvedValue(PREVIEW);
  put.mockResolvedValue({ id: 'r1' });
});

describe('a recipe of one’s own as its form has it', () => {
  it('is kept with every field that was changed', async () => {
    await opened();

    write(messages.recipeDetail.servings, '3');
    write(text.fieldPrep, '15');
    write(text.fieldCook, '40');
    await userEvent.selectOptions(list(text.fieldDifficulty), 'hard');
    await userEvent.selectOptions(list(text.fieldCuisine), 'asian');
    await userEvent.selectOptions(list(text.fieldTaste), 'sweet');
    await userEvent.selectOptions(list(text.fieldForm), 'salad');
    await userEvent.selectOptions(list(text.fieldStarchBase), 'none');
    await save();

    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    expect(put.mock.calls[0]![0]).toBe('/recipes/r1');
    expect(sent()).toMatchObject({
      servings: 3,
      prepMinutes: 15,
      cookMinutes: 40,
      difficulty: 'hard',
      cuisine: 'asian',
      taste: 'sweet',
      form: 'salad',
      starchBase: 'none',
    });
  });

  it('is kept with what its ingredients suggest it is, where nothing else was chosen', async () => {
    await opened();

    await userEvent.selectOptions(list(text.fieldForm), 'soup');
    await save();

    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    expect(sent()).toMatchObject({ taste: 'savoury', form: 'soup', starchBase: 'rice' });
  });

  it('is kept without an ingredient that was taken out, the others as they were', async () => {
    await opened();

    await userEvent.click(
      screen.getByRole('button', { name: text.removeIngredient.replace('{name}', 'White rice') }),
    );
    await save();

    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    expect(sent().ingredients).toEqual([
      { ingredientId: 'i-tofu', quantity: 120, unit: 'g', note: 'pressed' },
    ]);
  });

  it('is of no cuisine again once that is chosen', async () => {
    await opened();
    await userEvent.selectOptions(list(text.fieldCuisine), 'asian');
    await userEvent.selectOptions(list(text.fieldCuisine), text.cuisineNone);
    await save();

    await waitFor(() => expect(put).toHaveBeenCalledOnce());
    expect(sent().cuisine).toBeNull();
  });
});

describe('what is wrong with a recipe of one’s own', () => {
  it('is said by the field it is in, and by its own name where the form has no word for it', async () => {
    put.mockRejectedValue(
      new ApiClientError(400, 'RECIPE_INVALID', 'No.', undefined, undefined, {
        problems: [
          { path: 'ingredients[1].quantity', rule: 'quantity-too-large' },
          { path: 'steps.en', rule: 'markup' },
          { path: 'somethingNew', rule: 'markup' },
        ],
      }),
    );
    await opened();

    await save();

    const said = (await screen.findByRole('alert')).textContent!;
    expect(said).toContain('Tofu');
    expect(said).toContain(messages.recipeDetail.steps);
    expect(said).toContain('somethingNew');
    expect(said).toContain(text.problemTooMuch);
    expect(said).toContain(text.problemMarkup);
  });
});
