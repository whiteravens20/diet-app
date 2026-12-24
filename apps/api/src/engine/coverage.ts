// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What a catalogue can serve: for every diet and every meal, how many recipes
 * a plan has to choose from. A cell at zero means no plan can be made for
 * that diet with that meal; a cell below the variety a week asks for means
 * the same dish day after day.
 *
 * Pure, and the same rule (`fitsDiet`) as the planner's own pool.
 */
import {
  ALLERGENS,
  DietType,
  MEAL_SLOTS_BY_COUNT,
  MealCountKey,
  MealType,
  VARIETY_DEPTH,
  fitsBreakfast,
  fitsDiet,
  type BreakfastRule,
  type CatalogueSupply,
  type LabelTotals,
  type Macros,
  type Supply,
} from '@diet-app/shared';
import { countedMacros, countedShares, distanceOnDiet, macroSplitOf } from './nutrition.js';
import { OptimizerError, optimisePlan, uniformDays, type OptimizerRecipe } from './optimizer.js';
import { packUse, type Pack } from './packs.js';

/**
 * The fewest recipes a catalogue needs for any diet and meal: a week without
 * the same dish twice, and room to swap. The data lint fails below it.
 */
export const COVERAGE_FLOOR = 6;

/**
 * The recipes the panel aims at for any diet and meal: in a plan of four
 * weeks a dish comes back about one time and a half. A run that fills what
 * the catalogue lacks writes until every pair has as many.
 */
export const COVERAGE_TARGET = 20;

export type CoverageMatrix = Record<DietType, Record<MealType, number>>;

export function recipesPerDietAndMeal(
  recipes: readonly { dietTags: readonly string[]; mealTypes: readonly string[] }[],
): CoverageMatrix {
  const matrix = {} as CoverageMatrix;
  for (const diet of DietType.options) {
    const row = {} as Record<MealType, number>;
    for (const meal of MealType.options) {
      row[meal] = recipes.filter(
        (recipe) => recipe.mealTypes.includes(meal) && fitsDiet(recipe.dietTags, diet),
      ).length;
    }
    matrix[diet] = row;
  }
  return matrix;
}

/**
 * For each diet, how many breakfasts a plan of it may choose from under a rule of breakfasts (`fitsBreakfast`): those
 * without meat or fish, or the sweet ones. A diet with fewer than `COVERAGE_FLOOR` is not offered the rule.
 */
export function breakfastsPerDiet(
  recipes: readonly {
    dietTags: readonly string[];
    mealTypes: readonly string[];
    taste?: string | null;
  }[],
  rule: Exclude<BreakfastRule, null>,
): Record<DietType, number> {
  return Object.fromEntries(
    DietType.options.map((diet) => [
      diet,
      recipes.filter(
        (recipe) =>
          recipe.mealTypes.includes('breakfast') &&
          fitsDiet(recipe.dietTags, diet) &&
          fitsBreakfast(recipe, 'breakfast', rule),
      ).length,
    ]),
  ) as Record<DietType, number>;
}

/**
 * The fewest recipes a catalogue keeps for any diet and meal in each narrower case a profile's settings make of it: a
 * day held to limits of salt and saturated fat, a day held to a floor of fibre, and a day without a food people often
 * leave out. A week of such meals then takes a dish twice at most. The cases of salt and of fibre keep as many without
 * the food most of their recipes are made with, so that leaving that food out does not empty them. The data lint fails
 * below it.
 */
export const SCENARIO_FLOOR = 5;

/**
 * What a recipe may hold at most, or has to hold at least, in every 1000 kcal of it to serve each case, against a day
 * of 2000 kcal: salt 5 g a day, saturated fat 10 % of the energy (keto's 15 %: its fat is about 70 % of the energy),
 * fibre 25 g a day (keto's 8 g in every 1000 kcal: the foods that bring fibre bring carbohydrate with it).
 */
const SCENARIO_DENSITY = {
  salt: 2.5,
  saturatedFat: 100 / 9,
  ketoSaturatedFat: 150 / 9,
  fibre: 12.5,
  ketoFibre: 8,
} as const;

/** What people most often leave out of their plans: every allergen a profile may rule out, legumes and mushrooms. */
export const COMMON_EXCLUSIONS = [...ALLERGENS, 'legumes', 'mushrooms'] as const;
export type CommonExclusion = (typeof COMMON_EXCLUSIONS)[number];

/** A recipe as the narrower cases count it. */
export interface ScenarioRecipe {
  dietTags: readonly string[];
  mealTypes: readonly string[];
  /** Of a serving. */
  calories: number;
  /** Of a serving: what its foods give of fibre, salt and saturated fat. */
  label: Pick<LabelTotals, 'fiber' | 'salt' | 'saturatedFat'>;
  /** The common exclusions it holds a food of (`COMMON_EXCLUSIONS`). */
  holds: ReadonlySet<CommonExclusion>;
  /** The foods it is made of, oils and spices left out: among them a case's most frequent food is counted. */
  foods: readonly string[];
}

