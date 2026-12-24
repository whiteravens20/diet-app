# Features

Everything Diet App does, in more words than the [README](../README.md) has room for.

- **Profiles & calorie engine** — Mifflin-St Jeor BMR, activity multipliers, weekly
  weight-loss targets (0.25–1.0 kg/wk) converted to a daily deficit of at most a quarter
  of maintenance and 1 % of the body's weight a week, a floor no calculated target goes
  under, manual override from 1200 kcal (or the body's maintenance where that is lower). No
  loss is planned under 18 or for an underweight body, and from 65 at most 0.5 kg a week. On
  every named diet protein is the diet's share of the target, held between a least and a
  most for each kilogram of the body's weight, the least higher while losing weight and
  from 65.
- **Meal planning** — multi-day plans honouring calorie/macro targets and diet type, with
  an optimiser that leans towards using up what it opens: a plan says what it buys in
  packs that do not keep against what it uses of them. Asked to waste less, a plan leans
  much harder on the pantry and on those packs, for fewer different recipes in a week, as
  the form says in figures for the diet before it is made. A plan made for cooking ahead
  has a dish cooked once for two days. Breakfasts can be sweet ones alone, or without meat or
  fish, by the profile or for one plan; of two people planned together only one may want
  them sweet, and each then has a breakfast of their own. A day of a plan under way can be set apart (a
  training or rest day, skipped, another number of meals, a target of its own), with what
  that does to its meals said before it is saved. A change of a day fits its portions to its
  target again, except the portions the user locked, and each day keeps the history of its
  changes: what made each one, the portions it moved and what it did to the shopping lists
  and the freezer, the last of them to be taken back from there, whole while the day stands
  as it left it, as the card after a change takes it back.
- **A diary of the day** — what was eaten, planned or not: a recipe in servings, an
  ingredient in an amount, a product by its barcode or name, or a meal by its figures, by
  its calories alone if need be, the rest then estimated and marked as an estimate. An entry
  keeps the figures it was written with, a day shows what was eaten against its target, and
  a plan's days count the entries as eaten whenever they are resized or filled again.
- **Fibre, sugars, salt and saturated fat** — of every serving, planned meal and day, from
  the catalogue's figures (USDA FoodData Central) and a product's label; a sum a part of
  which gives no figure says that it is at least so much. A profile may set a limit of
  each, and a day that crosses one says so. The planner weighs all four on every diet,
  against the profile's limits or general reference values where none is set, as far as
  the recipes allow, and holds each day to its protein beside them.
- **Products with a barcode** — from [Open Food Facts](https://world.openfoodfacts.org)
  (ODbL), with their label's figures checked for whether they add up: the countries an
  operator names are imported once a week, and a code no import brought is asked about
  through the instance, so that Open Food Facts sees the server and never who asks. Label
  figures go into the diary alone, never into a recipe or a plan. A product the base does not
  know can be written from its label, for the account alone or sent to the instance's reviewers,
  and what they accept joins the base, without its author, in a file of the instance every
  account can download. A product the base has wrong can be corrected from its label for the
  account alone, with a link to correct it at Open Food Facts for everybody.
- **Recipes from a curated DB** — deterministic nutrition; AI may draft recipes only from
  approved ingredients, then a validation layer recomputes every number. A user can also
  write recipes of their own by hand from the catalogue's ingredients, and the engine works
  out what a serving holds. An operator can also take recipes in from a schema.org document
  they have: each line has to be an amount
  of an ingredient the catalogue knows, a person approves every draft, and the recipe says
  where it is from and under which licence.
- **Shopping lists and a pantry** — merged and category-grouped, counted the way one
  shops (eggs and slices of bread in pieces, with what they weigh beside them, weights
  rounded up to 5 g, the packs a row takes), with what the pantry already holds taken off, what was bought beyond the need
  put into it, and a way out of the application: a PDF, a table for a spreadsheet, a text
  to send.
- **Your data leaves with you** — a plan as a table or on paper, and everything an account
  holds as one JSON file.
- **Meal & ingredient swapping** — random/favorite meal swaps and ingredient substitutions
  that preserve calories and report the macro delta.
- **Proposals to choose from** — other ways to fill a day, swaps that use up an opened
  pack, and what a shopping list could do without: worked out by the planner, and put in
  order with a sentence on each by a model when the account has one and is asked.
- **BYOK AI** — per-user OpenAI / Anthropic / OpenRouter / Ollama keys with failover, and a
  full deterministic fallback so the app works with **no AI key at all**. An operator can
  also lend the instance's own provider: to the accounts they approve, by default, within a
  monthly limit for each account, a smaller one for new accounts together and one for the
  whole instance.
- **Self-hosted, Docker-first** — `docker compose up` boots the whole stack.

## Where the recipes come from

The repository holds a fixed base of 330 reviewed recipes, in `data/recipes.json` and
`data/recipes/` (see [data/README.md](../data/README.md)). Every instance starts from it, and
it changes only in this repository.

Beyond that base an instance grows a library of its own, in its database. Its administrator
has the instance's model write recipes or takes them in from a document; its users write
recipes by hand or have a model write them, and send them in; a recipe the instance's model
writes for a user goes in by itself. Each becomes a recipe of the instance's library only
once people have approved it in the curation queue, and none of them comes back to this
repository. The administrator can change such a recipe later in the panel, in place.
[docs/ops/curation-shipping.md](ops/curation-shipping.md) says how approved recipes ship,
how a shipped recipe is changed and how to keep a copy of what an instance added.
