// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { noDayNutrients } from './nutrient-rows.js';
import { rankForDay, type SwapCandidate, type SwapDay } from './swap-rank.js';

/** The label a recipe keeps of a serving: every figure known and none unless given (null: not known). */
const label = (
  of: Partial<Record<'fiber' | 'sugars' | 'salt' | 'saturatedFat', number | null>>,
) => {
  const figure = (grams: number | null | undefined) =>
    grams === null ? null : { grams: grams ?? 0, atLeast: false };
  return {
    fiber: figure(of.fiber),
    sugars: figure(of.sugars),
    salt: figure(of.salt),
    saturatedFat: figure(of.saturatedFat),
  };
};

/** A lunch of 600 kcal, 30 g of protein, 20 of fat and 75 of carbohydrate, with the label given. */
const lunch = (
  id: string,
  of: Parameters<typeof label>[0] = {},
  over: Partial<SwapCandidate> = {},
) => ({
  id,
  caloriesPerServing: 600,
  proteinPerServing: 30,
  fatPerServing: 20,
  carbsPerServing: 75,
  labelPerServing: label(of),
  ...over,
});

/** A day of 2000 kcal aiming at 100 g of protein, 67 of fat and 250 of carbohydrate, of which 1400 kcal are on it. */
const day = (over: Partial<SwapDay> = {}): SwapDay => ({
  dietType: 'balanced',
  rest: { calories: 1400, protein: 70, fat: 47, carbs: 175, fiber: 20 },
  nutrients: noDayNutrients(),
  aim: { protein: 100, fat: 67, carbs: 250 },
  target: 2000,
  held: 600,
  ...over,
});
/** The rest of a day that holds `salt` grams of salt. */
const salty = (salt: number): SwapDay['nutrients'] => {
  const nutrients = noDayNutrients();
  nutrients.salt.grams = salt;
  nutrients.fiber.grams = 25;
  return nutrients;
};
const ids = (ranked: { id: string }[]) => ranked.map((recipe) => recipe.id);

describe('the order a swap offers recipes in', () => {
  it('puts first the one that brings the day nearer what it aims at, where the labels are alike', () => {
    const near = lunch('b-near');
    const far = lunch('a-far', {}, { proteinPerServing: 10, carbsPerServing: 95 });

    expect(ids(rankForDay(day(), [far, near]))).toEqual(['b-near', 'a-far']);
  });

  it('puts first the one that keeps a salty day to its salt, where the macros are alike', () => {
    const plain = lunch('b-plain', { salt: 0.4, fiber: 6 });
    const briny = lunch('a-briny', { salt: 3, fiber: 6 });

    expect(ids(rankForDay(day({ nutrients: salty(3.5) }), [briny, plain]))).toEqual([
      'b-plain',
      'a-briny',
    ]);
  });

  it('never takes a figure that is not known as none', () => {
    const known = lunch('b-known', { salt: 0.4, fiber: 6 });
    const unknown = lunch('a-unknown', { salt: null, fiber: 6 });

    // Taken as the limit allows, its 600 kcal hold 1.5 g: beside 4 g, over the day's 5 g; the known one keeps to it.
    expect(ids(rankForDay(day({ nutrients: salty(4) }), [unknown, known]))).toEqual([
      'b-known',
      'a-unknown',
    ]);
  });

  it("keeps the day to the profile's own limit where it sets one", () => {
    // A day of 1.5 g of salt keeps to where the limit starts, 5 g, with either; to the profile's 2 g, only with the plain one.
    const plain = lunch('b-plain', { salt: 0.4, fiber: 6 });
    const briny = lunch('a-briny', { salt: 1.2, fiber: 6 });

    expect(ids(rankForDay(day({ nutrients: salty(1.5) }), [briny, plain]))).toEqual([
      'a-briny',
      'b-plain',
    ]);
    expect(
      ids(
        rankForDay(
          day({
            nutrients: salty(1.5),
            limits: {
              saltAtMost: 2,
              fiberAtLeast: null,
              saturatedFatAtMost: null,
              sugarsAtMost: null,
            },
          }),
          [briny, plain],
        ),
      ),
    ).toEqual(['b-plain', 'a-briny']);
  });

  it('keeps an order that is the same on every instance for recipes alike', () => {
    expect(ids(rankForDay(day(), [lunch('c'), lunch('a'), lunch('b')]))).toEqual(['a', 'b', 'c']);
  });
});

describe('the order a swap offers recipes in, by the kinds of the day', () => {
  it('puts first the one that keeps fat under its most, where by aims the two are as far', () => {
    // Each takes the day 8 g of fat and 18 g of carbohydrate off its aim, the other way round: by aims alike, the first
    // by its id first; under a most of fat the fat over counts whole, the fat under half.
    const fatty = lunch('a-fatty', {}, { fatPerServing: 28, carbsPerServing: 57 });
    const lean = lunch('b-lean', {}, { fatPerServing: 12, carbsPerServing: 93 });
    expect(ids(rankForDay(day(), [lean, fatty]))).toEqual(['a-fatty', 'b-lean']);
    const kinds = { protein: 'aim', fat: 'most', carbs: 'aim' } as const;
    expect(ids(rankForDay(day({ kinds }), [fatty, lean]))).toEqual(['b-lean', 'a-fatty']);
  });
});