/**
 * The recipes of a case of salt or of fibre: how many there are, the food most of them are made with, and how many do
 * without it. A case whose recipes all lean on one food serves no one who leaves that food out.
 */
export interface ScenarioCell {
  count: number;
  most: string | null;
  withoutMost: number;
}

/** For each diet and meal, the recipes of each narrower case; of a food left out, how many do without it. */
export type ScenarioMatrix = Record<
  DietType,
  Record<
    MealType,
    {
      lowSaltAndSaturatedFat: ScenarioCell;
      fibre: ScenarioCell;
      without: Record<CommonExclusion, number>;
    }
  >
>;

/** A case's cell from its recipes: their count, their most frequent food (the first by name of the most), and the rest. */
function cellOf(recipes: readonly ScenarioRecipe[]): ScenarioCell {
  const times = new Map<string, number>();
  for (const recipe of recipes)
    for (const food of new Set(recipe.foods)) times.set(food, (times.get(food) ?? 0) + 1);
  let most: string | null = null;
  for (const [food, count] of [...times].sort(([a], [b]) => a.localeCompare(b)))
    if (most === null || count > times.get(most)!) most = food;
  return {
    count: recipes.length,
    most,
    withoutMost: recipes.length - (most === null ? 0 : times.get(most)!),
  };
}

/**
 * For each diet and meal, the recipes that serve each narrower case (`SCENARIO_DENSITY`, `COMMON_EXCLUSIONS`), and of
 * the cases of salt and of fibre how many do without their most frequent food. A figure held to a most counts only
 * where the label knows it whole; one held to a least counts where what is known of it reaches it.
 */
export function recipesPerScenario(recipes: readonly ScenarioRecipe[]): ScenarioMatrix {
  const per1000 = (grams: number, calories: number) => (1000 * grams) / calories;
  const atMost = (figure: LabelTotals['salt'], calories: number, limit: number): boolean =>
    figure !== null && !figure.atLeast && per1000(figure.grams, calories) <= limit;
  const matrix = {} as ScenarioMatrix;
  for (const diet of DietType.options) {
    const satFat =
      diet === 'keto' ? SCENARIO_DENSITY.ketoSaturatedFat : SCENARIO_DENSITY.saturatedFat;
    const fibre = diet === 'keto' ? SCENARIO_DENSITY.ketoFibre : SCENARIO_DENSITY.fibre;
    const row = {} as ScenarioMatrix[DietType];
    for (const meal of MealType.options) {
      const pool = recipes.filter(
        (recipe) =>
          recipe.calories > 0 && recipe.mealTypes.includes(meal) && fitsDiet(recipe.dietTags, diet),
      );
      row[meal] = {
        lowSaltAndSaturatedFat: cellOf(
          pool.filter(
            (recipe) =>
              atMost(recipe.label.salt, recipe.calories, SCENARIO_DENSITY.salt) &&
              atMost(recipe.label.saturatedFat, recipe.calories, satFat),
          ),
        ),
        fibre: cellOf(
          pool.filter(
            (recipe) =>
              recipe.label.fiber !== null &&
              per1000(recipe.label.fiber.grams, recipe.calories) >= fibre,
          ),
        ),
        without: Object.fromEntries(
          COMMON_EXCLUSIONS.map((left) => [
            left,
            pool.filter((recipe) => !recipe.holds.has(left)).length,
          ]),
        ) as Record<CommonExclusion, number>,
      };
    }
    matrix[diet] = row;
  }
  return matrix;
}

/**
 * For each diet and number of meals a day, how well the catalogue serves it:
 * by the recipes the thinnest of the day's meals can choose from, and the
 * largest smaller number of meals a day that can be planned at all.
 */
export function supplyByMealCount(matrix: CoverageMatrix): CatalogueSupply {
  const supply = {} as CatalogueSupply;
  for (const diet of DietType.options) {
    const thinnest = (count: number): number =>
      Math.min(...MEAL_SLOTS_BY_COUNT[count]!.map((meal) => matrix[diet][meal]));
    supply[diet] = Object.fromEntries(
      MealCountKey.options.map((key): [MealCountKey, Supply] => {
        const count = Number(key);
        const recipes = thinnest(count);
        return [
          key,
          {
            level: recipes === 0 ? 'none' : recipes < VARIETY_DEPTH ? 'thin' : 'enough',
            recipes,
            fewerMeals: [4, 3, 2].find((fewer) => fewer < count && thinnest(fewer) > 0) ?? null,
          },
        ];
      }),
    ) as Record<MealCountKey, Supply>;
  }
  return supply;
}

/** The emptiest cell among the diets that need recipes of their own; the first in a fixed order when several are as empty. */
export function thinnestCell(matrix: CoverageMatrix): {
  diet: DietType;
  meal: MealType;
  recipes: number;
} {
  let thinnest: { diet: DietType; meal: MealType; recipes: number } | null = null;
  for (const diet of DietType.options) {
    if (diet === 'custom') continue;
    for (const meal of MealType.options) {
      if (!thinnest || matrix[diet][meal] < thinnest.recipes)
        thinnest = { diet, meal, recipes: matrix[diet][meal] };
    }
  }
  return thinnest!;
}

