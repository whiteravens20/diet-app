-- The mails the instance sent for an account, for the limits of a day: kept a day, then removed by the worker.
-- CreateEnum
CREATE TYPE "AccountMailKind" AS ENUM ('verification', 'address_change', 'password_reset');

-- CreateTable
CREATE TABLE "AccountMail" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "AccountMailKind" NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountMail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AccountMail_userId_kind_at_idx" ON "AccountMail"("userId", "kind", "at");

-- AddForeignKey
ALTER TABLE "AccountMail" ADD CONSTRAINT "AccountMail_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
