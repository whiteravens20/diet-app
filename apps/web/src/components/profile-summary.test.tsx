// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CalorieCalculation, Profile } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { aPreview } from '@/testing/calories';
import messages from '../../messages/en.json';
import pl from '../../messages/pl.json';
import { ProfileSummary, TargetLine } from './profile-summary';
import { plain, wholeText } from '@/testing/spaces';

// Each card is tested by itself; here what matters is which of them the summary holds.
vi.mock('@/components/plan-overview-card', () => ({
  PlanOverviewCard: () => <p>plan overview</p>,
}));
vi.mock('@/components/favorite-sets-card', () => ({
  FavoriteSetsCard: () => <p>favourite sets</p>,
}));
// The day's card holds the line of what its target comes from: shown with it.
vi.mock('@/components/today-card', () => ({
  TodayCard: ({ children }: { children?: ReactNode }) => (
    <div>
      <p>today</p>
      {children}
    </div>
  ),
}));
vi.mock('@/components/todays-meals', () => ({
  NextMeal: () => <p>next meal</p>,
  OtherMeals: () => <p>other meals</p>,
}));
vi.mock('@/components/week-summary', () => ({ WeekSummaryCard: () => <p>week</p> }));
vi.mock('@/components/weight-card', () => ({ WeightCard: () => <p>weight</p> }));
vi.mock('@/components/water-card', () => ({ WaterCard: () => <p>water</p> }));
vi.mock('@/components/expenditure-card', () => ({ ExpenditureCard: () => null }));
vi.mock('@/components/keep-weight-card', () => ({ KeepWeightCard: () => null }));
vi.mock('@/components/macro-chart', () => ({ MacroChart: () => null }));

const NBSP = ' ';

/** A target of 1633 kcal, 545 kcal under an expenditure of 2178. */
const calories = (over: Partial<CalorieCalculation> = {}): CalorieCalculation =>
  ({
    dailyTarget: 1633,
    maintenance: 2178,
    dailyDeficit: 545,
    source: 'calculated',
    ...over,
  }) as CalorieCalculation;

/** The line under the day's figure, as a reader of `locale` gets it. */
function line(
  c: CalorieCalculation,
  meals = 4,
  locale: 'en' | 'pl' = 'en',
  average = false,
): string {
  const { container } = render(
    <NextIntlClientProvider locale={locale} messages={locale === 'en' ? messages : pl}>
      <TargetLine calories={c} meals={meals} average={average} />
    </NextIntlClientProvider>,
  );
  return container.textContent ?? '';
}

describe("the line under the day's figure", () => {
  it('says what the target comes from, and not the target, which the figure above says once', () => {
    expect(plain(line(calories()))).toBe(
      plain(
        `Maintenance${NBSP}2178${NBSP}kcal${NBSP}· deficit${NBSP}545${NBSP}kcal${NBSP}· 4${NBSP}meals${NBSP}a${NBSP}day`,
      ),
    );
    expect(line(calories())).not.toContain('1633');
  });

  it('opens with a target set by hand', () => {
    expect(plain(line(calories({ source: 'manual_override' })))).toBe(
      plain(
        `Target${NBSP}set${NBSP}by${NBSP}hand${NBSP}· maintenance${NBSP}2178${NBSP}kcal${NBSP}· deficit${NBSP}545${NBSP}kcal${NBSP}· 4${NBSP}meals${NBSP}a${NBSP}day`,
      ),
    );
  });

  it('opens with a target the grams that stand come to, and as set by hand where one is typed beside them', () => {
    const grams = { calories: 1633, difference: 0, proteinPerKg: 1.6, proteinOutside: null };

    expect(plain(line(calories({ source: 'manual_override', grams })))).toBe(
      plain(
        `Target${NBSP}from${NBSP}grams${NBSP}· maintenance${NBSP}2178${NBSP}kcal${NBSP}· deficit${NBSP}545${NBSP}kcal${NBSP}· 4${NBSP}meals${NBSP}a${NBSP}day`,
      ),
    );
    expect(plain(line(calories({ source: 'manual_override', grams }), 4, 'pl'))).toMatch(
      /^Cel z gramów · zapotrzebowanie/,
    );
    expect(
      plain(line(calories({ source: 'manual_override', grams: { ...grams, difference: -10 } }))),
    ).toMatch(/^Target set by hand/);
  });

  it('says a surplus where the target stands over the expenditure, and a meal in the singular', () => {
    expect(plain(line(calories({ dailyDeficit: -300 }), 1))).toBe(
      plain(
        `Maintenance${NBSP}2178${NBSP}kcal${NBSP}· surplus${NBSP}300${NBSP}kcal${NBSP}· 1${NBSP}meal${NBSP}a${NBSP}day`,
      ),
    );
  });

  it('says the weight kept, not a deficit of nothing, where the target is the expenditure', () => {
    expect(plain(line(calories({ dailyDeficit: 0 })))).toBe(
      plain(
        `Maintenance${NBSP}2178${NBSP}kcal${NBSP}· maintaining${NBSP}weight${NBSP}· 4${NBSP}meals${NBSP}a${NBSP}day`,
      ),
    );
    expect(plain(line(calories({ dailyDeficit: 0.4 }), 4, 'pl'))).toBe(
      plain(
        `Zapotrzebowanie${NBSP}2178${NBSP}kcal${NBSP}· utrzymanie${NBSP}wagi${NBSP}· 4${NBSP}posiłki${NBSP}dziennie`,
      ),
    );
  });

  it('says the deficit or the surplus is the average of the week where the week has training or rest days', () => {
    expect(plain(line(calories(), 4, 'en', true))).toBe(
      plain(
        `Maintenance${NBSP}2178${NBSP}kcal${NBSP}· average${NBSP}deficit${NBSP}545${NBSP}kcal${NBSP}· 4${NBSP}meals${NBSP}a${NBSP}day`,
      ),
    );
    expect(plain(line(calories({ dailyDeficit: -300 }), 4, 'pl', true))).toBe(
      plain(
        `Zapotrzebowanie${NBSP}2178${NBSP}kcal${NBSP}· średnia${NBSP}nadwyżka${NBSP}300${NBSP}kcal${NBSP}· 4${NBSP}posiłki${NBSP}dziennie`,
      ),
    );
    expect(plain(line(calories(), 4, 'pl', true))).toContain('średni deficyt 545');
  });

  it('reads the same in Polish', () => {
    expect(plain(line(calories({ source: 'manual_override' }), 3, 'pl'))).toBe(
      plain(
        `Cel${NBSP}ustawiony${NBSP}ręcznie${NBSP}· zapotrzebowanie${NBSP}2178${NBSP}kcal${NBSP}· deficyt${NBSP}545${NBSP}kcal${NBSP}· 3${NBSP}posiłki${NBSP}dziennie`,
      ),
    );
  });
});

