-- What the plans of each diet reach counts the packs their weeks leave, each opened pack kept as many days as its
-- ingredient says, or as its category does where it says none (`keepDaysOf`): a change of either is a change of what
-- the measure reads, and replaces the token as a change of the size of a pack does.
CREATE OR REPLACE FUNCTION ingredient_catalogue_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    PERFORM catalogue_changed();
  ELSIF EXISTS (
    SELECT 1 FROM new_rows n JOIN old_rows o ON o."id" = n."id"
     WHERE (n."canonicalUnit", n."gramsPerPiece", n."density", n."packSize", n."perishable", n."keepDays",
            n."category")
           IS DISTINCT FROM (o."canonicalUnit", o."gramsPerPiece", o."density", o."packSize", o."perishable",
            o."keepDays", o."category")
  ) THEN
    PERFORM catalogue_changed();
  END IF;
  RETURN NULL;
END;
$$;
