// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FavoriteSet } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import messages from '../../messages/en.json';
import { FavoriteSetsCard } from './favorite-sets-card';

const text = messages.favoriteSets;
const PROFILE = '11111111-1111-4111-8111-111111111111';
const liked = (id: string, title: string) => ({
  id: `mark-${id}`,
  sentiment: 'like',
  recipe: { id, title, mealTypes: ['breakfast'] },
});
const aSet: FavoriteSet = {
  id: '22222222-2222-4222-8222-222222222222',
  profileId: PROFILE,
  label: 'Workday',
  slots: { breakfast: 'r-oats' },
  titles: { breakfast: 'Oat bowl' },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

/** The card of a profile with these marked recipes and these sets. */
async function renderCard(favorites: unknown[], sets: FavoriteSet[]) {
  vi.spyOn(api, 'get').mockImplementation((path: string) =>
    Promise.resolve((path.startsWith('/favorite-sets') ? sets : favorites) as never),
  );
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <FavoriteSetsCard profileId={PROFILE} />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  await screen.findByText(text.title);
}

describe("the card of a profile's favourite sets", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('says what a set is made from where the profile has marked no recipe, and leads to the recipes', async () => {
    await renderCard([], []);

    expect(await screen.findByText(text.noFavorites)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: text.noFavoritesCta })).toHaveAttribute(
      'href',
      '/recipes',
    );
    expect(screen.queryByRole('button', { name: text.newSet })).not.toBeInTheDocument();
  });

  it('says that there is no set yet and offers the first one, where there are recipes to make it from', async () => {
    await renderCard([liked('r-oats', 'Oat bowl')], []);

    expect(await screen.findByText(text.empty)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: text.newSet }));

    // The form to make it with takes the place of the sentence.
    expect(screen.getByLabelText(text.label)).toBeInTheDocument();
    expect(screen.queryByText(text.empty)).not.toBeInTheDocument();
  });

  it('lists the sets there are, with the button for another over them', async () => {
    await renderCard([liked('r-oats', 'Oat bowl')], [aSet]);

    expect(await screen.findByText('Workday')).toBeInTheDocument();
    expect(screen.getByText('Breakfast: Oat bowl')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: text.newSet })).toBeInTheDocument();
    expect(screen.queryByText(text.empty)).not.toBeInTheDocument();
  });

  it('names the recipes of a set by their titles, marked still or not, and says which was deleted', async () => {
    const set = {
      ...aSet,
      slots: { breakfast: 'r-oats', dinner: 'r-stew' },
      titles: { breakfast: 'Oat bowl', dinner: null },
    };
    await renderCard([liked('r-other', 'Another one')], [set]);

    expect(await screen.findByText(`Breakfast: Oat bowl · Dinner: ${text.gone}`)).toBeVisible();
    expect(screen.queryByText(/r-oats|r-stew/)).not.toBeInTheDocument();
  });

  it('says so where a set could not be deleted', async () => {
    await renderCard([liked('r-oats', 'Oat bowl')], [aSet]);
    vi.spyOn(api, 'delete').mockRejectedValue(new Error('gone'));

    await userEvent.click(await screen.findByRole('button', { name: text.delete }));

    expect(await screen.findByRole('alert')).toHaveTextContent(text.errDelete);
  });

  it('gives the focus back to the button that begins a set once its form is put aside, or sent', async () => {
    await renderCard([liked('r-oats', 'Oat bowl')], [aSet]);
    const post = vi.spyOn(api, 'post').mockResolvedValue(aSet as never);
    const begin = () => screen.findByRole('button', { name: text.newSet });

    await userEvent.click(await begin());
    await userEvent.click(screen.getByRole('button', { name: text.cancel }));
    await waitFor(() => expect(screen.getByRole('button', { name: text.newSet })).toHaveFocus());

    await userEvent.click(await begin());
    await userEvent.type(screen.getByLabelText(text.label), 'Weekend');
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: messages.enums.mealType.breakfast }),
      'r-oats',
    );
    await userEvent.click(screen.getByRole('button', { name: text.save }));
    expect(post).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole('button', { name: text.newSet })).toHaveFocus());
  });

  it('keeps the focus on the button that begins a set, which moves over the sets with the first of them', async () => {
    const sets: FavoriteSet[] = [];
    await renderCard([liked('r-oats', 'Oat bowl')], sets);
    // The sets are read again a moment after the first one is made.
    vi.spyOn(api, 'post').mockImplementation(() => {
      sets.push(aSet);
      return Promise.resolve(aSet as never);
    });
    await userEvent.click(await screen.findByRole('button', { name: text.newSet }));
    await userEvent.type(screen.getByLabelText(text.label), 'Workday');
    await userEvent.selectOptions(screen.getAllByRole('combobox')[0]!, 'r-oats');
    await userEvent.click(screen.getByRole('button', { name: text.save }));

    expect(await screen.findByText('Workday')).toBeInTheDocument();
    expect(screen.queryByText(text.empty)).toBeNull();
    expect(screen.getByRole('button', { name: text.newSet })).toHaveFocus();
  });

  it('leaves a form opened anew open, with what is typed in it, once the set of the one before is made', async () => {
    await renderCard([liked('r-oats', 'Oat bowl')], [aSet]);
    let made: (set: FavoriteSet) => void = () => undefined;
    vi.spyOn(api, 'post').mockReturnValue(new Promise((resolve) => (made = resolve)) as never);
    const begin = async (label: string) => {
      await userEvent.click(await screen.findByRole('button', { name: text.newSet }));
      await userEvent.type(screen.getByLabelText(text.label), label);
    };
    await begin('Weekend');
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: messages.enums.mealType.breakfast }),
      'r-oats',
    );
    await userEvent.click(screen.getByRole('button', { name: text.save }));
    await userEvent.click(screen.getByRole('button', { name: text.cancel }));

    await begin('Training day');
    await act(async () => made(aSet));

    expect(screen.getByLabelText(text.label)).toHaveValue('Training day');
  });

  it('says over the sets, by its name, why one whose form was put away was not saved, and nothing of it in the next form', async () => {
    await renderCard([liked('r-oats', 'Oat bowl')], [aSet]);
    let fail: (why: Error) => void = () => undefined;
    vi.spyOn(api, 'post').mockReturnValue(
      new Promise((_resolve, reject) => (fail = reject)) as never,
    );
    const begin = async (label: string) => {
      await userEvent.click(await screen.findByRole('button', { name: text.newSet }));
      await userEvent.type(screen.getByLabelText(text.label), label);
      await userEvent.selectOptions(
        screen.getByRole('combobox', { name: messages.enums.mealType.breakfast }),
        'r-oats',
      );
    };
    const form = () => screen.getByLabelText(text.label).closest('form')!;
    await begin('Weekend');
    await userEvent.click(screen.getByRole('button', { name: text.save }));
    await userEvent.click(screen.getByRole('button', { name: text.cancel }));

    await begin('Training day');
    await act(async () => fail(new Error('no connection')));

    expect(within(form()).queryByRole('alert')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(`Weekend: ${text.errCreate}`);

    // Its own failure is said in the form, and what was said of the one before goes as it is sent.
    await userEvent.click(screen.getByRole('button', { name: text.save }));
    await act(async () => fail(new Error('no connection')));
    expect(within(form()).getByRole('alert')).toHaveTextContent(text.errCreate);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('says over the sets why one was not deleted, though a form is open, and no more once another is opened', async () => {
    await renderCard([liked('r-oats', 'Oat bowl')], [aSet]);
    vi.spyOn(api, 'delete').mockRejectedValue(new Error('gone'));
    await userEvent.click(await screen.findByRole('button', { name: text.newSet }));

    await userEvent.click(screen.getByRole('button', { name: text.delete }));

    expect(await screen.findByRole('alert')).toHaveTextContent(text.errDelete);
    expect(
      within(screen.getByLabelText(text.label).closest('form')!).queryByRole('alert'),
    ).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: text.cancel }));
    await userEvent.click(screen.getByRole('button', { name: text.newSet }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says nothing is missing while the answers are on their way', async () => {
    vi.spyOn(api, 'get').mockImplementation(() => new Promise(() => undefined));
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <FavoriteSetsCard profileId={PROFILE} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );

    expect(await screen.findByText(text.title)).toBeInTheDocument();
    expect(screen.queryByText(text.noFavorites)).not.toBeInTheDocument();
    expect(screen.queryByText(text.empty)).not.toBeInTheDocument();
  });
});

describe('the favourite sets, when they cannot be read', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('says why, and not that there are no favourites or no sets', async () => {
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      path.startsWith('/favorite-sets')
        ? Promise.reject(new ApiClientError(0, 'NETWORK', 'Failed to fetch'))
        : Promise.resolve([] as never),
    );
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <FavoriteSetsCard profileId={PROFILE} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.queryByText(text.noFavorites)).toBeNull();
    expect(screen.queryByText(text.empty)).toBeNull();
  });
});
