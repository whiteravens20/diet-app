-- What taking a change of a day back whole needs: its meals as they were and as the change left them. Kept on a day's
-- newest change only.
-- AlterTable
ALTER TABLE "PlanDayEvent" ADD COLUMN "undo" JSONB;
