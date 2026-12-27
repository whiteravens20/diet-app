// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UNDO_FOR_MS } from '@/components/removed-later';
import type { CalorieCalculation, DiaryDay, DiaryEntry, Profile } from '@diet-app/shared';
import { DIARY_DAYS_BACK } from '@diet-app/shared/constants';
import { api } from '@/lib/api';
import { plain, wholeLine, wholeText } from '@/testing/spaces';
import { ApiClientError } from '@/lib/http';
import { localDate } from '@/lib/http';
import { dayAfter } from '@/lib/plan-dates';
import { aPublicConfig } from '@/testing/public-config';
import { spaced } from '@/testing/spaces';
import { failReadsAgain } from '@/testing/read-again';
import messages from '../../../../messages/en.json';
import DiaryPage from './page';

/** What the address of the page says after its question mark: empty unless a test is about a link that leads here. */
const address = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(address.search) }));

const texts = messages.diary;
const PROFILE = '6f1c2b1e-7a52-4a3a-9d0e-0a1b2c3d4e5f';
const PLAN = '11111111-1111-4111-8111-111111111111';
const PLAN_DAY = '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d';
const OATS = '33333333-3333-4333-8333-333333333331';
const SOUP = '33333333-3333-4333-8333-333333333332';
const RECIPE = '44444444-4444-4444-8444-444444444444';
const TODAY = localDate();

/** An entry of a meal of one's own of `kcal`, under lunch. */
const anEntry = (over: Partial<DiaryEntry> = {}): DiaryEntry => ({
  id: '55555555-5555-4555-8555-555555555551',
  profileId: PROFILE,
  date: TODAY,
  mealType: 'lunch',
  kind: 'meal',
  name: 'Soup from the canteen',
  recipeId: null,
  ingredientId: null,
  productId: null,
  productCode: null,
  productSource: null,
  servings: 1,
  amount: null,
  nutrition: { calories: 300, protein: 19, fat: 10, carbs: 34 },
  label: null,
  labelAtLeast: [],
  estimated: true,
  alcohol: null,
  estimatedMacros: ['protein', 'fat', 'carbs'],
  takenFromPantry: false,
  createdAt: `${TODAY}T12:00:00.000Z`,
  ...over,
});

/** A day of the plan with oats for breakfast, eaten, and a soup for dinner, and the entries given. */
const aDay = (over: Partial<DiaryDay> = {}): DiaryDay => ({
  profileId: PROFILE,
  date: TODAY,
  target: {
    calories: 2000,
    protein: 125,
    fat: 67,
    carbs: 225,
    carbsFloor: null,
    kinds: null,
    from: 'plan',
  },
  // A plan holds the day: neither the week's kind nor a setting of its own says anything of it.
  weekKind: null,
  setting: null,
  // Nor the profile's meals.
  meals: null,
  plan: {
    id: PLAN,
    dayId: PLAN_DAY,
    skipped: false,
    meals: [
      {
        id: OATS,
        mealType: 'breakfast',
        name: 'Oat porridge',
        recipeId: RECIPE,
        dish: 'porridge',
        eaten: true,
        nutrition: { calories: 450, protein: 15, fat: 9, carbs: 75 },
        label: { fiber: null, sugars: null, salt: null, saturatedFat: null },
        fromPot: false,
        topping: null,
      },
      {
        id: SOUP,
        mealType: 'dinner',
        name: 'Tomato soup',
        recipeId: RECIPE,
        dish: 'soup',
        eaten: false,
        nutrition: { calories: 600, protein: 25, fat: 20, carbs: 80 },
        label: { fiber: null, sugars: null, salt: null, saturatedFat: null },
        fromPot: false,
        topping: null,
      },
    ],
    calorieDelta: 150,
    offTarget: null,
    resizes: false,
  },
  entries: [anEntry()],
  otherPlans: [],
  eaten: { calories: 750, protein: 34, fat: 19, carbs: 109 },
  eatenCountedCarbs: null,
  eatenLabel: { fiber: null, sugars: null, salt: null, saturatedFat: null },
  eatenAlcohol: null,
  labelNotes: [],
  estimated: true,
  ...over,
});

/** The days the page asked for, in order. */
let askedDays: string[] = [];

/**
 * The page of an account of one profile whose diary answers `days` (by date, the day given
 * otherwise); the profile tracks water unless `tracksWater` says it does not, holds what `profile`
 * says besides, and its calorie target is `calories` where a test gives one.
 */
