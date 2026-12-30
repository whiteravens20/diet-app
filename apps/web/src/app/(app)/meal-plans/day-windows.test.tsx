// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DayHistory,
  DaySettingsPreview,
  FavoriteSet,
  MacrosOffWhy as Why,
  PlanWeek,
} from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { aDay, aPlan, aProfile } from '@/testing/plan';
import { spaced, wholeText } from '@/testing/spaces';
import messages from '../../../../messages/en.json';
import { AdvancedOptions, buildAdvancedRequest, type AdvancedValue } from './advanced-options';
import { DayHistoryDialog } from './day-history-dialog';
import { DaySettingsDialog } from './day-settings-dialog';
import { MacrosOffWhy } from './macros-off-why';

const PLAN = aPlan();
const DAY = aDay();
const planChanged = () => new ApiClientError(409, 'PLAN_CHANGED', 'the text of the API');
const silence = () => new ApiClientError(0, 'NETWORK', 'Nothing answered.');

const get = vi.spyOn(api, 'get');
const post = vi.spyOn(api, 'post');
const put = vi.spyOn(api, 'put');

const shown = (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        {node}
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue({ leastTypedTarget: 1200 });
});

describe('the settings of a day of a plan that changed meanwhile', () => {
  const text = messages.mealPlans.daySettings;
  const PREVIEW: DaySettingsPreview = {
    revision: 7,
    date: DAY.date,
    calorieTarget: { now: 2000, then: 2300 },
    targetMacros: { now: DAY.targetMacros, then: DAY.targetMacros },
    belowSafetyFloor: false,
    meals: [],
    added: [],
    dayCalories: 2310,
    fits: true,
    short: null,
    listOutOfDate: false,
    cooking: null,
    unchanged: false,
    week: null,
  };
  /** A week off its target, which can be evened out with nothing of the day changed. */
  const WEEK: PlanWeek = {
    from: '2026-01-05',
    to: '2026-01-11',
    target: 2000,
    average: 2043,
    uneven: true,
    listOutOfDate: false,
  };
  const saved = vi.fn();
  const closed = vi.fn();
  const settings = (week?: PlanWeek) =>
    shown(
      <DaySettingsDialog
        planId={PLAN.id}
        profileId={aProfile().id}
        day={DAY}
        week={week}
        mealName={(type) => type}
        limitNames={(kinds) => kinds.join(', ')}
        onClose={closed}
        onSaved={saved}
      />,
    );
  const asked = () => post.mock.calls.filter(([path]) => String(path).endsWith('/preview'));

  it('are not saved over it: the window says so, has the page read the plan, and works the change out anew', async () => {
    post.mockResolvedValue(PREVIEW);
    put.mockRejectedValue(planChanged());
    settings();
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: spaced(text.mealCount, { start: true }) }),
      '4',
    );
    await userEvent.click(
      screen.getByRole('checkbox', { name: spaced(text.useUp, { start: true }) }),
    );
    await waitFor(() => expect(asked().at(-1)![1]).toMatchObject({ mealCount: 4, useUpBy: true }));
    const save = screen.getByRole('button', { name: text.save });
    await waitFor(() => expect(save).toBeEnabled());
    const before = asked().length;

    await userEvent.click(save);

    expect(await screen.findByText(messages.errors.PLAN_CHANGED)).toHaveAttribute('role', 'alert');
    expect(put.mock.calls[0]![1]).toMatchObject({ mealCount: 4, useUpBy: true, revision: 7 });
    // Told with nothing: the plan is to be read, there is no change to show.
    expect(saved).toHaveBeenCalledExactlyOnceWith();
    expect(closed).not.toHaveBeenCalled();
    await waitFor(() => expect(asked().length).toBeGreaterThan(before));
  });

  it('nor is its week evened out over it', async () => {
    post.mockImplementation((path: string) =>
      path.endsWith('/weeks/even')
        ? Promise.reject(planChanged())
        : Promise.resolve({ ...PREVIEW, unchanged: true }),
    );
    settings(WEEK);
    const even = await screen.findByRole('button', { name: text.evenWeek });
    const before = asked().length;

    await userEvent.click(even);

    expect(await screen.findByText(messages.errors.PLAN_CHANGED)).toHaveAttribute('role', 'alert');
    expect(saved).toHaveBeenCalledExactlyOnceWith();
    expect(closed).not.toHaveBeenCalled();
    await waitFor(() => expect(asked().length).toBeGreaterThan(before));
  });

  it.each([
    ['saving them', undefined, text.save],
    ['evening out the week', WEEK, text.evenWeek],
  ])(
    'are for the plan as it was where nothing answered to %s: nothing is read again for it',
    async (_what, week, name) => {
      put.mockRejectedValue(silence());
      post.mockImplementation((path: string) =>
        path.endsWith('/weeks/even')
          ? Promise.reject(silence())
          : Promise.resolve({ ...PREVIEW, unchanged: week !== undefined }),
      );
      settings(week);
      const button = await screen.findByRole('button', { name });
      await waitFor(() => expect(button).toBeEnabled());
      const before = asked().length;

      await userEvent.click(button);

      expect(await screen.findByText(messages.errors.NETWORK)).toHaveAttribute('role', 'alert');
      expect(saved).not.toHaveBeenCalled();
      expect(asked()).toHaveLength(before);
    },
  );
});

