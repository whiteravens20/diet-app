// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminApi, type LibraryRecipe } from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import en from '../../../messages/en.json';
import pl from '../../../messages/pl.json';
import { LibraryRecipesCard } from './library-recipes-card';
import { wholeText } from '@/testing/spaces';

const text = en.admin.library;
const curation = en.admin.curation;

const aRecipe = (overrides: Partial<LibraryRecipe> = {}): LibraryRecipe => ({
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'oat-bowl',
  locales: ['en', 'pl'],
  titles: { en: 'Oat bowl', pl: 'Owsianka' },
  descriptions: { en: 'Oats with a banana.', pl: 'Płatki z bananem.' },
  steps: {
    en: ['Warm the drink.', 'Stir in the oats.'],
    pl: ['Podgrzej napój.', 'Wmieszaj płatki.'],
  },
  servings: 1,
  mealTypes: ['breakfast'],
  prepMinutes: 5,
  cookMinutes: 5,
  difficulty: 'easy',
  cuisine: null,
  traits: null,
  ingredients: [
    { slug: 'rolled-oats', quantity: 60, unit: 'g', note: null },
    { slug: 'oat-drink', quantity: 200, unit: 'ml', note: null },
  ],
  caloriesPerServing: 310,
  proteinPerServing: 9,
  fatPerServing: 6,
  carbsPerServing: 52,
  allergens: ['gluten'],
  dietTags: ['vegan', 'vegetarian'],
  source: null,
  plans: 2,
  updatedAt: '2026-12-07T10:00:00.000Z',
  ...overrides,
});

const page = (items: LibraryRecipe[]) => ({ items, total: items.length, page: 1, pageSize: 20 });

beforeEach(() => {
  vi.spyOn(adminApi, 'listLibraryRecipes').mockResolvedValue(page([aRecipe()]));
});

afterEach(() => {
  vi.restoreAllMocks();
});

const shown = (
  props: { opened?: string | null; onClosed?: () => void } = {},
  messages: typeof en = en,
  locale = 'en',
) =>
  render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <LibraryRecipesCard opened={props.opened ?? null} onClosed={props.onClosed ?? (() => {})} />
    </NextIntlClientProvider>,
  );

/** The row of the recipe, opened. */
const opened = async (title = 'Oat bowl') => {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: new RegExp(title) }));
  const row = screen.getByRole('button', { name: new RegExp(title) }).closest('li')!;
  return { user, row: within(row) };
};

