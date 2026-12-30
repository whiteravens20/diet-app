// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { existsSync } from 'node:fs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiaryPlanMeal, MealType, PlanOverviewAnswer, Profile } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import messages from '../../messages/en.json';
import pl from '../../messages/pl.json';
import { NextMeal, OtherMeals } from './todays-meals';
import { wholeLine } from '@/testing/spaces';

const profile = { id: '6f1c2b1e-7a52-4a3a-9d0e-0a1b2c3d4e5f', name: 'Me' } as Profile;
const PLAN = '0d7f8a52-1111-4a3a-9d0e-0a1b2c3d4e5f';
const TODAY = '2026-11-19';
const texts = messages.todaysMeals;

const meal = (mealType: MealType, name: string, over: Partial<DiaryPlanMeal> = {}): DiaryPlanMeal =>
  ({
    id: `meal-${mealType}`,
    mealType,
    name,
    recipeId: `recipe-${mealType}`,
    dish: 'soup',
    eaten: false,
    nutrition: { calories: 520, protein: 31, fat: 12, carbs: 60 },
    topping: null,
    fromPot: false,
    ...over,
  }) as DiaryPlanMeal;

const breakfast = meal('breakfast', 'Oats', { eaten: true, dish: 'porridge' });
const lunch = meal('lunch', 'Lentil soup');
const dinner = meal('dinner', 'Baked cod', { dish: 'fish' });

