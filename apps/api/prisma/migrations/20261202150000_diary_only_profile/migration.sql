-- Whether a profile only keeps the diary: no for every profile that is there already.
ALTER TABLE "Profile" ADD COLUMN "diaryOnly" BOOLEAN NOT NULL DEFAULT false;
