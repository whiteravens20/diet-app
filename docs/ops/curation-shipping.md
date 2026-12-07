# Curation queue: shipping, backup and moving

How approved drafts leave the curation queue (`/admin`, the Queue tab) and
where they end up. A mode is picked per ship; an instance may use one today and
another next month. What is written has the same shape in every mode: the shape
of the catalogue's data files.

The repository's `data/` is the same for every instance: a fixed base of reviewed
recipes and the curated ingredients, read by every **Update database** and changed
only in the repository. What this queue ships is the instance's own: recipes its
administrator generated or took in, recipes its users sent in, and recipes the
instance's model wrote for its users. They stay in the instance, in its database
and in the copy its data directory keeps.

## The two modes

| Mode                  | What happens                                                                                 | Needs    |
| --------------------- | -------------------------------------------------------------------------------------------- | -------- |
| `local` (the default) | The drafts become rows of this instance at once, and the instance's files are written again. | Nothing. |
| `bundle`              | The panel is given a file to save; you put it into a repository's `data/` by hand.           | Nothing. |

The catalogue's own data (`data/recipes.json`, `data/recipes/*.json`,
`data/ingredients*.json`, `data/ingredient-overrides.json`) comes from the
repository and is read by every **Update database**. What ships into the
instance in `local` mode lives beside it and is left alone by an update.

## What every ship holds a draft to

Whichever way it ships, an approved draft is checked once more:

- It passes the rules for recipes: plain text within the length limits, a slug,
  sensible servings, times and quantities. A draft approved before a rule
  existed does not ship until it is edited.
- Its ingredients are ones the catalogue has now.
- Its figures have not moved since it was reviewed: the energy of a serving, the
  allergens and the diets are worked out again from today's ingredient table,
  and a draft whose figures changed goes back to you. Save it again in the
  editor and have it approved with the new figures. The diets alone follow the
  data by themselves: every **Update database** works out again the diets of
  the drafts not shipped yet, so a diet that a changed ingredient gives or
  takes holds no draft back, while a changed energy or allergen still does.
- It does not take the place of another recipe: no other recipe has its slug,
  no other shared recipe has its English title, and none is made of the same
  ingredients in the same amounts for the same meals and servings.

A draft that fails stays in the queue, approved, and the panel names it by its
slug with the reason. The slug of a draft can be changed from its row without
sending it back to review; a title is text and goes through review again.

## Recipes from elsewhere

"Recipes from elsewhere" on the Queue tab takes recipes in from a document
you have: one recipe or several written as schema.org `Recipe`, which is the
JSON a recipe page carries and the shape many tools save. The instance fetches
nothing and asks no model; it reads what you paste or load from a file.

A recipe is taken when all of it can be answered for:

- It has a name, instructions, and a list of ingredients.
- Every line of that list is an amount of an ingredient the catalogue has. An
  amount is a number (a fraction counts, a range does not) in grams, kilograms,
  ounces, pounds, millilitres, litres, teaspoons, tablespoons, cups or fluid
  ounces, or a count of pieces. The ingredient is found by the catalogue's own
  name for it or by a name you wrote down in `data/import-aliases.json` (see
  [`data/README.md`](../../data/README.md)); it is matched in full, never by
  resemblance.
- It says how many servings it makes and gives a preparation or a cooking time.
- It is filed under a meal the app knows (breakfast, lunch, dinner, snack and
  their like), or you named the meals for the import.
- It names its licence, or you named one for the import. **The licence is yours
  to answer for.** The instance records what you state and shows it with the
  recipe; it cannot check that the recipe may be passed on.

A recipe that is taken becomes a draft in English, with where it is from. Its
figures are the engine's, worked out from the catalogue. It is reviewed and
shipped like any other draft, gets its other languages from "Fill a missing
language", and carries its source into the library and into a bundle. Whoever
reads the recipe is told where it is from and under which licence.

A recipe that is not taken never reaches the queue. The import names every
reason, and keeps the refusals (the latest five hundred) under "What earlier
imports refused", so that you can write down another name for an ingredient,
or give a line its amount, and send the document again. "Look first" says what
would come of a document and writes nothing.

One import looks at the first hundred recipes of a document, and takes a
document of about 90 kB. Of one that holds more recipes it says how many were
left: send those in another document. A larger document is not sent at all:
split it. A recipe the library or the queue already has, by its title or by
what it is made of, is refused like any other draft would be at shipping.

## A language a recipe lacks

"Fill a missing language" on the Queue tab asks the instance's model for
the text of recipes in a language they do not have, and puts the answers into
the queue. It changes nothing a user sees: the text is approved like any other,
and ships like any other.

- A draft that waits in the queue gets the language added to it. It then waits
  for that language to be reviewed; the reviews its other languages have stand.
