// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The nutrients besides protein, fat and carbohydrate that the planner weighs, one row each, on every diet: which
 * way a day is to keep to it, the limit of the profile it keeps to (the profile's own where it sets one, else where
 * that limit starts: `labelLimitStart`), and how much it weighs in the choice of a meal beside the macros, waste
 * and variety. A new nutrient is a figure of the catalogue and a row here, not a new path.
 *
 * A meal is weighed with the day so far, as the macros are: the day is held to the share of its limit that the
 * energy it holds is of its target, so the first meal of a day is weighed as much as the last. What a food gives
 * no figure for is never taken for none: it counts as the limit allows, or as the recipes of the plan's diet hold
 * it on average, whichever is the worse for the day (`dayRows`), so a recipe never gains by a figure that is not
 * known, neither over one that keeps to the limit nor over what the diet's other recipes hold.
 */
import {
  labelLimitStart,
  type LabelLimits,
  type LabelNutrient,
  type LabelTotals,
} from '@diet-app/shared';
import { storedTotals, type LabelPer100 } from './label-totals.js';
import { toCanonical, UnitConversionError, type ConvertibleIngredient } from './units.js';

export interface NutrientRow {
  nutrient: LabelNutrient;
  /** The profile's limit of it, in grams a day: the row keeps to it where it is set, and to where it starts where not. */
  limit: keyof LabelLimits;
  /** Whether a day is to hold at least as much as the limit, or at most. */
  direction: 'atLeast' | 'atMost';
  /** What a day that keeps to the row is worth in the score of a meal, beside the other terms (`SCORE_WEIGHTS`). */
  weight: number;
}

/**
 * Chosen with `scripts/tune-nutrient-weights.ts` on the base catalogue of 183 recipes, at 2000 kcal, beside the hold
 * of protein (`SCORE_WEIGHTS.proteinHold`): at half a point each, the days of a week that keep to all four come to
 * 68 % from 50 % on average over the diets, and salt is over its limit on at most 39 % of days, from up to 76 %; a
 * keto week has a sixth fewer recipes, a low-carb week a seventh, a high-protein week 7 % and every other diet at most
 * 5 % fewer, and keto and low-carb days keep to their band of carbohydrate more often. Keto keeps to all four on
 * almost no day at any weight: its recipes hold too much saturated fat.
 */
export const NUTRIENT_ROWS: readonly NutrientRow[] = [
  { nutrient: 'fiber', limit: 'fiberAtLeast', direction: 'atLeast', weight: 0.5 },
  { nutrient: 'saturatedFat', limit: 'saturatedFatAtMost', direction: 'atMost', weight: 0.5 },
  { nutrient: 'salt', limit: 'saltAtMost', direction: 'atMost', weight: 0.5 },
  { nutrient: 'sugars', limit: 'sugarsAtMost', direction: 'atMost', weight: 0.5 },
];

/** Of each nutrient, what a serving's known parts hold, in grams, and the share of its energy whose foods give no figure. */
export type NutrientFigures = Readonly<Record<LabelNutrient, { grams: number; unknown: number }>>;

const NUTRIENTS: readonly LabelNutrient[] = ['fiber', 'sugars', 'salt', 'saturatedFat'];
const PER_100: Record<LabelNutrient, keyof LabelPer100> = {
  fiber: 'fiberPer100',
  sugars: 'sugarsPer100',
  salt: 'saltPer100',
  saturatedFat: 'saturatedFatPer100',
};

/**
 * The figures of a recipe's serving the rows weigh: the grams of its stored label, and of a figure that is only
 * a part (`atLeast`) the share of the recipe's energy whose foods give none, from its lines. A line whose unit
 * cannot be converted counts for nothing. Nothing where the recipe keeps no label.
 */
