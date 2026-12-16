-- The user's hold on a meal's portion, which no sizing of its day moves. A day whose portions were the user's choice
-- ("Zostaw porcje jak są", or a sizing taken back) keeps that choice as holds on the meals a sizing could move.
-- AlterTable
ALTER TABLE "PlannedMeal" ADD COLUMN "portionHeld" BOOLEAN NOT NULL DEFAULT false;

UPDATE "PlannedMeal" AS meal
SET "portionHeld" = true
FROM "MealPlanDay" AS day
WHERE meal."dayId" = day."id"
  AND day."keptChoice" IN ('kept', 'undo')
  AND meal."source" <> 'USER_CUSTOM'
  AND meal."eatenAt" IS NULL
  AND meal."leftoverFromDate" IS NULL;

UPDATE "MealPlanDay" SET "keptChoice" = NULL, "keptAt" = NULL WHERE "keptChoice" IN ('kept', 'undo');
