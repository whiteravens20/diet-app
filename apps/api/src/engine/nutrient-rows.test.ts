// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { labelLimitStart, type LabelNutrient } from '@diet-app/shared';
import { describe, expect, it } from 'vitest';
import {
  averageDensities,
  dayRows,
  heldApart,
  heldOf,
  holdNutrients,
  keptNutrients,
  noDayNutrients,
  NUTRIENT_ROWS,
  nutrientsFit,
  recipeNutrients,
  rowLimits,
  type NutrientFigures,
  type NutrientRow,
} from './nutrient-rows.js';

/** The rows with only `nutrient` weighed, at `weight`. */
const only = (nutrient: LabelNutrient, weight = 1): NutrientRow[] =>
  NUTRIENT_ROWS.map((row) => ({ ...row, weight: row.nutrient === nutrient ? weight : 0 }));

/** Figures of a serving, every one known and none unless given. */
const figures = (
  of: Partial<Record<LabelNutrient, { grams: number; unknown: number }>>,
): NutrientFigures => ({
  fiber: { grams: 0, unknown: 0 },
  sugars: { grams: 0, unknown: 0 },
  salt: { grams: 0, unknown: 0 },
  saturatedFat: { grams: 0, unknown: 0 },
  ...of,
});

const TARGET = 2000;
/** The fit of one meal of `calories` on a day that holds `day` so far, of `dayKcal`; the diet's recipes hold `averages`. */
const fitOf = (
  rows: NutrientRow[],
  meal: NutrientFigures | undefined,
  calories: number,
  day = noDayNutrients(),
  dayKcal = 0,
  averages: (number | null)[] = rows.map(() => null),
) =>
  nutrientsFit(
    rows,
    dayRows(rows, TARGET, undefined, averages),
    day,
    { figures: meal, calories, factor: 1 },
    dayKcal + calories,
  );

describe('the limits the rows keep a day to', () => {
  it("are the profile's own where it sets them, and where each starts where it does not", () => {
    const limits = rowLimits(NUTRIENT_ROWS, 2000, {
      saltAtMost: 3,
      fiberAtLeast: null,
      saturatedFatAtMost: null,
      sugarsAtMost: 50,
    });
    const of = (nutrient: LabelNutrient) =>
      limits[NUTRIENT_ROWS.findIndex((row) => row.nutrient === nutrient)];
    expect(of('salt')).toBe(3);
    expect(of('sugars')).toBe(50);
    expect(of('fiber')).toBe(labelLimitStart('fiberAtLeast', 2000));
    expect(of('saturatedFat')).toBe(labelLimitStart('saturatedFatAtMost', 2000));
  });

  it("hold saturated fat to a tenth of the day's energy, whatever its target", () => {
    const at = (target: number) =>
      rowLimits(NUTRIENT_ROWS, target, undefined)[
        NUTRIENT_ROWS.findIndex((row) => row.nutrient === 'saturatedFat')
      ];
    expect(at(1400)).toBe(16);
    expect(at(2800)).toBe(31);
  });
});

