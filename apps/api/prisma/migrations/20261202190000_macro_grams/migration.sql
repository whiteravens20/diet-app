-- Grams of protein, fat and carbohydrate that stand: none for every profile that is there already.
ALTER TABLE "Profile" ADD COLUMN "macroGrams" JSONB;
