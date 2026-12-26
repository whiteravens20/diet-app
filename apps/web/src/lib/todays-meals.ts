// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { DiaryPlanMeal, MealType } from '@diet-app/shared';

/** The meals of a day in the order they are eaten. */
export const EATING_ORDER: readonly MealType[] = [
  'breakfast',
  'second_breakfast',
  'lunch',
  'snack',
  'dinner',
];

/** The meal eaten at an hour of the reader's clock, as the phone's application has it. */
export function mealAt(hour: number): MealType {
  if (hour < 10) return 'breakfast';
  if (hour < 12) return 'second_breakfast';
  if (hour < 15) return 'lunch';
  if (hour < 18) return 'snack';
  return 'dinner';
}

/**
 * A day's meals as the dashboard shows them: the one to eat `next`, null once every one is eaten, whether its time has
 * gone by (`late`), and the `others` in the order of the day.
 */
export interface TodaysMeals {
  next: DiaryPlanMeal | null;
  late: boolean;
  others: DiaryPlanMeal[];
}

/**
 * The meals of a day as they stand at an hour: next is the first not eaten of this time of the day and those after it,
 * and where none is left there, the last not eaten of those before.
 */
export function todaysMeals(meals: readonly DiaryPlanMeal[], hour: number): TodaysMeals {
  const placeOf = (meal: DiaryPlanMeal) => EATING_ORDER.indexOf(meal.mealType);
  const now = EATING_ORDER.indexOf(mealAt(hour));
  const inOrder = [...meals].sort((one, other) => placeOf(one) - placeOf(other));
  const left = inOrder.filter((meal) => !meal.eaten);
  const next = left.find((meal) => placeOf(meal) >= now) ?? left.at(-1) ?? null;
  return {
    next,
    late: next !== null && placeOf(next) < now,
    others: inOrder.filter((meal) => meal.id !== next?.id),
  };
}