describe('how well a day with a meal on it keeps to a row', () => {
  it("is the whole of the row's weight where the day keeps to its share of the limit", () => {
    // 500 kcal are a quarter of the day: a quarter of 5 g of salt is 1.25 g.
    expect(
      fitOf(only('salt', 0.4), figures({ salt: { grams: 1.25, unknown: 0 } }), 500),
    ).toBeCloseTo(0.4);
  });

  it('is the share of the limit the day holds where it holds more than a most', () => {
    expect(fitOf(only('salt'), figures({ salt: { grams: 2.5, unknown: 0 } }), 500)).toBeCloseTo(
      0.5,
    );
  });

  it("holds the first meal of a day to its share: 3 g of salt are under the day's 5 g, and over a quarter of them", () => {
    expect(fitOf(only('salt'), figures({ salt: { grams: 3, unknown: 0 } }), 500)).toBeLessThan(0.5);
  });

  it('is the share of a least the day reaches where it reaches less', () => {
    const fibre = only('fiber');
    // A quarter of 25 g of fibre is 6.25 g.
    expect(fitOf(fibre, figures({ fiber: { grams: 6.25, unknown: 0 } }), 500)).toBeCloseTo(1);
    expect(fitOf(fibre, figures({ fiber: { grams: 3.125, unknown: 0 } }), 500)).toBeCloseTo(0.5);
    expect(fitOf(fibre, figures({ fiber: { grams: 0, unknown: 0 } }), 500)).toBeCloseTo(0);
  });

  it('counts what the meals before hold with the meal', () => {
    const day = noDayNutrients();
    holdNutrients(day, figures({ salt: { grams: 4, unknown: 0 } }), 500, 1);
    // 4.5 g in 1000 kcal, held to 2.5 g.
    expect(
      fitOf(only('salt'), figures({ salt: { grams: 0.5, unknown: 0 } }), 500, day, 500),
    ).toBeCloseTo(2.5 / 4.5);
  });

  it("takes a figure that is not known as on the limit where the diet's recipes keep to it on average", () => {
    expect(fitOf(only('salt'), figures({ salt: { grams: 0, unknown: 1 } }), 500)).toBeCloseTo(1);
    expect(fitOf(only('fiber'), figures({ fiber: { grams: 0, unknown: 1 } }), 500)).toBeCloseTo(1);
    expect(fitOf(only('salt'), undefined, 500)).toBeCloseTo(1);
  });

  it('never gives a meal whose figure is not known more than one whose figure is known and keeps to the limit', () => {
    for (const [nutrient, kept, low] of [
      ['salt', 4, 0.5],
      ['sugars', 80, 5],
      ['saturatedFat', 25, 2],
    ] as const) {
      const day = noDayNutrients();
      holdNutrients(day, figures({ [nutrient]: { grams: kept, unknown: 0 } }), 500, 1);
      const rows = only(nutrient);
      const unknown = fitOf(rows, figures({ [nutrient]: { grams: 0, unknown: 1 } }), 500, day, 500);
      const known = fitOf(rows, figures({ [nutrient]: { grams: low, unknown: 0 } }), 500, day, 500);
      expect(known, nutrient).toBeGreaterThan(unknown);
    }
    const short = noDayNutrients();
    holdNutrients(short, figures({ fiber: { grams: 1, unknown: 0 } }), 500, 1);
    const unknown = fitOf(
      only('fiber'),
      figures({ fiber: { grams: 0, unknown: 1 } }),
      500,
      short,
      500,
    );
    const known = fitOf(
      only('fiber'),
      figures({ fiber: { grams: 9, unknown: 0 } }),
      500,
      short,
      500,
    );
    expect(known).toBeGreaterThan(unknown);
  });

  it("takes a figure that is not known as the diet's recipes hold it on average where that is the worse for the day", () => {
    const fibre = only('fiber');
    const atFibre = NUTRIENT_ROWS.findIndex((row) => row.nutrient === 'fiber');
    // Recipes of 0.5 g of fibre a 100 kcal against the limit's 1.25 g: what is not known is taken as theirs.
    const poor = fibre.map((_, index) => (index === atFibre ? 0.005 : null));
    expect(
      fitOf(fibre, figures({ fiber: { grams: 0, unknown: 1 } }), 500, noDayNutrients(), 0, poor),
    ).toBeCloseTo(0.4);
    // Recipes richer than the limit: what is not known is taken as the limit, no more.
    const rich = fibre.map((_, index) => (index === atFibre ? 0.03 : null));
    const short = noDayNutrients();
    holdNutrients(short, figures({ fiber: { grams: 1, unknown: 0 } }), 500, 1);
    expect(
      fitOf(fibre, figures({ fiber: { grams: 0, unknown: 1 } }), 500, short, 500, rich),
    ).toBeCloseTo((1 + 6.25) / 12.5);
    const salt = only('salt');
    const atSalt = NUTRIENT_ROWS.findIndex((row) => row.nutrient === 'salt');
    // Recipes saltier than the limit: what is not known is taken as theirs; less salty ones leave it at the limit.
    const salty = salt.map((_, index) => (index === atSalt ? 0.005 : null));
    expect(
      fitOf(salt, figures({ salt: { grams: 0, unknown: 1 } }), 500, noDayNutrients(), 0, salty),
    ).toBeCloseTo(0.5);
    const plain = salt.map((_, index) => (index === atSalt ? 0.001 : null));
    expect(
      fitOf(salt, figures({ salt: { grams: 0, unknown: 1 } }), 500, noDayNutrients(), 0, plain),
    ).toBeCloseTo(1);
  });

  it("never gives a meal whose figure is not known more than the diet's recipes would on average", () => {
    const fibre = only('fiber');
    const atFibre = NUTRIENT_ROWS.findIndex((row) => row.nutrient === 'fiber');
    const poor = fibre.map((_, index) => (index === atFibre ? 0.005 : null));
    const unknown = fitOf(
      fibre,
      figures({ fiber: { grams: 0, unknown: 1 } }),
      500,
      noDayNutrients(),
      0,
      poor,
    );
    // A known recipe of the diet that holds a little more than they do on average.
    const known = fitOf(
      fibre,
      figures({ fiber: { grams: 3, unknown: 0 } }),
      500,
      noDayNutrients(),
      0,
      poor,
    );
    expect(known).toBeGreaterThan(unknown);
  });

  it('takes the part of a meal whose figure is not known as on the limit, and the rest as it is', () => {
    // Half of 500 kcal known with 2.5 g, the other half on the limit: 0.625 g more, against 1.25 g.
    expect(fitOf(only('salt'), figures({ salt: { grams: 2.5, unknown: 0.5 } }), 500)).toBeCloseTo(
      1.25 / 3.125,
    );
  });

  it('is nothing where no row weighs anything', () => {
    const none = NUTRIENT_ROWS.map((row) => ({ ...row, weight: 0 }));
    expect(fitOf(none, figures({ salt: { grams: 30, unknown: 0 } }), 500)).toBe(0);
  });

  it('adds up the rows, each by its weight', () => {
    const rows = NUTRIENT_ROWS.map((row) => ({
      ...row,
      weight: row.nutrient === 'salt' ? 1 : row.nutrient === 'fiber' ? 2 : 0,
    }));
    const meal = figures({
      salt: { grams: 2.5, unknown: 0 },
      fiber: { grams: 3.125, unknown: 0 },
    });
    expect(fitOf(rows, meal, 500)).toBeCloseTo(0.5 + 2 * 0.5);
  });
});