async function renderPage(
  day: DiaryDay = aDay(),
  days: Record<string, DiaryDay> = {},
  tracksWater = true,
  profile: Partial<Profile> = {},
  calories: Partial<CalorieCalculation> | null = null,
) {
  askedDays = [];
  vi.spyOn(api, 'get').mockImplementation((path: string) => {
    if (path.startsWith('/diary/day?')) {
      const date = new URLSearchParams(path.slice('/diary/day?'.length)).get('date')!;
      askedDays.push(date);
      return Promise.resolve((days[date] ?? { ...day, date }) as never);
    }
    if (path === '/profiles')
      return Promise.resolve([
        { id: PROFILE, name: 'Me', mealCount: 3, waterTracking: tracksWater, ...profile },
      ] as never);
    if (path === `/profiles/${PROFILE}/calories` && calories)
      return Promise.resolve(calories as never);
    // The day's water and the week in sum, which the page shows beside the day.
    if (path.startsWith('/water?'))
      return Promise.resolve({
        day: day.date,
        ml: 0,
        target: 1500,
        entries: 0,
        last: null,
        days: Array.from({ length: 7 }, (_, at) => ({ day: dayAfter(day.date, at - 6), ml: 0 })),
      } as never);
    if (path.startsWith('/diary/week?'))
      return Promise.resolve({
        from: day.date,
        to: day.date,
        counted: 0,
        empty: 7,
        eaten: null,
        target: null,
        withinTarget: 0,
        water: { counted: 0, averageMl: null, target: 1500, reached: 0 },
        weight: {
          kgPerWeek: null,
          targetKg: null,
          reachesTargetOn: null,
          targetOutOfSight: false,
          targetBy: null,
          weeksBeforeTargetBy: null,
        },
      } as never);
    if (path.startsWith('/recipes?'))
      return Promise.resolve({
        items: [{ id: RECIPE, title: 'Oat porridge', nutritionPerServing: { calories: 320 } }],
        page: 1,
        pageSize: 8,
        total: 1,
        totalPages: 1,
      } as never);
    // What eating a meal or an entry takes off the pantry: nothing, unless a test says otherwise.
    if (path.endsWith('/pantry')) return Promise.resolve({ offer: [], taken: [] } as never);
    return Promise.resolve([] as never);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['config'], aPublicConfig());
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>
        <DiaryPage />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  await screen.findByText('2000', { exact: false });
  return client;
}

describe('the diary', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    address.search = '';
  });

  it("shows what was eaten against the day's target, and each meal with what its plan has and what was written for it", async () => {
    await renderPage();

    expect(screen.getByText(wholeLine(/750 of 2000 kcal/))).toBeInTheDocument();
    // Each macronutrient as a figure: its name, what was eaten of it and what the day aims at.
    const figures = screen
      .getAllByRole('term')
      .map((term) => [
        term.textContent,
        ...[...term.parentElement!.querySelectorAll('dd')].map((dd) => plain(dd.textContent)),
      ]);
    expect(figures).toEqual([
      ['Protein', '34 g', 'of 125 g'],
      ['Fat', '19 g', 'of 67 g'],
      ['Carbs', '109 g', 'of 225 g'],
    ]);
    // Where the target comes from and what ≈ means: once, folded under the figures.
    const explained = screen.getByText(texts.estimatedNote).closest('details')!;
    expect(explained).not.toHaveAttribute('open');
    expect(within(explained).getByText(texts.targetFromPlan)).toBeInTheDocument();
    // The meals in the order they are eaten, right under the day's sum: those of the plan and the one
    // something was written for.
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(['Eaten', 'Breakfast', 'Lunch', 'Dinner']);
    const breakfast = within(screen.getByRole('region', { name: 'Breakfast' }));
    expect(breakfast.getByRole('checkbox', { name: texts.eatenToggle })).toBeChecked();
    const lunch = within(screen.getByRole('region', { name: 'Lunch' }));
    expect(lunch.getByText('Soup from the canteen')).toBeInTheDocument();
    expect(lunch.getByText(`≈ ${texts.estimated}`)).toBeInTheDocument();
    expect(screen.getByText(texts.planOnTarget)).toBeInTheDocument();
  });

  it("tells a screen reader an entry's macronutrients by their names, where its line shows a letter of each", async () => {
    await renderPage();

    const lunch = within(screen.getByRole('region', { name: 'Lunch' }));
    expect(lunch.getByText(wholeText('P 19 g · F 10 g · C 34 g'))).toHaveAttribute('aria-hidden');
    expect(
      lunch.getByText(spaced('protein 19 g, fat 10 g, carbohydrate 34 g')),
    ).toBeInTheDocument();
  });

  it("puts the day's water after what was eaten, and the week in sum after the water", async () => {
    await renderPage();
    const dinner = screen.getByRole('region', { name: 'Dinner' });
    const water = await screen.findByRole('button', { name: /^\+200/ });
    const week = await screen.findByRole('button', { name: /^The last 7\sdays/ });

    expect(dinner.compareDocumentPosition(water) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(water.compareDocumentPosition(week) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The week is folded to its line in the diary.
    expect(week).toHaveAttribute('aria-expanded', 'false');
  });

  /** A day of low-carb whose band reaches from 54 g to `carbs`, the day's figures as `aDay` has them: 109 g of carbohydrate. */
  // 109 g of carbohydrate eaten, of which the diet counts 99 g: the rest is fibre.
  const lowCarb = (carbs: number, floor = 54) =>
    aDay({
      target: {
        calories: 2000,
        protein: 163,
        fat: 142,
        carbs,
        carbsFloor: floor,
        kinds: null,
        from: 'plan',
      },
      eatenCountedCarbs: 99,
    });
  /** What the grid says of a macronutrient: its figure, then what it is held against. */
  const lines = (name: string) => [
    ...screen.getByText(name, { selector: 'dt' }).parentElement!.querySelectorAll('dd'),
  ];
  const figure = (name: string) => lines(name).map((dd) => plain(dd.textContent));

  it("says carbohydrate over the diet's band so, in the colour of a warning, and fat against what is left", async () => {
    // 99 g counted of a band up to 98 g: the day can no longer come back into it.
    await renderPage(lowCarb(98));
    expect(figure('Carbs less fibre')).toEqual(['99 g', 'above the range 54–98 g']);
    expect(lines('Carbs less fibre')[1]).toHaveClass('text-warning');
    expect(figure('Fat')).toEqual(['19 g', 'of 142 g']);
  });

  it("says carbohydrate in the diet's band so, as a note", async () => {
    await renderPage(lowCarb(105));

    // 109 g eaten would be over a band up to 105 g; the 99 g it counts are in it.
    expect(figure('Carbs less fibre')).toEqual(['99 g', 'in range 54–105 g']);
    expect(lines('Carbs less fibre')[1]).not.toHaveClass('text-warning');
  });

  it("says carbohydrate on keto against the diet's ceiling alone: over it in the colour of a warning, under it as a note", async () => {
    await renderPage(lowCarb(30, 0));

    expect(figure('Carbs less fibre')).toEqual(['99 g', 'above the limit of 30 g']);
    expect(lines('Carbs less fibre')[1]).toHaveClass('text-warning');
  });

  it('says carbohydrate on keto under its ceiling as the ceiling it keeps to', async () => {
    await renderPage(lowCarb(120, 0));

    expect(figure('Carbs less fibre')).toEqual(['99 g', 'at most 120 g']);
    expect(lines('Carbs less fibre')[1]).not.toHaveClass('text-warning');
  });

  it('says carbohydrate under the floor of its band so, as a note, the day going on', async () => {
    await renderPage(lowCarb(250, 130));

    expect(figure('Carbs less fibre')).toEqual(['99 g', 'below the range 130–250 g']);
    expect(lines('Carbs less fibre')[1]).not.toHaveClass('text-warning');
  });

  it('reads protein by its least and fat by its most: a most over it warns at once, a least under it once the day is past', async () => {
    const kinds = { protein: 'least', fat: 'most', carbs: 'aim' } as const;
    // 60 g of protein of a least of 125 g, 80 g of fat over a most of 67 g, carbohydrate by its aim.
    const day = aDay({
      target: { ...aDay().target, kinds },
      eaten: { calories: 1500, protein: 60, fat: 80, carbs: 109 },
    });
    const yesterday = dayAfter(TODAY, -1);
    await renderPage(day, { [yesterday]: { ...day, date: yesterday } });

    expect(figure('Protein')).toEqual(['60 g', 'below the minimum of 125 g']);
    // Today what is still to be eaten may make it up.
    expect(lines('Protein')[1]).not.toHaveClass('text-warning');
    expect(figure('Fat')).toEqual(['80 g', 'above the limit of 67 g']);
    expect(lines('Fat')[1]).toHaveClass('text-warning');
    expect(figure('Carbs')).toEqual(['109 g', 'of 225 g']);

    await userEvent.setup().click(screen.getByRole('button', { name: texts.previousDay }));
    await screen.findByDisplayValue(yesterday);
    await waitFor(() => expect(lines('Protein')[1]).toHaveClass('text-warning'));
  });

  it('says a least met and a most kept as the limits they are, as a note', async () => {
    const kinds = { protein: 'least', fat: 'most', carbs: 'most' } as const;
    await renderPage(
      aDay({
        target: { ...aDay().target, kinds },
        eaten: { calories: 1900, protein: 130, fat: 60, carbs: 225 },
      }),
    );
    expect(figure('Protein')).toEqual(['130 g', 'at least 125 g']);
    expect(figure('Fat')).toEqual(['60 g', 'at most 67 g']);
    expect(figure('Carbs')).toEqual(['225 g', 'at most 225 g']);
    for (const macro of ['Protein', 'Fat', 'Carbs'])
      expect(lines(macro)[1]).not.toHaveClass('text-warning');
  });

  it('says of a meal from a shared pot that its energy is a portion of a split, near the plan', async () => {
    const day = aDay();
    await renderPage({
      ...day,
      plan: {
        ...day.plan!,
        meals: day.plan!.meals.map((meal, index) =>
          index === 0 ? { ...meal, fromPot: true } : meal,
        ),
      },
    });

    const breakfast = within(screen.getByRole('region', { name: 'Breakfast' }));
    expect(breakfast.getByText(wholeText(/≈450.kcal from a shared pot/))).toBeInTheDocument();
    const dinner = within(screen.getByRole('region', { name: 'Dinner' }));
    expect(dinner.queryByText(/shared pot/)).toBeNull();
  });

  it("opens a meal of the plan's recipe in its window from its name, and leaves a meal of one's own as it is", async () => {
    const day = aDay();
    await renderPage({
      ...day,
      plan: {
        ...day.plan!,
        meals: [day.plan!.meals[0]!, { ...day.plan!.meals[1]!, recipeId: null }],
      },
    });

    const breakfast = within(screen.getByRole('region', { name: 'Breakfast' }));
    expect(breakfast.getByRole('link', { name: 'Oat porridge' })).toHaveAttribute(
      'href',
      `/meal-plans?profile=${PROFILE}&plan=${PLAN}&day=${TODAY}&meal=${OATS}&from=diary`,
    );
    const dinner = within(screen.getByRole('region', { name: 'Dinner' }));
    expect(dinner.getByText('Tomato soup')).toBeInTheDocument();
    expect(dinner.queryByRole('link', { name: 'Tomato soup' })).toBeNull();
  });

  it('opens on the day a link names, and goes to the days on either side and back to today', async () => {
    const yesterday = dayAfter(TODAY, -1);
    address.search = `profile=${PROFILE}&date=${yesterday}`;
    await renderPage();
    const user = userEvent.setup();
    // The line a screen reader says again as it changes names the day gone to: an arrow says only what it does.
    const named = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });
    const said = (date: string) =>
      [...document.querySelectorAll('p[aria-live="polite"]')].some(
        (line) => plain(line.textContent) === named.format(new Date(`${date}T00:00:00Z`)),
      );
    expect(said(yesterday)).toBe(true);

    await user.click(screen.getByRole('button', { name: texts.previousDay }));
    await screen.findByDisplayValue(dayAfter(TODAY, -2));
    expect(said(dayAfter(TODAY, -2))).toBe(true);
    await user.click(screen.getByRole('button', { name: texts.today }));
    await screen.findByDisplayValue(TODAY);

    expect(askedDays).toEqual([yesterday, dayAfter(TODAY, -2), TODAY]);
  });

  it("shows the day's water for a profile that tracks it, and none for one that does not", async () => {
    await renderPage();
    expect(await screen.findByRole('button', { name: spaced('+200 ml') })).toBeInTheDocument();
    cleanup();
    vi.restoreAllMocks();

    await renderPage(aDay(), {}, false);
    expect(screen.queryByRole('button', { name: spaced('+200 ml') })).toBeNull();
  });

  it('takes no entry for a day still to come, and says so', async () => {
    const tomorrow = dayAfter(TODAY, 1);
    address.search = `date=${tomorrow}`;
    await renderPage(aDay({ entries: [], date: tomorrow }));

    expect(screen.getByText(texts.aheadNote)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: texts.addTitle })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: texts.copyTitle })).not.toBeInTheDocument();
  });

  it('takes no new entry for a day more than a year back, and says so, and what the day holds can still be changed', async () => {
    const long = dayAfter(TODAY, -DIARY_DAYS_BACK - 1);
    address.search = `date=${long}`;
    await renderPage(aDay({ date: long }));

    expect(screen.getByText(texts.tooOldNote)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: texts.addTitle })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: texts.copyTitle })).not.toBeInTheDocument();
    const lunch = within(screen.getByRole('region', { name: 'Lunch' }));
    expect(lunch.queryByRole('button', { name: 'Add an entry to Lunch' })).not.toBeInTheDocument();
    expect(lunch.getByRole('button', { name: 'Change Soup from the canteen' })).toBeInTheDocument();
    expect(lunch.getByRole('button', { name: 'Remove Soup from the canteen' })).toBeInTheDocument();
  });

  it('still takes an entry for the day a year back', async () => {
    const oldest = dayAfter(TODAY, -DIARY_DAYS_BACK);
    address.search = `date=${oldest}`;
    await renderPage(aDay({ date: oldest }));

    expect(screen.getByRole('button', { name: texts.addTitle })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: texts.copyTitle })).toBeInTheDocument();
    expect(screen.queryByText(texts.tooOldNote)).not.toBeInTheDocument();
  });

  const nothingWritten = {
    plan: null,
    entries: [],
    eaten: { calories: 0, protein: 0, fat: 0, carbs: 0 },
    eatenCountedCarbs: null,
    eatenLabel: { fiber: null, sugars: null, salt: null, saturatedFat: null },
    labelNotes: [],
    estimated: false,
  };

  it('asks for something to be added on an empty day that takes entries', async () => {
    await renderPage(aDay(nothingWritten));

    expect(screen.getByText(texts.emptyTitle)).toBeInTheDocument();
    expect(screen.getByText(texts.emptyText)).toBeInTheDocument();
  });

  it.each([
    ['a day still to come', 1, texts.aheadNote],
    ['a day more than a year back', -DIARY_DAYS_BACK - 1, texts.tooOldNote],
  ])('says why %s holds nothing, and asks for nothing to be added', async (_, offset, note) => {
    const date = dayAfter(TODAY, offset);
    address.search = `date=${date}`;
    await renderPage(aDay({ ...nothingWritten, date }));

    expect(screen.getByText(note)).toBeInTheDocument();
    expect(screen.queryByText(texts.emptyText)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: texts.addTitle })).not.toBeInTheDocument();
  });

  it("adds a meal of one's own known by its energy alone, and leaves the macronutrients to the API", async () => {
    await renderPage();
    const posted = vi.spyOn(api, 'post').mockResolvedValue(anEntry() as never);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: texts.addTitle }));
    const window = within(screen.getByRole('dialog', { name: texts.addTitle }));
    await user.click(window.getByRole('radio', { name: texts.kindMeal }));
    await user.selectOptions(window.getByRole('combobox', { name: texts.mealLabel }), 'snack');
    await user.type(window.getByRole('textbox', { name: texts.mealName }), 'Cake at work');
    await user.type(window.getByRole('spinbutton', { name: texts.calories }), '350');

    expect(window.getByText('Adds 350 kcal to the day.')).toBeInTheDocument();
    await user.click(window.getByRole('button', { name: texts.submit }));

    expect(posted).toHaveBeenCalledWith('/diary/entries', {
      kind: 'meal',
      mealType: 'snack',
      name: 'Cake at work',
      servings: 1,
      nutrition: { calories: 350 },
      profileId: PROFILE,
      date: TODAY,
    });
  });

  it('adds a recipe found by its name, in servings, and says what it adds first', async () => {
    await renderPage();
    const posted = vi.spyOn(api, 'post').mockResolvedValue(anEntry() as never);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: texts.addTitle }));
    const window = within(screen.getByRole('dialog', { name: texts.addTitle }));
    // Nothing is picked yet: the reason the window cannot add is said beside its button.
    expect(window.getByRole('button', { name: texts.submit })).toBeDisabled();
    expect(window.getByText(texts.pickRecipeFirst)).toBeInTheDocument();
    // The field's name says what to type, and how much of it.
    await user.type(
      window.getByRole('searchbox', { name: `${texts.searchRecipe} ${texts.searchHint}` }),
      'oat',
    );
    await user.click(await window.findByRole('button', { name: /Oat porridge/ }));
    const servings = window.getByRole('spinbutton', { name: texts.servings });
    await user.clear(servings);
    await user.type(servings, '1.5');

    expect(window.getByText('Adds 480 kcal to the day.')).toBeInTheDocument();
    await user.click(window.getByRole('button', { name: texts.submit }));

    expect(posted).toHaveBeenCalledWith('/diary/entries', {
      kind: 'recipe',
      mealType: 'breakfast',
      recipeId: RECIPE,
      servings: 1.5,
      profileId: PROFILE,
      date: TODAY,
    });
  });

  describe("the add window's things eaten often and lately", () => {
    const often = {
      kind: 'recipe',
      recipe: { id: RECIPE, title: 'Oat porridge', nutritionPerServing: { calories: 320 } },
      servings: 1.5,
      calories: 480,
    };
    const coffee = {
      kind: 'meal',
      name: 'Coffee with milk',
      servings: 1,
      // Its fat and carbohydrate were estimated: they are left to be estimated again.
      nutrition: { calories: 60, protein: 3 },
      calories: 60,
    };
    /** The page, its add window open on breakfast, the API offering `offered`; and the asks for the list. */
    const opened = async (offered: object = { frequent: [often], recent: [coffee] }) => {
      await renderPage();
      const read = vi.mocked(api.get).getMockImplementation()!;
      const asked: string[] = [];
      vi.mocked(api.get).mockImplementation((path: string) => {
        if (!path.startsWith('/diary/recent?')) return read(path);
        asked.push(path);
        return Promise.resolve(offered as never);
      });
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: texts.addTitle }));
      return { window: within(screen.getByRole('dialog', { name: texts.addTitle })), user, asked };
    };

    it('offers above the kinds what was eaten often at the meal, then lately, each in its amount and energy', async () => {
      const { window, asked } = await opened();

      expect(await window.findByRole('heading', { name: texts.recentOften })).toBeInTheDocument();
      expect(window.getByRole('heading', { name: texts.recentLately })).toBeInTheDocument();
      expect(window.getByRole('button', { name: /^Oat porridge/ })).toHaveTextContent(
        spaced('Oat porridge1.5 servings · 480 kcal'),
      );
      expect(window.getByRole('button', { name: /^Coffee with milk/ })).toHaveTextContent(
        spaced('Coffee with milk1 serving · 60 kcal'),
      );
      expect(asked).toEqual([`/diary/recent?profileId=${PROFILE}&mealType=breakfast`]);
    });

    it('fills the window with a recipe at a press, in its last servings, and writes nothing until its button', async () => {
      const { window, user } = await opened();
      const posted = vi.spyOn(api, 'post').mockResolvedValue(anEntry() as never);

      await user.click(await window.findByRole('button', { name: /^Oat porridge/ }));

      expect(window.getByRole('spinbutton', { name: texts.servings })).toHaveValue(1.5);
      expect(window.getByText('Adds 480 kcal to the day.')).toBeInTheDocument();
      // Chosen, the list goes: the window holds the recipe as if it had been found.
      expect(window.queryByRole('heading', { name: texts.recentOften })).not.toBeInTheDocument();
      expect(posted).not.toHaveBeenCalled();
      await user.click(window.getByRole('button', { name: texts.submit }));
      expect(posted).toHaveBeenCalledWith('/diary/entries', {
        kind: 'recipe',
        mealType: 'breakfast',
        recipeId: RECIPE,
        servings: 1.5,
        profileId: PROFILE,
        date: TODAY,
      });
    });

    it('takes a recipe in the servings a plan sized it to, which are no quarters', async () => {
      const { window, user } = await opened({
        frequent: [],
        recent: [{ ...often, servings: 1.72, calories: 550 }],
      });
      const posted = vi.spyOn(api, 'post').mockResolvedValue(anEntry() as never);

      await user.click(await window.findByRole('button', { name: /^Oat porridge/ }));
      await user.click(window.getByRole('button', { name: texts.submit }));

      expect(posted).toHaveBeenCalledWith(
        '/diary/entries',
        expect.objectContaining({ recipeId: RECIPE, servings: 1.72 }),
      );
    });

    it("fills a meal of one's own with the figures it was given, an estimated one left empty", async () => {
      const { window, user } = await opened();

      await user.click(await window.findByRole('button', { name: /^Coffee with milk/ }));

      expect(window.getByRole('radio', { name: texts.kindMeal })).toBeChecked();
      expect(window.getByRole('textbox', { name: texts.mealName })).toHaveValue('Coffee with milk');
      expect(window.getByRole('spinbutton', { name: texts.calories })).toHaveValue(60);
      expect(window.getByRole('spinbutton', { name: texts.protein })).toHaveValue(3);
      expect(window.getByRole('spinbutton', { name: texts.fat })).toHaveValue(null);
      expect(window.getByRole('spinbutton', { name: texts.carbs })).toHaveValue(null);
    });

    it('asks again for the meal chosen in the window, and goes once something is searched', async () => {
      const { window, user, asked } = await opened();
      await window.findByRole('heading', { name: texts.recentOften });

      await user.selectOptions(window.getByRole('combobox', { name: texts.mealLabel }), 'snack');
      await waitFor(() =>
        expect(asked).toContain(`/diary/recent?profileId=${PROFILE}&mealType=snack`),
      );

      await user.type(
        window.getByRole('searchbox', { name: `${texts.searchRecipe} ${texts.searchHint}` }),
        'oat',
      );
      expect(window.queryByRole('heading', { name: texts.recentOften })).not.toBeInTheDocument();
    });

    it('is not there where nothing was eaten', async () => {
      const { window, asked } = await opened({ frequent: [], recent: [] });

      await waitFor(() => expect(asked).toHaveLength(1));
      expect(window.queryByRole('heading', { name: texts.recentLately })).not.toBeInTheDocument();
      expect(window.getByRole('radio', { name: texts.kindRecipe })).toBeChecked();
    });
  });

  it('changes how much of an entry there was, and the meal it is under', async () => {
    await renderPage();
    const patched = vi.spyOn(api, 'patch').mockResolvedValue(anEntry() as never);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Change Soup from the canteen' }));
    const window = within(screen.getByRole('dialog', { name: texts.editTitle }));
    await user.selectOptions(window.getByRole('combobox', { name: texts.mealLabel }), 'dinner');
    const servings = window.getByRole('spinbutton', { name: texts.servings });
    await user.clear(servings);
    await user.type(servings, '2');
    await user.click(window.getByRole('button', { name: messages.common.save }));

    expect(patched).toHaveBeenCalledWith(`/diary/entries/${anEntry().id}`, {
      mealType: 'dinner',
      servings: 2,
    });
  });

  it("changes a meal of one's own by its name and the figures of a serving, a macronutrient left empty estimated", async () => {
    await renderPage();
    const patched = vi.spyOn(api, 'patch').mockResolvedValue(anEntry() as never);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: 'Change Soup from the canteen' }));
    const window = within(screen.getByRole('dialog', { name: texts.editTitle }));
    const field = (name: RegExp) => window.getByRole('spinbutton', { name });
    // Its macronutrients were estimated: empty, with what they were estimated at.
    expect(window.getByRole('textbox', { name: texts.mealName })).toHaveValue(
      'Soup from the canteen',
    );
    expect(field(/^Calories/)).toHaveValue(300);
    expect(field(/^Protein/)).toHaveValue(null);
    expect(field(/^Protein/)).toHaveAttribute('placeholder', '≈ 19');

    const name = window.getByRole('textbox', { name: texts.mealName });
    await user.clear(name);
    await user.type(name, 'Soup');
    await user.clear(field(/^Calories/));
    await user.type(field(/^Calories/), '350');
    await user.type(field(/^Protein/), '25');
    await user.click(window.getByRole('button', { name: messages.common.save }));

    expect(patched).toHaveBeenCalledWith(`/diary/entries/${anEntry().id}`, {
      mealType: 'lunch',
      name: 'Soup',
      nutrition: { calories: 350, protein: 25, fat: null, carbs: null },
    });
  });

  it("says of an entry of today how it sized the plan's day, as the plan's page says it, with the way back", async () => {
    await renderPage();
    const figures = (calories: number) => ({ calories, protein: 0, fat: 0, carbs: 0 });
    const posted = vi.spyOn(api, 'post').mockResolvedValue({
      ...anEntry(),
      planChange: {
        plan: { id: PLAN, revision: 3, days: [] },
        rebalance: {
          scope: 'day',
          feasibility: 'in-window',
          changes: [{ mealId: SOUP, before: 1, after: 0.8 }],
          unabsorbedKcal: 0,
          macrosBefore: figures(2350),
          macrosAfter: figures(2000),
        },
      },
    } as never);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: texts.addTitle }));
    const window = within(screen.getByRole('dialog', { name: texts.addTitle }));
    await user.click(window.getByRole('radio', { name: texts.kindMeal }));
    await user.type(window.getByRole('textbox', { name: texts.mealName }), 'Cake at work');
    await user.type(window.getByRole('spinbutton', { name: texts.calories }), '350');
    await user.click(window.getByRole('button', { name: texts.submit }));

    expect(await screen.findByText(messages.mealPlans.rebalanceTitle)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: messages.mealPlans.rebalanceUndo }));
    expect(posted).toHaveBeenLastCalledWith(`/meal-plans/${PLAN}/rebalance`, {
      scope: 'day',
      restore: [{ mealId: SOUP, scale: 1 }],
    });
  });

  it("marks a meal of the plan as eaten, which rebalances the plan's day as its page does", async () => {
    await renderPage();
    const patched = vi
      .spyOn(api, 'patch')
      .mockResolvedValue({ plan: {}, rebalance: null } as never);
    const user = userEvent.setup();

    const dinner = within(screen.getByRole('region', { name: 'Dinner' }));
    await user.click(dinner.getByRole('checkbox', { name: texts.eatenToggle }));

    expect(patched).toHaveBeenCalledWith(`/meal-plans/${PLAN}/meals/${SOUP}/eaten`, {
      eaten: true,
    });
  });

  it('reads the week in sum under the day again once a meal is marked as eaten: the day may be one of it', async () => {
    await renderPage();
    const weeks = () =>
      vi.mocked(api.get).mock.calls.filter(([path]) => path.startsWith('/diary/week?')).length;
    await waitFor(() => expect(weeks()).toBe(1));
    vi.spyOn(api, 'patch').mockResolvedValue({
      plan: { id: PLAN, revision: 2, days: [] },
      rebalance: null,
      effects: null,
    } as never);

    const dinner = within(screen.getByRole('region', { name: 'Dinner' }));
    await userEvent.click(dinner.getByRole('checkbox', { name: texts.eatenToggle }));

    await waitFor(() => expect(weeks()).toBe(2));
  });

  it('leaves the card of a second change its whole time, whatever is left of the first', async () => {
    await renderPage();
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const figures = { calories: 2000, protein: 125, fat: 67, carbs: 225 };
      let revision = 1;
      // Each meal ticked sizes the other of its day, and the plan is one change further.
      const ticked = vi.spyOn(api, 'patch').mockImplementation((path: string) =>
        Promise.resolve({
          plan: { id: PLAN, revision: (revision += 1), days: [] },
          rebalance: {
            scope: 'day',
            feasibility: 'in-window',
            changes: [{ mealId: path.includes(OATS) ? SOUP : OATS, before: 1, after: 1.1 }],
            macrosBefore: figures,
            macrosAfter: figures,
            unabsorbedKcal: 0,
          },
          effects: null,
        } as never),
      );
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const tick = (meal: string) =>
        user.click(
          within(screen.getByRole('region', { name: meal })).getByRole('checkbox', {
            name: texts.eatenToggle,
          }),
        );
      const card = () => screen.queryByText(messages.mealPlans.rebalanceTitle);

      await tick('Breakfast');
      await waitFor(() => expect(card()).toBeInTheDocument());
      // Twelve of its fifteen seconds later the dinner is ticked too, and six seconds go by.
      await act(() => vi.advanceTimersByTimeAsync(12_000));
      await tick('Dinner');
      await waitFor(() => expect(ticked).toHaveBeenCalledTimes(2));
      await act(() => vi.advanceTimersByTimeAsync(6_000));

      expect(card()).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads the bell again once the day is written, the day's reminder read by the API, and not once a mark is taken back", async () => {
    const client = await renderPage();
    const invalidated = vi.spyOn(client, 'invalidateQueries');
    const bell = () =>
      invalidated.mock.calls.filter(
        ([filters]) => filters?.queryKey?.[0] === 'notifications-unread',
      );
    vi.spyOn(api, 'post').mockImplementation((path: string) =>
      Promise.resolve((path === '/diary/copy' ? { copied: 2, day: aDay() } : anEntry()) as never),
    );
    vi.spyOn(api, 'patch').mockResolvedValue({ plan: {}, rebalance: null } as never);
    const user = userEvent.setup();

    // An entry written.
    await user.click(screen.getByRole('button', { name: texts.addTitle }));
    const window = within(screen.getByRole('dialog', { name: texts.addTitle }));
    await user.click(window.getByRole('radio', { name: texts.kindMeal }));
    await user.type(window.getByRole('textbox', { name: texts.mealName }), 'Cake at work');
    await user.type(window.getByRole('spinbutton', { name: texts.calories }), '350');
    await user.click(window.getByRole('button', { name: texts.submit }));
    await waitFor(() => expect(bell()).toHaveLength(1));

    // A meal of the plan eaten.
    const dinner = within(screen.getByRole('region', { name: 'Dinner' }));
    await user.click(dinner.getByRole('checkbox', { name: texts.eatenToggle }));
    await waitFor(() => expect(bell()).toHaveLength(2));

    // Another day copied into this one.
    await user.click(screen.getByRole('button', { name: texts.copyTitle }));
    const copying = screen.getByRole('dialog', { name: texts.copyTitle });
    await user.click(within(copying).getByRole('button', { name: /^Copy into/ }));
    await waitFor(() => expect(bell()).toHaveLength(3));

    // A mark taken back writes nothing: the day is read again, the bell is not.
    const before = invalidated.mock.calls.length;
    const breakfast = within(screen.getByRole('region', { name: 'Breakfast' }));
    await user.click(breakfast.getByRole('checkbox', { name: texts.eatenToggle }));
    await waitFor(() => expect(invalidated.mock.calls.length).toBeGreaterThan(before));
    expect(bell()).toHaveLength(3);
  });

  it('lists under its time of day what another plan of the profile had eaten, linked to its plan, and takes its mark back there', async () => {
    const OLDER = '22222222-2222-4222-8222-222222222222';
    const EGGS = '33333333-3333-4333-8333-333333333333';
    await renderPage(
      aDay({
        otherPlans: [
          {
            id: EGGS,
            planId: OLDER,
            mealType: 'breakfast',
            name: 'Scrambled eggs',
            recipeId: RECIPE,
            eaten: true,
            nutrition: { calories: 413, protein: 22, fat: 25, carbs: 20 },
            label: { fiber: null, sugars: null, salt: null, saturatedFat: null },
            fromPot: false,
            topping: null,
          },
        ],
      }),
    );
    const patched = vi
      .spyOn(api, 'patch')
      .mockResolvedValue({ plan: {}, rebalance: null } as never);
    const user = userEvent.setup();

    const breakfast = within(screen.getByRole('region', { name: 'Breakfast' }));
    expect(breakfast.getByRole('link', { name: 'Scrambled eggs' })).toHaveAttribute(
      'href',
      `/meal-plans?profile=${PROFILE}&plan=${OLDER}&day=${TODAY}&meal=${EGGS}&from=diary`,
    );
    expect(breakfast.getByText(texts.fromOtherPlan, { exact: false })).toBeInTheDocument();
    const marks = breakfast.getAllByRole('checkbox', { name: texts.eatenToggle });
    expect(marks).toHaveLength(2);
    await user.click(marks[1]!);

    expect(patched).toHaveBeenCalledWith(`/meal-plans/${OLDER}/meals/${EGGS}/eaten`, {
      eaten: false,
    });
  });

  it("offers to resize the plan's meals when the entries put its day off its target, and says what that does", async () => {
    await renderPage(
      aDay({ plan: { ...aDay().plan!, calorieDelta: 450, offTarget: 'over', resizes: true } }),
    );
    const posted = vi.spyOn(api, 'post').mockResolvedValue({ plan: {}, rebalance: null } as never);
    const user = userEvent.setup();

    expect(
      screen.getByText(
        "With what the diary holds counted as eaten, the plan's day is 450 kcal over its target.",
      ),
    ).toBeInTheDocument();
    const resize = screen.getByRole('button', { name: texts.rebalance });
    expect(resize).toHaveAccessibleDescription(texts.rebalanceNote);
    await user.click(resize);

    expect(posted).toHaveBeenCalledWith(`/meal-plans/${PLAN}/rebalance`, {
      scope: 'day',
      date: TODAY,
    });
  });

  it('sends a day before today that the entries put off its target to the plan, whose later days can take it', async () => {
    const yesterday = dayAfter(TODAY, -1);
    address.search = `date=${yesterday}`;
    await renderPage(aDay({ plan: { ...aDay().plan!, calorieDelta: -600, offTarget: 'under' } }));

    expect(screen.getByText(texts.planPastNote)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: texts.rebalance })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: texts.openPlan })).toHaveAttribute(
      'href',
      `/meal-plans?profile=${PROFILE}&plan=${PLAN}&day=${yesterday}`,
    );
  });

  it('says of a press that changes nothing that the portions cannot come any closer', async () => {
    await renderPage(
      aDay({ plan: { ...aDay().plan!, calorieDelta: 450, offTarget: 'over', resizes: true } }),
    );
    const figures = { calories: 0, protein: 0, fat: 0, carbs: 0 };
    vi.spyOn(api, 'post').mockResolvedValue({
      plan: {},
      rebalance: {
        scope: 'day',
        feasibility: 'best-effort',
        changes: [],
        unabsorbedKcal: 0,
        macrosBefore: figures,
        macrosAfter: figures,
      },
    } as never);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: texts.rebalance }));

    expect(await screen.findByRole('status')).toHaveTextContent(messages.mealPlans.resizeNothing);
  });

  it('offers no resizing where no meal from a recipe is left to resize', async () => {
    const plan = aDay().plan!;
    await renderPage(
      aDay({
        plan: {
          ...plan,
          calorieDelta: 450,
          offTarget: 'over',
          meals: [
            { ...plan.meals[0]!, eaten: true },
            { ...plan.meals[1]!, recipeId: null, eaten: false },
          ],
        },
      }),
    );

    expect(screen.queryByRole('button', { name: texts.rebalance })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "With what the diary holds counted as eaten, the plan's day is 450 kcal over its target.",
      ),
    ).toBeInTheDocument();
  });

  it("speaks of the plan's day alone where nothing is written for it", async () => {
    const nothing = { entries: [], estimated: false };
    await renderPage(aDay(nothing));

    expect(screen.getByText(texts.planOnTargetPlain)).toBeInTheDocument();
    expect(screen.queryByText(texts.planOnTarget)).not.toBeInTheDocument();
  });

  it("says of a plan's day off its target with nothing written only what its meals do", async () => {
    await renderPage(
      aDay({
        entries: [],
        estimated: false,
        plan: { ...aDay().plan!, calorieDelta: -300, offTarget: 'under' },
      }),
    );

    expect(screen.getByText("The plan's day is 300 kcal under its target.")).toBeInTheDocument();
    expect(screen.queryByText(/counted as eaten/)).not.toBeInTheDocument();
  });

  it("aims a day its plan skips at the profile's own target, and says so", async () => {
    const plan = aDay().plan!;
    await renderPage(
      aDay({
        target: {
          calories: 2000,
          protein: 125,
          fat: 67,
          carbs: 225,
          carbsFloor: null,
          kinds: null,
          from: 'profile',
        },
        plan: { ...plan, skipped: true, calorieDelta: 0, offTarget: null },
      }),
    );

    expect(screen.getByText(texts.targetFromSkipped)).toBeInTheDocument();
    expect(screen.queryByText(texts.targetFromProfile)).not.toBeInTheDocument();
    expect(screen.queryByText(texts.targetFromPlan)).not.toBeInTheDocument();
    expect(screen.queryByText(texts.planOnTarget)).not.toBeInTheDocument();
  });

  it('takes no meal of a day still to come as eaten', async () => {
    const tomorrow = dayAfter(TODAY, 1);
    address.search = `date=${tomorrow}`;
    await renderPage(aDay({ date: tomorrow }));

    for (const toggle of screen.getAllByRole('checkbox', { name: texts.eatenToggle })) {
      expect(toggle).toBeDisabled();
    }
  });

  it('goes to today when the address names a day no request may name', async () => {
    address.search = 'date=1999-12-31';
    await renderPage();

    expect(askedDays).toEqual([TODAY]);
  });

  it('asks for no day while a year is being typed, and for the day once it is whole', async () => {
    await renderPage();
    const day = screen.getByLabelText(texts.dayLabel);
    const typed = dayAfter(TODAY, -2);

    // A date field names a day at every step of a year being typed.
    fireEvent.change(day, { target: { value: `0002${typed.slice(4)}` } });
    fireEvent.change(day, { target: { value: `0202${typed.slice(4)}` } });
    expect(askedDays).toEqual([TODAY]);
    expect(day).toHaveValue(`0202${typed.slice(4)}`);

    fireEvent.change(day, { target: { value: typed } });
    await screen.findByDisplayValue(typed);
    expect(askedDays).toEqual([TODAY, typed]);
  });

  it('shows a meal copied from a plan in round servings, and leaves them alone when only its meal changes', async () => {
    await renderPage(aDay({ entries: [anEntry({ servings: 0.9707324547961999 })] }));
    const patched = vi.spyOn(api, 'patch').mockResolvedValue(anEntry() as never);
    const user = userEvent.setup();

    expect(screen.getByText(/0\.97 servings/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Change Soup from the canteen' }));
    const window = within(screen.getByRole('dialog', { name: texts.editTitle }));
    const servings = window.getByRole('spinbutton', { name: texts.servings });
    expect(servings).toHaveValue(0.97);
    expect(servings).toBeValid();
    await user.selectOptions(window.getByRole('combobox', { name: texts.mealLabel }), 'dinner');
    await user.click(window.getByRole('button', { name: messages.common.save }));

    expect(patched).toHaveBeenCalledWith(`/diary/entries/${anEntry().id}`, { mealType: 'dinner' });
  });

  it('shows an amount of an ingredient as it was written, and asks for a change in the same words', async () => {
    await renderPage(
      aDay({
        entries: [
          anEntry({
            kind: 'ingredient',
            name: 'Bread',
            servings: null,
            amount: {
              quantity: 2.5,
              unit: 'piece',
              shown: { quantity: 2.5, unit: 'slice' },
              gramsPerPiece: 35,
            },
            estimated: false,
          }),
          anEntry({
            id: '55555555-5555-4555-8555-555555555552',
            kind: 'ingredient',
            name: 'Rice',
            servings: null,
            amount: {
              quantity: 12.5,
              unit: 'g',
              shown: { quantity: 12.5, unit: 'g' },
              gramsPerPiece: null,
            },
            estimated: false,
          }),
        ],
        estimated: false,
      }),
    );
    const user = userEvent.setup();

    expect(screen.getByText(/2\.5 slices/)).toBeInTheDocument();
    expect(screen.getByText(/12\.5 g/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Change Bread' }));

    const window = within(screen.getByRole('dialog', { name: texts.editTitle }));
    const slices = window.getByRole('spinbutton', { name: `${texts.quantity} (slices)` });
    expect(slices).toHaveValue(2.5);
    // What the slices weigh, under the field: 87.5 g, said as a cook's amount is.
    expect(slices).toHaveAccessibleDescription('2.5\u00a0slices (90\u00a0g)');
    await user.clear(slices);
    await user.type(slices, '4');
    expect(slices).toHaveAccessibleDescription('4\u00a0slices (140\u00a0g)');
  });

  it('says nothing beside an amount in grams when it is changed', async () => {
    await renderPage(
      aDay({
        entries: [
          anEntry({
            kind: 'ingredient',
            name: 'Rice',
            servings: null,
            amount: {
              quantity: 12.5,
              unit: 'g',
              shown: { quantity: 12.5, unit: 'g' },
              gramsPerPiece: null,
            },
            estimated: false,
          }),
        ],
        estimated: false,
      }),
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Change Rice' }));

    const window = within(screen.getByRole('dialog', { name: texts.editTitle }));
    expect(
      window.getByRole('spinbutton', { name: `${texts.quantity} (g)` }),
    ).not.toHaveAccessibleDescription();
  });

  it.each([
    ['own', 'entrySourceOwn'],
    ['instance', 'entrySourceInstance'],
  ] as const)(
    'says of a product whose figures came from %s that they did not come from Open Food Facts',
    async (productSource, said) => {
      const entry = anEntry({ kind: 'product', name: 'Chleb babci', productSource });
      await renderPage(aDay({ entries: [entry] }));

      const row = screen.getByText('Chleb babci').closest('li')!;
      expect(within(row).getByText(texts[said])).toBeInTheDocument();
      expect(within(row).queryByText(texts.entrySource)).not.toBeInTheDocument();
    },
  );

  it('says where the figures of a product come from, and takes a change of its amount', async () => {
    const entry = anEntry({
      kind: 'product',
      name: 'Mleko, Mlekovita',
      productId: '77777777-7777-4777-8777-777777777777',
      productCode: null,
      productSource: 'open_food_facts',
      servings: null,
      amount: {
        quantity: 250,
        unit: 'ml',
        shown: { quantity: 250, unit: 'ml' },
        gramsPerPiece: null,
      },
      label: { fiber: null, sugars: 11.8, salt: 0.3, saturatedFat: 5.3 },
      estimated: false,
    });
    await renderPage(aDay({ entries: [entry] }));
    const patched = vi.spyOn(api, 'patch').mockResolvedValue(entry as never);
    const user = userEvent.setup();

    const row = screen.getByText('Mleko, Mlekovita').closest('li')!;
    expect(within(row).getByText(texts.entrySource)).toBeInTheDocument();
    await user.click(
      within(row).getByRole('button', {
        name: texts.editLabel.replace('{name}', 'Mleko, Mlekovita'),
      }),
    );
    const window = within(screen.getByRole('dialog', { name: texts.editTitle }));
    const quantity = window.getByRole('spinbutton', { name: /ml/ });
    expect(quantity).toHaveValue(250);
    await user.clear(quantity);
    await user.type(quantity, '300');
    await user.click(window.getByRole('button', { name: messages.common.save }));

    expect(patched).toHaveBeenCalledWith(`/diary/entries/${entry.id}`, {
      mealType: 'lunch',
      quantity: 300,
    });
  });

  it("moves an entry of a product of the base to its reader's correction, written in its window", async () => {
    const code = '5900512320359';
    const entry = anEntry({
      kind: 'product',
      name: 'Mleko, Mlekovita',
      productId: '77777777-7777-4777-8777-777777777777',
      productCode: code,
      productSource: 'open_food_facts',
      servings: null,
      amount: {
        quantity: 250,
        unit: 'ml',
        shown: { quantity: 250, unit: 'ml' },
        gramsPerPiece: null,
      },
      label: { fiber: null, sugars: 11.8, salt: 0.3, saturatedFat: 5.3 },
      estimated: false,
    });
    const base = {
      id: '77777777-7777-4777-8777-777777777777',
      code,
      source: 'open_food_facts',
      name: 'Mleko 3,2%',
      brand: 'Mlekovita',
      pack: '1l',
      unit: 'ml',
      packAmount: 1000,
      servingAmount: 250,
      per100: {
        calories: 60,
        protein: 3.2,
        fat: 3.2,
        carbs: 4.7,
        fiber: null,
        sugars: 4.7,
        salt: 0.1,
        saturatedFat: 2.1,
      },
      energyWorkedOut: false,
      alcoholByVolume: null,
      doubtful: false,
      correction: false,
      changedAt: null,
    };
    await renderPage(aDay({ entries: [entry] }));
    const answers = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation((path: string) =>
      path === `/products/code/${code}` ? Promise.resolve(base) : answers(path),
    );
    const correction = {
      ...base,
      id: '99999999-9999-4999-8999-999999999999',
      source: 'own',
      correction: true,
      state: 'own',
      reason: null,
      sentAt: null,
      updatedAt: '2026-11-03T10:00:00.000Z',
    };
    const posted = vi.spyOn(api, 'post').mockResolvedValue(correction as never);
    const patched = vi.spyOn(api, 'patch').mockResolvedValue(entry as never);
    const user = userEvent.setup();

    const row = screen.getByText('Mleko, Mlekovita').closest('li')!;
    await user.click(
      within(row).getByRole('button', {
        name: texts.editLabel.replace('{name}', 'Mleko, Mlekovita'),
      }),
    );
    const window = within(screen.getByRole('dialog', { name: texts.editTitle }));
    await user.click(window.getByRole('button', { name: texts.entryCorrect }));
    const form = within(
      await screen.findByRole('dialog', { name: messages.products.correctTitle }),
    );
    const calories = await form.findByRole('textbox', { name: messages.products.calories });
    expect(calories).toHaveValue('60');
    await user.clear(calories);
    await user.type(calories, '64');
    await user.click(form.getByRole('button', { name: messages.products.save }));

    expect(posted).toHaveBeenCalledWith(
      '/products/own',
      expect.objectContaining({ code, per100: expect.objectContaining({ calories: 64 }) }),
    );
    expect(patched).toHaveBeenCalledWith(`/diary/entries/${entry.id}`, {
      mealType: 'lunch',
      productId: correction.id,
    });
  });

  it('offers an entry of a product its reader has a version of already that version, not a second one', async () => {
    const code = '5900512320359';
    const entry = anEntry({
      kind: 'product',
      name: 'Mleko, Mlekovita',
      productId: '77777777-7777-4777-8777-777777777777',
      productCode: code,
      productSource: 'open_food_facts',
      servings: null,
      amount: {
        quantity: 250,
        unit: 'ml',
        shown: { quantity: 250, unit: 'ml' },
        gramsPerPiece: null,
      },
      estimated: false,
    });
    await renderPage(aDay({ entries: [entry] }));
    const answers = vi.mocked(api.get).getMockImplementation()!;
    const mine = { id: '99999999-9999-4999-8999-999999999999', source: 'own', name: 'Moje mleko' };
    vi.mocked(api.get).mockImplementation((path: string) =>
      path === `/products/code/${code}` ? Promise.resolve(mine) : answers(path),
    );
    const patched = vi.spyOn(api, 'patch').mockResolvedValue(entry as never);
    const user = userEvent.setup();

    const row = screen.getByText('Mleko, Mlekovita').closest('li')!;
    await user.click(
      within(row).getByRole('button', {
        name: texts.editLabel.replace('{name}', 'Mleko, Mlekovita'),
      }),
    );
    const window = within(screen.getByRole('dialog', { name: texts.editTitle }));
    await user.click(window.getByRole('button', { name: texts.entryCorrect }));
    expect(
      await window.findByText(texts.entryOwnVersion.replace('{name}', 'Moje mleko')),
    ).toBeInTheDocument();
    await user.click(window.getByRole('button', { name: texts.entryUseOwnVersion }));

    expect(patched).toHaveBeenCalledWith(`/diary/entries/${entry.id}`, {
      mealType: 'lunch',
      productId: mine.id,
    });
  });

  it('says nothing of what a number that cannot be written would add', async () => {
    await renderPage();
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: texts.addTitle }));
    const window = within(screen.getByRole('dialog', { name: texts.addTitle }));
    await user.click(window.getByRole('radio', { name: texts.kindMeal }));
    await user.type(window.getByRole('spinbutton', { name: texts.calories }), '350');
    const servings = window.getByRole('spinbutton', { name: texts.servings });
    expect(window.getByText('Adds 350 kcal to the day.')).toBeInTheDocument();

    await user.clear(servings);
    await user.type(servings, '-1');
    expect(window.queryByText(/kcal to the day/)).not.toBeInTheDocument();
    await user.clear(servings);
    await user.type(servings, '0');
    expect(window.queryByText(/kcal to the day/)).not.toBeInTheDocument();
  });

  it('says when a search got no answer, which is not that nothing was found', async () => {
    await renderPage();
    const answers = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation((path: string) =>
      path.startsWith('/recipes?') ? Promise.reject(new Error('down')) : answers(path),
    );
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: texts.addTitle }));
    const window = within(screen.getByRole('dialog', { name: texts.addTitle }));
    await user.type(
      window.getByRole('searchbox', { name: `${texts.searchRecipe} ${texts.searchHint}` }),
      'oat',
    );

    expect(await window.findByText(texts.searchFailed)).toBeInTheDocument();
    expect(window.queryByText(texts.noResults)).not.toBeInTheDocument();
  });

  it('copies another day into this one from beside its date, in a window that closes once the entries came', async () => {
    await renderPage();
    const posted = vi.spyOn(api, 'post').mockResolvedValue({ copied: 2, day: aDay() } as never);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: texts.copyTitle }));
    const window = screen.getByRole('dialog', { name: texts.copyTitle });
    await user.click(within(window).getByRole('button', { name: /^Copy into/ }));

    expect(posted).toHaveBeenCalledWith('/diary/copy', {
      profileId: PROFILE,
      from: dayAfter(TODAY, -1),
      to: TODAY,
    });
    expect(await screen.findByRole('status')).toHaveTextContent('2 entries copied.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('copies a day once, however quickly a second press comes, and copies another when asked again', async () => {
    await renderPage();
    const posted = vi.spyOn(api, 'post').mockResolvedValue({ copied: 2, day: aDay() } as never);
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: texts.copyTitle }));
    await user.dblClick(screen.getByRole('button', { name: /^Copy into/ }));

    await screen.findByRole('status');
    expect(posted).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: texts.copyTitle }));
    fireEvent.change(screen.getByLabelText(texts.copyFrom), {
      target: { value: dayAfter(TODAY, -2) },
    });
    await user.click(screen.getByRole('button', { name: /^Copy into/ }));
    expect(posted).toHaveBeenCalledTimes(2);
    expect(posted).toHaveBeenLastCalledWith('/diary/copy', {
      profileId: PROFILE,
      from: dayAfter(TODAY, -2),
      to: TODAY,
    });
  });

  it('says in the window why a day was not copied, and no more once the window is opened again', async () => {
    await renderPage();
    vi.spyOn(api, 'post').mockRejectedValue(
      new ApiClientError(409, 'DIARY_DAY_FULL', 'A day of the diary holds at most 40 entries.'),
    );
    const user = userEvent.setup();
    const window = () => within(screen.getByRole('dialog', { name: texts.copyTitle }));

    await user.click(screen.getByRole('button', { name: texts.copyTitle }));
    await user.click(window().getByRole('button', { name: /^Copy into/ }));

    expect(await window().findByRole('alert')).toHaveTextContent(
      plain(messages.errors.DIARY_DAY_FULL),
    );
    await user.click(window().getByRole('button', { name: messages.common.close }));
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: texts.copyTitle }));
    expect(window().queryByRole('alert')).toBeNull();
  });

  it('says the alcohol of what was eaten under its calories, and how it counts', async () => {
    await renderPage(aDay({ eatenAlcohol: { grams: 19.7, calories: 138 } }));

    expect(screen.getByText(spaced('Of which alcohol: 19.7 g, 138 kcal'))).toBeInTheDocument();
    expect(screen.getByText(spaced(plain(texts.alcoholNote)))).toBeInTheDocument();
  });

  it('says nothing of alcohol on a day none of what was eaten holds', async () => {
    await renderPage(aDay());

    expect(screen.queryByText(spaced('Of which alcohol', { start: true }))).not.toBeInTheDocument();
    expect(screen.queryByText(spaced(plain(texts.alcoholNote)))).not.toBeInTheDocument();
  });

  it("shows the profile's meals on a day it rules, each with its add and what it ate of its share of the day", async () => {
    const meals = [
      { mealType: 'breakfast' as const, target: 593 },
      { mealType: 'lunch' as const, target: 830 },
      { mealType: 'dinner' as const, target: 712 },
    ];
    await renderPage(
      aDay({
        plan: null,
        target: { ...aDay().target, from: 'profile' },
        meals,
        entries: [
          anEntry({
            mealType: 'lunch',
            estimated: true,
            nutrition: { calories: 320, protein: 20, fat: 10, carbs: 30 },
          }),
        ],
      }),
    );

    for (const meal of ['breakfast', 'lunch', 'dinner'] as const) {
      expect(
        screen.getByRole('heading', { name: messages.enums.mealType[meal] }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', {
          name: texts.addTo.replace('{meal}', messages.enums.mealType[meal]),
        }),
      ).toBeInTheDocument();
    }
    expect(screen.getByText('0 of 593 kcal')).toBeInTheDocument();
    // An estimate stays one in the meal's figure.
    expect(screen.getByText('≈ 320 of 830 kcal')).toBeInTheDocument();
    expect(screen.getByText('0 of 712 kcal')).toBeInTheDocument();
    expect(screen.queryByText(texts.emptyTitle)).not.toBeInTheDocument();
  });

  it("shows the profile's meals with no share where the profile shows none", async () => {
    await renderPage(
      aDay({
        plan: null,
        entries: [],
        target: { ...aDay().target, from: 'profile' },
        meals: [
          { mealType: 'breakfast', target: null },
          { mealType: 'dinner', target: null },
        ],
      }),
    );

    expect(
      screen.getByRole('heading', { name: messages.enums.mealType.breakfast }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: messages.enums.mealType.dinner }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: messages.enums.mealType.lunch })).toBeNull();
    for (const meal of ['breakfast', 'dinner'] as const) {
      const section = screen
        .getByRole('heading', { name: messages.enums.mealType[meal] })
        .closest('section')!;
      expect(within(section as HTMLElement).queryByText(/ of /)).toBeNull();
    }
  });

  it('says that a day holds nothing yet where neither a plan nor an entry is there', async () => {
    await renderPage(
      aDay({
        plan: null,
        entries: [],
        target: { ...aDay().target, from: 'profile' },
        eaten: { calories: 0, protein: 0, fat: 0, carbs: 0 },
        eatenCountedCarbs: null,
        eatenLabel: { fiber: null, sugars: null, salt: null, saturatedFat: null },
        labelNotes: [],
        estimated: false,
      }),
    );

    expect(screen.getByText(texts.emptyTitle)).toBeInTheDocument();
    expect(screen.getByText(texts.targetFromProfile)).toBeInTheDocument();
    expect(screen.queryByText(texts.estimatedNote)).not.toBeInTheDocument();
  });
});