/**
 * The average day of a diet's plans is this far from the diet's split, or
 * further: the catalogue does not let a plan be what the diet promises.
 */
export const MACRO_OUT_OF_REACH = 0.1;

/** What the plans of a diet reach: the shares of the average day's energy, and how far that is from the diet's split. */
export interface MacroReach extends Macros {
  distance: number;
  /**
   * Of what the weeks buy in packs that do not keep once they are opened, the
   * share they use. Null where the measure was not told the packs, and where
   * the weeks buy none.
   */
  packsUsed: number | null;
}

/**
 * What the measure reads of a recipe. The ingredients and what a serving
 * takes of each, where they are known, let it lean on reuse and on the packs
 * as a plan does.
 */
export type ReachRecipe = Pick<
  OptimizerRecipe,
  | 'id'
  | 'mealTypes'
  | 'dietTags'
  | 'caloriesPerServing'
  | 'proteinPerServing'
  | 'fatPerServing'
  | 'carbsPerServing'
  | 'fiberPerServing'
> &
  Partial<Pick<OptimizerRecipe, 'ingredientIds' | 'amounts'>>;

/** The weeks a reach is measured on: as many draws, of this many days at this target. */
const REACH = { draws: 5, days: 7, target: 2000 } as const;

/**
 * What the plans of each diet reach of the diet's split, with these recipes:
 * the average day of weeks of three meals, made by the optimiser within the
 * limits of a new profile, which it lets give way where the catalogue leaves
 * no other choice. Null for a diet no such plan can be made for.
 * `perishablePacks` is the pack of each ingredient whose opened pack does not
 * keep, as a plan is given it.
 */
export function macroReachByDiet(
  known: readonly ReachRecipe[],
  perishablePacks?: ReadonlyMap<string, Pack>,
): Record<DietType, MacroReach | null> {
  const recipes: OptimizerRecipe[] = known.map((recipe) => ({
    ingredientIds: [],
    difficulty: 'easy',
    isFavorite: false,
    totalMinutes: 0,
    ...recipe,
  }));
  const byId = new Map(recipes.map((recipe) => [recipe.id, recipe]));
  const reach = {} as Record<DietType, MacroReach | null>;
  for (const diet of DietType.options) {
    const split = macroSplitOf(diet);
    const sum = { protein: 0, fat: 0, carbs: 0, distance: 0 };
    const packs = { bought: 0, used: 0 };
    let days = 0;
    try {
      for (let seed = 1; seed <= REACH.draws; seed += 1) {
        const { assignments } = optimisePlan({
          recipes,
          days: uniformDays(REACH.days, MEAL_SLOTS_BY_COUNT[3]!, REACH.target),
          macroSplit: split,
          dietType: diet,
          mealPrepFriendly: false,
          maxConsecutiveDaysSameMeal: 2,
          maxTimesPerWeekSameMeal: 3,
          perishablePacks,
          seed,
        });
        if (perishablePacks) {
          const needs = new Map<string, number[]>();
          for (const placed of assignments) {
            for (const [ingredientId, perServing] of byId.get(placed.recipeId)!.amounts ?? []) {
              let row = needs.get(ingredientId);
              if (!row) {
                row = Array.from({ length: REACH.days }, () => 0);
                needs.set(ingredientId, row);
              }
              row[placed.dayIndex]! += perServing * placed.servings;
            }
          }
          const week = packUse(needs, perishablePacks);
          packs.bought += week.bought;
          packs.used += week.used;
        }
        for (let day = 0; day < REACH.days; day += 1) {
          const held = { protein: 0, fat: 0, carbs: 0, fiber: 0 };
          for (const placed of assignments.filter((a) => a.dayIndex === day)) {
            const recipe = byId.get(placed.recipeId)!;
            held.protein += recipe.proteinPerServing * placed.servings;
            held.fat += recipe.fatPerServing * placed.servings;
            held.carbs += recipe.carbsPerServing * placed.servings;
            held.fiber += recipe.fiberPerServing * placed.servings;
          }
          // As the diet counts them: the split a day is measured by, here and in the planner.
          const shares = countedShares(countedMacros(diet, held, held.fiber));
          if (!shares) continue;
          days += 1;
          sum.protein += shares.protein;
          sum.fat += shares.fat;
          sum.carbs += shares.carbs;
          sum.distance += distanceOnDiet(shares, split, diet);
        }
      }
    } catch (err) {
      if (!(err instanceof OptimizerError)) throw err;
      days = 0; // No recipe for one of the meals on this diet.
    }
    reach[diet] =
      days === 0
        ? null
        : {
            protein: sum.protein / days,
            fat: sum.fat / days,
            carbs: sum.carbs / days,
            distance: sum.distance / days,
            packsUsed: packs.bought > 0 ? packs.used / packs.bought : null,
          };
  }
  return reach;
}
