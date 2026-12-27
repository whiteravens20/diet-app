// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FavoriteSentiment, ProfilePreferencesPatch, Recipe } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { spaced } from '@/testing/spaces';
import messages from '../../messages/en.json';
import { RecipeView } from './recipe-view';

const RECIPE = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f';
const ADAM = '6f1c2b1e-7a52-4a3a-9d0e-0a1b2c3d4e5f';
const EWA = '6f1c2b1e-7a52-4a3a-9d0e-0a1b2c3d4e60';
const texts = messages.favorites;

const recipe = {
  id: RECIPE,
  title: 'Oat bowl',
  description: '',
  servings: 1,
  mealTypes: ['breakfast'],
  dietTags: [],
  ingredients: [],
  steps: ['Cook.'],
  prepMinutes: 5,
  cookMinutes: 5,
  difficulty: 'easy',
  cuisine: null,
  allergens: [],
  nutritionPerServing: { calories: 400, protein: 20, fat: 10, carbs: 50 },
  labelPerServing: { fiber: null, sugars: null, salt: null, saturatedFat: null },
  origin: 'curated',
  byModel: null,
  source: null,
} as unknown as Recipe;

/**
 * The recipe as an account of two profiles sees it, each with its mark of it: null for none, undefined where its marks
 * cannot be read. The marks change with what is sent.
 */
