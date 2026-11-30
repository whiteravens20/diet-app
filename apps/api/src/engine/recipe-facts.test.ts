// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { recipeFacts, type FactsIngredient, type FactsLine } from './recipe-facts.js';
import { UnitConversionError } from './units.js';

const PLANT = ['vegetarian', 'vegan', 'mediterranean'];

/** An ingredient by its numbers per 100 g: energy, protein, fat, carbohydrate. */
function ingredient(
  per100: [kcal: number, protein: number, fat: number, carbs: number],
  rest: Partial<FactsIngredient> = {},
): FactsIngredient {
  return {
    canonicalUnit: 'g',
    gramsPerPiece: null,
    density: null,
    caloriesPer100: per100[0],
    proteinPer100: per100[1],
    fatPer100: per100[2],
    carbsPer100: per100[3],
    fiberPer100: null,
    sugarsPer100: null,
    saltPer100: null,
    saturatedFatPer100: null,
    allergens: [],
    dietCompatibility: PLANT,
    ...rest,
  };
}

const oats = ingredient([379, 13, 7, 68], { allergens: ['gluten'] });
const banana = ingredient([89, 1, 0, 23]);
const oliveOil = ingredient([884, 0, 100, 0]);
const avocado = ingredient([160, 2, 15, 9]);
const tofu = ingredient([144, 17, 9, 3], { allergens: ['soy'] });
const milk = ingredient([61, 3, 3, 5], { allergens: ['dairy'], dietCompatibility: ['vegetarian'] });
const egg = ingredient([143, 13, 10, 1], {
  allergens: ['eggs'],
  dietCompatibility: ['vegetarian', 'mediterranean'],
  gramsPerPiece: 55,
});
const chicken = ingredient([120, 23, 3, 0], { dietCompatibility: ['mediterranean'] });
const bacon = ingredient([417, 13, 40, 1], { dietCompatibility: [] });
const rice = ingredient([360, 7, 1, 79]);

const g = (i: FactsIngredient, quantity: number): FactsLine => ({
  quantity,
  unit: 'g',
  ingredient: i,
});

describe('the nutrition of a recipe', () => {
  it('is the sum of its lines, per serving, in whole numbers', () => {
    const facts = recipeFacts([g(oats, 60), g(banana, 120)], 1);
    // 60 g oats: 227.4 kcal; 120 g banana: 106.8 kcal.
    expect(facts.perServing).toEqual({ calories: 334, protein: 9, fat: 4, carbs: 68 });
  });

  it('is divided by the servings', () => {
    const one = recipeFacts([g(rice, 200), g(chicken, 300)], 1);
    const four = recipeFacts([g(rice, 200), g(chicken, 300)], 4);
    expect(four.perServing.calories).toBe(Math.round(one.perServing.calories / 4));
  });

  it('converts a line written in pieces', () => {
    const facts = recipeFacts([{ quantity: 2, unit: 'piece', ingredient: egg }], 1);
    expect(facts.perServing.calories).toBe(Math.round((2 * 55 * 143) / 100));
  });

  it('gives the fibre, sugars, salt and saturated fat of a serving, at least so much where a line lacks one', () => {
    const labelled = {
      ...oats,
      fiberPer100: 10,
      sugarsPer100: 1,
      saltPer100: 0.02,
      saturatedFatPer100: 1.2,
    };
    const lines: FactsLine[] = [
      { quantity: 60, unit: 'g', ingredient: labelled },
      { quantity: 120, unit: 'g', ingredient: banana },
    ];
    expect(recipeFacts(lines.slice(0, 1), 2).labelPerServing).toEqual({
      fiber: { grams: 3, atLeast: false },
      sugars: { grams: 0.3, atLeast: false },
      salt: { grams: 0.01, atLeast: false },
      saturatedFat: { grams: 0.36, atLeast: false },
    });
    expect(recipeFacts(lines, 2).labelPerServing).toEqual({
      fiber: { grams: 3, atLeast: true },
      sugars: { grams: 0.3, atLeast: true },
      salt: { grams: 0.01, atLeast: true },
      saturatedFat: { grams: 0.36, atLeast: true },
    });
  });

  it('refuses a unit the ingredient cannot be converted from', () => {
    expect(() => recipeFacts([{ quantity: 2, unit: 'piece', ingredient: rice }], 1)).toThrow(
      UnitConversionError,
    );
  });
});

describe('the allergens of a recipe', () => {
  it('are those of all its ingredients, each once, in a fixed order', () => {
    const facts = recipeFacts([g(tofu, 100), g(oats, 50), g(milk, 100), g(tofu, 20)], 1);
    expect(facts.allergens).toEqual(['dairy', 'gluten', 'soy']);
  });

  it('are none when no ingredient has any', () => {
    expect(recipeFacts([g(rice, 100), g(banana, 100)], 1).allergens).toEqual([]);
  });
});

