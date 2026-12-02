// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { figuresIn, riskIn } from './typed-figures';

/** A form that holds `fields`, each under its name. */
function aForm(fields: Record<string, string>): HTMLFormElement {
  const form = document.createElement('form');
  for (const [name, value] of Object.entries(fields)) {
    const field = document.createElement('input');
    field.name = name;
    field.value = value;
    form.append(field);
  }
  return form;
}

const TYPED = {
  age: '30',
  sex: 'male',
  heightCm: '180',
  weight: '80',
  activityLevel: 'active',
  dietType: 'vegan',
  weeklyLossTarget: '0.25',
  manualCalorieTarget: '',
};

describe('the figures a profile form holds, as a calorie target is worked out from them', () => {
  it('are what was typed, with nothing for a field left empty', () => {
    expect(figuresIn(aForm(TYPED), 'kg')).toEqual({
      age: 30,
      sex: 'male',
      heightCm: 180,
      weightKg: 80,
      activityLevel: 'active',
      dietType: 'vegan',
      customMacroSplit: null,
      customProteinPerKg: null,
      macroGrams: null,
      weeklyLossTarget: '0.25',
      manualCalorieTarget: null,
      expenditureCorrection: 0,
    });
  });

  it("carry the custom diet's protein per kilogram only where the form sets protein so", () => {
    const own = {
      ...TYPED,
      dietType: 'custom',
      splitProtein: '20',
      splitFat: '30',
      splitCarbs: '50',
      customProteinPerKg: '1.8',
    };

    expect(figuresIn(aForm({ ...own, customWay: 'perKg' }), 'kg')).toMatchObject({
      customMacroSplit: { protein: 20, fat: 30, carbs: 50 },
      customProteinPerKg: 1.8,
    });
    expect(figuresIn(aForm({ ...own, customWay: 'split' }), 'kg')?.customProteinPerKg).toBeNull();
  });

  it('hold the weight in kilograms, whatever unit it was typed in', () => {
    expect(figuresIn(aForm({ ...TYPED, weight: '176.4' }), 'lb')?.weightKg).toBe(80.01);
  });

  it("hold a profile's own weight while its field still shows it, as the profile keeps it", () => {
    // 80 kg is shown as 176.4 lb, which is 80.01 kg: the figures are those of the profile, as its form saves them.
    expect(figuresIn(aForm({ ...TYPED, weight: '176.4' }), 'lb', 80)?.weightKg).toBe(80);
    expect(figuresIn(aForm({ ...TYPED, weight: '176.5' }), 'lb', 80)?.weightKg).toBe(80.06);
    expect(riskIn(aForm({ ...TYPED, weight: '' }), 'lb', 80)).toEqual([]);
  });

  it("take no pace for keeping the weight, no sex for not saying, and a target of one's own as a number", () => {
    expect(
      figuresIn(
        aForm({ ...TYPED, sex: '', weeklyLossTarget: '', manualCalorieTarget: '1900' }),
        'kg',
      ),
    ).toMatchObject({ sex: null, weeklyLossTarget: null, manualCalorieTarget: 1900 });
  });

  it('are given what a new profile is given by a form that does not ask for the activity, the diet or the pace', () => {
    expect(figuresIn(aForm({ age: '30', heightCm: '180', weight: '80' }), 'kg')).toMatchObject({
      activityLevel: 'moderate',
      dietType: 'balanced',
      weeklyLossTarget: null,
    });
  });

  it.each([
    ['a field is still empty', { ...TYPED, heightCm: '' }],
    ['an age is under the least a profile may have', { ...TYPED, age: '12' }],
    ['a weight is over the most', { ...TYPED, weight: '500' }],
    ["a target of one's own is under the least", { ...TYPED, manualCalorieTarget: '300' }],
    [
      'the split of the custom diet does not add up',
      { ...TYPED, dietType: 'custom', splitProtein: '30', splitFat: '40', splitCarbs: '40' },
    ],
    ['the split of the custom diet is not typed', { ...TYPED, dietType: 'custom' }],
  ])('are none while %s', (_why, fields) => {
    expect(figuresIn(aForm(fields), 'kg')).toBeNull();
  });

  it("hold grams that stand where the form sets the targets so, and then not the custom diet's split", () => {
    const grams = { macroGramsProtein: '150', macroGramsFat: '70', macroGramsCarbs: '220' };
    const custom = {
      ...TYPED,
      dietType: 'custom',
      splitProtein: '30',
      splitFat: '30',
      splitCarbs: '40',
    };

    expect(figuresIn(aForm({ ...custom, targetsWay: 'grams', ...grams }), 'kg')).toMatchObject({
      customMacroSplit: null,
      macroGrams: { protein: 150, fat: 70, carbs: 220 },
    });
    expect(figuresIn(aForm({ ...custom, targetsWay: 'diet' }), 'kg')).toMatchObject({
      customMacroSplit: { protein: 30, fat: 30, carbs: 40 },
      macroGrams: null,
    });
    // Grams that stand ask for a loss as a typed target may: a body planned none is warned.
    expect(
      riskIn(
        aForm({ ...TYPED, age: '16', weeklyLossTarget: '', targetsWay: 'grams', ...grams }),
        'kg',
      ),
    ).toEqual(['minor']);
  });

  it('hold the split of the custom diet, and none on another diet', () => {
    const split = { splitProtein: '30', splitFat: '40', splitCarbs: '30' };

    expect(
      figuresIn(aForm({ ...TYPED, dietType: 'custom', ...split }), 'kg')?.customMacroSplit,
    ).toEqual({ protein: 30, fat: 40, carbs: 30 });
    expect(figuresIn(aForm({ ...TYPED, ...split }), 'kg')?.customMacroSplit).toBeNull();
  });
});

describe("the risk a form's loss goal carries for the body it describes", () => {
  it('is that of somebody under 18, and of somebody underweight', () => {
    expect(riskIn(aForm({ ...TYPED, age: '16' }), 'kg')).toEqual(['minor']);
    expect(riskIn(aForm({ ...TYPED, weight: '55' }), 'kg')).toEqual(['underweight']);
    expect(riskIn(aForm({ ...TYPED, age: '16', weight: '121' }), 'lb')).toEqual([
      'minor',
      'underweight',
    ]);
  });

  it('is none for a body that keeps its weight, and none while the body is not typed', () => {
    expect(riskIn(aForm({ ...TYPED, age: '16', weeklyLossTarget: '' }), 'kg')).toEqual([]);
    expect(
      riskIn(
        aForm({ ...TYPED, age: '16', weeklyLossTarget: '', manualCalorieTarget: '1800' }),
        'kg',
      ),
    ).toEqual(['minor']);
    expect(riskIn(aForm({ ...TYPED, age: '16', heightCm: '' }), 'kg')).toEqual([]);
  });
});