describe('the card of the instance’s own recipes', () => {
  it('lists them with what a serving holds and how many plans hold each', async () => {
    shown();

    expect(await screen.findByText('Oat bowl')).toBeInTheDocument();
    // The figures are held together by spaces that do not break.
    expect(
      screen.getByText(wholeText(/^310\skcal\s·\sP\s9g\s·\sF\s6g\s·\sC\s52g$/)),
    ).toBeInTheDocument();
    expect(screen.getByText('In plans: 2')).toBeInTheDocument();
    expect(screen.getByText('Allergens: Gluten')).toBeInTheDocument();
  });

  it('says so when the instance has none, and when a search finds none', async () => {
    vi.mocked(adminApi.listLibraryRecipes).mockResolvedValue(page([]));
    shown();

    expect(await screen.findByText(text.none)).toBeInTheDocument();
    await userEvent.setup().type(screen.getByLabelText(text.search), 'stew');

    expect(await screen.findByText(text.noneFound.replace('{query}', 'stew'))).toBeInTheDocument();
    expect(adminApi.listLibraryRecipes).toHaveBeenLastCalledWith({
      q: 'stew',
      page: 1,
      pageSize: 20,
    });
  });

  it('says that nothing was found of the words that are answered, not of those still asked about', async () => {
    let answer: (read: ReturnType<typeof page>) => void = () => undefined;
    vi.mocked(adminApi.listLibraryRecipes).mockImplementation((asked) =>
      asked?.q === 'stew'
        ? new Promise((resolve) => {
            answer = resolve;
          })
        : Promise.resolve(page([])),
    );
    shown();
    await screen.findByText(text.none);
    await userEvent.setup().type(screen.getByLabelText(text.search), 'stew');
    await vi.waitFor(() =>
      expect(adminApi.listLibraryRecipes).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: 'stew' }),
      ),
    );
    const none = text.noneFound.replace('{query}', 'stew');
    expect(screen.getByText(text.none)).toBeInTheDocument();
    expect(screen.queryByText(none)).toBeNull();

    await act(async () => answer(page([])));

    expect(screen.getByText(none)).toBeInTheDocument();
  });

  it('keeps what the last search found when an earlier one is answered after it', async () => {
    const [stew, soup] = ['Beef stew', 'Bean soup'].map((title, i) =>
      aRecipe({
        id: `22222222-2222-4222-8222-22222222222${i}`,
        titles: { en: title, pl: title },
      }),
    );
    let late: (read: ReturnType<typeof page>) => void = () => undefined;
    vi.mocked(adminApi.listLibraryRecipes).mockImplementation((asked) =>
      asked?.q === 'be'
        ? new Promise((resolve) => {
            late = resolve;
          })
        : Promise.resolve(page([asked?.q === 'bean' ? soup! : stew!])),
    );
    shown();
    await screen.findByText('Beef stew');
    const user = userEvent.setup();
    const asks = (q: string) =>
      vi.waitFor(() =>
        expect(adminApi.listLibraryRecipes).toHaveBeenLastCalledWith(
          expect.objectContaining({ q }),
        ),
      );
    await user.type(screen.getByLabelText(text.search), 'be');
    await asks('be');
    await user.type(screen.getByLabelText(text.search), 'an');
    await asks('bean');
    expect(await screen.findByText('Bean soup')).toBeInTheDocument();

    await act(async () => late(page([stew!, soup!])));

    expect(screen.getByText('Bean soup')).toBeInTheDocument();
    expect(screen.queryByText('Beef stew')).toBeNull();
  });

  it('saves a cuisine at once, without asking, as it moves no figure', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    const patch = vi
      .spyOn(adminApi, 'patchLibraryRecipe')
      .mockResolvedValue({ recipe: aRecipe({ cuisine: 'greek' }), filesError: null });
    shown();
    const { user, row } = await opened();

    await user.selectOptions(row.getByLabelText(curation.cuisine), 'greek');

    expect(patch).toHaveBeenCalledTimes(1);
    expect(patch).toHaveBeenCalledWith(aRecipe().id, { cuisine: 'greek' }, false);
    expect(confirm).not.toHaveBeenCalled();
    expect(await row.findByText(text.saved)).toBeInTheDocument();
  });

  it('keeps a row open, saying it was saved, when the list is read again with the recipe as saved', async () => {
    const changed = aRecipe({ cuisine: 'greek', updatedAt: '2026-12-07T11:00:00.000Z' });
    vi.spyOn(adminApi, 'patchLibraryRecipe').mockResolvedValue({
      recipe: changed,
      filesError: null,
    });
    shown();
    const { user, row } = await opened();
    vi.mocked(adminApi.listLibraryRecipes).mockResolvedValue(page([changed]));

    await user.selectOptions(row.getByLabelText(curation.cuisine), 'greek');

    await vi.waitFor(() => expect(adminApi.listLibraryRecipes).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(text.saved)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: curation.edit })).toBeInTheDocument();
    expect(screen.getByLabelText(curation.cuisine)).toHaveValue('greek');
  });

  it('shows a recipe as the list read again holds it, where it changed meanwhile', async () => {
    const other = aRecipe({
      id: '22222222-2222-4222-8222-222222222222',
      slug: 'rice-dinner',
      titles: { en: 'Rice dinner', pl: 'Obiad z ryżem' },
      caloriesPerServing: 540,
    });
    vi.mocked(adminApi.listLibraryRecipes).mockResolvedValue(page([aRecipe(), other]));
    vi.spyOn(adminApi, 'patchLibraryRecipe').mockResolvedValue({
      recipe: aRecipe({ cuisine: 'greek' }),
      filesError: null,
    });
    shown();
    const { user, row } = await opened();
    vi.mocked(adminApi.listLibraryRecipes).mockResolvedValue(
      page([aRecipe({ cuisine: 'greek' }), { ...other, caloriesPerServing: 575 }]),
    );

    await user.selectOptions(row.getByLabelText(curation.cuisine), 'greek');

    expect(await screen.findByText(/^575\skcal/)).toBeInTheDocument();
  });

  describe('an edit that moves the figures', () => {
    const moved = aRecipe({
      ingredients: [
        { slug: 'rolled-oats', quantity: 60, unit: 'g', note: null },
        { slug: 'whole-milk', quantity: 200, unit: 'ml', note: null },
      ],
      caloriesPerServing: 365,
      allergens: ['gluten', 'dairy'],
      dietTags: ['vegetarian'],
    });

    it('says what it moves and how many plans hold the recipe before it is written', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      const patch = vi
        .spyOn(adminApi, 'patchLibraryRecipe')
        .mockResolvedValue({ recipe: moved, filesError: null });
      shown();
      const { user, row } = await opened();
      await user.click(row.getByRole('button', { name: curation.edit }));

      await user.click(row.getByRole('button', { name: curation.save }));

      expect(confirm).toHaveBeenCalledWith(
        "Saving changes the recipe's figures: 310 → 365\u00a0kcal a serving; allergens +Dairy; diets −Vegan. 2\u00a0plans hold it and count the new figures at once, their eaten meals too. Save?",
      );
      // Declined: only the dry run was asked, and the form stays open.
      expect(patch).toHaveBeenCalledTimes(1);
      expect(patch.mock.calls[0]![2]).toBe(true);
      expect(row.getByRole('button', { name: curation.save })).toBeInTheDocument();
    });

    it('is written once it is accepted, and the row shows the new figures', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      const patch = vi
        .spyOn(adminApi, 'patchLibraryRecipe')
        .mockResolvedValue({ recipe: moved, filesError: null });
      shown();
      const { user, row } = await opened();
      await user.click(row.getByRole('button', { name: curation.edit }));

      await user.click(row.getByRole('button', { name: curation.save }));

      expect(patch).toHaveBeenCalledTimes(2);
      expect(patch.mock.calls[1]![2]).toBe(false);
      expect(await row.findByText(/^365\skcal/)).toBeInTheDocument();
      expect(row.getByText(text.saved)).toBeInTheDocument();
    });

    it('is said in Polish with the plans counted as Polish counts them', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      vi.mocked(adminApi.listLibraryRecipes).mockResolvedValue(page([aRecipe({ plans: 5 })]));
      vi.spyOn(adminApi, 'patchLibraryRecipe').mockResolvedValue({
        recipe: moved,
        filesError: null,
      });
      shown({}, pl as unknown as typeof en, 'pl');
      const { user, row } = await opened('Owsianka');
      await user.click(row.getByRole('button', { name: pl.admin.curation.edit }));

      await user.click(row.getByRole('button', { name: pl.admin.curation.save }));

      expect(confirm.mock.calls[0]![0]).toContain(
        'Ma go 5\u00a0planów: od razu policzą nowe liczby',
      );
      expect(confirm.mock.calls[0]![0]).toContain('alergeny +Nabiał');
    });
  });

  it('writes an edit of the text alone without asking, as it moves no figure', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    const patch = vi.spyOn(adminApi, 'patchLibraryRecipe').mockResolvedValue({
      recipe: aRecipe({ titles: { en: 'Oat bowl', pl: 'Owsianka z bananem' } }),
      filesError: null,
    });
    shown();
    const { user, row } = await opened();
    await user.click(row.getByRole('button', { name: curation.edit }));

    await user.click(row.getByRole('button', { name: curation.save }));

    expect(confirm).not.toHaveBeenCalled();
    expect(patch).toHaveBeenCalledTimes(2);
  });

  it('words a refusal by its reasons, and keeps what was typed', async () => {
    vi.spyOn(adminApi, 'patchLibraryRecipe').mockRejectedValue(
      new ApiClientError(409, 'LIBRARY_RECIPE_REFUSED', 'Refused.', undefined, undefined, {
        reasons: ['title-taken: Rice bowl'],
      }),
    );
    shown();
    const { user, row } = await opened();
    await user.click(row.getByRole('button', { name: curation.edit }));
    const titleOf = new RegExp(`^${curation.titleLabel}\\s·\\sen$`);
    const title = row.getByLabelText(titleOf);
    await user.clear(title);
    await user.type(title, 'Rice bowl');

    await user.click(row.getByRole('button', { name: curation.save }));

    expect(
      await row.findByText(
        `${en.errors.LIBRARY_RECIPE_REFUSED} ${curation.shipSkipReasons['title-taken'].replace('{detail}', 'Rice bowl')}`,
      ),
    ).toBeInTheDocument();
    expect(row.getByLabelText(titleOf)).toHaveValue('Rice bowl');

    // Put aside, the edit takes its refusal with it.
    await user.click(row.getByRole('button', { name: curation.cancel }));
    expect(row.queryByText(new RegExp(en.errors.LIBRARY_RECIPE_REFUSED))).toBeNull();
  });

  it('says when the instance’s files could not be written after a change', async () => {
    vi.spyOn(adminApi, 'patchLibraryRecipe').mockResolvedValue({
      recipe: aRecipe({ cuisine: 'polish' }),
      filesError: 'files-unreadable',
    });
    shown();
    const { user, row } = await opened();

    await user.selectOptions(row.getByLabelText(curation.cuisine), 'polish');

    expect(await row.findByText(text.filesUnreadable)).toBeInTheDocument();
  });

  it('shows a recipe the queue asked to open alone, open, until the list is asked for again', async () => {
    const onClosed = vi.fn();
    vi.spyOn(adminApi, 'getLibraryRecipe').mockResolvedValue(aRecipe({ plans: 0 }));
    shown({ opened: aRecipe().id, onClosed });

    // Opened: its steps are shown.
    expect(await screen.findByText('Warm the drink.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: curation.edit })).toBeInTheDocument();
    expect(adminApi.listLibraryRecipes).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole('button', { name: text.allRecipes }));
    expect(onClosed).toHaveBeenCalled();
  });
});
