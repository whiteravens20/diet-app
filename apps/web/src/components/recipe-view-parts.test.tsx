// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Recipe } from '@diet-app/shared';
import { api } from '@/lib/api';
import { aMeal, aProfile } from '@/testing/plan';
import messages from '../../messages/en.json';
import { FavoriteSetsCard } from './favorite-sets-card';
import { RecipeView } from './recipe-view';
import { WeightCard } from './weight-card';

const RECIPE = aMeal().recipe!;
const OATS = RECIPE.ingredients[0]!.ingredientId;
const EWA = aProfile({ id: '7a2d3c4b-8e1f-4a5b-9c0d-1e2f3a4b5c6d', name: 'Ewa' });
const likes = (ids: string[]) => ({
  ...aProfile().preferences,
  favoriteIngredientIds: ids,
});

/** What is read, by the start of the address. */
let answers: Record<string, unknown>;
const patch = vi.spyOn(api, 'patch');
const post = vi.spyOn(api, 'post');

const shown = (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        {node}
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  answers = {
    '/profiles': [aProfile({ preferences: likes([OATS]) }), EWA],
    '/users/me': { weightUnit: 'kg' },
  };
  vi.spyOn(api, 'get').mockImplementation((path: string) => {
    const known = Object.keys(answers).find((start) => path.startsWith(start));
    return Promise.resolve((known ? answers[known] : []) as never);
  });
});

describe('where a recipe taken in from elsewhere is from', () => {
  const from = (url: string | null, license: string) =>
    shown(<RecipeView recipe={{ ...RECIPE, source: { url, license } } as Recipe} />);

  it('is a link named by its site, opened without saying where the reader came from', () => {
    from('https://recipes.example.org/oats?utm=1', 'https://licences.example.org/by/4.0');

    for (const [name, address] of [
      ['recipes.example.org', 'https://recipes.example.org/oats?utm=1'],
      ['licences.example.org', 'https://licences.example.org/by/4.0'],
    ]) {
      const link = screen.getByRole('link', { name });
      expect(link).toHaveAttribute('href', address);
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
  });

  it('is the address as it is written where no site can be read of it', () => {
    from('https://', 'CC-BY-4.0');

    expect(screen.getByText('https://')).toBeInTheDocument();
    expect(screen.getByText('CC-BY-4.0')).not.toHaveAttribute('href');
  });

  it('is no link where it is no address of the web', () => {
    from('javascript:alert(1)', 'CC-BY-4.0');

    expect(screen.queryByRole('link', { name: /javascript|alert/ })).toBeNull();
    expect(screen.queryByText(/alert/)).toBeNull();
  });
});

describe('the ingredients of a recipe as a profile has them', () => {
  it('are marked for the profile chosen, and a mark is changed for that one', async () => {
    patch.mockResolvedValue(EWA);
    shown(<RecipeView recipe={RECIPE} />);
    const whose = await screen.findByRole('combobox', { name: messages.recipeDetail.prefsFor });
    const line = () => within(screen.getByText('Rolled oats').closest('li')!);
    const pressed = () =>
      line()
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-pressed'));
    await waitFor(() => expect(pressed()).toContain('true'));

    await userEvent.selectOptions(whose, 'Ewa');
    expect(pressed()).not.toContain('true');
    await userEvent.click(line().getAllByRole('button')[0]!);

    await waitFor(() => expect(patch).toHaveBeenCalledOnce());
    expect(patch.mock.calls[0]![0]).toContain(EWA.id);
  });

  it('say which allergens they hold, by name', () => {
    shown(<RecipeView recipe={{ ...RECIPE, allergens: ['gluten', 'dairy'] }} />);

    expect(screen.getByText(messages.recipeDetail.allergens).closest('p')).toHaveTextContent(
      'Gluten, Dairy',
    );
  });
});

describe('a favourite set being made', () => {
  it('needs a recipe for one meal at least', async () => {
    answers['/favorites?'] = [{ id: 'f1', sentiment: 'favorite', tags: [], recipe: RECIPE }];
    shown(<FavoriteSetsCard profileId={aProfile().id} />);
    const text = messages.favoriteSets;
    await userEvent.click(await screen.findByRole('button', { name: text.newSet }));
    await userEvent.type(screen.getByRole('textbox', { name: text.label }), 'Weekday');

    await userEvent.click(screen.getByRole('button', { name: text.save }));

    expect(await screen.findByRole('alert')).toHaveTextContent(text.atLeastOne);
    expect(post).not.toHaveBeenCalled();

    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Breakfast' }),
      'Oat porridge',
    );
    post.mockResolvedValue({ id: 's1', label: 'Weekday', slots: {}, titles: {} });
    await userEvent.click(screen.getByRole('button', { name: text.save }));
    await waitFor(() =>
      expect(post).toHaveBeenCalledExactlyOnceWith('/favorite-sets', {
        profileId: aProfile().id,
        label: 'Weekday',
        slots: { breakfast: RECIPE.id },
      }),
    );
  });
});

describe('a weight that no body weighs', () => {
  it('is not logged, whatever let it past its field', async () => {
    shown(<WeightCard profile={aProfile()} />);
    const text = messages.weightCard;
    const field = await screen.findByLabelText(text.formLabel.replace('{unit}', 'kg'));
    fireEvent.change(field, { target: { value: '7' } });

    fireEvent.submit(field.closest('form')!);

    expect(await screen.findByRole('alert')).toHaveTextContent(/^Enter a weight between/);
    expect(post).not.toHaveBeenCalled();
  });

  it('nor is one taken off without a yes', async () => {
    answers['/weights?'] = [
      { id: 'k1', kg: 79, recordedAt: '2026-01-05T07:00:00.000Z', createdAt: '' },
    ];
    const remove = vi.spyOn(api, 'delete');
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    shown(<WeightCard profile={aProfile()} />);

    await userEvent.click(
      await screen.findByRole('button', { name: new RegExp(messages.weightCard.removeLatest) }),
    );

    expect(remove).not.toHaveBeenCalled();
  });
});