- A recipe this instance shipped gets a draft of its own: the recipe as it is,
  with the new text beside its English. English is in that draft so that the
  administrator passes it on like any draft. Shipped into the instance (`local`),
  it gives the recipe the new language and writes nothing else of it. If the
  recipe has changed since the draft was made, the draft does not ship: reject
  it and fill the language again.
- Such a draft does not go into a bundle, which holds whole recipes; the panel
  names it with the reason.
- The recipes of the catalogue's own data are left alone. Their text is written
  by hand in the repository's data files.
- English is filled for a draft that has none: a recipe a user wrote in their
  own language and sent in. Its English is written from that language and is
  approved like any English. The recipes of the library have English already
  and are left as they are.
- The names of ingredients are not part of this run. An imported ingredient
  gets its name in each language from the names' own runs, described below.

### `local`

- A recipe draft becomes a shared recipe of this instance (`origin: curated`),
  with its text stored as approved by people. A draft of an ingredient's name
  becomes that ingredient's name in the languages the draft was reviewed in.
  An update of the catalogue rewrites neither.
- Promoting a recipe users made is the same thing for one draft.
- Each draft ships on its own. One that is being edited or reviewed at that
  moment is read as the edit left it, and ships only if it is still approved.
- After the ship the instance's files in its data directory
  (`INSTANCE_DATA_DIR`) are written again from the database; see [Backing up
  what the instance added](#backing-up-what-the-instance-added). The ship does
  not fail when they cannot be written; the panel says so, and warns as long as
  the API cannot write there.

### `bundle`

- The approved drafts come back as a file, which the panel saves: for recipes a
  batch to put into `data/recipes/` under the name it comes with, for names an
  `ingredient-overrides.json` to merge into `data/ingredient-overrides.json`.
  Nothing is kept on the server and there is no download link: the file is
  given to whoever asks with the administrator's credentials.
- "Mark shipped" is a separate step. Making or saving a bundle changes no
  draft, so a download taken by mistake changes nothing.
- The recipes are not in this instance until the repository you committed the
  file to is the one this instance is built from, and its database is updated.

## Changing a recipe the instance has shipped

The Catalogue tab's card **This instance's recipes** lists every recipe of the
instance's own library: shipped here from the queue, promoted from recipes users
made, or restored from the instance's files. A recipe is found by a word of a
title in any language or of its slug, and changed there: the text of every
language, the ingredients and their amounts, the servings, the times, the cuisine
and the traits of the dish. A shipped draft in the queue opens its recipe from its
row; the draft itself stays as it shipped.

- A change is written at once, into the same recipe, and held to what every ship
  holds a draft to: the rules for recipes, ingredients the catalogue has now, and
  no other recipe's slug, English title or making. The engine works out the
  figures, the allergens and the diets; a request cannot set them.
- Before a change that moves the energy of a serving, the allergens or the diets
  is written, the panel says what it moves and how many plans hold the recipe.
- The recipe keeps its id. Every plan, favourite and set that holds it holds it
  changed, and a plan's meals count the new figures from then on, those already
  eaten too, as after an update of the catalogue. A day under way comes right at
  its next change; a shopping list already made and a diary entry keep what they
  were written with.
- No review is asked again: the administrator's save is the approval. The slug
  stays: the instance's files know the recipe by it.
- The instance's files are written again after every change. A change is refused
  while an update of the catalogue runs; make it once the update is done.
- A recipe of the catalogue's data is not changed here: every update writes it
  again from `data/`. It is changed in the repository.

## Writing names of ingredients

The model proposes a name for each imported ingredient, and people decide. One ingredient
has one proposal waiting at a time. Three runs write names, each saying how many it takes on
and asking first:

- **The missing** take the ingredients that never had a proposal.
- **The rejected again** take the ingredients whose last proposal was rejected, with none in
  its place.
- **The unapproved again** take the proposals that wait, under the administrator's signature
  and with one reason for all of them. A name a person changed by hand or approved in one of
  its languages stays as it is.

A row can be written anew by itself too: one that waits and was changed by hand is written
anew only after a question. An approved or shipped name has no such button.

The model is told the names people refused for an ingredient and why, up to the last five,
and a name it gives again is refused and asked for once more. A proposal that is replaced
stays in the history as rejected, once the new one is written: a name the model cannot give
anew leaves the old proposal waiting, and one that a person changed or decided on during the
run stays. A rejected proposal that has been replaced cannot be taken up again. Only a
signed-in administrator starts these runs; a reviewer rejects, and the reason goes to the
model with the next run.

## Backing up what the instance added

Two places hold what the instance added to its catalogue: the database, and
the instance's data directory. Back up both.

- The directory holds the instance's files, written from the database after
  every ship into the instance, every change of one of its recipes, every
  restore and every update of the database: `recipes/library.json` (every recipe of the instance's own
  library, by slug, its lines in their order), `ingredient-overrides.json`
  (the names of ingredients the instance gave, without those the catalogue's
  data gives as they are), `products.json` (the products the instance accepted
  from its people, without their authors) and `manifest.json` (the version of
  the application that wrote them, and how many recipes, names and products
  they hold).
- With the Compose files the directory is the named volume `instance-data`.
  Copy it out with
  `docker run --rm -v diet-app_instance-data:/d alpine tar -C /d -cf - . > instance-data.tar`.
- The names of ingredients can also be saved from the panel at any time
  ("current overrides"): that file is built from the database, with every
  name it holds.
- The Compose service `mirror` keeps the directory in a private git repository
  of yours, with a commit when something changed (see
  [deployment](deployment.md#a-copy-of-the-instances-own-files)). Every file is
  written whole and in a fixed order, so a commit shows what changed. The panel's
  Catalogue tab says how the copy stands.

## Moving to a new server

Moving the database together with its `.env` (`pg_dump` on the old server,
restore on the new one, see
[deployment](deployment.md#backing-up-and-restoring)) carries everything, and
is the way to move an instance that has users.

To carry only what the instance added to its catalogue, without the old
database:

1. Copy the instance's data directory to the new server (for Compose: into the
   `instance-data` volume).
2. Start the stack and run **Update database** on the panel's Catalogue tab. That loads the
   catalogue's own data, which the instance's recipes are made of.
3. On the panel's Catalogue tab, under "This instance's own files", choose **Restore
   from these files**.

The restore reads the files of `recipes/` in the order of their names,
`library.json` among them, `ingredient-overrides.json` and `products.json`. A
product is added or written over from its file, unless an import brought its
code, which stands; it comes back without an author. A recipe the library does
not have is added; one it has under the same slug is written over
from its file and keeps its id. It can be run again at any time, also on the
instance that wrote the files, for example after correcting a file by hand.
After a restore the files are written again from the database.

A restore refuses files that a newer version of the application wrote, as
`manifest.json` says: update the application first. Files of the earlier
layout, one `recipes/<batch>.json` for each ship, are read the same way. Once
every recipe in one of them is in the library, the next write removes it.
While one holds a recipe the library does not have, or cannot be read,
nothing is written to the directory and the panel says so: restore from the
files, or take away a file that cannot be restored.

A file is trusted no more than a draft. A recipe that breaks a rule, uses an
ingredient the catalogue does not have, or would take the place of another
recipe is left out, and the panel lists it with its file and the reason. A
slug that a recipe of the catalogue's own data now uses stays with that recipe.

## Ingredients the data no longer carries

**Update database** deletes an ingredient the data no longer carries when nothing uses
it. One that something still uses (a recipe, a pantry, the preferences of a profile, a
shopping list or a draft not shipped yet) is retired instead: it is hidden from search and
from what a model may choose, and what uses it keeps working with its figures.

- **A food of an import that a curated ingredient is.** A curated ingredient names the
  foods of an import that it is (`importedAs` in `data/ingredients.json`), and the import
  then leaves them out. The update moves what uses such a food to the curated ingredient,
  with every amount kept, works the figures of the recipes out again and deletes the
  food. An amount in a unit the curated ingredient has no weight for is put in grams;
  where even that cannot be done, the food stays retired and the update's log says why.
- **Any other retired ingredient** is listed on the panel's Catalogue tab under **Retired ingredients
  still in use**, with what uses it and the titles of the recipes and drafts whose text
  may name it. **Replace…** moves all of that to an ingredient of the catalogue you
  choose, in the same way, and the retired one goes. The text of recipes and drafts stays
  as it was written: where it names the old food, correct it by hand.
- A draft of a user's recipe that names a retired ingredient cannot go into the library
  until the ingredient is replaced, and the panel says so beside the draft.

## Settings

| Variable            | Default         | Purpose                                                                                                                                                                                                                                                                                                          |
| ------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INSTANCE_DATA_DIR` | `instance-data` | Where the instance writes its own files (its library of recipes, the names of ingredients it gave, the version that wrote them) from the database after every ship, restore and update of the catalogue, and what a restore in the admin panel reads back. Keep it on a volume and back it up with the database. |

`bundle` reads no setting. `local` reads only `INSTANCE_DATA_DIR`.

## Worth remembering

- **The engine owns the figures.** No ship stores nutrition, allergens or diets
  a model or a file claimed: they are worked out from the ingredients, at the
  ship and again at every update of the catalogue.
- **An update of the catalogue leaves what the instance added in place.** It
  rewrites the rows that came from `data/`. Of a recipe shipped locally it only
  works the figures out again, and a name approved by people stays as it is.
  One case settles itself: when the data starts to use the slug of a recipe
  the instance added, the same recipe (made the same way) becomes the data's
  and keeps its id and its approved text; a different one keeps its place in
  the library and gives the slug up.
- **Nothing ships twice.** A shipped draft is closed, and a draft whose recipe
  the library already has is held back. The recipe a draft became is changed in
  the library, not through its draft.
