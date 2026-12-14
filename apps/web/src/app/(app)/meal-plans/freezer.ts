// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { MealPlan, PlanFrozenRest } from '@diet-app/shared';

/** Of the rests a plan freezes, those said with a meal of a day, and those said with the day: a meal of another plan. */
export function frozenOfDay(
  plan: MealPlan,
  day: MealPlan['days'][number],
): { byMeal: Map<string, PlanFrozenRest[]>; ofDay: PlanFrozenRest[] } {
  const meals = new Set(day.meals.map((meal) => meal.id));
  const byMeal = new Map<string, PlanFrozenRest[]>();
  const ofDay: PlanFrozenRest[] = [];
  for (const rest of plan.packs.frozen) {
    if (rest.date !== day.date) continue;
    if (rest.mealId && meals.has(rest.mealId))
      byMeal.set(rest.mealId, [...(byMeal.get(rest.mealId) ?? []), rest]);
    else ofDay.push(rest);
  }
  return { byMeal, ofDay };
}
