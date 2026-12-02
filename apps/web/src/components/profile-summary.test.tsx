// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CalorieCalculation, Profile } from '@diet-app/shared';
import { api } from '@/lib/api';
import { aPreview } from '@/testing/calories';
import messages from '../../messages/en.json';
import pl from '../../messages/pl.json';
import { ProfileSummary, TargetLine } from './profile-summary';

// Each card is tested by itself; here what matters is which of them the summary holds.
vi.mock('@/components/plan-overview-card', () => ({
  PlanOverviewCard: () => <p>plan overview</p>,
}));
vi.mock('@/components/favorite-sets-card', () => ({
  FavoriteSetsCard: () => <p>favourite sets</p>,
}));
vi.mock('@/components/today-card', () => ({ TodayCard: () => <p>today</p> }));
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
function line(c: CalorieCalculation, meals = 4, locale: 'en' | 'pl' = 'en'): string {
  const { container } = render(
    <NextIntlClientProvider locale={locale} messages={locale === 'en' ? messages : pl}>
      <TargetLine calories={c} meals={meals} />
    </NextIntlClientProvider>,
  );
  return container.textContent ?? '';
}

describe("the line under the day's figure", () => {
  it('says what the target comes from, and not the target, which the figure above says once', () => {
    expect(line(calories())).toBe(
      `Maintenance${NBSP}2178${NBSP}kcal${NBSP}· deficit${NBSP}545${NBSP}kcal${NBSP}· 4${NBSP}meals${NBSP}a${NBSP}day`,
    );
    expect(line(calories())).not.toContain('1633');
  });

  it('opens with a target set by hand', () => {
    expect(line(calories({ source: 'manual_override' }))).toBe(
      `Target${NBSP}set${NBSP}by${NBSP}hand${NBSP}· maintenance${NBSP}2178${NBSP}kcal${NBSP}· deficit${NBSP}545${NBSP}kcal${NBSP}· 4${NBSP}meals${NBSP}a${NBSP}day`,
    );
  });

  it('opens with a target the grams that stand come to, and as set by hand where one is typed beside them', () => {
    const grams = { calories: 1633, difference: 0, proteinPerKg: 1.6, proteinOutside: null };

    expect(line(calories({ source: 'manual_override', grams }))).toBe(
      `Target${NBSP}from${NBSP}grams${NBSP}· maintenance${NBSP}2178${NBSP}kcal${NBSP}· deficit${NBSP}545${NBSP}kcal${NBSP}· 4${NBSP}meals${NBSP}a${NBSP}day`,
    );
    expect(line(calories({ source: 'manual_override', grams }), 4, 'pl')).toMatch(
      new RegExp(`^Cel${NBSP}z${NBSP}gramów${NBSP}· zapotrzebowanie`),
    );
    expect(
      line(calories({ source: 'manual_override', grams: { ...grams, difference: -10 } })),
    ).toMatch(new RegExp(`^Target${NBSP}set${NBSP}by${NBSP}hand`));
  });

  it('says a surplus where the target stands over the expenditure, and a meal in the singular', () => {
    expect(line(calories({ dailyDeficit: -300 }), 1)).toBe(
      `Maintenance${NBSP}2178${NBSP}kcal${NBSP}· surplus${NBSP}300${NBSP}kcal${NBSP}· 1${NBSP}meal${NBSP}a${NBSP}day`,
    );
  });

  it('says the weight kept, not a deficit of nothing, where the target is the expenditure', () => {
    expect(line(calories({ dailyDeficit: 0 }))).toBe(
      `Maintenance${NBSP}2178${NBSP}kcal${NBSP}· maintaining${NBSP}weight${NBSP}· 4${NBSP}meals${NBSP}a${NBSP}day`,
    );
    expect(line(calories({ dailyDeficit: 0.4 }), 4, 'pl')).toBe(
      `Zapotrzebowanie${NBSP}2178${NBSP}kcal${NBSP}· utrzymanie${NBSP}wagi${NBSP}· 4${NBSP}posiłki${NBSP}dziennie`,
    );
  });

  it('reads the same in Polish', () => {
    expect(line(calories({ source: 'manual_override' }), 3, 'pl')).toBe(
      `Cel${NBSP}ustawiony${NBSP}ręcznie${NBSP}· zapotrzebowanie${NBSP}2178${NBSP}kcal${NBSP}· deficyt${NBSP}545${NBSP}kcal${NBSP}· 3${NBSP}posiłki${NBSP}dziennie`,
    );
  });
});

describe("a profile's dashboard", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function summaryOf(over: Partial<Profile> = {}) {
    vi.spyOn(api, 'get').mockResolvedValue(aPreview().calculation as never);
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
        <QueryClientProvider client={new QueryClient()}>
          <ProfileSummary profile={profile} />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
  }
  const more = (label: string) => userEvent.click(screen.getByText(label));

  it("holds the planner's cards for a profile that plans", async () => {
    summaryOf();
    await more(messages.profileSummary.more);

    expect(
      screen.getByRole('link', { name: messages.profileSummary.generatePlan }),
    ).toBeInTheDocument();
    expect(screen.getByText('plan overview')).toBeInTheDocument();
    expect(screen.getByText('favourite sets')).toBeInTheDocument();
  });

  it("holds none of the planner's cards for a profile that keeps the diary alone, and the rest as for any", async () => {
    summaryOf({ diaryOnly: true });
    // The folded part is named by what it holds: no favourite sets.
    expect(screen.queryByText(messages.profileSummary.more)).toBeNull();
    await more(messages.profileSummary.moreDiary);

    expect(screen.queryByRole('link', { name: messages.profileSummary.generatePlan })).toBeNull();
    expect(screen.queryByText('plan overview')).toBeNull();
    expect(screen.queryByText('favourite sets')).toBeNull();
    for (const card of ['today', 'water', 'weight', 'week'])
      expect(screen.getByText(card)).toBeInTheDocument();
  });
});
