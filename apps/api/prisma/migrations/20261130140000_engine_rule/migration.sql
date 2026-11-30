-- The version of a rule of the engine that stored results were worked out by. None is stored yet: the next start of
-- the application works out the keto and low-carb tags of every recipe and draft by its own rule, and writes it down.
CREATE TABLE "EngineRule" (
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "EngineRule_pkey" PRIMARY KEY ("name")
);