describe("what the diet's recipes hold on average", () => {
  it('is what their known parts hold, a recipe counting by the energy of its serving', () => {
    const salt = only('salt');
    const atSalt = NUTRIENT_ROWS.findIndex((row) => row.nutrient === 'salt');
    const averages = averageDensities(salt, [
      { caloriesPerServing: 400, nutrients: figures({ salt: { grams: 2, unknown: 0 } }) },
      // Half known: 1 g in the 300 kcal known.
      { caloriesPerServing: 600, nutrients: figures({ salt: { grams: 1, unknown: 0.5 } }) },
      { caloriesPerServing: 500, nutrients: figures({ salt: { grams: 0, unknown: 1 } }) },
      { caloriesPerServing: 500 },
    ]);
    expect(averages[atSalt]).toBeCloseTo(3 / 700);
  });

  it('is nothing for a nutrient of which nothing is known', () => {
    const averages = averageDensities(only('salt'), [{ caloriesPerServing: 500 }]);
    expect(averages.every((average) => average === null)).toBe(true);
  });
});

describe('the figures of a recipe the rows weigh', () => {
  const food = (
    caloriesPer100: number,
    of: Partial<
      Record<'fiberPer100' | 'sugarsPer100' | 'saltPer100' | 'saturatedFatPer100', number | null>
    >,
  ) => ({
    canonicalUnit: 'g' as const,
    gramsPerPiece: null,
    density: null,
    caloriesPer100,
    fiberPer100: of.fiberPer100,
    sugarsPer100: of.sugarsPer100,
    saltPer100: of.saltPer100,
    saturatedFatPer100: of.saturatedFatPer100,
  });
  const all = { fiberPer100: 1, sugarsPer100: 1, saltPer100: 1, saturatedFatPer100: 1 };
  const label = (atLeast: LabelNutrient[], none: LabelNutrient[] = []) =>
    Object.fromEntries(
      (['fiber', 'sugars', 'salt', 'saturatedFat'] as const).map((nutrient) => [
        nutrient,
        none.includes(nutrient) ? null : { grams: 2, atLeast: atLeast.includes(nutrient) },
      ]),
    );

  it('are nothing where the recipe keeps no label', () => {
    expect(recipeNutrients(null, [])).toBeUndefined();
  });

  it('take the grams of its label, known wholly where the label says so', () => {
    const got = recipeNutrients(label([]), [
      { quantity: 100, unit: 'g', ingredient: food(100, all) },
    ]);
    expect(got?.salt).toEqual({ grams: 2, unknown: 0 });
  });

  it('take a figure no part of which is known as not known at all', () => {
    const got = recipeNutrients(label([], ['sugars']), [
      { quantity: 100, unit: 'g', ingredient: food(100, all) },
    ]);
    expect(got?.sugars).toEqual({ grams: 0, unknown: 1 });
  });

  it('take of a figure that is only a part the share of the energy whose foods give none', () => {
    const got = recipeNutrients(label(['sugars']), [
      { quantity: 100, unit: 'g', ingredient: food(300, all) },
      { quantity: 100, unit: 'g', ingredient: food(100, { ...all, sugarsPer100: null }) },
    ]);
    expect(got?.sugars.grams).toBe(2);
    expect(got?.sugars.unknown).toBeCloseTo(0.25);
  });

  it('count a line whose unit cannot be converted for nothing', () => {
    const got = recipeNutrients(label(['sugars']), [
      { quantity: 100, unit: 'g', ingredient: food(300, all) },
      { quantity: 1, unit: 'piece', ingredient: food(100, { ...all, sugarsPer100: null }) },
      { quantity: 100, unit: 'g', ingredient: food(100, { ...all, sugarsPer100: null }) },
    ]);
    expect(got?.sugars.unknown).toBeCloseTo(0.25);
  });
});