describe('an answer the diary was not waited for on', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const YESTERDAY = dayAfter(TODAY, -1);
  /** A request answered when the test says so. */
  function held(method: 'post' | 'patch') {
    const answers: { give: (value: unknown) => void; refuse: (why: Error) => void }[] = [];
    vi.spyOn(api, method).mockImplementation(
      () => new Promise((give, refuse) => answers.push({ give, refuse })) as never,
    );
    return answers;
  }
  const goToYesterday = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: texts.previousDay }));
    await waitFor(() => expect(askedDays).toContain(YESTERDAY));
    await screen.findByRole('region', { name: 'Dinner' });
  };
  /** Once the answer was taken, the day on the page is read again. */
  const dayReadAgain = async (before: number) =>
    waitFor(() => expect(askedDays.length).toBeGreaterThan(before));
  /** The window that adds an entry, with a meal of one's own of `name` typed in it. */
  const typeAMeal = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(screen.getByRole('button', { name: texts.addTitle }));
    const window = within(screen.getByRole('dialog', { name: texts.addTitle }));
    await user.click(window.getByRole('radio', { name: texts.kindMeal }));
    await user.type(window.getByRole('textbox', { name: texts.mealName }), name);
    await user.type(window.getByRole('spinbutton', { name: texts.calories }), '350');
    return window;
  };

  it('says how a meal marked eaten sized its day on that day alone, and not over the day gone to meanwhile', async () => {
    await renderPage();
    const answers = held('patch');
    const user = userEvent.setup();
    const figures = { calories: 2000, protein: 125, fat: 67, carbs: 225 };

    await user.click(
      within(screen.getByRole('region', { name: 'Dinner' })).getByRole('checkbox', {
        name: texts.eatenToggle,
      }),
    );
    await goToYesterday(user);
    const before = askedDays.length;
    act(() =>
      answers[0]!.give({
        plan: { id: PLAN, revision: 2, days: [] },
        rebalance: {
          scope: 'day',
          feasibility: 'in-window',
          changes: [{ mealId: OATS, before: 1, after: 1.1 }],
          macrosBefore: figures,
          macrosAfter: figures,
          unabsorbedKcal: 0,
        },
        effects: null,
      }),
    );

    await dayReadAgain(before);
    expect(screen.queryByText(messages.mealPlans.rebalanceTitle)).toBeNull();
  });

  it('says what was copied under the day it was copied into alone', async () => {
    await renderPage();
    const answers = held('post');
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: texts.copyTitle }));
    await user.click(screen.getByRole('button', { name: /^Copy into/ }));
    await user.click(
      within(screen.getByRole('dialog', { name: texts.copyTitle })).getByRole('button', {
        name: messages.common.close,
      }),
    );
    await goToYesterday(user);
    const before = askedDays.length;
    act(() => answers[0]!.give({ copied: 2, day: aDay(), planChange: null }));

    await dayReadAgain(before);
    expect(screen.queryByText('2 entries copied.')).toBeNull();
  });

  it('says on the page why a day was not copied once its window was put away', async () => {
    await renderPage();
    const answers = held('post');
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: texts.copyTitle }));
    await user.click(screen.getByRole('button', { name: /^Copy into/ }));
    await user.click(
      within(screen.getByRole('dialog', { name: texts.copyTitle })).getByRole('button', {
        name: messages.common.close,
      }),
    );
    await act(async () =>
      answers[0]!.refuse(new ApiClientError(409, 'DIARY_DAY_FULL', 'the text of the API')),
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      plain(messages.errors.DIARY_DAY_FULL),
    );
  });

  it('leaves the window opened anew open, with what is typed in it, once the entry before is written', async () => {
    await renderPage();
    const answers = held('post');
    const user = userEvent.setup();

    const first = await typeAMeal(user, 'Soup');
    await user.click(first.getByRole('button', { name: texts.submit }));
    await user.click(first.getByRole('button', { name: messages.common.close }));
    const second = await typeAMeal(user, 'Cake');
    const before = askedDays.length;
    act(() => answers[0]!.give({ ...anEntry(), planChange: null }));

    await dayReadAgain(before);
    expect(second.getByRole('textbox', { name: texts.mealName })).toHaveValue('Cake');
  });

  it('says on the page why an entry was not written once its window was put away, and not in the next one', async () => {
    await renderPage();
    const answers = held('post');
    const user = userEvent.setup();

    const first = await typeAMeal(user, 'Soup');
    await user.click(first.getByRole('button', { name: texts.submit }));
    await user.click(first.getByRole('button', { name: messages.common.close }));
    const second = await typeAMeal(user, 'Cake');
    await act(async () =>
      answers[0]!.refuse(new ApiClientError(409, 'DIARY_DAY_FULL', 'the text of the API')),
    );

    expect(second.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(plain(messages.errors.DIARY_DAY_FULL));
  });
});

