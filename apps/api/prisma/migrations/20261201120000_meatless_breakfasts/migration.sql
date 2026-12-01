-- A profile's preference for breakfasts without meat or fish: off for every profile that is there already.
ALTER TABLE "ProfilePreference" ADD COLUMN "meatlessBreakfasts" BOOLEAN NOT NULL DEFAULT false;
