// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The recipes a meal may be swapped for, in the order a swap offers them: the day with each in the meal's place, as
 * near the split it aims at and the limits of its label as the planner weighs a meal (`SCORE_WEIGHTS.macroFit`,
 * `NUTRIENT_ROWS`), the best first. The engine picks from the best of them, and a model is shown the first.
 *
 * Pure.
 */
import {
  KCAL_PER_GRAM,
  type DietType,
  type LabelLimits,
  type MacroKinds,
  type Macros,
} from '@diet-app/shared';
import { knownFiber, storedTotals } from './label-totals.js';
import { countedMacros } from './nutrition.js';
import {
  averageDensities,
  dayRows,
  NUTRIENT_ROWS,
  nutrientsFit,
  type DayNutrients,
  type NutrientFigures,
} from './nutrient-rows.js';
import { fitServings, SCORE_WEIGHTS } from './optimizer.js';
import { energyAway } from './rebalance.js';

/** The day a meal is swapped on, without the meal. */
export interface SwapDay {
  dietType: DietType;
  /** What the rest of the day holds: its other meals and what its diary holds as eaten, with the fibre its diet counts. */
  rest: Macros & { calories: number; fiber: number };
  /** Of fibre, sugars, salt and saturated fat, what the rest of the day holds, as the planner counts a day. */
  nutrients: DayNutrients;
  /** What the day aims at, and how its macros are judged against it (`energyAway`); no kinds for aims alone. */
  aim: Macros;
  kinds?: MacroKinds | null;
  /** Its calorie target. */
  target: number;
  /** The profile's own limits of the label, where it sets them. */
  limits?: Partial<LabelLimits>;
  /** The energy the meal holds now, which a recipe in its place is sized to. */
  held: number;
}

/** A recipe as far as its place in a day goes. */
export interface SwapCandidate {
  id: string;
  caloriesPerServing: number;
  proteinPerServing: number;
  fatPerServing: number;
  carbsPerServing: number;
  /** Its stored label. */
  labelPerServing: unknown;
}

/** A day this far from what it aims at, as a share of its energy, or further, gets nothing for it, as in the planner. */
const MACRO_REACH = 0.5;

/** A recipe's figures from its stored label: a figure known only in part counts what is known of it. */
function figuresOf(labelPerServing: unknown): NutrientFigures | undefined {
  const serving = storedTotals(labelPerServing);
  if (!serving) return undefined;
  const figure = (known: (typeof serving)[keyof typeof serving]) =>
    known === null ? { grams: 0, unknown: 1 } : { grams: known.grams, unknown: 0 };
  return {
    fiber: figure(serving.fiber),
    sugars: figure(serving.sugars),
    salt: figure(serving.salt),
    saturatedFat: figure(serving.saturatedFat),
  };
}

export function rankForDay<T extends SwapCandidate>(day: SwapDay, recipes: readonly T[]): T[] {
  const figures = new Map(recipes.map((recipe) => [recipe.id, figuresOf(recipe.labelPerServing)]));
  const rows = dayRows(
    NUTRIENT_ROWS,
    day.target,
    day.limits,
    averageDensities(
      NUTRIENT_ROWS,
      recipes.map((recipe) => ({
        caloriesPerServing: recipe.caloriesPerServing,
        nutrients: figures.get(recipe.id),
      })),
    ),
  );
  const aimKcal =
    KCAL_PER_GRAM.protein * day.aim.protein +
    KCAL_PER_GRAM.fat * day.aim.fat +
    KCAL_PER_GRAM.carbs * day.aim.carbs;
  const score = (recipe: T): number => {
    const servings = fitServings(recipe.caloriesPerServing, day.held);
    const calories = recipe.caloriesPerServing * servings;
    const away = energyAway(
      countedMacros(
        day.dietType,
        {
          protein: day.rest.protein + recipe.proteinPerServing * servings,
          fat: day.rest.fat + recipe.fatPerServing * servings,
          carbs: day.rest.carbs + recipe.carbsPerServing * servings,
        },
        day.rest.fiber + knownFiber(recipe.labelPerServing) * servings,
      ),
      day.aim,
      day.kinds ?? null,
    );
    const macros = aimKcal > 0 ? 1 - Math.min(1, away / (MACRO_REACH * aimKcal)) : 0;
    return (
      SCORE_WEIGHTS.macroFit * macros +
      nutrientsFit(
        NUTRIENT_ROWS,
        rows,
        day.nutrients,
        { figures: figures.get(recipe.id), calories, factor: servings },
        day.rest.calories + calories,
      )
    );
  };
  return recipes
    .map((recipe) => ({ recipe, score: score(recipe) }))
    .sort((a, b) => b.score - a.score || a.recipe.id.localeCompare(b.recipe.id))
    .map(({ recipe }) => recipe);
}