describe('the history of a day of a plan', () => {
  const text = messages.dayHistory;
  const HISTORY: DayHistory = {
    planId: PLAN.id,
    dayId: DAY.id,
    date: DAY.date,
    revision: 3,
    kept: null,
    holds: {
      ownMeals: [],
      eatenMeals: [],
      leftovers: [],
      rests: [],
      diaryEntries: 0,
      heldMeals: [],
    },
    events: [
      {
        id: '66666666-6666-4666-8666-666666666666',
        at: '2026-01-05T09:12:00.000Z',
        cause: 'swap',
        own: true,
        from: [],
        meals: [],
        target: null,
        choice: null,
        effects: {
          lists: [
            {
              id: 'l1',
              planId: PLAN.id,
              profileId: PLAN.profileId,
              householdId: null,
              fromDate: '2026-01-05',
              toDate: '2026-01-07',
            },
          ],
          thaw: ['2026-01-06'],
          freeze: ['2026-01-05', '2026-01-07'],
        },
      },
    ],
    undo: null,
  };
  const changed = vi.fn();
  const history = () =>
    shown(
      <DayHistoryDialog
        of={{
          planId: PLAN.id,
          dayId: DAY.id,
          date: DAY.date,
          profileId: PLAN.profileId,
          resizes: true,
          from: 'plan',
        }}
        today={DAY.date}
        onChanged={changed}
        onClose={() => undefined}
      />,
    );

  it('says under a change what it did to the shopping list and the freezer', async () => {
    get.mockResolvedValue(HISTORY);
    history();
    const plans = messages.mealPlans;

    expect(await screen.findByText(wholeText(`${plans.effectThaw} Jan 6`))).toBeInTheDocument();
    expect(
      screen.getByText(wholeText(`${plans.effectFreeze} Jan 5 and Jan 7`)),
    ).toBeInTheDocument();
    // The dash of a span, and the spaces around it, are the browser's own.
    expect(
      screen.getByText(
        wholeText(/^The shopping list of Jan 5\W+7, 2026 no longer matches the plan\.$/),
      ),
    ).toBeInTheDocument();
  });

  it('sizes the day again where that is asked for, and says when it did not work', async () => {
    get.mockResolvedValue(HISTORY);
    post.mockRejectedValueOnce(new ApiClientError(0, 'NETWORK', 'Nothing answered.'));
    post.mockResolvedValue({});
    history();
    const resize = await screen.findByRole('button', { name: messages.mealPlans.resizeDay });

    await userEvent.click(resize);
    expect(await screen.findByRole('alert')).toHaveTextContent(text.actionFailed);
    expect(changed).not.toHaveBeenCalled();

    await waitFor(() => expect(resize).toBeEnabled());
    await userEvent.click(resize);
    await waitFor(() => expect(changed).toHaveBeenCalledExactlyOnceWith(PLAN.id));
    expect(post).toHaveBeenLastCalledWith(`/meal-plans/${PLAN.id}/rebalance`, {
      scope: 'day',
      date: DAY.date,
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('what keeps a day’s macros off', () => {
  const text = messages.mealPlans.macrosOffWhy;

  it.each<[Why['causes'][number], RegExp]>([
    [{ kind: 'fixed', share: 60 }, /60/],
    [{ kind: 'fewerMeals', count: 2 }, /2/],
    [{ kind: 'cookTime', minutes: 20 }, /20/],
    [{ kind: 'byHand', count: 3 }, /3/],
  ])('is said with its figure: %o', (cause, figure) => {
    shown(
      <MacrosOffWhy
        why={{ over: 'fat', under: 'protein', missed: 'both', causes: [cause] }}
        mealName={(slot) => slot}
        carbsLessFibre={false}
      />,
    );

    expect(screen.getByRole('listitem')).toHaveTextContent(figure);
  });

  it('is said of the food that is about to expire', () => {
    shown(
      <MacrosOffWhy
        why={{ over: 'fat', under: 'protein', missed: 'both', causes: [{ kind: 'useUp' }] }}
        mealName={(slot) => slot}
        carbsLessFibre={false}
      />,
    );

    expect(screen.getByRole('listitem')).toHaveTextContent(text.useUp);
  });
});

describe('the further options of a new plan', () => {
  const text = messages.mealPlans.advanced;
  const DATES = ['2026-01-05', '2026-01-06'];
  const SALAD = { id: 'r-salad', title: 'Bean salad', mealTypes: ['lunch'] };
  const SET = { id: 's1', label: 'Weekday', slots: { breakfast: 'r-oats' } } as FavoriteSet;

  /** The options as the form holds them, and the request that comes of what was chosen. */
  const options = () => {
    let held: AdvancedValue = { days: {} };
    function Form() {
      const [value, setValue] = useState<AdvancedValue>({ days: {} });
      held = value;
      return (
        <AdvancedOptions
          dates={DATES}
          defaultMealCount={3}
          favorites={[SALAD]}
          sets={[SET]}
          defaultMaxRepeats={null}
          value={value}
          onChange={setValue}
        />
      );
    }
    shown(<Form />);
    return () => buildAdvancedRequest(held, DATES, [SET], 3);
  };
  /** The control of that name of the first day, or of the second. */
  const ofDay = (name: string, day = 0) => screen.getAllByLabelText(name)[day]!;
  const write = (field: HTMLElement, value: string) =>
    fireEvent.change(field, { target: { value } });

  it('ask for each day what was chosen for it, and nothing of a day left alone', () => {
    const request = options();
    expect(request()).toEqual({});

    write(ofDay(text.mealCount, 1), '4');
    write(ofDay(text.calories, 1), '1800');
    write(ofDay(text.cookTime, 1), '30');
    fireEvent.click(ofDay(text.useUpBy, 1));
    write(ofDay(text.lockSlot, 1), 'lunch');
    write(screen.getByLabelText(text.lockRecipe), SALAD.id);
    write(ofDay(text.favoriteSet, 1), SET.id);

    expect(request().dayOverrides).toEqual([
      {
        date: '2026-01-06',
        mealCount: 4,
        calorieTarget: 1800,
        cookTimeBudgetMinutes: 30,
        useUpBy: true,
        lockedSlots: [
          { mealType: 'breakfast', recipeId: 'r-oats' },
          { mealType: 'lunch', recipeId: 'r-salad' },
        ],
      },
    ]);
  });

  it('are taken back as they are emptied', () => {
    const request = options();
    write(ofDay(text.mealCount), '4');
    write(ofDay(text.calories), '1800');
    write(ofDay(text.cookTime), '30');
    write(ofDay(text.lockSlot), 'lunch');
    write(screen.getByLabelText(text.varietyFloor), '2');
    expect(request().maxRepeatsPerRecipe).toBe(2);

    for (const name of [text.mealCount, text.calories, text.cookTime]) write(ofDay(name), '');
    write(screen.getByLabelText(text.varietyFloor), '');

    expect(request()).toEqual({});
    // Another number of meals has other meals: the one locked before goes with it.
    expect(ofDay(text.lockSlot)).toHaveValue('');
  });

  it('let the limits give way that are ticked, in the order limits do', () => {
    const request = options();
    const limits = screen
      .getAllByRole('checkbox', { hidden: true })
      .filter((box) => box.getAttribute('aria-describedby')?.startsWith('adv-limit-'));
    expect(limits.length).toBeGreaterThan(1);

    // The last first: the request has them in their own order all the same.
    fireEvent.click(limits[1]!);
    fireEvent.click(limits[0]!);
    const both = request().allowRelaxations!;
    expect(both.map((kind) => `adv-limit-${kind}`)).toEqual(
      limits.slice(0, 2).map((box) => box.getAttribute('aria-describedby')),
    );

    fireEvent.click(limits[0]!);
    expect(request().allowRelaxations).toEqual([both[1]]);
    expect(
      within(limits[1]!.closest('label')!).getByText(messages.mealPlans.limit[both[1]!]),
    ).toBeInTheDocument();
  });
});