describe('the diets a recipe qualifies for', () => {
  it.each<[string, FactsLine[], string[]]>([
    [
      'plants only, mostly carbohydrate',
      [g(oats, 60), g(banana, 120)],
      ['vegetarian', 'vegan', 'mediterranean'],
    ],
    ['plants with milk: no longer vegan', [g(oats, 60), g(milk, 200)], ['vegetarian']],
    ['one egg among plants', [g(rice, 80), g(egg, 55)], ['vegetarian', 'mediterranean']],
    ['meat: neither vegetarian nor vegan', [g(rice, 80), g(chicken, 150)], ['mediterranean']],
    ['an ingredient no diet lists', [g(rice, 80), g(bacon, 50)], []],
    // 100 g chicken and 10 ml oil: no carbohydrate at all.
    [
      'meat and fat, no carbohydrate',
      [g(chicken, 100), g(oliveOil, 10)],
      ['mediterranean', 'low_carb', 'keto'],
    ],
    // Avocado alone: 36 of 160 kcal from carbohydrate, 22 %.
    [
      'low in carbohydrate but not ketogenic',
      [g(avocado, 100)],
      ['vegetarian', 'vegan', 'mediterranean', 'low_carb'],
    ],
    // Tofu and oil: 12 of 232 kcal from carbohydrate, 5 %.
    [
      'plants that are ketogenic',
      [g(tofu, 100), g(oliveOil, 10)],
      ['vegetarian', 'vegan', 'mediterranean', 'low_carb', 'keto'],
    ],
  ])('%s', (_name, lines, expected) => {
    expect(recipeFacts(lines, 1).dietTags).toEqual(expected);
  });

  it('draws the lines for carbohydrate under 10 % and under 26 % of the energy', () => {
    // 100 kcal each, with 2.4 g, 2.5 g, 6.4 g and 6.5 g of carbohydrate: 10 % itself is no longer ketogenic, 26 % no longer low.
    const at = (carbs: number) =>
      recipeFacts([g(ingredient([100, 0, 0, carbs], { dietCompatibility: [] }), 100)], 1).dietTags;
    expect(at(2.4)).toEqual(['low_carb', 'keto']);
    expect(at(2.5)).toEqual(['low_carb']);
    expect(at(6.4)).toEqual(['low_carb']);
    expect(at(6.5)).toEqual([]);
  });

  it('counts carbohydrate less the fibre that is known, over the energy as ever', () => {
    // 100 kcal with 3 g of carbohydrate: 12 % of the energy, 8 % once its 1 g of fibre is taken off.
    const food = (fiberPer100: number | null) =>
      ingredient([100, 0, 0, 3], { dietCompatibility: [], fiberPer100 });
    expect(recipeFacts([g(food(1), 100)], 1).dietTags).toEqual(['low_carb', 'keto']);
    expect(recipeFacts([g(food(null), 100)], 1).dietTags).toEqual(['low_carb']);
  });

  it('takes off only the fibre that is known: a food whose fibre is not known gives none', () => {
    // 200 kcal and 12 g of carbohydrate in all (24 %): the known 4 g of the first food bring it to 16 %, never under.
    const known = ingredient([100, 0, 0, 6], { dietCompatibility: [], fiberPer100: 4 });
    const unknown = ingredient([100, 0, 0, 6], { dietCompatibility: [] });
    expect(recipeFacts([g(known, 100), g(unknown, 100)], 1).dietTags).toEqual(['low_carb']);
    const both = ingredient([100, 0, 0, 6], { dietCompatibility: [], fiberPer100: 4 });
    // With both known, 4 g of carbohydrate are left of 200 kcal: 8 %, ketogenic.
    expect(recipeFacts([g(known, 100), g(both, 100)], 1).dietTags).toEqual(['low_carb', 'keto']);
  });

  it('never loses a tag for the fibre it holds', () => {
    const plain = [oats, banana, avocado, tofu, rice, milk, egg];
    for (const food of plain)
      for (const fibre of [0.5, 3, 7])
        expect(recipeFacts([g({ ...food, fiberPer100: fibre }, 100)], 1).dietTags).toEqual(
          expect.arrayContaining(recipeFacts([g(food, 100)], 1).dietTags),
        );
  });

  it('does not depend on how many servings the recipe makes or how big they are', () => {
    const lines = [g(chicken, 150), g(rice, 30), g(oliveOil, 10)];
    const doubled = lines.map((line) => ({ ...line, quantity: line.quantity * 2 }));
    expect(recipeFacts(doubled, 1).dietTags).toEqual(recipeFacts(lines, 1).dietTags);
    expect(recipeFacts(lines, 4).dietTags).toEqual(recipeFacts(lines, 1).dietTags);
  });

  it('are none for a recipe without ingredients or without energy', () => {
    expect(recipeFacts([], 1).dietTags).toEqual([]);
    expect(recipeFacts([g(ingredient([0, 0, 0, 0]), 100)], 1).dietTags).toEqual([]);
  });
});