describe('"Ustawienia dnia" of a day no plan holds', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const texts = messages.diary.daySetting;
  /** A day no plan holds, a training day of the profile's week. */
  const ofTheWeek = (over: Partial<DiaryDay> = {}): DiaryDay =>
    aDay({
      plan: null,
      target: { ...aDay().target, from: 'profile' },
      weekKind: 'training',
      ...over,
    });
  const open = async () => {
    await userEvent.click(screen.getByRole('button', { name: texts.open }));
    return within(await screen.findByRole('dialog', { name: texts.title }));
  };

  it('says what shapes the day, and is offered on it', async () => {
    await renderPage(ofTheWeek());

    expect(screen.getByText(messages.mealPlans.daySettings.lineTraining)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: texts.open })).toBeInTheDocument();
  });

  it('is not offered on a day a plan holds, which is set in its plan', async () => {
    await renderPage(aDay());

    expect(screen.queryByRole('button', { name: texts.open })).toBeNull();
  });

  it('gives the day a kind of its own, saying that the week’s average moves by it', async () => {
    const put = vi
      .spyOn(api, 'put')
      .mockResolvedValue(ofTheWeek({ setting: { dayType: 'rest', calorieTarget: null } }) as never);
    await renderPage(ofTheWeek());
    const window = await open();
    const kind = window.getByLabelText(texts.kind);

    expect(kind).toHaveValue('week');
    expect(window.getByRole('option', { name: 'As in your week (Training)' })).toBeInTheDocument();
    expect(window.getByText(texts.note)).toBeInTheDocument();
    await userEvent.selectOptions(kind, 'rest');
    await userEvent.click(window.getByRole('button', { name: messages.common.save }));

    expect(put).toHaveBeenCalledWith('/diary/day-setting', {
      profileId: PROFILE,
      date: TODAY,
      dayType: 'rest',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('gives the day a target of its own only as a whole number this body may type', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue(ofTheWeek() as never);
    await renderPage(ofTheWeek(), {}, true, {}, { leastTypedTarget: 1500 });
    const window = await open();

    await userEvent.selectOptions(window.getByLabelText(texts.kind), 'own');
    const target = window.getByLabelText(texts.ownTarget);
    await userEvent.type(target, '1200');
    expect(window.getByRole('alert')).toHaveTextContent('Type a whole number from 1500 to 6000.');
    expect(window.getByRole('button', { name: messages.common.save })).toBeDisabled();

    await userEvent.clear(target);
    await userEvent.type(target, '2500');
    await userEvent.click(window.getByRole('button', { name: messages.common.save }));

    expect(put).toHaveBeenCalledWith('/diary/day-setting', {
      profileId: PROFILE,
      date: TODAY,
      calorieTarget: 2500,
    });
  });

  it('shows a target of its own the day keeps, and sends the day back to its week', async () => {
    const remove = vi.spyOn(api, 'delete').mockResolvedValue(ofTheWeek() as never);
    await renderPage(ofTheWeek({ setting: { dayType: null, calorieTarget: 2500 } }));

    expect(screen.getByText(texts.ownLine)).toBeInTheDocument();
    const window = await open();
    expect(window.getByLabelText(texts.kind)).toHaveValue('own');
    expect(window.getByLabelText(texts.ownTarget)).toHaveValue(2500);
    await userEvent.selectOptions(window.getByLabelText(texts.kind), 'week');
    await userEvent.click(window.getByRole('button', { name: messages.common.save }));

    expect(remove).toHaveBeenCalledWith(`/diary/day-setting?profileId=${PROFILE}&date=${TODAY}`);
  });
});

describe('the diary of a profile with grams that stand', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const grams = { protein: 200, fat: 70, carbs: 200 };

  it('says where the weight now takes their protein outside what can be set, as the profile does', async () => {
    await renderPage(
      aDay(),
      {},
      true,
      { macroGrams: grams },
      {
        grams: { calories: 2030, difference: 0, proteinPerKg: 3.23, proteinOutside: 'over' },
      },
    );

    expect(
      await screen.findByText(
        plain(
          'Protein of the grams that stand is 3.23 g a kilogram of the weight now: more than 3 g a kilogram, which is outside what can be set. The grams stay as they were typed.',
        ),
      ),
    ).toBeInTheDocument();
  });

  it('says nothing of their protein while it is inside, and asks nothing for a profile without them', async () => {
    await renderPage(
      aDay(),
      {},
      true,
      { macroGrams: grams },
      {
        grams: { calories: 2030, difference: 0, proteinPerKg: 2.5, proteinOutside: null },
      },
    );
    expect(screen.queryByText(/outside what can be set/)).toBeNull();
    cleanup();
    vi.restoreAllMocks();

    await renderPage();
    expect(vi.mocked(api.get).mock.calls.some(([path]) => String(path).endsWith('/calories'))).toBe(
      false,
    );
  });
});