/** The day's meals of a plan as the dashboard has them at noon, the plan's day as `plan` makes it, or none. */
function shown(
  plan: { meals: DiaryPlanMeal[]; skipped?: boolean } | null,
  { locale = 'en', overview = null }: { locale?: 'en' | 'pl'; overview?: object | null } = {},
) {
  const state = { plan };
  vi.spyOn(api, 'get').mockImplementation(((path: string) => {
    if (path.endsWith('/pantry')) return Promise.resolve({ offer: [], taken: [] });
    if (path.startsWith('/meal-plans/overview'))
      return Promise.resolve({ overview } as PlanOverviewAnswer);
    return Promise.resolve({
      profileId: profile.id,
      date: TODAY,
      plan: state.plan && { id: PLAN, skipped: false, ...state.plan },
    });
  }) as typeof api.get);
  render(
    <NextIntlClientProvider locale={locale} messages={locale === 'en' ? messages : pl}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <NextMeal profile={profile} />
        <OtherMeals profile={profile} />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  return state;
}

describe("the day's meals on the dashboard", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(`${TODAY}T12:20:00`), toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('name the meal the plan gives next, what it comes to and the way to its recipe', async () => {
    shown({ meals: [breakfast, lunch, dinner] });

    const next = await screen.findByRole('region', { name: 'Lentil soup' });
    expect(within(next).getByText(wholeLine('Next meal: lunch'))).toBeInTheDocument();
    expect(within(next).getByText(wholeLine('520 kcal · 31 g protein'))).toBeInTheDocument();
    expect(within(next).getByRole('link', { name: texts.recipe })).toHaveAttribute(
      'href',
      `/meal-plans?profile=${profile.id}&plan=${PLAN}&day=${TODAY}&meal=meal-lunch&from=dashboard`,
    );
  });

  it('have the others beside it in the order of the day, each a way to its meal, one eaten said so', async () => {
    shown({ meals: [dinner, breakfast, lunch] });

    const others = await screen.findByRole('list', { name: texts.others });
    const links = within(others).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      expect.stringContaining('Oats'),
      expect.stringContaining('Baked cod'),
    ]);
    expect(links[1]).toHaveAttribute('href', expect.stringContaining('&meal=meal-dinner&'));
    expect(within(links[0]!).getAllByLabelText(messages.diary.eatenToggle)).not.toEqual([]);
    expect(within(links[1]!).queryByLabelText(messages.diary.eatenToggle)).toBeNull();
  });

  it('mark the next meal eaten, and give the one after it, the focus kept where it was', async () => {
    const state = shown({ meals: [breakfast, lunch, dinner] });
    const marked = vi.spyOn(api, 'patch').mockImplementation((() => {
      state.plan = { meals: [breakfast, { ...lunch, eaten: true }, dinner] };
      return Promise.resolve({ rebalance: { changes: [] } });
    }) as typeof api.patch);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Eaten: Lentil soup' }));

    expect(marked).toHaveBeenCalledExactlyOnceWith(`/meal-plans/${PLAN}/meals/meal-lunch/eaten`, {
      eaten: true,
    });
    const following = await screen.findByRole('button', { name: 'Eaten: Baked cod' });
    await waitFor(() => expect(following).toHaveFocus());
    expect(screen.getByText(wholeLine('Next meal: dinner'))).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('give the focus to the words that all are eaten once the last meal is marked', async () => {
    const state = shown({ meals: [{ ...breakfast, eaten: true }, lunch] });
    vi.spyOn(api, 'patch').mockImplementation((() => {
      state.plan = { meals: [breakfast, { ...lunch, eaten: true }] };
      return Promise.resolve({ rebalance: null });
    }) as typeof api.patch);

    await userEvent.click(await screen.findByRole('button', { name: 'Eaten: Lentil soup' }));

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: texts.allEaten })).toHaveFocus(),
    );
  });

  it("ask what to take off the pantry of the day's last meal as of any other", async () => {
    const state = shown({ meals: [lunch] });
    const read = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation(((path: string) =>
      path === `/meal-plans/${PLAN}/meals/meal-lunch/pantry`
        ? Promise.resolve({
            profileName: 'Me',
            offer: [
              {
                ingredientId: '55555555-5555-4555-8555-555555555551',
                name: 'Red lentils',
                eaten: { quantity: 80, unit: 'g' },
                held: { quantity: 400, unit: 'g' },
                taken: { quantity: 80, unit: 'g' },
                borrowed: null,
              },
            ],
            taken: [],
          })
        : read(path)) as typeof api.get);
    vi.spyOn(api, 'patch').mockImplementation((() => {
      state.plan = { meals: [{ ...lunch, eaten: true }] };
      return Promise.resolve({ rebalance: null });
    }) as typeof api.patch);

    await userEvent.click(await screen.findByRole('button', { name: 'Eaten: Lentil soup' }));

    const asked = await screen.findByRole('dialog', { name: messages.eatenPantry.takeTitle });
    expect(within(asked).getByText('Red lentils')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: texts.allEaten })).toBeInTheDocument();
  });

  it("say that the day's other portions were sized again where a mark did that", async () => {
    const state = shown({ meals: [lunch, dinner] });
    vi.spyOn(api, 'patch').mockImplementation((() => {
      state.plan = { meals: [{ ...lunch, eaten: true }, dinner] };
      return Promise.resolve({ rebalance: { changes: [{ mealId: dinner.id }] } });
    }) as typeof api.patch);

    await userEvent.click(await screen.findByRole('button', { name: 'Eaten: Lentil soup' }));

    expect(await screen.findByRole('status')).toHaveTextContent(messages.mealPlans.rebalanceTitle);
  });

  it('say why a meal could not be marked, and keep it', async () => {
    shown({ meals: [lunch] });
    vi.spyOn(api, 'patch').mockRejectedValue(new Error('gone'));

    await userEvent.click(await screen.findByRole('button', { name: 'Eaten: Lentil soup' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.diary.errEaten);
    expect(screen.getByRole('button', { name: 'Eaten: Lentil soup' })).toBeEnabled();
  });

  it('name a meal left from earlier in the day as left, and say when all are eaten', async () => {
    shown({ meals: [breakfast, { ...lunch, eaten: true }, { ...dinner, eaten: true }] });

    expect(await screen.findByRole('heading', { name: texts.allEaten })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: texts.allEaten })).not.toHaveFocus();
    expect(
      within(screen.getByRole('list', { name: texts.others })).getAllByRole('link'),
    ).toHaveLength(3);
  });

  it('read a meal left from earlier in the day in Polish', async () => {
    shown(
      {
        meals: [
          { ...breakfast, eaten: false },
          { ...lunch, eaten: true },
        ],
      },
      { locale: 'pl' },
    );

    expect(await screen.findByText(wholeLine('Zostało na dziś: śniadanie'))).toBeInTheDocument();
  });

  it("offer no recipe for a meal of one's own, which has none, and draw a plate laid for a meal", async () => {
    shown({
      meals: [
        { ...breakfast, eaten: false, recipeId: null, dish: null },
        { ...lunch, recipeId: null, dish: null },
      ],
    });

    await screen.findAllByText('Lentil soup');
    expect(screen.queryByRole('link', { name: texts.recipe })).toBeNull();
    // On the card of the next meal and on the small one of another.
    expect(document.querySelectorAll('[style*="/drawings/dish-own-line.webp"]')).toHaveLength(2);
    expect(existsSync('public/drawings/dish-own-line.webp')).toBe(true);
    expect(existsSync('public/drawings/dish-own-fill.webp')).toBe(true);
  });

  it('invite to a plan on a day without one, and say when the next begins', async () => {
    shown(null);

    expect(await screen.findByRole('heading', { name: texts.noPlan })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: messages.planOverview.noneCta })).toHaveAttribute(
      'href',
      `/meal-plans?profile=${profile.id}&new=1`,
    );
  });

  it('say when the next plan begins on a day before it', async () => {
    shown(null, {
      overview: { plan: { status: 'upcoming', startDate: '2026-11-21', durationDays: 3 } },
    });

    expect(await screen.findByText(/^Next plan: Nov 21/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: messages.planOverview.newPlan })).toBeInTheDocument();
  });

  it('say a day its plan skips is skipped, with no meals of it', async () => {
    shown({ meals: [lunch], skipped: true });

    expect(await screen.findByRole('heading', { name: texts.skipped })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Eaten/ })).toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('leave a day that cannot be read to the card of what was eaten, which says why', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new ApiClientError(500, 'INTERNAL_ERROR', 'no', []));
    const { container } = render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <NextMeal profile={profile} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );

    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
