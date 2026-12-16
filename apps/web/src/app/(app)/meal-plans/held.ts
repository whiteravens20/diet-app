// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { MealPlanDay } from '@diet-app/shared';

/** Whether a day holds the portion of a meal a sizing could otherwise move ("Zablokuj porcję"). */
export const holdsPortions = (day: Pick<MealPlanDay, 'meals'>): boolean =>
  day.meals.some(
    (meal) =>
      meal.portionHeld &&
      meal.eatenAt === null &&
      meal.source !== 'USER_CUSTOM' &&
      meal.recipe !== null &&
      meal.leftover === null,
  );