describe('the diary read again', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    address.search = '';
  });

  it('keeps the day it showed when a read fails again, says why above it, and reads again when asked', async () => {
    const client = await renderPage();

    const answerAgain = await failReadsAgain(client);

    const note = await screen.findByText(messages.common.shownFromBefore, { exact: false });
    expect(note.closest('[role="alert"]')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.getByText(wholeLine(/750 of 2000 kcal/))).toBeInTheDocument();
    answerAgain();
    await userEvent.click(
      within(note.closest('[role="alert"]')! as HTMLElement).getByRole('button', {
        name: messages.common.retry,
      }),
    );
    await vi.waitFor(() =>
      expect(screen.queryByText(messages.common.shownFromBefore, { exact: false })).toBeNull(),
    );
    expect(screen.getByText(wholeLine(/750 of 2000 kcal/))).toBeInTheDocument();
  });
});

describe('an entry of the diary taken out', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    address.search = '';
  });

  it('is gone at once, said with a way to take it back, and sent once the moments for that are over', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await renderPage();
    const sent = vi.spyOn(api, 'request').mockResolvedValue(undefined as never);

    await userEvent.click(screen.getByRole('button', { name: 'Remove Soup from the canteen' }));

    expect(screen.queryByText('Soup from the canteen')).toBeNull();
    expect(screen.getByText(`Removed: ${'Soup from the canteen'}.`)).toBeInTheDocument();
    expect(sent).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(UNDO_FOR_MS));
    expect(sent).toHaveBeenCalledWith('/diary/entries/55555555-5555-4555-8555-555555555551', {
      method: 'DELETE',
      keepalive: true,
    });
  });

  it('stays when it is taken back, and nothing is sent', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await renderPage();
    const sent = vi.spyOn(api, 'request').mockResolvedValue(undefined as never);

    await userEvent.click(screen.getByRole('button', { name: 'Remove Soup from the canteen' }));
    await userEvent.click(screen.getByRole('button', { name: messages.common.undo }));

    expect(screen.getByText('Soup from the canteen')).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(UNDO_FOR_MS * 2));
    expect(sent).not.toHaveBeenCalled();
  });

  it('stays out of sight while the server answers, and shows again with why where it refuses', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await renderPage();
    let refuse!: () => void;
    vi.spyOn(api, 'request').mockImplementation(
      () => new Promise((_, no) => (refuse = () => no(new ApiClientError(500, 'ERROR', 'down')))),
    );

    await userEvent.click(screen.getByRole('button', { name: 'Remove Soup from the canteen' }));
    await act(() => vi.advanceTimersByTimeAsync(UNDO_FOR_MS));

    expect(screen.queryByText('Soup from the canteen')).toBeNull();
    await act(async () => refuse());
    expect(await screen.findByText('Soup from the canteen')).toBeInTheDocument();
  });
});

