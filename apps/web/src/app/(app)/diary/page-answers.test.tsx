// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DayHistory, DiaryDay, RebalanceResult } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { aDiaryDay, aDinner, anEntry } from '@/testing/diary-day';
import { aPlan, aProfile } from '@/testing/plan';
import { aPublicConfig } from '@/testing/public-config';
import { wholeText } from '@/testing/spaces';
import messages from '../../../../messages/en.json';
import DiaryPage from './page';

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
// The day's water and the week in sum are asked for by themselves, and are not looked at here.
vi.mock('@/components/water-card', () => ({ WaterCard: () => null }));
vi.mock('@/components/week-summary', () => ({ WeekSummaryCard: () => null }));

const text = messages.diary;
const plans = messages.mealPlans;
const PLAN = aDiaryDay().plan!;
const DINNER = aDinner();
const OTHER = aProfile({ id: '7a7a7a7a-7a7a-4a7a-8a7a-7a7a7a7a7a7a', name: 'Ola' });
const silence = () => new ApiClientError(0, 'NETWORK', 'Nothing answered.');

/** A plan's day that the soup of the canteen put over its target, and whose dinner can be sized. */
const OVER = aDiaryDay({
  plan: { ...PLAN, calorieDelta: 450, offTarget: 'over', resizes: true },
});

/** What a sizing of the day answers: the dinner made smaller, or `changes` left out for one that moves nothing. */
const sized = (
  over: Partial<NonNullable<RebalanceResult['rebalance']>> = {},
  day = aPlan().days[0]!,
): RebalanceResult => ({
  plan: aPlan({ id: PLAN.id, revision: 2, days: [day] }),
  effects: null,
  undo: null,
  rebalance: {
    scope: 'day',
    feasibility: 'in-window',
    changes: [{ mealId: DINNER.id, before: 1, after: 0.75 }],
    unabsorbedKcal: 0,
    macrosBefore: { calories: 2450, protein: 0, fat: 0, carbs: 0 },
    macrosAfter: { calories: 2000, protein: 0, fat: 0, carbs: 0 },
    ...over,
  } as RebalanceResult['rebalance'],
});

let day: DiaryDay | Error;
let profiles: unknown;
const get = vi.spyOn(api, 'get');
const post = vi.spyOn(api, 'post');
const patch = vi.spyOn(api, 'patch');

/** The days the page asked for, each as the profile and the date it was asked for by. */
const asked = () =>
  get.mock.calls
    .map(([path]) => String(path))
    .filter((path) => path.startsWith('/diary/day?'))
    .map((path) => Object.fromEntries(new URLSearchParams(path.split('?')[1])));

const shown = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['config'], aPublicConfig());
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>
        <DiaryPage />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
};
const press = async (name: string) => userEvent.click(await screen.findByRole('button', { name }));
const eaten = async () => {
  const dinner = within(await screen.findByRole('region', { name: 'Dinner' }));
  await userEvent.click(dinner.getByRole('checkbox', { name: text.eatenToggle }));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-05T12:00:00') });
  day = aDiaryDay();
  profiles = [aProfile(), OTHER];
  get.mockReset().mockImplementation((path: string) => {
    const answer = path.startsWith('/diary/day?')
      ? day
      : path === '/profiles'
        ? profiles
        : path.endsWith('/pantry')
          ? { offer: [], taken: [] }
          : path.endsWith('/history')
            ? ({
                dayId: PLAN.dayId,
                date: '2026-01-05',
                revision: 1,
                events: [],
                undo: null,
              } as unknown as DayHistory)
            : [];
    return (answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)) as never;
  });
  for (const change of [post, patch])
    change.mockReset().mockRejectedValue(new Error('no change was expected'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the diary, where it cannot be read', () => {
  it('says why of the profiles, and reads them again when asked', async () => {
    profiles = silence();
    shown();
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);

    profiles = [aProfile()];
    await press(messages.common.retry);

    expect(await screen.findByText('Soup from the canteen')).toBeInTheDocument();
  });

  it('says why of the day, and reads it again when asked', async () => {
    day = silence();
    shown();
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);

    day = aDiaryDay();
    await press(messages.common.retry);

    expect(await screen.findByText('Soup from the canteen')).toBeInTheDocument();
  });

  it('asks for a profile where the account has none', async () => {
    profiles = [];
    shown();

    expect(await screen.findByText(text.createProfileFirst)).toBeInTheDocument();
    expect(asked()).toEqual([]);
  });
});

describe('the day the diary is on', () => {
  it('is another one at a press of the arrows, and today again', async () => {
    shown();
    await press(text.nextDay);
    await waitFor(() => expect(asked().at(-1)!.date).toBe('2026-01-06'));

    await press(text.previousDay);
    await press(text.previousDay);
    await waitFor(() => expect(asked().at(-1)!.date).toBe('2026-01-04'));

    await press(text.today);
    expect(screen.getByLabelText(text.dayLabel)).toHaveValue('2026-01-05');
  });

  it('is in its field again where the one typed was left unfinished', async () => {
    shown();
    const field = await screen.findByLabelText(text.dayLabel);

    fireEvent.change(field, { target: { value: '0202-01-05' } });
    expect(field).toHaveValue('0202-01-05');
    fireEvent.blur(field);

    expect(field).toHaveValue('2026-01-05');
    expect(asked()).toHaveLength(1);
  });

  it('is the same day of another profile, once that is picked', async () => {
    shown();
    await press('Ola');

    await waitFor(() =>
      expect(asked().at(-1)).toMatchObject({ profileId: OTHER.id, date: '2026-01-05' }),
    );
  });
});