export function recipeNutrients(
  labelPerServing: unknown,
  lines: readonly {
    quantity: number;
    unit: Parameters<typeof toCanonical>[1];
    ingredient: ConvertibleIngredient & LabelPer100 & { caloriesPer100: number };
  }[],
): NutrientFigures | undefined {
  const serving = storedTotals(labelPerServing);
  if (!serving) return undefined;
  let energy = 0;
  const unknownEnergy: Record<LabelNutrient, number> = {
    fiber: 0,
    sugars: 0,
    salt: 0,
    saturatedFat: 0,
  };
  for (const line of lines) {
    let canonical: number;
    try {
      canonical = toCanonical(line.quantity, line.unit, line.ingredient);
    } catch (err) {
      if (!(err instanceof UnitConversionError)) throw err;
      continue;
    }
    const kcal = (line.ingredient.caloriesPer100 * canonical) / 100;
    energy += kcal;
    for (const nutrient of NUTRIENTS) {
      const per100 = line.ingredient[PER_100[nutrient]];
      if (per100 === null || per100 === undefined) unknownEnergy[nutrient] += kcal;
    }
  }
  const figure = (nutrient: LabelNutrient) => {
    const known = serving[nutrient];
    if (known === null) return { grams: 0, unknown: 1 };
    if (!known.atLeast) return { grams: known.grams, unknown: 0 };
    return { grams: known.grams, unknown: energy > 0 ? unknownEnergy[nutrient] / energy : 1 };
  };
  return {
    fiber: figure('fiber'),
    sugars: figure('sugars'),
    salt: figure('salt'),
    saturatedFat: figure('saturatedFat'),
  };
}

/**
 * A part of a meal on a day held apart from its label (`KeptMeal.apart`): what the day knows of it, and the energy of
 * it whose figure is not known.
 */
export interface HeldApart {
  calories: number;
  grams: Record<LabelNutrient, number>;
  unknownKcal: Record<LabelNutrient, number>;
}

/**
 * `parts`, each its energy and its label, as a day holds them: a figure adds its grams, and one known only in part
 * what is known of it and the energy of the part whose foods give none (`unknownKcal`, where it is worked out; else
 * none, as of a kept meal whose recipe's own figures are not at hand, `keptNutrients`); a figure not known at all
 * counts the whole energy of its part as not known, which the rows take at the worse of the limit and the diet's
 * average (`dayRows`), never as nothing.
 */
export function heldApart(
  parts: readonly {
    calories: number;
    label: LabelTotals;
    unknownKcal?: Readonly<Record<LabelNutrient, number>>;
  }[],
): HeldApart {
  const none = (): Record<LabelNutrient, number> => ({
    fiber: 0,
    sugars: 0,
    salt: 0,
    saturatedFat: 0,
  });
  const apart: HeldApart = { calories: 0, grams: none(), unknownKcal: none() };
  for (const part of parts) {
    apart.calories += part.calories;
    for (const nutrient of NUTRIENTS) {
      const figure = part.label[nutrient];
      if (figure === null) apart.unknownKcal[nutrient] += part.calories;
      else {
        apart.grams[nutrient] += figure.grams;
        if (figure.atLeast)
          apart.unknownKcal[nutrient] += Math.min(part.calories, part.unknownKcal?.[nutrient] ?? 0);
      }
    }
  }
  return apart;
}

/**
 * What a meal that is on a day already holds of each nutrient: its label's grams, and of a figure that is only a
 * part the share its recipe leaves unknown (`share`, from the recipe's own figures where they are at hand, else none).
 * A meal without a label, as a meal of one's own, is not known at all.
 */
export function keptNutrients(
  label: LabelTotals | undefined,
  share?: NutrientFigures,
): NutrientFigures {
  const figure = (nutrient: LabelNutrient) => {
    const known = label?.[nutrient] ?? null;
    if (known === null) return { grams: 0, unknown: 1 };
    return { grams: known.grams, unknown: known.atLeast ? (share?.[nutrient].unknown ?? 0) : 0 };
  };
  return {
    fiber: figure('fiber'),
    sugars: figure('sugars'),
    salt: figure('salt'),
    saturatedFat: figure('saturatedFat'),
  };
}

/** What a day holds so far of each nutrient: the grams known, and the energy of its parts whose figure is not known. */
export type DayNutrients = Record<LabelNutrient, { grams: number; unknownKcal: number }>;

export const noDayNutrients = (): DayNutrients => ({
  fiber: { grams: 0, unknownKcal: 0 },
  sugars: { grams: 0, unknownKcal: 0 },
  salt: { grams: 0, unknownKcal: 0 },
  saturatedFat: { grams: 0, unknownKcal: 0 },
});

