// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import type { MacroKinds } from '@diet-app/shared';
import {
  countedShares,
  KINDS_PULL,
  kindsDistance,
  kindsDistanceOnDiet,
  splitDistance,
  type CountedMacros,
} from './nutrition.js';

const AIMS: MacroKinds = { protein: 'aim', fat: 'aim', carbs: 'aim' };
const HELD: MacroKinds = { protein: 'least', fat: 'most', carbs: 'most' };
const split = { protein: 0.25, fat: 0.3, carbs: 0.45 };

describe('how far a day is from its split, by the kinds of its macros', () => {
  it('is the split distance where every macro is an aim', () => {
    const day = { protein: 0.3, fat: 0.27, carbs: 0.43 };
    expect(kindsDistance(day, split, AIMS)).toBeCloseTo(splitDistance(day, split), 12);
  });

  it('counts nothing of more protein than a least, or of less fat and carbohydrate than a most', () => {
    // Five points of protein over, three of fat and two of carbohydrate under: in every kind but an aim.
    const day = { protein: 0.3, fat: 0.27, carbs: 0.43 };
    expect(kindsDistance(day, split, HELD)).toBe(0);
    // An aim of fat counts its three points under, whole; the least of protein still counts nothing of its five over.
    expect(kindsDistance(day, split, { ...HELD, fat: 'aim' })).toBeCloseTo(0.03, 12);
  });

  it('counts half of what goes the way a kind allows where a day is planned, none where it is judged', () => {
    // Five points of protein over its least, five of fat under its most, carbohydrate on its aim.
    const day = { protein: 0.3, fat: 0.25, carbs: 0.45 };
    expect(kindsDistance(day, split, HELD)).toBe(0);
    expect(kindsDistance(day, split, HELD, KINDS_PULL)).toBeCloseTo(0.025, 12);
    expect(KINDS_PULL).toBe(0.5);
  });

  it('counts what a least is short of, and what a most is over', () => {
    const day = { protein: 0.2, fat: 0.36, carbs: 0.44 };
    // Protein five points short, fat six over; carbohydrate one under, which its most allows: the six over count.
    expect(kindsDistance(day, split, HELD)).toBeCloseTo(0.06, 12);
  });

  it('leaves carbohydrate to the band on keto and low-carb with the diet targets, and to its kind with grams that stand', () => {
    // A keto day of 4 % carbohydrate under a ceiling of 5 %, fat taking what protein leaves: in the band.
    const keto = { protein: 0.25, fat: 0.7, carbs: 0.05 };
    const day = countedShares({ protein: 125, fat: 156, carbs: 20 } as CountedMacros)!;
    expect(kindsDistanceOnDiet(day, keto, 'keto', HELD)).toBeLessThan(0.02);
    // The same day against grams that stand of 15 % carbohydrate as a most is inside it too, as their kind says.
    const grams = { protein: 0.25, fat: 0.6, carbs: 0.15 };
    expect(kindsDistanceOnDiet(day, grams, 'keto', HELD, false)).toBeCloseTo(
      kindsDistance(day, grams, HELD),
      12,
    );
    // On low-carb the band rules carbohydrate: a day at its floor of 10 %, fat taking the rest, is in it; under it, short.
    const lowCarb = { protein: 0.3, fat: 0.5, carbs: 0.2 };
    const atFloor = countedShares({ protein: 150, fat: 133.33, carbs: 50 } as CountedMacros)!;
    const underFloor = countedShares({ protein: 150, fat: 144.44, carbs: 25 } as CountedMacros)!;
    expect(kindsDistanceOnDiet(atFloor, lowCarb, 'low_carb', HELD)).toBeCloseTo(0, 3);
    expect(kindsDistanceOnDiet(underFloor, lowCarb, 'low_carb', HELD)).toBeGreaterThan(0.04);
    // Over the carbohydrate of grams that stand, its most counts it; the band would have let the diet's ceiling decide.
    const over = countedShares({ protein: 100, fat: 90, carbs: 150 } as CountedMacros)!;
    expect(kindsDistanceOnDiet(over, grams, 'keto', HELD, false)).toBeGreaterThan(0.1);
  });
});
