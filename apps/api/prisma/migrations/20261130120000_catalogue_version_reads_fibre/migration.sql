-- What the plans of each diet reach counts a day's carbohydrate as its diet does: on keto and low-carb less the fibre
-- of its dishes, which a recipe's label holds. A change of a shared recipe's label is then a change of what the
-- measure reads, and replaces the token as a change of its figures does.
CREATE OR REPLACE FUNCTION recipe_catalogue_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    PERFORM catalogue_changed();
  ELSIF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM new_rows WHERE "createdByUserId" IS NULL) THEN PERFORM catalogue_changed(); END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM old_rows WHERE "createdByUserId" IS NULL) THEN PERFORM catalogue_changed(); END IF;
  ELSIF EXISTS (
    SELECT 1 FROM new_rows n JOIN old_rows o ON o."id" = n."id"
     WHERE (o."createdByUserId" IS NULL OR n."createdByUserId" IS NULL)
       AND (n."servings", n."mealTypes", n."dietTags", n."caloriesPerServing", n."proteinPerServing",
            n."fatPerServing", n."carbsPerServing", n."labelPerServing", n."createdByUserId", n."retiredAt",
            n."deletedAt")
           IS DISTINCT FROM
           (o."servings", o."mealTypes", o."dietTags", o."caloriesPerServing", o."proteinPerServing",
            o."fatPerServing", o."carbsPerServing", o."labelPerServing", o."createdByUserId", o."retiredAt",
            o."deletedAt")
  ) THEN
    PERFORM catalogue_changed();
  END IF;
  RETURN NULL;
END;
$$;
