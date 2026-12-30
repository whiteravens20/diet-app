// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DayHistory,
  MealPlan,
  MealSwapPreview,
  RebalanceResult,
  SwapPreview,
} from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { aDay, aMeal, aPlan, aProfile } from '@/testing/plan';
import { aPublicConfig } from '@/testing/public-config';
import { plain, wholeText } from '@/testing/spaces';
import messages from '../../../../messages/en.json';
import MealPlansPage from './page';

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));

const text = messages.mealPlans;
const PLAN = aPlan();
const DAY = PLAN.days[0]!;
const MEAL = DAY.meals[0]!;
const silence = () => new ApiClientError(0, 'NETWORK', 'Nothing answered.');

/** What a change answers: the plan as it left it, with an undo of the whole change where it names one. */
const changed = (over: Partial<RebalanceResult> = {}): RebalanceResult => ({
  plan: { ...PLAN, revision: 1 },
  effects: null,
  rebalance: null,
  undo: null,
  ...over,
});
const UNDO = { dayId: DAY.id, eventId: '99999999-9999-4999-8999-999999999999' };

/** The answers of the API to what is read, by the start of the address; the longest that fits is taken. */
let answers: Record<string, unknown>;
const get = vi.spyOn(api, 'get');
const post = vi.spyOn(api, 'post');
const remove = vi.spyOn(api, 'delete');
const put = vi.spyOn(api, 'put');

/** The page with that plan listed, opened; or as `plans` say, none of them opened. */
const shown = async (plans: MealPlan[] = [PLAN], open = true) => {
  answers['/meal-plans?'] = {
    items: plans,
    page: 1,
    pageSize: 20,
    total: plans.length,
    totalPages: 1,
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['config'], aPublicConfig());
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>
        <MealPlansPage />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  if (open) {
    await userEvent.click(await screen.findByText(wholeText('1-day plan · Vegan')));
    await userEvent.click(await ofTheMeal(text.changeMeal));
  }
};

/** A control of the meal, named by what it does and then by the meal. */
const ofTheMeal = (action: string) =>
  screen.findByRole('button', { name: new RegExp(`^${action.replace(/[.+]/g, '\\$&')}: `) });
const press = async (name: string) => userEvent.click(await screen.findByRole('button', { name }));

/** How many times the plan was read. */
const readings = () => get.mock.calls.filter(([path]) => path === `/meal-plans/${PLAN.id}`).length;

/** What was asked for the list of plans last, as it stands in the address. */
const askedOfTheList = () =>
  new URLSearchParams(
    get.mock.calls
      .map(([path]) => String(path))
      .findLast((path) => path.startsWith('/meal-plans?'))!
      .split('?')[1],
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-05T12:00:00') });
  // The page keeps in view what was changed: the test's document has no layout to scroll.
  Element.prototype.scrollIntoView = vi.fn();
  answers = {
    '/': [],
    '/profiles': [aProfile()],
    '/users/me': { aiMode: 'none' },
    '/meal-plans/': PLAN,
    // What the catalogue itself would put in the place of an ingredient: nothing.
    [`/meal-plans/${PLAN.id}/meals/`]: [],
    '/meal-plans/calendar?': { days: [] },
  };
  get.mockImplementation((path: string) => {
    const known = Object.keys(answers)
      .filter((start) => path.startsWith(start))
      .sort((a, b) => b.length - a.length)[0]!;
    const answer = path.endsWith('/calories') ? { dailyTarget: 2209 } : answers[known];
    return (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)) as never;
  });
  for (const change of [post, remove, put])
    change.mockReset().mockRejectedValue(new Error('no change was expected'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the plan page, before there is anything to plan for', () => {
  it('sends somebody without a profile to make one, a plan being made to its target', async () => {
    answers['/profiles'] = [];
    await shown([], false);

    expect(await screen.findByText(text.noProfile)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: text.noProfileCta })).toHaveAttribute(
      'href',
      '/profile',
    );
  });

  it('says why the profiles could not be read, and reads them again when asked', async () => {
    answers['/profiles'] = silence();
    await shown([], false);
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);

    answers['/profiles'] = [aProfile()];
    await press(messages.common.retry);

    expect(await screen.findByText(text.noPlansTitle)).toBeInTheDocument();
  });
});

