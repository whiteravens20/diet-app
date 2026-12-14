-- What a profile answered to what a day takes out of the freezer ("Wyjęte", "Nic nie wyjmuję"), and the fresh stock that
-- holds food taken out of it, which is never frozen again.
-- AlterTable
ALTER TABLE "InventoryItem" ADD COLUMN "thawedOn" DATE;

-- CreateTable
CREATE TABLE "ThawAnswer" (
    "id" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "none" BOOLEAN NOT NULL DEFAULT false,
    "taken" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ThawAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ThawAnswer_profileId_date_key" ON "ThawAnswer"("profileId", "date");

-- AddForeignKey
ALTER TABLE "ThawAnswer" ADD CONSTRAINT "ThawAnswer_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
