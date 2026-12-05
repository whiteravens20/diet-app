// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { weekdayOf, type WeekKinds } from '@diet-app/shared';
import { calculateCalories, effectiveDayTarget, macroSplitOf, weekScale } from '../engine/index.js';
import { calorieInputOf, type CalorieProfile } from './calorie-input.js';
import { dayAim, inForce, targetOf, type HeldTarget, type TargetFrom } from './profile-targets.js';

const profile: CalorieProfile = {
  age: 35,
  sex: 'female',
  heightCm: 168,
  weightKg: 70,
  activityLevel: 'moderate',
  dietType: 'balanced',
  customMacroSplit: null,
  customProteinPerKg: null,
  macroGrams: null,
  weeklyLossTarget: null,
  manualCalorieTarget: null,
  expenditureCorrectionKcal: null,
};

function aim(calories: number): HeldTarget {
  return {
    calories,
    protein: 100,
    fat: 70,
    carbs: 250,
    carbsFloor: null,
    split: macroSplitOf('balanced'),
    dietType: 'balanced',
  };
}

describe('what a profile aims at as it stands', () => {
  it('is the calorie engine’s target with its macros and the diet’s split', () => {
    const calculation = calculateCalories(calorieInputOf(profile));

    const target = targetOf(profile);

    expect(target.calories).toBe(calculation.dailyTarget);
    const { fatCeiling, ...macros } = calculation.targetMacros;
    expect(target).toMatchObject(macros);
    // The most fat a band leaves is said beside a target, never kept in the record.
    expect(fatCeiling).toBeNull();
    expect(target).not.toHaveProperty('fatCeiling');
    expect(target.split).toEqual(macroSplitOf('balanced'));
    expect(target.dietType).toBe('balanced');
  });

  it('of the custom diet takes the profile’s own split', () => {
    const own = {
      ...profile,
      dietType: 'custom' as const,
      customMacroSplit: { protein: 30, fat: 30, carbs: 40 },
    };

    const target = targetOf(own);

    expect(target.dietType).toBe('custom');
    expect(target.split.protein).toBeCloseTo(0.3, 5);
    expect(target.split.fat).toBeCloseTo(0.3, 5);
    expect(target.split.carbs).toBeCloseTo(0.4, 5);
    expect(target.calories).toBe(calculateCalories(calorieInputOf(own)).dailyTarget);
  });

  it('moves with a column it is worked out from', () => {
    expect(targetOf({ ...profile, weightKg: 90 }).calories).not.toBe(targetOf(profile).calories);
  });
});

describe('the row in force on a day', () => {
  const rows: TargetFrom[] = [
    { from: '2026-11-10', target: aim(2000) },
    { from: '2026-11-20', target: aim(1800) },
  ];

  it('is the latest from on or before it', () => {
    expect(inForce(rows, '2026-11-10')?.calories).toBe(2000);
    expect(inForce(rows, '2026-11-19')?.calories).toBe(2000);
    expect(inForce(rows, '2026-11-20')?.calories).toBe(1800);
    expect(inForce(rows, '2026-12-01')?.calories).toBe(1800);
  });

  it('is the first for a day before them all: a day written before the profile was made', () => {
    expect(inForce(rows, '2026-11-01')?.calories).toBe(2000);
  });

  it('is none without rows, and the day reads the profile as it stands', () => {
    expect(inForce([], '2026-11-15')).toBeNull();
  });
});

describe('a day no plan holds, by the kind of its weekday in the profile’s week', () => {
  // Training on Monday, Wednesday and Friday, resting on Sunday. The week of 2026-11-30 (a Monday) to 2026-12-06.
  const week: WeekKinds = [
    'training',
    'normal',
    'training',
    'normal',
    'training',
    'normal',
    'rest',
  ];
  const days = [
    '2026-11-30',
    '2026-12-01',
    '2026-12-02',
    '2026-12-03',
    '2026-12-04',
    '2026-12-05',
    '2026-12-06',
  ];

  it('reads the day of the week from the date, Monday first', () => {
    expect(days.map(weekdayOf)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('shapes a training day up and a rest day down as a plan’s day of its kind is, the week’s average on the target', () => {
    const held = targetOf({ ...profile, weekKinds: week });
    const targets = days.map((date) => dayAim(held, date).calories);
    const scale = weekScale(week.map((dayType) => ({ dayType })));
    const base = held.week!.base;
    const ofKind = (dayType: 'normal' | 'training' | 'rest') =>
      effectiveDayTarget({
        base: base.target,
        baseIsCalculated: base.calculated,
        floor: base.floor,
        dayType,
        scale,
      }).target;

    expect(targets).toEqual(week.map(ofKind));
    expect(targets[0]).toBeGreaterThan(held.calories);
    expect(targets[6]).toBeLessThan(held.calories);
    // A usual day gives the training days what they take over the target.
    expect(targets[1]).toBeLessThan(held.calories);
    const average = targets.reduce((sum, day) => sum + day, 0) / 7;
    expect(Math.abs(average - held.calories)).toBeLessThanOrEqual(10);
  });

  it('aims every day of a week of usual days, and of a record from before the week, at the target as it is', () => {
    const plain = targetOf(profile);
    const before = aim(2000);

    expect(dayAim(plain, days[0]!)).toBe(plain);
    expect(dayAim(before, days[0]!)).toBe(before);
  });

  it('takes a date’s own setting for that day alone: its kind, or a target of its own', () => {
    const held = targetOf(profile);
    const training = effectiveDayTarget({
      base: held.week!.base.target,
      baseIsCalculated: held.week!.base.calculated,
      floor: held.week!.base.floor,
      dayType: 'training',
    }).target;

    expect(dayAim(held, days[1]!, { dayType: 'training', calorieTarget: null }).calories).toBe(
      training,
    );
    expect(dayAim(held, days[1]!, { dayType: null, calorieTarget: 2600 }).calories).toBe(2600);
    expect(dayAim(held, days[2]!).calories).toBe(held.calories);
  });

  it('with grams that stand moves carbohydrate alone', () => {
    const held = targetOf({
      ...profile,
      macroGrams: { protein: 130, fat: 70, carbs: 230 },
      weekKinds: week,
    });
    const monday = dayAim(held, days[0]!);

    expect(monday.protein).toBeCloseTo(130, 0);
    expect(monday.fat).toBeCloseTo(70, 0);
    expect(monday.carbs).toBeGreaterThan(230);
    expect(monday.standing).toBe(true);
  });

  it('keeps the kinds of the macros the record has, and leaves the week in the record alone', () => {
    const held = {
      ...targetOf({ ...profile, weekKinds: week }),
      kinds: { protein: 'least', fat: 'aim', carbs: 'most' } as const,
    };
    const monday = dayAim(held, days[0]!);

    expect(monday.kinds).toEqual(held.kinds);
    expect(monday.week).toEqual(held.week);
  });
});
