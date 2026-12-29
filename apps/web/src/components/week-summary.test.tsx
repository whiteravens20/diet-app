// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  dayAfter,
  TREND_DAYS,
  TREND_LEAST_SPAN_DAYS,
  TREND_LEAST_WEIGHTS,
  type Profile,
  type WeekSummary,
} from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError, localDate } from '@/lib/http';
import { plain, wholeText } from '@/testing/spaces';
import messages from '../../messages/en.json';
import polish from '../../messages/pl.json';
import { WeekSummaryCard } from './week-summary';

const texts = messages.weekSummary;
const PROFILE = { id: '6f1c2b1e-7a52-4a3a-9d0e-0a1b2c3d4e5f', name: 'Me' } as Profile;
const yesterday = dayAfter(localDate(), -1);

const aWeek = (over: Partial<WeekSummary> = {}): WeekSummary => ({
  from: dayAfter(yesterday, -6),
  to: yesterday,
  counted: 5,
  empty: 2,
  eaten: { calories: 2174, protein: 120, fat: 80, carbs: 270 },
  eatenCountedCarbs: null,
  target: { calories: 2135, protein: 134, fat: 71, carbs: 240, carbsFloor: null, kinds: null },
  withinTarget: 4,
  water: { counted: 7, averageMl: 1630, target: 2000, reached: 4 },
  weight: {
    kgPerWeek: -0.5,
    targetKg: 85,
    reachesTargetOn: '2027-02-01',
    targetOutOfSight: false,
    targetBy: null,
    weeksBeforeTargetBy: null,
  },
  ...over,
});

function shown(week: WeekSummary, weeks = false, folded = false) {
  // An account that weighs in kilograms, and the week asked for.
  const get = vi
    .spyOn(api, 'get')
    .mockImplementation((path: string) =>
      Promise.resolve((path === '/users/me' ? { weightUnit: 'kg' } : week) as never),
    );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <NextIntlClientProvider locale="en" messages={messages}>
        <WeekSummaryCard profile={PROFILE} weeks={weeks} folded={folded} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return { get };
}