describe("a profile's dashboard", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function summaryOf(
    over: Partial<Profile> = {},
    target: () => Promise<unknown> = () => Promise.resolve(aPreview().calculation),
  ) {
    vi.spyOn(api, 'get').mockImplementation(target as typeof api.get);
    const profile = {
      id: '6f1c2b1e-7a52-4a3a-9d0e-000000000001',
      name: 'Anna',
      mealCount: 3,
      waterTracking: true,
      diaryOnly: false,
      ...over,
    } as Profile;
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <ProfileSummary profile={profile} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
  }
  /** Opens the fold, whose cards are fetched with it. */
  const more = async (label: string) => {
    await userEvent.click(screen.getByText(label));
    await screen.findByText('week');
  };

  it("holds the day's meals and, once its fold is opened, the plan's figures for a profile that plans", async () => {
    summaryOf();

    expect(screen.getByText('next meal')).toBeInTheDocument();
    expect(screen.getByText('other meals')).toBeInTheDocument();
    expect(screen.queryByText('plan overview')).toBeNull();
    await more(messages.profileSummary.more);

    expect(screen.getByText('plan overview')).toBeInTheDocument();
    expect(screen.getByText('favourite sets')).toBeInTheDocument();
  });

  it('says the deficit under the day is the average of the week where the profile’s week has training or rest days', async () => {
    summaryOf({
      weekKinds: ['training', 'normal', 'normal', 'normal', 'normal', 'normal', 'rest'],
    });

    expect(await screen.findByText(wholeText(/average\sdeficit/))).toBeInTheDocument();
  });

  it('says the deficit as it is where the profile keeps no week', async () => {
    summaryOf({ weekKinds: null });

    expect(await screen.findByText(wholeText(/·\sdeficit/))).toBeInTheDocument();
    expect(screen.queryByText(/average/)).toBeNull();
  });

  it('says why the target could not be read, under the day and by its split, instead of waiting for ever', async () => {
    summaryOf({}, () => Promise.reject(new ApiClientError(0, 'NETWORK', 'Failed to fetch')));
    await more(messages.profileSummary.more);

    const said = await screen.findAllByRole('alert');
    expect(said).toHaveLength(2);
    for (const one of said) expect(one).toHaveTextContent(messages.errors.NETWORK);
  });

  it("holds none of the planner's cards for a profile that keeps the diary alone, and the rest as for any", async () => {
    summaryOf({ diaryOnly: true });
    // The folded part is named by what it holds: no favourite sets.
    expect(screen.queryByText(messages.profileSummary.more)).toBeNull();
    await more(messages.profileSummary.moreDiary);

    for (const card of ['next meal', 'other meals', 'plan overview', 'favourite sets'])
      expect(screen.queryByText(card)).toBeNull();
    for (const card of ['today', 'water', 'weight', 'week'])
      expect(screen.getByText(card)).toBeInTheDocument();
  });
});