describe('what a meal on a day already holds', () => {
  it("is not known at all without a label, as a meal of one's own", () => {
    expect(keptNutrients(undefined).salt).toEqual({ grams: 0, unknown: 1 });
  });

  it('takes of a figure that is only a part the share its recipe leaves unknown', () => {
    const got = keptNutrients(
      {
        fiber: { grams: 3, atLeast: false },
        sugars: { grams: 7, atLeast: true },
        salt: null,
        saturatedFat: { grams: 1, atLeast: false },
      },
      figures({ sugars: { grams: 1, unknown: 0.4 } }),
    );
    expect(got.fiber).toEqual({ grams: 3, unknown: 0 });
    expect(got.sugars).toEqual({ grams: 7, unknown: 0.4 });
    expect(got.salt).toEqual({ grams: 0, unknown: 1 });
  });
});

describe('what a day holds of parts held apart', () => {
  it('adds the grams of each figure, and of one known only in part what is known of it', () => {
    const got = heldApart([
      {
        calories: 300,
        label: {
          fiber: { grams: 3, atLeast: false },
          sugars: { grams: 5, atLeast: false },
          salt: { grams: 1.5, atLeast: false },
          saturatedFat: { grams: 1, atLeast: false },
        },
      },
      {
        calories: 200,
        label: {
          fiber: { grams: 2, atLeast: false },
          sugars: { grams: 2, atLeast: true },
          salt: { grams: 0.5, atLeast: false },
          saturatedFat: { grams: 0.4, atLeast: false },
        },
      },
    ]);
    expect(got).toEqual({
      calories: 500,
      grams: { fiber: 5, sugars: 7, salt: 2, saturatedFat: 1.4 },
      unknownKcal: { fiber: 0, sugars: 0, salt: 0, saturatedFat: 0 },
    });
  });

  it('counts the whole energy of a part that knows nothing of a figure as not known, never as none', () => {
    const got = heldApart([
      {
        calories: 300,
        label: {
          fiber: { grams: 3, atLeast: false },
          sugars: { grams: 5, atLeast: false },
          salt: { grams: 1.5, atLeast: false },
          saturatedFat: { grams: 1, atLeast: false },
        },
      },
      {
        calories: 400,
        label: {
          fiber: null,
          sugars: { grams: 2, atLeast: false },
          salt: null,
          saturatedFat: null,
        },
      },
    ]);
    expect(got.calories).toBe(700);
    expect(got.grams).toEqual({ fiber: 3, sugars: 7, salt: 1.5, saturatedFat: 1 });
    expect(got.unknownKcal).toEqual({ fiber: 400, sugars: 0, salt: 400, saturatedFat: 400 });
    // Which the day takes at the limit: 1 g of salt more in 400 kcal of a day of 5 g in 2000.
    const day = noDayNutrients();
    day.salt.grams += got.grams.salt;
    day.salt.unknownKcal += got.unknownKcal.salt;
    const rows = only('salt');
    const salt = rows.findIndex((row) => row.nutrient === 'salt');
    expect(
      heldOf(
        day,
        salt,
        rows[salt]!,
        dayRows(
          rows,
          TARGET,
          undefined,
          rows.map(() => null),
        ),
      ),
    ).toBeCloseTo(2.5);
  });

  it('counts of a figure known only in part the energy its foods give none of as not known, never more than the part', () => {
    const got = heldApart([
      {
        calories: 400,
        label: {
          fiber: { grams: 4, atLeast: true },
          sugars: { grams: 6, atLeast: false },
          salt: { grams: 1, atLeast: true },
          saturatedFat: null,
        },
        unknownKcal: { fiber: 100, sugars: 50, salt: 900, saturatedFat: 30 },
      },
    ]);
    expect(got.grams).toEqual({ fiber: 4, sugars: 6, salt: 1, saturatedFat: 0 });
    // A figure known whole has no part not known, and one not known at all counts its whole part, whatever is said.
    expect(got.unknownKcal).toEqual({ fiber: 100, sugars: 0, salt: 400, saturatedFat: 400 });
  });

  it('is nothing of no parts', () => {
    expect(heldApart([])).toEqual({
      calories: 0,
      grams: { fiber: 0, sugars: 0, salt: 0, saturatedFat: 0 },
      unknownKcal: { fiber: 0, sugars: 0, salt: 0, saturatedFat: 0 },
    });
  });
});