/** Adds to a day what a meal of `calories` holds, `factor` times its figures (servings of a recipe, or one meal). */
export function holdNutrients(
  day: DayNutrients,
  figures: NutrientFigures | undefined,
  calories: number,
  factor: number,
): void {
  for (const nutrient of NUTRIENTS) {
    const figure = figures?.[nutrient];
    day[nutrient].grams += (figure?.grams ?? 0) * factor;
    day[nutrient].unknownKcal += (figure?.unknown ?? 1) * calories;
  }
}

/** Each row's limit for a day of `target` kcal, in grams: the profile's own where it sets one, else where it starts. */
export function rowLimits(
  rows: readonly NutrientRow[],
  target: number,
  limits: Partial<LabelLimits> | undefined,
): number[] {
  return rows.map((row) => limits?.[row.limit] ?? labelLimitStart(row.limit, target));
}

/**
 * What the known parts of `recipes` hold of each row's nutrient on average, in grams a kcal, a recipe counting by
 * the energy of a serving: null for a row of whose nutrient nothing is known.
 */
export function averageDensities(
  rows: readonly NutrientRow[],
  recipes: readonly { caloriesPerServing: number; nutrients?: NutrientFigures }[],
): (number | null)[] {
  return rows.map((row) => {
    let grams = 0;
    let kcal = 0;
    for (const recipe of recipes) {
      const figure = recipe.nutrients?.[row.nutrient];
      if (!figure || figure.unknown >= 1) continue;
      grams += figure.grams;
      kcal += recipe.caloriesPerServing * (1 - figure.unknown);
    }
    return kcal > 0 ? grams / kcal : null;
  });
}

/** What a day of `target` kcal keeps each row to, and what a part of it whose figure is not known is taken to hold. */
export interface DayRows {
  target: number;
  /** In grams a day (`rowLimits`). */
  limits: readonly number[];
  /** In grams a kcal: as the limit allows, or as the diet's recipes hold it on average (`averageDensities`), whichever is the worse for the day. */
  unknownPerKcal: readonly number[];
}

export function dayRows(
  rows: readonly NutrientRow[],
  target: number,
  limits: Partial<LabelLimits> | undefined,
  averages: readonly (number | null)[],
): DayRows {
  const own = rowLimits(rows, target, limits);
  return {
    target,
    limits: own,
    unknownPerKcal: rows.map((row, index) => {
      const atLimit = target > 0 ? own[index]! / target : 0;
      const average = averages[index];
      if (average === null || average === undefined) return atLimit;
      return row.direction === 'atLeast' ? Math.min(atLimit, average) : Math.max(atLimit, average);
    }),
  };
}

/** What a day holds of a row's nutrient, as the planner counts it: what is known, and what is not known as `DayRows` takes it. */
export function heldOf(day: DayNutrients, index: number, row: NutrientRow, of: DayRows): number {
  return day[row.nutrient].grams + day[row.nutrient].unknownKcal * of.unknownPerKcal[index]!;
}

/**
 * How well the day so far with a meal on it keeps to the rows, weighted: each row from 1 (kept) down, as the
 * share of its limit by which the day misses it (half at twice a most, or at half a least). The day is held to the
 * share of each limit that `kcal`, the energy it would hold, is of the day's target. Nothing where no row weighs
 * anything or the day has no target.
 */
export function nutrientsFit(
  rows: readonly NutrientRow[],
  of: DayRows,
  day: DayNutrients,
  meal: { figures: NutrientFigures | undefined; calories: number; factor: number },
  kcal: number,
): number {
  const { target } = of;
  if (target <= 0 || kcal <= 0) return 0;
  let sum = 0;
  for (const [index, row] of rows.entries()) {
    if (row.weight === 0) continue;
    const perKcal = of.limits[index]! / target;
    const figure = meal.figures?.[row.nutrient];
    const known = day[row.nutrient].grams + (figure?.grams ?? 0) * meal.factor;
    const unknownKcal = day[row.nutrient].unknownKcal + (figure?.unknown ?? 1) * meal.calories;
    const held = known + unknownKcal * of.unknownPerKcal[index]!;
    const aim = kcal * perKcal;
    const fit =
      row.direction === 'atMost'
        ? held <= aim
          ? 1
          : aim / held
        : held >= aim
          ? 1
          : aim > 0
            ? held / aim
            : 1;
    sum += row.weight * fit;
  }
  return sum;
}
