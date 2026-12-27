// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { GeneratePlanRequest, type DayOverride } from './meal-plan.js';

const [SOUP, STEW] = [1, 2].map((n) => `00000000-0000-4000-8000-00000000000${n}`) as [
  string,
  string,
];
const lunch = (recipeId: string) => ({ mealType: 'lunch', recipeId }) as const;
const dinner = (recipeId: string) => ({ mealType: 'dinner', recipeId }) as const;

/** What is wrong with a request for a plan of the first three days of March that says `days` of single ones. */
const problems = (days: DayOverride[]) => {
  const read = GeneratePlanRequest.safeParse({
    profileId: '00000000-0000-4000-8000-000000000009',
    startDate: '2026-03-01',
    durationDays: 3,
    dayOverrides: days,
  });
  return (read.error?.issues ?? []).map(({ path, message }) => [path.join('.'), message]);
};

describe('what a request for a plan says of single days', () => {
  it('is of days of the plan, the first and the last among them', () => {
    expect(problems([{ date: '2026-03-01' }, { date: '2026-03-03' }])).toEqual([]);
    for (const date of ['2026-02-28', '2026-03-04'])
      expect(problems([{ date }])).toEqual([
        ['dayOverrides.0.date', 'This is no day of the plan.'],
      ]);
  });

  it('names each day once', () => {
    expect(problems([{ date: '2026-03-02' }, { date: '2026-03-02' }])).toEqual([
      ['dayOverrides.1.date', 'This day is named twice.'],
    ]);
  });

  it('locks no meal of a day that is skipped', () => {
    const day = { date: '2026-03-01', lockedSlots: [lunch(SOUP)] };

    expect(problems([{ ...day, skip: true }])).toEqual([
      ['dayOverrides.0.lockedSlots', 'A day that is skipped has no meal to lock.'],
    ]);
    expect(problems([{ ...day, skip: false }])).toEqual([]);
    expect(problems([day])).toEqual([]);
    expect(problems([{ date: day.date, skip: true, lockedSlots: [] }])).toEqual([]);
    expect(problems([{ date: day.date, skip: true }])).toEqual([]);
  });

  it('locks a meal of a day once, and the same meal on another day', () => {
    expect(problems([{ date: '2026-03-01', lockedSlots: [lunch(SOUP), lunch(STEW)] }])).toEqual([
      ['dayOverrides.0.lockedSlots.1.mealType', 'This meal is locked twice.'],
    ]);
    expect(
      problems([
        { date: '2026-03-01', lockedSlots: [lunch(SOUP), dinner(STEW)] },
        { date: '2026-03-02', lockedSlots: [lunch(STEW)] },
      ]),
    ).toEqual([]);
  });
});