describe('what eating takes off the pantry, from the diary', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const ENTRY = '55555555-5555-4555-8555-555555555559';
  const oats = {
    ingredientId: '66666666-6666-4666-8666-666666666661',
    name: 'Rolled oats',
    eaten: { quantity: 90, unit: 'g' },
    held: { quantity: 500, unit: 'g' },
    taken: { quantity: 90, unit: 'g' },
  };
  /** The API answering what eating the meal or the entry at `path` does to the pantry with `pantry`. */
  const pantryAt = (path: string, pantry: object) => {
    const read = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation((asked: string) =>
      asked === `${path}/pantry` ? Promise.resolve(pantry as never) : read(asked),
    );
  };

  it('offers, once a recipe is written, to take what it ate off the pantry, and takes it only when told to', async () => {
    await renderPage();
    pantryAt(`/diary/entries/${ENTRY}`, { offer: [oats], taken: [] });
    const posted = vi.spyOn(api, 'post').mockImplementation((path: string) =>
      Promise.resolve(
        (path === '/diary/entries'
          ? {
              ...anEntry({ id: ENTRY, kind: 'recipe', recipeId: RECIPE, name: 'Oat porridge' }),
              planChange: null,
            }
          : { offer: [], taken: [] }) as never,
      ),
    );
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name: messages.diary.addTitle }));
    const window = within(screen.getByRole('dialog', { name: messages.diary.addTitle }));
    await user.type(
      window.getByRole('searchbox', {
        name: `${messages.diary.searchRecipe} ${messages.diary.searchHint}`,
      }),
      'oat',
    );
    await user.click(await window.findByRole('button', { name: /Oat porridge/ }));
    await user.click(window.getByRole('button', { name: messages.diary.submit }));

    const asked = within(
      await screen.findByRole('dialog', { name: messages.eatenPantry.takeTitle }),
    );
    expect(
      asked.getByText(wholeText(spaced('eaten 90 g · in the pantry 500 g · you take 90 g'))),
    ).toBeInTheDocument();
    expect(posted).not.toHaveBeenCalledWith(`/diary/entries/${ENTRY}/pantry-take`);
    await user.click(asked.getByRole('button', { name: messages.eatenPantry.take }));

    expect(posted).toHaveBeenCalledWith(`/diary/entries/${ENTRY}/pantry-take`);
  });

  it('offers, once a meal of the plan is marked eaten, to take what it ate off the pantry', async () => {
    await renderPage();
    pantryAt(`/meal-plans/${PLAN}/meals/${SOUP}`, { offer: [oats], taken: [] });
    const patched = vi
      .spyOn(api, 'patch')
      .mockResolvedValue({ plan: {}, rebalance: null } as never);

    const dinner = within(screen.getByRole('region', { name: 'Dinner' }));
    await userEvent.click(dinner.getByRole('checkbox', { name: messages.diary.eatenToggle }));

    expect(patched).toHaveBeenCalledWith(`/meal-plans/${PLAN}/meals/${SOUP}/eaten`, {
      eaten: true,
    });
    expect(
      await screen.findByRole('dialog', { name: messages.eatenPantry.takeTitle }),
    ).toBeInTheDocument();
  });

  it('offers, before an entry that took food goes, to give it back first, and removes it once given back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await renderPage(aDay({ entries: [anEntry({ takenFromPantry: true })] }));
    pantryAt(`/diary/entries/${anEntry().id}`, { offer: [], taken: [oats] });
    const posted = vi.spyOn(api, 'post').mockResolvedValue({ offer: [oats], taken: [] } as never);
    const sent = vi.spyOn(api, 'request').mockResolvedValue(undefined as never);

    await userEvent.click(screen.getByRole('button', { name: 'Remove Soup from the canteen' }));

    const asked = within(
      await screen.findByRole('dialog', { name: messages.eatenPantry.removeTitle }),
    );
    expect(asked.getByText(spaced('Rolled oats: 90 g'))).toBeInTheDocument();
    // Nothing goes before it is answered.
    expect(screen.getByText('Soup from the canteen')).toBeInTheDocument();
    await userEvent.click(
      asked.getByRole('button', { name: messages.eatenPantry.giveBackAndRemove }),
    );

    expect(posted).toHaveBeenCalledWith(`/diary/entries/${anEntry().id}/pantry-return`);
    await vi.waitFor(() => expect(screen.queryByText('Soup from the canteen')).toBeNull());
    await act(() => vi.advanceTimersByTimeAsync(UNDO_FOR_MS));
    expect(sent).toHaveBeenCalledWith(`/diary/entries/${anEntry().id}`, {
      method: 'DELETE',
      keepalive: true,
    });
  });

  it('removes an entry that took nothing off the pantry without asking', async () => {
    await renderPage();
    const get = vi.mocked(api.get);

    await userEvent.click(screen.getByRole('button', { name: 'Remove Soup from the canteen' }));

    expect(screen.queryByText('Soup from the canteen')).toBeNull();
    expect(get).not.toHaveBeenCalledWith(`/diary/entries/${anEntry().id}/pantry`);
  });
});
