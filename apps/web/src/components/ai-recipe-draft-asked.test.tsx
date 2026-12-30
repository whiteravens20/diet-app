// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { aProfile } from '@/testing/plan';
import { spaced, wholeText } from '@/testing/spaces';
import messages from '../../messages/en.json';
import { AiRecipeDraftModal } from './ai-recipe-draft-modal';

const text = messages.aiRecipeDraft;
const post = vi.spyOn(api, 'post');
const closed = vi.fn();

const shown = (preferences: Partial<Profile['preferences']> = {}) => {
  const profile = aProfile();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['session'], { aiMode: 'byok' });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>
        <AiRecipeDraftModal
          profile={{ ...profile, preferences: { ...profile.preferences, ...preferences } }}
          onClose={closed}
          onCreated={() => undefined}
        />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
};
const choose = (list: string, choice: string) =>
  userEvent.selectOptions(screen.getByRole('combobox', { name: list }), choice);
const box = (name: string) => screen.getByRole('checkbox', { name: spaced(name, { start: true }) });
const ask = () => userEvent.click(screen.getByRole('button', { name: text.submit }));

beforeEach(() => {
  closed.mockReset();
  post.mockReset().mockResolvedValue({ recipe: { id: 'r1' } });
  vi.spyOn(api, 'get').mockResolvedValue([]);
});

describe('a recipe asked of a model', () => {
  it('is for the diet of the profile and left to the model otherwise, where nothing is chosen', async () => {
    shown();

    await ask();

    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post).toHaveBeenCalledWith('/recipes/drafts/from-prompt', {
      profileId: aProfile().id,
      dietType: 'vegan',
      mealType: undefined,
      cuisine: undefined,
      cookingMethod: undefined,
      complexity: undefined,
      kcalTarget: undefined,
      prepTimeMaxMinutes: undefined,
      useFavoriteIngredients: false,
      respectExclusions: true,
      addToFavorites: true,
    });
  });

  it('is asked for as it was chosen, to the last of the choices', async () => {
    shown({ favoriteIngredientIds: ['i1', 'i2'], excludedIngredientIds: ['i3'] });

    await choose(text.dietType, 'Keto');
    await choose(text.mealType, 'Dinner');
    await choose(text.cuisine, 'Italian');
    await choose(text.cookingMethod, 'Pan-fried');
    await choose(text.complexity, 'Simple');
    await userEvent.click(box(text.kcalTarget));
    fireEvent.change(screen.getByRole('slider'), { target: { value: '650' } });
    expect(screen.getByText(wholeText(`650 ${text.kcalUnit}`))).toBeInTheDocument();
    await userEvent.click(box(text.prepTimeMax));
    fireEvent.change(screen.getAllByRole('slider')[1]!, { target: { value: '30' } });
    await userEvent.click(box(text.useFavoriteIngredients));
    await userEvent.click(box(text.respectExclusions));
    await userEvent.click(box(text.addToFavorites));
    await ask();

    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0]![1]).toEqual({
      profileId: aProfile().id,
      dietType: 'keto',
      mealType: 'dinner',
      cuisine: 'italian',
      cookingMethod: 'pan_fried',
      complexity: 'simple',
      kcalTarget: 650,
      prepTimeMaxMinutes: 30,
      useFavoriteIngredients: true,
      respectExclusions: false,
      addToFavorites: false,
    });
  });

  it('is held to a figure only while its box is ticked', async () => {
    shown();
    await userEvent.click(box(text.kcalTarget));
    fireEvent.change(screen.getByRole('slider'), { target: { value: '650' } });
    await userEvent.click(box(text.kcalTarget));
    expect(screen.queryByRole('slider')).toBeNull();

    await ask();

    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0]![1]).toMatchObject({ kcalTarget: undefined });
  });

  it('offers what the profile likes and leaves out only where it says any, and names its allergens as kept always', () => {
    shown({ allergens: ['gluten', 'nuts'] });

    expect(box(text.useFavoriteIngredients)).toBeDisabled();
    expect(screen.getByText(text.useFavoriteIngredientsEmpty)).toBeInTheDocument();
    expect(box(text.respectExclusions)).toBeDisabled();
    expect(screen.getByText(wholeText(/^2 allergens/))).toBeInTheDocument();
  });

  it('that did not come says why, and the window stays as it was filled in', async () => {
    post.mockRejectedValue(new ApiClientError(0, 'NETWORK', 'Nothing answered.'));
    shown();
    await choose(text.mealType, 'Dinner');

    await ask();

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.getByRole('combobox', { name: text.mealType })).toHaveValue('dinner');
    expect(closed).not.toHaveBeenCalled();
  });
});
