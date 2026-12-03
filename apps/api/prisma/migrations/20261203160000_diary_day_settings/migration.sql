-- A day's own setting where no plan holds it: a kind for that day alone, or a target of its own.
CREATE TABLE "DiaryDaySetting" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "dayType" TEXT,
    "calorieTarget" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DiaryDaySetting_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DiaryDaySetting_profileId_date_key" ON "DiaryDaySetting"("profileId", "date");

ALTER TABLE "DiaryDaySetting" ADD CONSTRAINT "DiaryDaySetting_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
