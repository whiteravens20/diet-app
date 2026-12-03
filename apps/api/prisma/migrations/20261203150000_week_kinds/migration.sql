-- The kinds of the days of a profile's week: a week of usual days for every profile that is there already.
ALTER TABLE "Profile" ADD COLUMN "weekKinds" JSONB;
