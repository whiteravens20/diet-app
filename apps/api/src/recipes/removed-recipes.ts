// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { Prisma } from '@prisma/client';

type Db = Pick<Prisma.TransactionClient, '$executeRaw' | '$queryRaw'>;

/**
 * Of `recipeIds`, those a leftover took the place of: undoing the leftover brings the dish back into its plan, so the
 * plan still uses the recipe, though none of its meals names it.
 */
export async function underLeftovers(db: Db, recipeIds: readonly string[]): Promise<Set<string>> {
  if (recipeIds.length === 0) return new Set();
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT "leftoverUndo"->'replaced'->>'recipeId' AS id FROM "PlannedMeal"
    WHERE "leftoverUndo"->'replaced'->>'recipeId' = ANY(${[...recipeIds]})`;
  return new Set(rows.map((row) => row.id));
}

/**
 * Take back every offer to undo that would bring one of `recipeIds` into a plan again, as they are about to be removed
 * for good. A change of a day and the last swap of a plan keep the dish they took off by its id alone, with no foreign
 * key to hold it: undone afterwards, they would name a recipe that is gone, and the database would refuse them.
 */
export async function forgetUndosOf(db: Db, recipeIds: readonly string[]): Promise<void> {
  if (recipeIds.length === 0) return;
  const named = recipeIds.map((id) => `%${id}%`);
  await db.$executeRaw`UPDATE "PlanDayEvent" SET "undo" = NULL WHERE "undo"::text LIKE ANY(${named})`;
  await db.$executeRaw`UPDATE "MealPlan" SET "lastSwap" = NULL WHERE "lastSwap"::text LIKE ANY(${named})`;
}
