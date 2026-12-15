-- A session of a panel (the administrator's, a reviewer's) signed out of before its cookie ran out: its token is
-- refused until it would have run out, and the worker removes the row then.
-- CreateTable
CREATE TABLE "PanelSignOut" (
    "sessionId" TEXT NOT NULL,
    "until" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PanelSignOut_pkey" PRIMARY KEY ("sessionId")
);

-- CreateIndex
CREATE INDEX "PanelSignOut_until_idx" ON "PanelSignOut"("until");
