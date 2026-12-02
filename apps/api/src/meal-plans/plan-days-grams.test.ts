// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { countedMacros } from '../engine/nutrition.js';
import { aimOfDay, macrosOff, sharesOfPlanDay, targetOfPlanDay } from './plan-days.js';

/** 140 g of protein, 80 g of fat and 200 g of carbohydrate: 560 + 720 + 800 = 2080 kcal. */
const GRAMS = { protein: 140, fat: 80, carbs: 200 };
const plan = (dietType = 'balanced') => ({
  dietType,
  macroSplit: { grams: GRAMS },
  calorieTarget: 2080,
});
const day = (calorieTarget: number) => ({ calorieTarget, overrides: null, aim: null });

describe('a day of a plan made for grams that stand', () => {
  it('aims at the grams on a usual day of the plan, its target rounded to ten', () => {
    expect(aimOfDay(day(2080), plan())).toEqual(GRAMS);
  });

  it('moves carbohydrate alone on a day of more or less energy', () => {
    // 15 % more and less: 312 kcal, 78 g of carbohydrate.
    expect(aimOfDay(day(2392), plan())).toEqual({ ...GRAMS, carbs: 278 });
    expect(aimOfDay(day(1768), plan())).toEqual({ ...GRAMS, carbs: 122 });
  });

  it("is read by the diary as its grams, with no least of keto's band", () => {
    const target = targetOfPlanDay(day(2080), plan('keto'));

    expect(target).toMatchObject({ ...GRAMS, carbsFloor: null, calories: 2080 });
    expect(sharesOfPlanDay(plan('keto'), 2080).carbs).toBeCloseTo(800 / 2080, 6);
  });
});

describe('a day of a keto plan made for grams that stand, held to its grams', () => {
  // The grams' 200 g of carbohydrate, of which the day holds 50: off by far, which keto's band would let be.
  const held = countedMacros('keto', { protein: 140, fat: 147, carbs: 50 }, 0);

  it('is off where its carbohydrate is far under the grams', () => {
    expect(macrosOff(held, { ...plan('keto') })).toBe(true);
  });

  it("is not, on keto's band, for a plan made for its diet's split", () => {
    expect(
      macrosOff(
        held,
        {
          dietType: 'keto',
          macroSplit: null,
          calorieTarget: 2080,
        },
        { protein: 140, fat: 147, carbs: 50 + 150 },
      ),
    ).toBe(false);
  });
});
