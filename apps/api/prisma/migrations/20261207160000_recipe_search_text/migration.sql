-- What a search of recipes reads of a title and a description: their letters alone, each capital as its small letter
-- and each letter with a mark as the plain one, so that "ryzem" finds "ryżem" and "JABLKO" finds "jabłko". The letters
-- are those of `SEARCH_FOLDS` in apps/api/src/common/search-text.ts, which folds the words of a search alike.
CREATE FUNCTION search_folded(text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT translate($1,
    'ABCDEFGHIJKLMNOPQRSTUVWXYZÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞàáâãäåçèéêëìíîïñòóôõöøùúûüýÿĀāĂăĄąĆćĈĉĊċČčĎďĐđĒēĔĕĖėĘęĚěĜĝĞğĠġĢģĤĥĦħĨĩĪīĬĭĮįİıĲĴĵĶķĹĺĻļĽľĿŀŁłŃńŅņŇňŊŌōŎŏŐőŒŔŕŖŗŘřŚśŜŝŞşŠšŢţŤťŦŧŨũŪūŬŭŮůŰűŲųŴŵŶŷŸŹźŻżŽž',
    'abcdefghijklmnopqrstuvwxyzaaaaaaæceeeeiiiiðnoooooouuuuyþaaaaaaceeeeiiiinoooooouuuuyyaaaaaaccccccccddddeeeeeeeeeegggggggghhhhiiiiiiiiiiĳjjkkllllllllllnnnnnnŋooooooœrrrrrrssssssssttttttuuuuuuuuuuuuwwyyyzzzzzz');
$$;

-- Kept by the database whichever path writes a title or a description, and read by a search as it is, so that a
-- search takes no longer than one of the words as written. A write of the column itself is taken back by what it is
-- made of.
ALTER TABLE "Recipe" ADD COLUMN "searchText" TEXT NOT NULL DEFAULT '';
ALTER TABLE "RecipeTranslation" ADD COLUMN "searchText" TEXT NOT NULL DEFAULT '';

CREATE FUNCTION recipe_search_text() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."searchText" := search_folded(NEW."title" || E'\n' || NEW."description");
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Recipe_searchText" BEFORE INSERT OR UPDATE OF "title", "description", "searchText" ON "Recipe"
  FOR EACH ROW EXECUTE FUNCTION recipe_search_text();
CREATE TRIGGER "RecipeTranslation_searchText" BEFORE INSERT OR UPDATE OF "title", "description", "searchText" ON "RecipeTranslation"
  FOR EACH ROW EXECUTE FUNCTION recipe_search_text();

UPDATE "Recipe" SET "searchText" = search_folded("title" || E'\n' || "description");
UPDATE "RecipeTranslation" SET "searchText" = search_folded("title" || E'\n' || "description");
