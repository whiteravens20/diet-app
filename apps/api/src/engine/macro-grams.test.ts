// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import {
  calculateCalories,
  gramsEnergy,
  gramsOnDay,
  typedEnergy,
  type CalorieEngineInput,
} from './nutrition.js';

/** 160 g of protein, 70 g of fat and 200 g of carbohydrate: 640 + 630 + 800 = 2070 kcal. */
const GRAMS = { protein: 160, fat: 70, carbs: 200 };

describe("a profile's grams that stand", () => {
  const person = (over: Partial<CalorieEngineInput> = {}): CalorieEngineInput => ({
    age: 30,
    sex: 'male',
    heightCm: 180,
    weightKg: 80,
    activityLevel: 'moderate',
    dietType: 'balanced',
    weeklyLossTarget: '0.5',
    manualCalorieTarget: null,
    ...over,
  });

  it("make the day's target what they come to, whatever pace is left on the profile", () => {
    for (const pace of [null, '0.25', '1.0'] as const) {
      const at = calculateCalories(person({ macroGrams: GRAMS, weeklyLossTarget: pace }));

      expect(at.dailyTarget).toBe(2070);
      expect(at.source).toBe('manual_override');
      expect(at.targetMacros).toEqual({ ...GRAMS, carbsFloor: null, fatCeiling: null });
      expect(at.grams).toEqual({
        calories: 2070,
        difference: 0,
        proteinPerKg: 2,
        proteinOutside: null,
      });
    }
  });

  it('stand as they are beside a target typed of another energy, which says the difference', () => {
    const at = calculateCalories(person({ macroGrams: GRAMS, manualCalorieTarget: 1900 }));

    expect(at.dailyTarget).toBe(1900);
    expect(at.targetMacros).toEqual({ ...GRAMS, carbsFloor: null, fatCeiling: null });
    expect(at.grams?.difference).toBe(-170);
  });

  it("are no diet's band: on keto 120 g of carbohydrate stand, with no least of it", () => {
    const keto = { protein: 140, fat: 120, carbs: 120 };

    expect(calculateCalories(person({ dietType: 'keto', macroGrams: keto })).targetMacros).toEqual({
      ...keto,
      carbsFloor: null,
      fatCeiling: null,
    });
  });

  it("are not held to a named diet's protein for a body that loses weight", () => {
    // 1400 kcal for 120 kg: the balanced diet's quarter (87.5 g) would be lifted to 1.2 g a kilogram of the weight at a
    // BMI of 25 (97 g); the grams' 70 g stand.
    const low = { protein: 70, fat: 52, carbs: 163 };
    const at = calculateCalories(person({ weightKg: 120, macroGrams: low }));

    expect(
      calculateCalories(person({ weightKg: 120, manualCalorieTarget: 1400 })).proteinHeld,
    ).not.toBeNull();
    expect(at.dailyTarget).toBe(1400);
    expect(at.targetMacros.protein).toBe(70);
    expect(at.proteinHeld).toBeNull();
  });

  it('move carbohydrate alone where a body planned no loss is held at its maintenance', () => {
    const at = calculateCalories(person({ age: 16, macroGrams: GRAMS }));

    expect(at.goalHeld).toBe(true);
    expect(at.dailyTarget).toBeGreaterThan(2070);
    expect(at.targetMacros).toEqual({
      protein: 160,
      fat: 70,
      carbs: Math.round(200 + (at.dailyTarget - 2070) / 4),
      carbsFloor: null,
      fatCeiling: null,
    });
    expect(at.grams?.difference).toBe(at.dailyTarget - 2070);
  });

  it('say where the weight now takes their protein past what a profile may set, and stand', () => {
    // 50 kg at 160 cm is no underweight body, whose loss would be held: the grams are its target as they are.
    const lighter = calculateCalories(person({ heightCm: 160, weightKg: 50, macroGrams: GRAMS }));
    const heavier = calculateCalories(person({ weightKg: 210, macroGrams: GRAMS }));

    expect(lighter.targetMacros).toEqual({ ...GRAMS, carbsFloor: null, fatCeiling: null });
    expect(lighter.grams).toMatchObject({ proteinPerKg: 3.2, proteinOutside: 'over' });
    expect(heavier.grams).toMatchObject({ proteinPerKg: 0.76, proteinOutside: 'under' });
  });

  it('are the energy somebody typed, unless a target is typed itself', () => {
    expect(typedEnergy({ manualCalorieTarget: null, macroGrams: GRAMS })).toBe(2070);
    expect(typedEnergy({ manualCalorieTarget: 1900, macroGrams: GRAMS })).toBe(1900);
    expect(typedEnergy({ manualCalorieTarget: null, macroGrams: null })).toBeNull();
    expect(gramsEnergy(GRAMS)).toBe(2070);
  });
});

describe('grams that stand on a day of another energy', () => {
  it('are the grams on a usual day', () => {
    expect(gramsOnDay(GRAMS, 2070, 2070)).toEqual(GRAMS);
  });

  it('move carbohydrate alone on a training day and a rest day', () => {
    // 310 kcal more or less: 77.5 g of carbohydrate.
    expect(gramsOnDay(GRAMS, 2380, 2070)).toEqual({ protein: 160, fat: 70, carbs: 278 });
    expect(gramsOnDay(GRAMS, 1760, 2070)).toEqual({ protein: 160, fat: 70, carbs: 123 });
  });

  it('take what carbohydrate cannot give from fat, down to its least share', () => {
    // 2070 kcal of 150 g of protein, 150 g of fat and 30 g of carbohydrate, on a day of 1760: carbohydrate stops at a
    // twentieth of the day (22 g), and the 278 kcal it could not give come off fat (30.9 g).
    expect(gramsOnDay({ protein: 150, fat: 150, carbs: 30 }, 1760, 2070)).toEqual({
      protein: 150,
      fat: 119,
      carbs: 22,
    });
  });

  it('take the rest from protein once fat is at its least share', () => {
    // 1280 kcal of 200 g of protein, 40 g of fat and 30 g of carbohydrate, on a day of 900: carbohydrate stops at
    // 11.25 g, fat gives 225 kcal down to 15 g, and protein the 80 kcal left (20 g).
    expect(gramsOnDay({ protein: 200, fat: 40, carbs: 30 }, 900, 1280)).toEqual({
      protein: 180,
      fat: 15,
      carbs: 11,
    });
  });

  it('keep carbohydrate typed under its least share where the day gives nothing to take', () => {
    // 20 g of carbohydrate on 2000 kcal is under a twentieth: on a usual day it stays as typed.
    const low = { protein: 150, fat: 151, carbs: 20 };

    expect(gramsOnDay(low, gramsEnergy(low), gramsEnergy(low))).toEqual(low);
  });
});