describe("a profile's week in sum", () => {
  afterEach(() => vi.restoreAllMocks());

  it('says what the days that count ate against their targets, and names the empty ones', async () => {
    const { get } = shown(aWeek());

    expect(
      await screen.findByText(wholeText('On average 2174 of 2135 kcal a day')),
    ).toBeInTheDocument();
    expect(screen.getByText('On target (±10%): 4 of 5 days')).toBeInTheDocument();
    expect(screen.getByText('2 days without entries')).toBeInTheDocument();
    expect(plain(screen.getByText(wholeText(/^Protein/)).textContent)).toBe(
      'Protein 120 of 134 g · fat 80 of 71 g · carbs 270 of 240 g',
    );
    expect(get).toHaveBeenCalledWith(`/diary/week?profileId=${PROFILE.id}&to=${yesterday}`);
  });

  it('says each macro by its kind: a least short, a most over, an aim as an amount of it', async () => {
    const week = aWeek();
    shown(
      aWeek({
        target: { ...week.target!, kinds: { protein: 'least', fat: 'most', carbs: 'aim' } },
      }),
    );

    await screen.findByText(/^Protein/);
    expect(plain(screen.getByText(wholeText(/^Protein/)).textContent)).toBe(
      'Protein 120 g, below the minimum of 134 g · fat 80 g, above the limit of 71 g · carbs 270 of 240 g',
    );
  });

  it('says on keto what the days counted of carbohydrate, less its fibre, against the ceiling', async () => {
    // 40 g a day on average, of which keto counts 22 g: under its ceiling of 25 g, where all of it would be over.
    shown(
      aWeek({
        eaten: { calories: 2000, protein: 125, fat: 156, carbs: 40 },
        eatenCountedCarbs: 22,
        target: { calories: 2000, protein: 125, fat: 156, carbs: 25, carbsFloor: 0, kinds: null },
      }),
    );

    await screen.findByText(/^Protein/);
    expect(plain(screen.getByText(wholeText(/^Protein/)).textContent)).toBe(
      'Protein 125 of 125 g · fat 156 of 156 g · carbs less fibre 22 g, at most 25 g',
    );
  });

  it('says what the week drank against the target, only the average without one, and nothing of a week without water', async () => {
    shown(aWeek());
    expect(plain((await screen.findByText(/^Water:/)).textContent)).toBe(
      'Water: 1.63 L of 2 L a day on average, on target 4 of 7 days.',
    );
    cleanup();
    vi.restoreAllMocks();

    shown(aWeek({ water: { counted: 3, averageMl: 1500, target: null, reached: 0 } }));
    expect(plain((await screen.findByText(/^Water:/)).textContent)).toBe(
      'Water: 1.5 L a day on average.',
    );
    cleanup();
    vi.restoreAllMocks();

    shown(aWeek({ water: { counted: 0, averageMl: null, target: 2000, reached: 0 } }));
    await screen.findByText(wholeText('On average 2174 of 2135 kcal a day'));
    expect(screen.queryByText(/^Water:/)).toBeNull();
    cleanup();
    vi.restoreAllMocks();

    // A profile that does not track water hears nothing of it.
    shown(aWeek({ water: null }));
    await screen.findByText(wholeText('On average 2174 of 2135 kcal a day'));
    expect(screen.queryByText(/^Water:/)).toBeNull();
  });

  it('says where the weight leads, and when it reaches the target at this pace', async () => {
    shown(aWeek());

    // The account's unit comes a moment after the page: the line says the weight in it then.
    await waitFor(() =>
      expect(plain(screen.getByText(/^Weight:/).textContent)).toBe(
        'Weight: −0.5 kg a week. At this pace the weight reaches 85 kg around Feb 1, 2027.',
      ),
    );
  });

  it('says that a weight changing slowly gets to its target late, and that it comes no nearer only where it does not', async () => {
    const says = async (weight: Partial<WeekSummary['weight']>, sentence: string) => {
      shown(aWeek({ weight: { ...aWeek().weight, reachesTargetOn: null, ...weight } }));
      await waitFor(() => expect(plain(screen.getByText(/^Weight:/).textContent)).toBe(sentence));
      cleanup();
    };

    await says(
      { kgPerWeek: -0.2, targetKg: 80, targetOutOfSight: true },
      'Weight: −0.2 kg a week. At this pace the weight reaches 80 kg in more than two years.',
    );
    await says(
      { kgPerWeek: 0.2, targetKg: 80 },
      'Weight: +0.2 kg a week. At this pace the weight comes no nearer 80 kg.',
    );
    await says(
      { kgPerWeek: 0, targetKg: 80 },
      'Weight: 0 kg a week. At this pace the weight comes no nearer 80 kg.',
    );
  });

  it('says a pace too slow for a tenth of a kilogram to a hundredth, not as no pace with a sign', async () => {
    shown(aWeek({ weight: { ...aWeek().weight, kgPerWeek: -0.04 } }));

    await waitFor(() =>
      expect(plain(screen.getByText(/^Weight:/).textContent)).toMatch(
        /^Weight: −0\.04 kg a week\./,
      ),
    );
  });

  it('says how many weeks before or after the day of the target weight the weight reaches it', async () => {
    const reaches =
      'Weight: −0.5 kg a week. At this pace the weight reaches 85 kg around Feb 1, 2027.';
    const says = async (weeksBeforeTargetBy: number, sentence: string) => {
      shown(aWeek({ weight: { ...aWeek().weight, targetBy: '2027-02-22', weeksBeforeTargetBy } }));
      // The account's unit comes a moment after the page: the line says the weight in it then.
      await waitFor(() =>
        expect(plain(screen.getByText(/^Weight:/).textContent)).toBe(`${reaches} ${sentence}`),
      );
      cleanup();
    };

    await says(3, 'That is 3 weeks before the goal date (Feb 22, 2027).');
    await says(1, 'That is a week before the goal date (Feb 22, 2027).');
    await says(-2, 'That is 2 weeks after the goal date (Feb 22, 2027).');
    await says(0, 'That matches the goal date (Feb 22, 2027).');
  });

  it('says what a trend needs where there are too few weights, and that nothing was written', async () => {
    shown(
      aWeek({
        counted: 0,
        empty: 7,
        eaten: null,
        target: null,
        withinTarget: 0,
        weight: {
          kgPerWeek: null,
          targetKg: null,
          reachesTargetOn: null,
          targetOutOfSight: false,
          targetBy: null,
          weeksBeforeTargetBy: null,
        },
      }),
    );

    expect(await screen.findByText(texts.nothing)).toBeInTheDocument();
    expect(screen.getByText(wholeText(plain(texts.trendNone)))).toBeInTheDocument();
  });

  it('says of the trend what it is worked out from: how many weighings, of how many days, and how far apart', () => {
    for (const said of [texts.trendNone, polish.weekSummary.trendNone])
      expect(said.match(/\d+/g)?.map(Number)).toEqual([
        TREND_LEAST_WEIGHTS,
        TREND_DAYS,
        TREND_LEAST_SPAN_DAYS,
      ]);
  });

  it('goes back a week at a time in the diary, and no further forward than yesterday', async () => {
    const { get } = shown(aWeek(), true);
    const next = await screen.findByRole('button', { name: texts.next });
    expect(next).toHaveAttribute('aria-disabled', 'true');

    await userEvent.click(screen.getByRole('button', { name: texts.previous }));
    expect(get).toHaveBeenCalledWith(
      `/diary/week?profileId=${PROFILE.id}&to=${dayAfter(yesterday, -7)}`,
    );
    expect(next).not.toHaveAttribute('aria-disabled');

    // Back at the week that ends yesterday, the button that went there keeps the focus.
    await userEvent.click(next);
    expect(next).toHaveAttribute('aria-disabled', 'true');
    expect(next).toHaveFocus();
  });

  it("is one line in the diary, the week's dates and what it ate against its target, until it is opened", async () => {
    shown(aWeek(), true, true);
    const toggle = await screen.findByRole('button', { name: /^The last 7\sdays/ });
    await within(toggle).findByText(/On average/);

    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(plain(toggle.textContent)).toContain('On average 2174 of 2135 kcal a day');
    expect(screen.queryByRole('button', { name: texts.previous })).not.toBeInTheDocument();

    await userEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: texts.previous })).toBeInTheDocument();
    expect(screen.getByText('On target (±10%): 4 of 5 days')).toBeInTheDocument();
  });

  it('keeps the focus on the button pressed while a week not read yet comes', async () => {
    const earlier = dayAfter(yesterday, -7);
    let comes: (week: WeekSummary) => void = () => {};
    vi.spyOn(api, 'get').mockImplementation((path: string) => {
      if (path === '/users/me') return Promise.resolve({ weightUnit: 'kg' } as never);
      if (path.endsWith(`to=${earlier}`))
        return new Promise((resolve) => (comes = resolve as (week: WeekSummary) => void)) as never;
      return Promise.resolve(aWeek() as never);
    });
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <NextIntlClientProvider locale="en" messages={messages}>
          <WeekSummaryCard profile={PROFILE} weeks />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
    const previous = await screen.findByRole('button', { name: texts.previous });

    await userEvent.click(previous);
    // While the week before is on its way, the buttons stay where they are.
    expect(previous).toBeInTheDocument();
    expect(previous).toHaveFocus();
    comes(aWeek({ from: dayAfter(earlier, -6), to: earlier, eaten: null, counted: 0, empty: 7 }));
    expect(await screen.findByText(texts.nothing)).toBeInTheDocument();
    expect(previous).toBeInTheDocument();
    expect(previous).toHaveFocus();
  });
});

describe('the week in sum, when it cannot be read', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('says why and offers to read it again, instead of waiting for ever', async () => {
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      path === '/users/me'
        ? Promise.resolve({ weightUnit: 'kg' } as never)
        : Promise.reject(new ApiClientError(0, 'NETWORK', 'Failed to fetch')),
    );
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <NextIntlClientProvider locale="en" messages={messages}>
          <WeekSummaryCard profile={PROFILE} />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.getByRole('button', { name: messages.common.retry })).toBeInTheDocument();
  });
});