describe('the list on the plan page', () => {
  it('is narrowed by the state and the days of a plan, and whole again once that is cleared', async () => {
    await shown([PLAN], false);
    await screen.findByText(wholeText('1-day plan · Vegan'));
    expect(screen.queryByRole('button', { name: messages.common.clear })).toBeNull();

    await press(text.statusUpcoming);
    fireEvent.change(screen.getByLabelText(text.from), { target: { value: '2026-02-01' } });
    fireEvent.change(screen.getByLabelText(text.to), { target: { value: '2026-02-28' } });

    await waitFor(() => expect(askedOfTheList().get('to')).toBe('2026-02-28'));
    expect(askedOfTheList().get('from')).toBe('2026-02-01');
    expect(askedOfTheList().get('status')).toBe('upcoming');

    await press(messages.common.clear);
    expect(screen.getByLabelText(text.from)).toHaveValue('');
    expect(screen.getByLabelText(text.to)).toHaveValue('');
    expect(screen.queryByRole('button', { name: messages.common.clear })).toBeNull();
  });

  it.each<[string, () => Promise<unknown> | boolean]>([
    ['the state of a plan', () => press(text.statusUpcoming)],
    [
      'its first day',
      () => fireEvent.change(screen.getByLabelText(text.from), { target: { value: '2026-01-02' } }),
    ],
    [
      'its last day',
      () => fireEvent.change(screen.getByLabelText(text.to), { target: { value: '2026-03-02' } }),
    ],
    ['nothing any more', () => press(messages.common.clear)],
  ])('starts at its first page once it is narrowed by %s', async (_what, narrow) => {
    await shown([PLAN], false);
    answers['/meal-plans?'] = { items: [PLAN], page: 1, pageSize: 20, total: 60, totalPages: 3 };
    await press(text.statusPast);
    await press(text.pageOlder);
    await waitFor(() => expect(askedOfTheList().get('page')).toBe('2'));

    await narrow();

    await waitFor(() => expect(askedOfTheList().get('page')).toBe('1'));
  });

  it('says why it could not be read, and is read again when asked', async () => {
    await shown([PLAN], false);
    await screen.findByText(wholeText('1-day plan · Vegan'));
    const kept = answers['/meal-plans?'];
    answers['/meal-plans?'] = silence();
    await press(text.statusPast);
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);

    answers['/meal-plans?'] = kept;
    await press(messages.common.retry);

    expect(await screen.findByText(wholeText('1-day plan · Vegan'))).toBeInTheDocument();
  });
});

