// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/** What the days of plans hold as they stand, or as a change that is tried and taken back would leave them. */

import type { Nutrition } from '@diet-app/shared';
import type { Prisma } from '@prisma/client';
import { labelFiber } from '../engine/label-totals.js';
import { mealLabel, mealNutrition, sumNutrition } from './plan-days.js';
import { toppingFiguresOf, toppingFoodsOf, type ToppingFoods } from './toppings-store.js';
import { pieceUsesOf, piecedDays } from './whole-pieces-store.js';

/** What a meal's recipe is read for here: what a serving holds, with the fibre a diet may take off, and how long it takes. */
const RECIPE = {
  select: {
    caloriesPerServing: true,
    proteinPerServing: true,
    fatPerServing: true,
    carbsPerServing: true,
    labelPerServing: true,
    prepMinutes: true,
    cookMinutes: true,
  },
} as const;

/** The days of `ids` with their meals, what each holds and its pot's eggs and tortillas, taken whole, beside it. */
export async function daysOf(
  db: Pick<Prisma.TransactionClient, 'mealPlanDay' | '$queryRaw'>,
  ids: readonly string[],
) {
  const days = await db.mealPlanDay.findMany({
    where: { id: { in: [...ids] } },
    include: { meals: { include: { recipe: RECIPE } } },
  });
  return piecedDays(
    days,
    await pieceUsesOf(
      db,
      days.flatMap((day) => day.meals.map((meal) => meal.id)),
    ),
  );
}

/** A day of a plan as `daysOf` reads it. */
export type DayRead = Awaited<ReturnType<typeof daysOf>>[number];

/** What the meals of a day hold, their toppings among it, with the fibre its diet may take off its carbohydrate. */
export interface DayHolds {
  nutrition: Nutrition;
  fiber: number;
}

/** What the meals of each of `days` hold, as the day's view counts them: by the day. Its diary is no part of it. */
export async function holdsOf(
  db: Pick<Prisma.TransactionClient, 'ingredient'>,
  days: readonly { id: string; meals: DayRead['meals'] }[],
): Promise<Map<string, DayHolds>> {
  const topped = days.some((day) => day.meals.some((meal) => meal.toppingKey !== null));
  const foods: ToppingFoods = topped ? await toppingFoodsOf(db) : new Map();
  return new Map(
    days.map((day) => {
      const toppings = day.meals.flatMap((meal) => toppingFiguresOf(meal, foods) ?? []);
      return [
        day.id,
        {
          nutrition: sumNutrition([
            ...day.meals.map((meal) => mealNutrition(meal)),
            ...toppings.map((topping) => topping.nutrition),
          ]),
          fiber: [...day.meals.map((meal) => mealLabel(meal)), ...toppings.map((one) => one.label)]
            .map(labelFiber)
            .reduce((sum, grams) => sum + grams, 0),
        },
      ];
    }),
  );
}
