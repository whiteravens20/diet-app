// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { MealPlan } from '@diet-app/shared';
import type { Cell } from '@/lib/csv';

type Meal = MealPlan['days'][number]['meals'][number];
type Topping = NonNullable<Meal['topping']>;

/** The words a plan is written out with, in the language of whoever reads it. */
export interface PlanWords {
  /** The heads of the columns: date, meal, dish, servings, kilocalories, protein, fat, carbohydrate, eaten. */
  head: readonly [string, string, string, string, string, string, string, string, string];
  meal: (type: Meal['mealType']) => string;
  /** What a meal of the user's own is called when it was given no name. */
  ownMeal: string;
  /** What is put beside a dish, by its name and its amount. */
  topping: (topping: Topping) => string;
  yes: string;
  no: string;
  /** What stands in the place of the meals of a day the plan skips. */
  skipped: string;
}

/** What a meal is called: the title of its recipe, or the name the user gave a meal of their own. */
export const dishOf = (meal: Meal, words: Pick<PlanWords, 'ownMeal'>): string =>
  meal.recipe?.title ?? meal.customName ?? words.ownMeal;

/** The servings a meal is, with what a rebalance left on it. */
export const servingsOf = (meal: Meal): number =>
  Math.round(meal.servings * meal.quantityScale * 100) / 100;

/**
 * A plan as a table for a spreadsheet: a row for each meal, and under it one
 * for what is put beside its dish, under a row of heads, with every number the
 * API worked out for it: the rows of a day come to what the day holds. A day
 * the plan skips has one row that says so. Nothing is worked out here.
 */
export function planTable(plan: MealPlan, words: PlanWords): Cell[][] {
  return [
    [...words.head],
    ...plan.days.flatMap((day): Cell[][] => {
      if (day.skipped) return [[day.date, words.skipped, null, null, null, null, null, null, null]];
      return day.meals.flatMap((meal): Cell[][] => {
        const row = (what: string, servings: number | null, holds: Meal['nutrition']): Cell[] => [
          day.date,
          words.meal(meal.mealType),
          what,
          servings,
          holds.calories,
          holds.protein,
          holds.fat,
          holds.carbs,
          meal.eatenAt === null ? words.no : words.yes,
        ];
        const dish = row(dishOf(meal, words), servingsOf(meal), meal.nutrition);
        // The topping is no part of the dish and of its figures, and is counted in no servings.
        return meal.topping
          ? [dish, row(words.topping(meal.topping), null, meal.topping.nutrition)]
          : [dish];
      });
    }),
  ];
}

/** The last day of a plan, as the API writes days. */
export const lastDayOf = (plan: Pick<MealPlan, 'days' | 'startDate'>): string =>
  plan.days.at(-1)?.date ?? plan.startDate;