describe('another recipe in the place of a meal, on the plan page', () => {
  const recipe = (id: string, title: string, mealTypes: string[], dietTags: string[]) => ({
    sentiment: 'favorite',
    recipe: { id, title, mealTypes, dietTags },
  });
  const scramble = recipe('r-scramble', 'Tofu scramble', ['breakfast'], ['vegan']);
  const steak = recipe('r-steak', 'Steak with fries', ['dinner'], ['high_protein']);

  const offered = (id: string, title: string): MealSwapPreview => ({
    recipe: { ...MEAL.recipe!, id, title },
    servings: 1,
    before: MEAL.nutrition,
    after: { calories: 240, protein: 14, fat: 9, carbs: 26 },
    dayBefore: DAY.dayNutrition,
    dayAfter: { calories: 240, protein: 14, fat: 9, carbs: 26 },
    dayCountedCarbs: null,
    calorieTarget: 2000,
    targetMacros: DAY.targetMacros,
    cooking: null,
    outsideLimits: [],
    revision: 0,
  });

  it('is one that uses what the profile likes to eat, where that is asked for', async () => {
    post.mockResolvedValue(offered('r-scramble', 'Tofu scramble'));
    await shown();

    await userEvent.click(await ofTheMeal(text.swapFavIngr));

    expect(await screen.findByRole('group', { name: text.offerTitle })).toHaveTextContent(
      'Tofu scramble',
    );
    expect(post).toHaveBeenCalledExactlyOnceWith('/meal-plans/swap-meal/preview', {
      planId: PLAN.id,
      plannedMealId: MEAL.id,
      strategy: 'favorite_ingredients',
      respectInventory: true,
      allowOffDiet: false,
      skip: [],
    });
  });

  it('leans on the pantry only while that is ticked', async () => {
    post.mockResolvedValue(offered('r-scramble', 'Tofu scramble'));
    await shown();

    await userEvent.click(screen.getByRole('checkbox', { name: text.swapWithPantry }));
    await userEvent.click(await ofTheMeal(text.swap));

    await waitFor(() =>
      expect(post).toHaveBeenCalledExactlyOnceWith(
        '/meal-plans/swap-meal/preview',
        expect.objectContaining({ strategy: 'random', respectInventory: false }),
      ),
    );
  });

  it('is one of the favourites of that meal and diet, and is taken as that one', async () => {
    const avoided = {
      ...recipe('r-okra', 'Okra stew', ['breakfast'], ['vegan']),
      sentiment: 'avoid',
    };
    answers['/favorites?'] = [scramble, steak, avoided];
    post.mockResolvedValue(offered('r-scramble', 'Tofu scramble'));
    await shown();

    await userEvent.click(await ofTheMeal(text.swapToFav));
    expect(screen.queryByRole('button', { name: /^Steak with fries/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Okra stew/ })).toBeNull();
    await press('Tofu scramble');

    await screen.findByRole('group', { name: text.offerTitle });
    expect(post).toHaveBeenCalledExactlyOnceWith(
      '/meal-plans/swap-meal/preview',
      expect.objectContaining({
        strategy: 'favorite',
        favoriteRecipeId: 'r-scramble',
        allowOffDiet: false,
      }),
    );
    // The list of them is folded once one is chosen.
    expect(screen.queryByRole('checkbox', { name: text.showAllFavorites })).toBeNull();
  });

  it('is any favourite once all are asked for, each marked with its meal and that it is off the diet', async () => {
    answers['/favorites?'] = [scramble, steak];
    post.mockResolvedValueOnce(offered('r-steak', 'Steak with fries')).mockResolvedValue(changed());
    await shown();

    await userEvent.click(await ofTheMeal(text.swapToFav));
    await userEvent.click(screen.getByRole('checkbox', { name: text.showAllFavorites }));
    const dish = screen.getByRole('button', { name: /^Steak with fries/ });
    expect(within(dish).getByText('Dinner')).toBeInTheDocument();
    expect(within(dish).getByText(text.offDietTag)).toBeInTheDocument();
    await userEvent.click(dish);
    await screen.findByRole('group', { name: text.offerTitle });
    await press(text.offerTake);

    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls[0]![1]).toMatchObject({
      favoriteRecipeId: 'r-steak',
      allowOffDiet: true,
    });
    expect(post).toHaveBeenLastCalledWith(
      '/meal-plans/swap-meal',
      expect.objectContaining({ recipeId: 'r-steak', strategy: 'favorite', allowOffDiet: true }),
    );
  });

  it('is said to be missing where no favourite is of that meal, and where there is none at all', async () => {
    answers['/favorites?'] = [];
    await shown();

    await userEvent.click(await ofTheMeal(text.swapToFav));

    expect(
      screen.getByText(text.noFavoritesForSlot.replace('{mealType}', 'Breakfast')),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: text.showAllFavorites }));
    expect(screen.getByText(text.noFavorites)).toBeInTheDocument();
  });
});

