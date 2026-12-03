-- The evening reminder of a day with nothing in the diary: off, at 20, for every profile that is there already.
ALTER TABLE "Profile" ADD COLUMN "diaryReminderHour" INTEGER NOT NULL DEFAULT 20,
ADD COLUMN     "diaryReminders" BOOLEAN NOT NULL DEFAULT false;