async function open(
  marks: Record<string, FavoriteSentiment | null | undefined>,
  { shown = recipe, preferences = noneOf }: { shown?: Recipe; preferences?: typeof noneOf } = {},
) {
  vi.spyOn(api, 'get').mockImplementation((path: string) => {
    if (path === '/profiles')
      return Promise.resolve([
        { id: ADAM, name: 'Adam', preferences },
        { id: EWA, name: 'Ewa', preferences: noneOf },
      ] as never);
    const profileId = new URLSearchParams(path.split('?')[1]).get('profileId')!;
    const mark = marks[profileId];
    if (mark === undefined) return Promise.reject(new ApiClientError(0, 'NETWORK', 'No answer'));
    return Promise.resolve(
      (mark === null
        ? []
        : [{ id: 'm', sentiment: mark, tags: [], recipe: { id: RECIPE } }]) as never,
    );
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>
        <RecipeView recipe={shown} />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  await screen.findByRole('button', { name: /^Adam/ });
  return client;
}
const noneOf = { favoriteIngredientIds: [] as string[], excludedIngredientIds: [] as string[] };
const button = (name: string | RegExp) => screen.getByRole('button', { name });

describe("a recipe's marks, for each profile", () => {
  afterEach(() => vi.restoreAllMocks());

  it('say how the profile marked it, and not that a recipe it avoids is one of its favourites', async () => {
    await open({ [ADAM]: 'avoid', [EWA]: 'favorite' });

    await waitFor(() => expect(button(spaced(`Adam · ${texts.sentiment.avoid}`))).toBeEnabled());
    expect(button(spaced(`Adam · ${texts.sentiment.avoid}`))).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(button('Ewa')).toHaveAttribute('aria-pressed', 'true');
  });

  it('are changed for every page that shows them: what is read by the key they are kept under is read again', async () => {
    const marks: Record<string, FavoriteSentiment | null> = { [ADAM]: null, [EWA]: null };
    const client = await open(marks);
    const post = vi.spyOn(api, 'post').mockImplementation(() => {
      marks[ADAM] = 'favorite';
      return Promise.resolve({} as never);
    });
    await waitFor(() => expect(button('Adam')).toBeEnabled());
    expect(button('Adam')).toHaveAttribute('aria-pressed', 'false');

    await userEvent.click(button('Adam'));

    expect(post).toHaveBeenCalledWith('/favorites', { profileId: ADAM, recipeId: RECIPE });
    await waitFor(() => expect(button('Adam')).toHaveAttribute('aria-pressed', 'true'));
    // The favourites page, the plan's form and the sets read the same.
    expect(client.getQueryData(['favorites', ADAM])).toMatchObject([{ sentiment: 'favorite' }]);
  });

  it('are not written over while they are not known', async () => {
    await open({ [ADAM]: null, [EWA]: undefined });

    await waitFor(() => expect(button('Adam')).toBeEnabled());
    expect(button('Ewa')).toBeDisabled();
  });

  it('say so where one could not be saved or taken off, and nothing of one that was gone already', async () => {
    await open({ [ADAM]: null, [EWA]: 'favorite' });
    vi.spyOn(api, 'post').mockRejectedValue(new Error('no answer'));
    await waitFor(() => expect(button('Adam')).toBeEnabled());

    await userEvent.click(button('Adam'));
    expect(await screen.findByRole('alert')).toHaveTextContent(texts.errSave);

    const off = vi.spyOn(api, 'delete').mockRejectedValue(new Error('no answer'));
    await waitFor(() => expect(button('Ewa')).toBeEnabled());
    await userEvent.click(button('Ewa'));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(texts.errRemove));

    off.mockRejectedValue(new ApiClientError(404, 'FAVORITE_NOT_FOUND', 'Not marked.'));
    await waitFor(() => expect(button('Ewa')).toBeEnabled());
    await userEvent.click(button('Ewa'));
    await waitFor(() => expect(off).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe("the ingredients of a recipe, marked for the profile's plans", () => {
  afterEach(() => vi.restoreAllMocks());

  const [OATS, LIKED, LEFT_OUT] = [1, 2, 3].map(
    (n) => `${n}1111111-1111-4111-8111-111111111111`,
  ) as [string, string, string];
  const ofOats = {
    ...recipe,
    ingredients: [
      {
        ingredientId: OATS,
        name: 'Oats',
        quantity: 50,
        unit: 'g',
        grams: 50,
        display: { quantity: 50, unit: 'g' },
        notes: null,
        optional: false,
      },
    ],
  } as unknown as Recipe;
  const own = messages.recipeDetail;
  const like = own.markFavoriteOf.replace('{name}', 'Oats');
  const leaveOut = own.markAvoidOf.replace('{name}', 'Oats');
  const none = { [ADAM]: null, [EWA]: null };
  /** The lists of a profile that likes and leaves out something else already, with oats on those named. */
  const lists = ({ liked = false, leftOut = false } = {}) => ({
    favoriteIngredientIds: [LIKED, ...(liked ? [OATS] : [])],
    excludedIngredientIds: [LEFT_OUT, ...(leftOut ? [OATS] : [])],
  });

  it.each([
    ['liked, when it is on no list', {}, like, { liked: true }],
    ['liked no more, when it was', { liked: true }, like, {}],
    ['liked instead of left out', { leftOut: true }, like, { liked: true }],
    ['left out, when it is on no list', {}, leaveOut, { leftOut: true }],
    ['left out no more, when it was', { leftOut: true }, leaveOut, {}],
    ['left out instead of liked', { liked: true }, leaveOut, { leftOut: true }],
  ])('is %s, and the rest of the lists stays', async (_as, before, press, after) => {
    await open(none, { shown: ofOats, preferences: lists(before) });
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({} as never);

    await userEvent.click(button(press));

    await waitFor(() => expect(patch).toHaveBeenCalledOnce());
    expect(patch).toHaveBeenCalledWith(
      `/profiles/${ADAM}/preferences`,
      lists(after) satisfies ProfilePreferencesPatch,
    );
  });

  it('say that a mark was not saved until the next one is tried', async () => {
    await open(none, { shown: ofOats });
    const patch = vi.spyOn(api, 'patch').mockRejectedValueOnce(new Error('no answer'));
    await userEvent.click(button(like));
    expect(await screen.findByRole('alert')).toHaveTextContent(own.prefsSaveFailed);

    patch.mockResolvedValue({} as never);
    await userEvent.click(button(like));

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