describe('an ingredient of a meal swapped, on the plan page', () => {
  const oats = MEAL.ingredients[0]!;
  const barley = { ...oats, ingredientId: 'i-barley', name: 'Barley flakes' };
  const preview: SwapPreview = {
    before: MEAL.nutrition,
    after: MEAL.nutrition,
    calorieDelta: 0,
    macroDelta: { protein: 0, fat: 0, carbs: 0 },
    from: oats,
    to: barley,
    sizing: 'energy',
    merged: false,
    violations: [],
    moved: [],
    outsideLimits: [],
    cooking: null,
    valid: true,
  };
  const VARIANT = 'r-variant';
  /** The plan with the recipe the swap made in the place of the meal's. */
  const after = {
    ...PLAN,
    revision: 1,
    days: [aDay({ meals: [aMeal({ recipe: { ...MEAL.recipe!, id: VARIANT } })] })],
  };

  /** The oats of the meal swapped for barley, the API answering the swap with `answer`. */
  const swapped = async (answer: object) => {
    answers['/ingredients?'] = [{ id: barley.ingredientId, name: barley.name }];
    post.mockImplementation((path: string) =>
      Promise.resolve((path.endsWith('/preview') ? preview : answer) as never),
    );
    await shown();
    await userEvent.click(await ofTheMeal(text.substituteIngr));
    const swap = within(await screen.findByRole('dialog', { name: messages.swap.title }));
    await userEvent.click(swap.getByRole('button', { name: /^Rolled oats/ }));
    await userEvent.type(swap.getByRole('textbox'), 'barley');
    await userEvent.click(await swap.findByRole('button', { name: 'Barley flakes' }));
    await waitFor(() =>
      expect(swap.getByRole('button', { name: messages.swap.apply })).toBeEnabled(),
    );
    await userEvent.click(swap.getByRole('button', { name: messages.swap.apply }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  };

  it('offers to correct the words of the recipe where no model worded them, and reads the plan again once they are', async () => {
    answers[`/recipes/${VARIANT}`] = {
      ...MEAL.recipe!,
      id: VARIANT,
      steps: ['Cook the Barley flakes.'],
    };
    await swapped({ ...changed({ plan: after }), aiMeta: null });

    await press(text.rewordButton);
    const words = await screen.findByRole('dialog', { name: text.rewordTitle });
    put.mockResolvedValue({ ...MEAL.recipe!, id: VARIANT });
    const before = readings();
    await userEvent.click(await within(words).findByRole('button', { name: messages.common.save }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The card of what the swap came to went as the window of the words opened.
    expect(screen.queryByRole('button', { name: text.rewordButton })).toBeNull();
    expect(put).toHaveBeenCalledExactlyOnceWith(`/recipes/${VARIANT}/text`, {
      title: 'Oat porridge',
      description: 'Porridge for one.',
      steps: ['Cook the Barley flakes.'],
    });
    await waitFor(() => expect(readings()).toBeGreaterThan(before));
  });

  it('puts the window of the words away with nothing written', async () => {
    answers[`/recipes/${VARIANT}`] = { ...MEAL.recipe!, id: VARIANT };
    await swapped({ ...changed({ plan: after }), aiMeta: null });
    await press(text.rewordButton);
    const words = await screen.findByRole('dialog', { name: text.rewordTitle });

    await userEvent.click(within(words).getAllByRole('button', { name: /^(Close|Cancel)$/ })[0]!);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(put).not.toHaveBeenCalled();
  });

  it('says that the plain words stand where the model asked for others gave none', async () => {
    await swapped({
      ...changed({ plan: after }),
      aiMeta: {
        provider: null,
        model: null,
        failoverChain: [],
        usedDeterministicFallback: true,
        fallbackReason: 'provider_busy',
        reason: null,
      },
    });

    expect(await screen.findByRole('status')).toHaveTextContent(messages.aiFallback.provider_busy);
    expect(screen.getByRole('button', { name: text.rewordButton })).toBeInTheDocument();

    // It is read, and put away.
    await userEvent.click(
      within(screen.getByRole('status').parentElement!).getByRole('button', {
        name: messages.common.close,
      }),
    );
    expect(screen.queryByText(messages.aiFallback.provider_busy)).toBeNull();
  });
});

describe('a meal of one’s own added to a day, on the plan page', () => {
  const added = async () => {
    await press(text.addCustomMeal);
    const own = within(await screen.findByRole('dialog', { name: text.customModalTitle }));
    await userEvent.type(own.getByRole('textbox', { name: text.customName }), 'Soup at work');
    await userEvent.type(own.getByRole('spinbutton', { name: text.customCalories }), '420');
    await userEvent.click(own.getByRole('button', { name: text.customSubmit }));
  };

  it('goes to that day of that plan, and can be taken back whole', async () => {
    post.mockResolvedValue(changed({ undo: UNDO }));
    await shown();
    await added();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(post).toHaveBeenCalledExactlyOnceWith(
      `/meal-plans/${PLAN.id}/days/${DAY.date}/custom-meal`,
      expect.objectContaining({ name: 'Soup at work', mealType: 'lunch', servings: 1 }),
    );
    const undo = await screen.findByRole('button', { name: text.undoChange });
    const before = readings();
    await userEvent.click(undo);

    await waitFor(() =>
      expect(post).toHaveBeenLastCalledWith(`/meal-plans/${PLAN.id}/days/${DAY.id}/undo`, {
        eventId: UNDO.eventId,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: text.undoChange })).toBeNull());
    await waitFor(() => expect(readings()).toBeGreaterThan(before));
  });

  it('says why it could not be added, until it is', async () => {
    post.mockRejectedValueOnce(silence()).mockResolvedValue(changed({ undo: UNDO }));
    await shown();
    await added();
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);

    await added();

    expect(await screen.findByRole('button', { name: text.undoChange })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('a meal taken off its day, on the plan page', () => {
  it('goes once that is confirmed, and is brought back by the undo of the whole change', async () => {
    remove.mockResolvedValue(changed({ undo: UNDO }));
    await shown();
    await userEvent.click(await ofTheMeal(text.remove));
    expect(screen.getByText(text.removeNote)).toBeInTheDocument();
    await press(messages.common.cancel);
    expect(screen.queryByText(text.removeNote)).toBeNull();
    expect(remove).not.toHaveBeenCalled();

    await userEvent.click(await ofTheMeal(text.remove));
    await press(text.removeConfirm);

    await waitFor(() =>
      expect(remove).toHaveBeenCalledExactlyOnceWith(`/meal-plans/${PLAN.id}/meals/${MEAL.id}`),
    );
    expect(await screen.findByRole('button', { name: text.undoChange })).toBeEnabled();
  });

  it('says why the change could not be taken back, and offers it no more: the plan is read again', async () => {
    remove.mockResolvedValue(changed({ undo: UNDO }));
    post.mockRejectedValue(new ApiClientError(409, 'PLAN_CHANGED', 'the text of the API'));
    await shown();
    await userEvent.click(await ofTheMeal(text.remove));
    await press(text.removeConfirm);

    await press(text.undoChange);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.PLAN_CHANGED);
    expect(screen.queryByRole('button', { name: text.undoChange })).toBeNull();
  });
});

describe('a swap taken back, on the plan page', () => {
  it('says why it could not be, and offers it no more', async () => {
    post
      .mockResolvedValueOnce({
        recipe: { ...MEAL.recipe!, id: 'r-scramble', title: 'Tofu scramble' },
        servings: 1,
        before: MEAL.nutrition,
        after: MEAL.nutrition,
        dayBefore: DAY.dayNutrition,
        dayAfter: DAY.dayNutrition,
        dayCountedCarbs: null,
        calorieTarget: 2000,
        targetMacros: DAY.targetMacros,
        cooking: null,
        outsideLimits: [],
        revision: 0,
      } satisfies MealSwapPreview)
      .mockResolvedValueOnce(changed())
      .mockRejectedValue(silence());
    await shown();
    await userEvent.click(await ofTheMeal(text.swap));
    await press(text.offerTake);

    await press(text.undoSwap);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.queryByRole('button', { name: text.undoSwap })).toBeNull();
  });
});

describe('the history of a day, on the plan page', () => {
  const history: DayHistory = {
    dayId: DAY.id,
    date: DAY.date,
    revision: 3,
    events: [],
    undo: null,
  } as unknown as DayHistory;

  it('opens from the figures of the day, of that day of that plan, and closes', async () => {
    answers[`/meal-plans/${PLAN.id}/days/`] = history;
    await shown();

    await press(text.toastHistory);
    const dialog = await screen.findByRole('dialog');

    expect(get).toHaveBeenCalledWith(`/meal-plans/${PLAN.id}/days/${DAY.id}/history`);
    expect(plain(dialog.textContent)).toContain('Mon, Jan 5');
    await userEvent.click(
      within(dialog).getAllByRole('button', { name: messages.common.close })[0]!,
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('opens from what a change came to, of the day it changed', async () => {
    answers[`/meal-plans/${PLAN.id}/days/`] = history;
    remove.mockResolvedValue(
      changed({
        undo: UNDO,
        rebalance: {
          scope: 'day',
          feasibility: 'in-window',
          changes: [{ mealId: MEAL.id, before: 1, after: 1.5 }],
          unabsorbedKcal: 0,
          macrosBefore: MEAL.nutrition,
          macrosAfter: MEAL.nutrition,
        } as unknown as RebalanceResult['rebalance'],
      }),
    );
    await shown();
    await userEvent.click(await ofTheMeal(text.remove));
    await press(text.removeConfirm);
    await screen.findByRole('button', { name: text.undoChange });

    // The second of two so named: the first stands under the figures of the day.
    await userEvent.click(screen.getAllByRole('button', { name: text.toastHistory }).at(-1)!);

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith(`/meal-plans/${PLAN.id}/days/${DAY.id}/history`);
  });
});

describe('the first day of a new plan, on the plan page', () => {
  it('is the one written in the form', async () => {
    post.mockResolvedValue(PLAN);
    await shown([], false);
    fireEvent.change(await screen.findByLabelText(text.startDate), {
      target: { value: '2026-03-02' },
    });

    await press(text.generateButton);

    await waitFor(() =>
      expect(post).toHaveBeenCalledExactlyOnceWith(
        '/meal-plans/generate',
        expect.objectContaining({ startDate: '2026-03-02', profileId: aProfile().id }),
      ),
    );
  });
});
