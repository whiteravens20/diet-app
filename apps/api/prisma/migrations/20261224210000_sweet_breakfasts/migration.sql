-- A profile's preference for sweet breakfasts: off for every profile that is there already.
ALTER TABLE "ProfilePreference" ADD COLUMN "sweetBreakfasts" BOOLEAN NOT NULL DEFAULT false;