describe('a change of the diary that did not go through', () => {
  const SOUP = 'Change Soup from the canteen';

  it.each([
    ['is opened again', SOUP, text.editTitle],
    ['another is opened', text.addTo.replace('{meal}', 'Dinner'), text.addTitle],
  ])(
    'is said in the window it was made in, which keeps what was typed, and no more once that is put away and %s',
    async (_what, next, title) => {
      patch.mockRejectedValue(silence());
      shown();
      await press(SOUP);
      const edit = within(screen.getByRole('dialog', { name: text.editTitle }));
      const servings = edit.getByRole('spinbutton', { name: text.servings });
      await userEvent.clear(servings);
      await userEvent.type(servings, '2');
      await userEvent.click(edit.getByRole('button', { name: messages.common.save }));

      expect(await edit.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
      expect(servings).toHaveValue(2);

      await userEvent.click(edit.getByRole('button', { name: messages.common.cancel }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();

      await press(next);
      expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument();
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  it('is said over the day where a meal could not be marked, until another profile is looked at, and the mark is as it was', async () => {
    patch.mockRejectedValue(silence());
    shown();

    await eaten();

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.getByRole('checkbox', { name: text.eatenToggle })).not.toBeChecked();

    await press('Ola');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is said over the day where its meals could not be sized', async () => {
    day = OVER;
    post.mockRejectedValue(silence());
    shown();

    await press(text.rebalance);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
  });
});

describe('what a change did to the plan’s day, said in the diary', () => {
  it.each([
    [180, 'over', plans.rebalanceLeftOver],
    [-180, 'under', plans.rebalanceLeftUnder],
  ])(
    'is that nothing could be moved, and by how much the day is still off (%i)',
    async (left, _side, said) => {
      day = OVER;
      post.mockResolvedValue(sized({ changes: [], unabsorbedKcal: left }));
      shown();

      await press(text.rebalance);

      expect(await screen.findByRole('status')).toHaveTextContent(
        said.replace(/\{kcal[^}]*\}/, '180').replaceAll('\u00a0', ' '),
      );
    },
  );

  it('is a card that is put away, or takes the portions back and says no more', async () => {
    patch.mockResolvedValue(sized());
    shown();
    await eaten();
    await screen.findByText(plans.rebalanceTitle);
    await press(plans.rebalanceDismiss);
    expect(screen.queryByText(plans.rebalanceTitle)).toBeNull();

    await eaten();
    post.mockResolvedValue(sized());
    await press(plans.rebalanceUndo);

    await waitFor(() => expect(screen.queryByText(plans.rebalanceTitle)).toBeNull());
    expect(post).toHaveBeenCalledExactlyOnceWith(`/meal-plans/${PLAN.id}/rebalance`, {
      scope: 'day',
      restore: [{ mealId: DINNER.id, scale: 1 }],
    });
  });

  it('can be spread over the days ahead where the day is still off its target', async () => {
    const changed = { ...aPlan().days[0]!, offTarget: 'over' as const };
    patch.mockResolvedValue(sized({ feasibility: 'best-effort', unabsorbedKcal: 300 }, changed));
    post.mockResolvedValue(sized({ scope: 'plan' }));
    shown();
    await eaten();

    await press(plans.rebalanceRest);

    expect(await screen.findByText(plans.rebalanceTitlePlan)).toBeInTheDocument();
    expect(post).toHaveBeenCalledExactlyOnceWith(`/meal-plans/${PLAN.id}/rebalance`, {
      scope: 'plan',
    });
  });
});

describe('the history of the plan’s day, from the diary', () => {
  const opened = () =>
    waitFor(() =>
      expect(get).toHaveBeenCalledWith(`/meal-plans/${PLAN.id}/days/${PLAN.dayId}/history`),
    );

  it('opens from under the figures of the day, and closes', async () => {
    shown();
    await press(plans.toastHistory);
    const history = await screen.findByRole('dialog');
    await opened();

    await userEvent.click(
      within(history).getAllByRole('button', { name: messages.common.close })[0]!,
    );

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('opens from the card of what a change did', async () => {
    patch.mockResolvedValue(sized());
    shown();
    await eaten();
    await screen.findByText(plans.rebalanceTitle);

    // The first of the two stands under the figures of the day, the second in the card.
    const [, fromTheCard] = screen.getAllByRole('button', { name: plans.toastHistory });
    await userEvent.click(fromTheCard!);

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await opened();
  });
});

describe('an entry added to a meal of the day', () => {
  it('starts under the meal its button stands at, and is written there', async () => {
    post.mockResolvedValue({ ...anEntry({ mealType: 'dinner' }), planChange: null });
    shown();
    await press(text.addTo.replace('{meal}', 'Dinner'));
    const add = within(screen.getByRole('dialog', { name: text.addTitle }));
    expect(add.getByRole('combobox', { name: text.mealLabel })).toHaveValue('dinner');

    await userEvent.click(add.getByRole('radio', { name: text.kindMeal }));
    await userEvent.type(add.getByRole('textbox', { name: text.mealName }), 'Pierogi');
    const figure = (name: RegExp) => add.getByRole('spinbutton', { name });
    await userEvent.type(figure(/^Calories/), '520');
    await userEvent.type(figure(/^Protein/), '18');
    await userEvent.type(figure(/^Fat/), '14.5');
    await userEvent.type(figure(/^Carb/), '80');
    await userEvent.click(add.getByRole('button', { name: text.submit }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(post).toHaveBeenCalledExactlyOnceWith('/diary/entries', {
      profileId: aProfile().id,
      date: '2026-01-05',
      kind: 'meal',
      mealType: 'dinner',
      name: 'Pierogi',
      servings: 1,
      nutrition: { calories: 520, protein: 18, fat: 14.5, carbs: 80 },
    });
    expect(screen.queryByText(wholeText(plans.rebalanceTitle))).toBeNull();
  });
});
