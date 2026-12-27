# Curated seed data

The source of truth for nutrition. Loaded into the database by the catalogue
update of the administrator's panel, or by `npm run db:seed`
([`apps/api/prisma/seed.ts`](../apps/api/prisma/seed.ts)); both read and check
the files the same way ([`apps/api/src/admin/seed/`](../apps/api/src/admin/seed/)).

| File                         | Role                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ingredients.json`           | Hand-curated whole-food ingredients (the committed baseline).                                                                                                                                                                                                                                                                                                                                                                                                          |
| `ingredients.generated.json` | Written by the panel's USDA importer, or by `npm run import:usda` in a checkout — paginates the USDA FDC search API across the configured `FDC_DATA_TYPES` (default `Foundation`), maps every food into a `IngredientSeed` row, and clamps measurement-noise negative carbs to zero. Merged on top of the baseline; the baseline wins on a name clash, and a food that a curated ingredient names in `importedAs` is left out (see "Foods the catalogue already has"). |
| `recipes.json`               | Hand-curated "anchor" recipes.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `recipes/*.json`             | Batches of recipes that were approved in the curation queue and shipped, one file a batch.                                                                                                                                                                                                                                                                                                                                                                             |
| `ingredient-overrides.json`  | Names of ingredients in other languages that were approved in the curation queue: the Polish names of the foods a `Foundation` import brings. An instance without those foods leaves them unused.                                                                                                                                                                                                                                                                      |
| `substitutions.json`         | Substitutes for an ingredient: see [Substitutes](#substitutes).                                                                                                                                                                                                                                                                                                                                                                                                        |
| `import-aliases.json`        | Other names of the ingredients, for recipes taken in from elsewhere. No part of the catalogue: see "Recipes from elsewhere".                                                                                                                                                                                                                                                                                                                                           |

Run `npm run data:lint` to validate every row against the Zod schemas in
[`apps/api/scripts/validate-data.ts`](../apps/api/scripts/validate-data.ts) — it
also runs on every push (CI `api` job), so a bad hand edit or a malformed
import is caught before it reaches the seeder.

A recipe's nutrition, allergens and diets are **not** stored here. The loader
([`apps/api/src/admin/seed/catalogue.ts`](../apps/api/src/admin/seed/catalogue.ts))
works all three out from the ingredient table for every recipe: calories and macros
per serving, the allergens of its ingredients, and the diets it qualifies for.
A recipe is vegetarian, vegan or mediterranean when every one of its ingredients
lists that diet; it is low-carb when under 26 % of its energy comes from
carbohydrate less its fibre, and keto when under 10 % does. Those are the limits of the
nutrition literature, about 130 g and 50 g of carbohydrate a day at 2,000 kcal (Feinman
et al., _Nutrition_ 31, 2015). The fibre taken off is what the table knows of each
ingredient: one whose fibre it does not know gives none, so a recipe never counts less
carbohydrate than it holds less its fibre. Balanced and high-protein plans take any recipe. A
`dietTags` or `allergens` key written into a recipe is ignored.
`npm run data:lint` prints how many recipes each diet can draw on for each meal,
and fails when a diet has fewer than six for a meal: a week without the same dish
twice, and room to swap
([`apps/api/src/engine/coverage.ts`](../apps/api/src/engine/coverage.ts)). It asks as many of each diet's
breakfasts without meat or fish and of its sweet ones, which a plan may hold its
breakfasts to. It also refuses two recipes of the same making: the
same ingredients and amounts, for the same meals and servings, under two names;
and a recipe whose English text tells another dish than its list holds: a title,
a description or a step that names an ingredient the list lacks ("a pinch of
salt" without salt), or an ingredient of the list that no step uses.

Every diet aims at a split of a day's energy between protein, fat and
carbohydrate, and the planner chooses recipes for it. How near a plan comes
depends on what there is to choose from, so the lint also prints, for each diet,
that split and what a week's plan reaches with the recipes here, and warns when
the two are more than ten points of energy apart: such a diet needs recipes
nearer its split, and no setting makes up for them. A low-carb day aims at a
fifth of its energy from carbohydrate, three tenths from protein and half from
fat: inside the limit above with room on both sides, and with protein inside the
10 to 35 % that the reference intakes give for it. A high-protein day stands at
the top of that range, 35 %, with three tenths from fat. The splits are in
[`apps/api/src/engine/nutrition.ts`](../apps/api/src/engine/nutrition.ts). The weight the planner gives
the split was chosen with
[`apps/api/scripts/tune-macro-weight.ts`](../apps/api/scripts/tune-macro-weight.ts),
which prints what each weight does to the plans of every diet; run it again when
the catalogue has grown.

The recipe library is the union of `data/recipes.json` (hand-curated anchors) and
`data/recipes/*.json` (curation-queue batches approved in-app and shipped).

## An ingredient is given as it is bought

The figures of an ingredient are for 100 g (or 100 ml) of the food as it is
bought, because that is what a recipe weighs and what a shopping list buys.
Rice, pasta, quinoa, couscous and lentils are dry: about 360 kcal in 100 g, from
USDA FoodData Central. The cooked food holds about a third of that, and figures
taken from a "cooked" row would give every dish made of it a third of its
energy. Canned beans, chickpeas and tuna are given as they come out of the can,
drained, and frozen edamame as it is in the bag.
Meat, fish and shellfish are raw: a chicken breast holds 120 kcal and 22.5 g of
protein in 100 g as it is bought, and 165 kcal and 31 g once it is roasted,
because the pan drives water out of it while a recipe weighs it before.

What is poured is measured in millilitres (milk, an oil, soy sauce), and its
figures are for 100 ml: those of 100 g times its `density`, the weight of one
millilitre in grams. A litre of oil weighs about 920 g, so 100 ml of it hold 92 g
of fat and not 100. The `density` is also what a recipe that weighs such an
ingredient in grams is converted with.

`npm run data:lint` refuses a grain or a pulse that keeps in its pack and holds
under 300 kcal in 100 g. One that keeps and is not dry (frozen edamame) is named
in [`apps/api/src/admin/seed/dry-staples.ts`](../apps/api/src/admin/seed/dry-staples.ts)
with what it is. It also refuses meat or fish sold in a pack that holds more than
25 g of protein in 100 g, which raw meat does not
([`apps/api/src/admin/seed/raw-meat.ts`](../apps/api/src/admin/seed/raw-meat.ts)).

## What a model drafted

308 of the recipes (the five files of `recipes/`: seventy of 2026-10-13,
thirty-nine vegan and keto dishes of 2026-10-14, fifty-two of 2026-10-29,
fifty-five of 2026-12-01 and ninety-two of 2026-12-06) and the Polish names of
the imported foods (`ingredient-overrides.json`) were drafted by language models
inside the application and shipped through its curation queue.

- The recipes were written by `openai/gpt-6-luna`, in English and Polish, from
  the ingredients of `ingredients.json` alone, and held to the generator's rules
  by its validator. Their figures, allergens and diets are worked out by the
  engine, as those of every recipe are.
- The names were written by `google/gemini-3.1-flash-lite` for the foods a
  `Foundation` import gave on 2026-10-13, and by `openai/gpt-6-luna` for the six
  fats an import has given besides since it takes fats. 272 ship: one for every
  food of an import that the catalogue does not hold already.
- Every recipe was reviewed in both languages, and every name against the
  description of its food, before it was approved; what the review found was
  corrected first, in 43 of the 109 recipes and in 44 of the 272 names.

## Where the figures are from

The catalogue has two layers, and each takes its figures from one source:

- **The curated ingredients of this file take theirs from USDA SR Legacy,** one
  food for each ingredient: its energy and macronutrients come from that food, so
  do the four figures of a label wherever that food gives them
  ([Fibre, sugars, salt and saturated fat](#fibre-sugars-salt-and-saturated-fat)),
  and its household measures give the weight of a piece or a teaspoon. SR Legacy
  holds nearly every food a recipe needs, spices, bread, pasta and tortillas
  among them, with whole figures and household
  measures; that it no longer changes keeps the figures under the recipes still.
  A food SR Legacy lacks in the form the ingredient describes is taken from the
  Foundation set (canned black beans, which it has drained; red onion) or from the
  same source's survey foods, FNDDS (jam with less sugar, which most jam in Polish
  shops is), and one none of them has from the Polish tables (curd cheese). A food that no reference
  table holds is left out rather than taken from a label: rounded to a teaspoon,
  a label gives nothing per 100 g of a spice (garam masala is left out so).
- **An instance's import takes the Foundation set** (see
  [Choosing `FDC_DATA_TYPES`](#choosing-fdc_data_types)). Where it brings a food
  a curated ingredient already is, the ingredient names it in `importedAs`, its
  row is left out, and the curated figures are the ones every recipe is counted
  with ([Foods the catalogue already has](#foods-the-catalogue-already-has)).

The figures of the ingredients below are those of
[USDA FoodData Central](https://fdc.nal.usda.gov/), of its SR Legacy data set
(canned black beans and red onion of its Foundation set, low-sugar jam of FNDDS), each by the id of its
food there. What is measured in millilitres was worked
out from the figures of 100 g and from what the database says a cup of the food
weighs; the weight of a lemon, of a lime, of a cherry tomato, of a slice of
rye bread, of a jalapeño and of a red onion are the database's as well.

| Ingredient            | FDC id  | The food in the database                                                            |
| --------------------- | ------- | ----------------------------------------------------------------------------------- |
| `chicken-breast`      | 171077  | Chicken, broiler or fryers, breast, skinless, boneless, meat only, raw              |
| `turkey-breast`       | 174515  | Turkey, retail parts, breast, meat only, raw                                        |
| `ground-beef`         | 171796  | Beef, ground, 85% lean meat / 15% fat, raw                                          |
| `shrimp`              | 175179  | Crustaceans, shrimp, raw                                                            |
| `canned-tuna`         | 173709  | Fish, tuna, light, canned in water, drained solids                                  |
| `chickpeas`           | 173800  | Chickpeas (garbanzo beans, bengal gram), mature seeds, canned, drained solids       |
| `kidney-beans`        | 174285  | Beans, kidney, red, mature seeds, canned, drained solids                            |
| `black-beans`         | 2644285 | Beans, black, canned, sodium added, drained and rinsed                              |
| `edamame`             | 168410  | Edamame, frozen, unprepared                                                         |
| `tofu`                | 172475  | Tofu, raw, firm, prepared with calcium sulfate                                      |
| `whole-milk`          | 171265  | Milk, whole, 3.25% milkfat, with added vitamin D                                    |
| `olive-oil`           | 171413  | Oil, olive, salad or cooking                                                        |
| `coconut-oil`         | 171412  | Oil, coconut                                                                        |
| `lemon`               | 167746  | Lemons, raw, without peel                                                           |
| `lime`                | 168155  | Limes, raw                                                                          |
| `salt`                | 173468  | Salt, table                                                                         |
| `black-pepper`        | 170931  | Spices, pepper, black                                                               |
| `apple-cider-vinegar` | 173469  | Vinegar, cider                                                                      |
| `soy-sauce`           | 174277  | Soy sauce made from soy and wheat (shoyu)                                           |
| `parsley`             | 170416  | Parsley, fresh                                                                      |
| `basil`               | 172232  | Basil, fresh                                                                        |
| `dill`                | 172233  | Dill weed, fresh                                                                    |
| `dried-oregano`       | 171328  | Spices, oregano, dried                                                              |
| `paprika`             | 171329  | Spices, paprika                                                                     |
| `cinnamon`            | 171320  | Spices, cinnamon, ground                                                            |
| `ginger`              | 169231  | Ginger root, raw                                                                    |
| `sour-cream`          | 171257  | Cream, sour, cultured                                                               |
| `heavy-cream`         | 170859  | Cream, fluid, heavy whipping                                                        |
| `kefir`               | 170904  | Kefir, lowfat, plain, LIFEWAY                                                       |
| `gouda-cheese`        | 171241  | Cheese, gouda                                                                       |
| `rapeseed-oil`        | 172336  | Oil, canola                                                                         |
| `sunflower-oil`       | 171025  | Oil, sunflower, linoleic, (approx. 65%)                                             |
| `cocoa-powder`        | 169593  | Cocoa, dry powder, unsweetened                                                      |
| `coconut-milk`        | 170173  | Nuts, coconut milk, canned (liquid expressed from grated meat and water)            |
| `rye-bread`           | 172684  | Bread, rye                                                                          |
| `buckwheat-groats`    | 170685  | Buckwheat groats, roasted, dry                                                      |
| `millet`              | 169702  | Millet, raw                                                                         |
| `raisins`             | 168165  | Raisins, dark, seedless (Includes foods for USDA's Food Distribution Program)       |
| `herring-fillet`      | 175116  | Fish, herring, Atlantic, raw                                                        |
| `mackerel-fillet`     | 175119  | Fish, mackerel, Atlantic, raw                                                       |
| `trout-fillet`        | 173717  | Fish, trout, rainbow, farmed, raw                                                   |
| `smoked-salmon`       | 173687  | Fish, salmon, chinook, smoked                                                       |
| `pork-tenderloin`     | 168249  | Pork, fresh, loin, tenderloin, separable lean only, raw                             |
| `chicken-thigh`       | 172385  | Chicken, broilers or fryers, thigh, meat and skin, raw                              |
| `bacon`               | 168277  | Pork, cured, bacon, unprepared                                                      |
| `black-olives`        | 169094  | Olives, ripe, canned (small-extra large)                                            |
| `romaine-lettuce`     | 169247  | Lettuce, cos or romaine, raw                                                        |
| `canned-tomatoes`     | 170051  | Tomatoes, red, ripe, canned, packed in tomato juice                                 |
| `pumpkin-seeds`       | 170556  | Seeds, pumpkin and squash seed kernels, dried                                       |
| `salmon-fillet`       | 175167  | Fish, salmon, Atlantic, farmed, raw                                                 |
| `large-egg`           | 171287  | Egg, whole, raw, fresh                                                              |
| `greek-yogurt`        | 170894  | Yogurt, Greek, plain, nonfat (Includes foods for USDA's Food Distribution Program)  |
| `cheddar-cheese`      | 173414  | Cheese, cheddar (Includes foods for USDA's Food Distribution Program)               |
| `white-rice`          | 168877  | Rice, white, long-grain, regular, raw, enriched                                     |
| `pasta`               | 169736  | Pasta, dry, enriched                                                                |
| `rolled-oats`         | 173904  | Cereals, oats, regular and quick, not fortified, dry                                |
| `whole-grain-bread`   | 172688  | Bread, whole-wheat, commercially prepared                                           |
| `potato`              | 170026  | Potatoes, flesh and skin, raw                                                       |
| `broccoli`            | 170379  | Broccoli, raw                                                                       |
| `spinach`             | 168462  | Spinach, raw                                                                        |
| `tomato`              | 170457  | Tomatoes, red, ripe, raw, year round average                                        |
| `cherry-tomatoes`     | 170457  | Tomatoes, red, ripe, raw, year round average                                        |
| `onion`               | 170000  | Onions, raw                                                                         |
| `bell-pepper`         | 170108  | Peppers, sweet, red, raw                                                            |
| `carrot`              | 170393  | Carrots, raw                                                                        |
| `avocado`             | 171705  | Avocados, raw, all commercial varieties                                             |
| `banana`              | 173944  | Bananas, raw                                                                        |
| `blueberries`         | 171711  | Blueberries, raw                                                                    |
| `red-lentils`         | 174284  | Lentils, pink or red, raw                                                           |
| `almonds`             | 170567  | Nuts, almonds                                                                       |
| `peanut-butter`       | 172470  | Peanut butter, smooth style, without salt                                           |
| `quinoa`              | 168874  | Quinoa, uncooked                                                                    |
| `honey`               | 169640  | Honey                                                                               |
| `cod-fillet`          | 171955  | Fish, cod, Atlantic, raw                                                            |
| `cottage-cheese`      | 172179  | Cheese, cottage, creamed, large or small curd                                       |
| `mozzarella`          | 170845  | Cheese, mozzarella, whole milk                                                      |
| `butter`              | 173430  | Butter, without salt                                                                |
| `brown-rice`          | 169703  | Rice, brown, long-grain, raw (Includes foods for USDA's Food Distribution Program)  |
| `couscous`            | 169699  | Couscous, dry                                                                       |
| `tortilla-wrap`       | 175037  | Tortillas, ready-to-bake or -fry, flour, refrigerated                               |
| `sweet-potato`        | 168482  | Sweet potato, raw, unprepared (Includes foods for USDA's Food Distribution Program) |
| `zucchini`            | 169291  | Squash, summer, zucchini, includes skin, raw                                        |
| `cucumber`            | 168409  | Cucumber, with peel, raw                                                            |
| `mushrooms`           | 169251  | Mushrooms, white, raw                                                               |
| `green-beans`         | 169961  | Beans, snap, green, raw                                                             |
| `cauliflower`         | 169986  | Cauliflower, raw                                                                    |
| `garlic`              | 169230  | Garlic, raw                                                                         |
| `apple`               | 171688  | Apples, raw, with skin (Includes foods for USDA's Food Distribution Program)        |
| `orange`              | 169097  | Oranges, raw, all commercial varieties                                              |
| `strawberries`        | 167762  | Strawberries, raw                                                                   |
| `walnuts`             | 170187  | Nuts, walnuts, english                                                              |
| `chia-seeds`          | 170554  | Seeds, chia seeds, dried                                                            |
| `feta-cheese`         | 173420  | Cheese, feta                                                                        |
| `cumin`               | 170923  | Spices, cumin seed                                                                  |
| `ground-coriander`    | 170922  | Spices, coriander seed                                                              |
| `turmeric`            | 172231  | Spices, turmeric, ground                                                            |
| `ground-chili`        | 170932  | Spices, pepper, red or cayenne                                                      |
| `dried-thyme`         | 170938  | Spices, thyme, dried                                                                |
| `dried-rosemary`      | 171333  | Spices, rosemary, dried                                                             |
| `dried-marjoram`      | 170928  | Spices, marjoram, dried                                                             |
| `caraway-seeds`       | 170918  | Spices, caraway seed                                                                |
| `bay-leaf`            | 170917  | Spices, bay leaf                                                                    |
| `allspice`            | 171315  | Spices, allspice, ground                                                            |
| `curry-powder`        | 170924  | Spices, curry powder                                                                |
| `taco-seasoning`      | 172243  | Seasoning mix, dry, taco, original                                                  |
| `fresh-coriander`     | 169997  | Coriander (cilantro) leaves, raw                                                    |
| `fresh-mint`          | 173475  | Spearmint, fresh                                                                    |
| `sesame-oil`          | 171016  | Oil, sesame, salad or cooking                                                       |
| `tahini`              | 170189  | Seeds, sesame butter, tahini, from roasted and toasted kernels (most common type)   |
| `jalapeno`            | 168576  | Peppers, jalapeno, raw                                                              |
| `red-onion`           | 790577  | Onions, red, raw                                                                    |
| `lemon-juice`         | 167747  | Lemon juice, raw                                                                    |
| `lime-juice`          | 168156  | Lime juice, raw                                                                     |
| `mayonnaise`          | 171009  | Salad dressing, mayonnaise, regular                                                 |
| `leek`                | 169246  | Leeks, (bulb and lower leaf-portion), raw                                           |
| `napa-cabbage`        | 169979  | Cabbage, chinese (pe-tsai), raw                                                     |
| `spring-onion`        | 170005  | Onions, spring or scallions (includes tops and bulb), raw                           |
| `shallot`             | 170499  | Shallots, raw                                                                       |
| `blackberries`        | 173946  | Blackberries, raw                                                                   |
| `watermelon`          | 167765  | Watermelon, raw                                                                     |
| `grapefruit`          | 173033  | Grapefruit, raw, pink and red and white, all areas                                  |
| `prunes`              | 168162  | Plums, dried (prunes), uncooked                                                     |
| `dried-cranberries`   | 171723  | Cranberries, dried, sweetened (Includes foods for USDA's Food Distribution Program) |
| `rhubarb`             | 167758  | Rhubarb, raw                                                                        |
| `sauerkraut`          | 169279  | Sauerkraut, canned, solids and liquids                                              |
| `chives`              | 169994  | Chives, raw                                                                         |
| `broad-beans`         | 170377  | Broadbeans, immature seeds, raw                                                     |
| `kohlrabi`            | 168424  | Kohlrabi, raw                                                                       |
| `celeriac`            | 170400  | Celeriac, raw                                                                       |
| `red-currants`        | 173964  | Currants, red and white, raw                                                        |
| `blackcurrants`       | 173963  | Currants, european black, raw                                                       |
| `gooseberries`        | 173030  | Gooseberries, raw                                                                   |
| `sorrel`              | 170076  | Dock, raw                                                                           |
| `lambs-lettuce`       | 169219  | Cornsalad, raw                                                                      |
| `grated-horseradish`  | 173472  | Horseradish, prepared                                                               |
| `capers`              | 172238  | Capers, canned                                                                      |
| `chicken-liver`       | 171060  | Chicken, liver, all classes, raw                                                    |
| `duck-meat`           | 172410  | Duck, domesticated, meat only, raw                                                  |
| `rabbit-meat`         | 172521  | Game meat, rabbit, domesticated, composite of cuts, raw                             |
| `pearl-barley`        | 170284  | Barley, pearled, raw                                                                |
| `breadcrumbs`         | 174928  | Bread, crumbs, dry, grated, plain                                                   |
| `dried-yeast`         | 175043  | Leavening agents, yeast, baker's, active dry                                        |
| `baking-powder`       | 172803  | Leavening agents, baking powder, double-acting, sodium aluminum sulfate             |
| `low-sugar-jam`       | 2710305 | Jam or jelly, reduced sugar                                                         |
| `dark-chocolate`      | 170273  | Chocolate, dark, 70-85% cacao solids                                                |

The figures of five of them differ from those of their food in the database more than rounding
explains, as it is the nearest food of the same kind there: `cheddar-cheese`, `whole-grain-bread`,
`bell-pepper`, `peanut-butter` and `tortilla-wrap`. SR Legacy has no food of cherry tomatoes of
their own: it gives them as a portion of red tomatoes (`1 cherry`, 17 g), so `cherry-tomatoes` has
the figures of that food. Sorrel is there as dock, the genus it belongs to. Duck is there raw with
the skin of the whole bird or without any, so `duck-meat` is the meat alone and says so.

Curd cheese (`curd-cheese`, twaróg półtłusty) is not in that database. Its
figures are those of the Polish tables of the composition of food, as the
National Centre for Nutrition Education prints them
([Przetwory mleczne](https://ncez.pzh.gov.pl/abc-zywienia/przetwory-mleczne-co-wybierac-czego-unikac/);
Kunachowicz H., Nadolna I., Przygoda B., Iwanow K., _Wartość odżywcza wybranych
produktów spożywczych i typowych potraw_, PZWL, Warszawa 2012).

## Fibre, sugars, salt and saturated fat

Beside its energy and macronutrients an ingredient gives what a label gives besides, in 100 g or
100 ml of it: `fiberPer100`, `sugarsPer100`, `saltPer100` and `saturatedFatPer100`. They are those
of its food in the table above, and salt is the food's sodium times 2.5, as a label works it out.

Where its food does not give one of them, the figure is taken from another food of the same source
that is the same thing in another form, the nearest there is: raw or dry before cooked, and flour of
the same grain before the grain cooked. Fibre and sugars are scaled by the two foods' carbohydrate,
saturated fat by their fat, whose share of saturated fat cooking changes little. The table below
names each figure taken so; a cooked food is the weakest source of them, as cooking moves the
figures of a food's carbohydrate (raw lentils give 2 g of sugars by this scaling, cooked ones 5.6 g).

| Ingredient         | Figure                | FDC id           | The food it is taken from                                                                        | Scaled by                   |
| ------------------ | --------------------- | ---------------- | ------------------------------------------------------------------------------------------------ | --------------------------- |
| `quinoa`           | sugars 2.6            | 168917           | Quinoa, cooked                                                                                   | carbohydrate, 64.16 / 21.3  |
| `tofu`             | sugars 0.9            | 172476           | Tofu, raw, regular, prepared with calcium sulfate                                                | carbohydrate, 2.78 / 1.87   |
| `red-lentils`      | sugars 2              | 172420           | Lentils, raw                                                                                     | carbohydrate, 63.1 / 63.35  |
| `black-beans`      | fibre 8.3, sugars 0.3 | 175238           | Beans, black, mature seeds, canned, low sodium                                                   | carbohydrate, 19.81 / 16.55 |
| `black-beans`      | saturated fat 0.3     | 175238           | Beans, black, mature seeds, canned, low sodium                                                   | fat, 1.27 / 0.29            |
| `chia-seeds`       | sugars 1.6            | 2707590          | Chia seeds (FNDDS: the figures of 170554, with sugars)                                           | not scaled                  |
| `buckwheat-groats` | sugars 2.8            | 170687           | Buckwheat flour, whole-groat                                                                     | carbohydrate, 74.95 / 70.59 |
| `millet`           | sugars 1.6            | 172023           | Millet flour                                                                                     | carbohydrate, 72.85 / 75.12 |
| `couscous`         | sugars 0.3            | 169700           | Couscous, cooked                                                                                 | carbohydrate, 77.43 / 23.22 |
| `coconut-milk`     | fibre 1.1, sugars 1.6 | 170172           | Nuts, coconut milk, raw (liquid expressed from grated meat and water)                            | carbohydrate, 2.7 / 5.54    |
| `edamame`          | saturated fat 0.6     | 168411           | Edamame, frozen, prepared                                                                        | fat, 4.73 / 5.2             |
| `curd-cheese`      | saturated fat 2.9     | 2705748, 2705749 | Cheese, cottage, creamed, large or small curd; Cottage cheese, farmer's (FNDDS: 62 % of the fat) | fat, 4.7 g at 62 %          |
| `broad-beans`      | sugars 1.1            | 175205           | Broadbeans (fava beans), mature seeds, raw                                                       | carbohydrate, 11.7 / 58.3   |
| `red-onion`        | saturated fat 0       | 170000           | Onions, raw                                                                                      | fat, 0.1 / 0.1              |

The source's SR Legacy set gives all but two of them; those come from FNDDS, the same source's
foods of its dietary survey (the release of 2024-10-31). Meat and fish have no fibre, and a food
with no carbohydrate has no sugars: a blank there is written as zero. Curd cheese, whose other
figures are from the Polish tables, has no fibre, as no dairy food has, and all of its
carbohydrate is lactose, so its sugars are its carbohydrate. What no food of the source gives is
left out, and a sum with such a part is shown as at least what the rest add up to:
`npm run data:lint` lists those ingredients (the sugars of dill, mint, sorrel, gooseberries and four
dried herbs and spices, the salt of curd cheese, the saturated fat of sorrel, the fibre and sugars of
blackcurrants, and those two and the saturated fat of lamb's lettuce).

The foods of a USDA import have them from the import, which reads them from version 2 of the
importer on. Foods an older importer wrote are loaded without them, and the administrator's panel
offers the import again.

## Allergens

`allergens` names what an ingredient holds, and what most of its kind is made
with: mayonnaise has mustard in it beside eggs, the blends sold as curry powder
celery or mustard, and dark chocolate the lecithin of soy. A false alarm hides a
food from somebody who could have eaten it; a miss puts it on the plate of
somebody who cannot.

The names are those of `Allergen` in `packages/shared`. They stand for twelve of
the fourteen groups a label in the European Union has to name, crustaceans and
molluscs being one of them here (`shellfish`). Lupin and sulphites are left out:
no food here holds lupin, and none of the sources says which hold sulphites, so
that a warning would be missing where it matters.

A product of a shop can hold more than most of its kind: two in five hams on
sale in Poland list celery or mustard among their ingredients or their traces.
Such a food is not flagged, and the application tells people to read labels.

A food of a USDA import has its allergens from its name
([`classify.ts`](../apps/api/src/admin/usda/classify.ts)), read again at every
update of the catalogue: one that came to be known after the import is there all
the same. The kind of product a name tells of counts with what such a product is
made with ([`made-with.ts`](../apps/api/src/admin/usda/made-with.ts)): the flour
of macaroni, the eggs of a cake, the milk of a pudding. These were read against
what the source measured in the foods: added folic acid stands for enriched
flour, lactose for milk, and cholesterol in a food of plants for milk, eggs or
meat.

## Ingredients that are counted, not weighed

Nobody cooks with "110 g of egg". An ingredient with a `displayUnit` is shown,
bought and kept in the pantry in pieces of its own:

| `displayUnit` | For                | In `ingredients.json`                                                              |
| ------------- | ------------------ | ---------------------------------------------------------------------------------- |
| `piece`       | what is used whole | egg, banana, avocado, apple, orange, grapefruit, lemon, lime, onion, tortilla wrap |
| `slice`       | bread              | whole-grain bread, rye bread                                                       |
| `clove`       | garlic             | garlic                                                                             |
| `handful`     | leafy greens       | spinach                                                                            |

It needs a `gramsPerPiece`: the weight of one piece, slice, clove or handful.
Nutrition is still worked out from grams, and a recipe may write the line in
grams or in pieces; only what is shown changes (`2 slices`, not `80 g`). An
amount too small to be half a piece stays in grams. Vegetables sold by weight
(tomato, potato, carrot) have a `gramsPerPiece` for recipes that count them, but
no `displayUnit`: they are shown in grams. The lint refuses a `displayUnit`
without a `gramsPerPiece`.

## Ingredients measured with a teaspoon

Nobody weighs out 2 g of paprika either. An ingredient with a `perTeaspoon` is
shown in teaspoons in a recipe and a planned meal: a quarter or a half of one,
then whole ones to the nearest half, up to four; below a quarter of a teaspoon a
dry one is shown in pinches, a sixteenth of a teaspoon each, and more than four
teaspoons by weight or volume. `perTeaspoon` is how much a level teaspoon holds in
the canonical unit, from the household measures of USDA SR Legacy:

| Ingredient              | `perTeaspoon` | SR Legacy                                                 |
| ----------------------- | ------------- | --------------------------------------------------------- |
| salt                    | 6 g           | Salt, table: 1 tsp = 6 g                                  |
| black pepper            | 2.3 g         | Spices, pepper, black: 1 tsp, ground = 2.3 g              |
| paprika                 | 2.3 g         | Spices, paprika: 1 tsp = 2.3 g                            |
| cinnamon                | 2.6 g         | Spices, cinnamon, ground: 1 tsp = 2.6 g                   |
| dried oregano           | 1 g           | Spices, oregano, dried: 1 tsp, leaves = 1 g               |
| cumin                   | 2.1 g         | Spices, cumin seed: 1 tsp, whole = 2.1 g                  |
| ground coriander        | 1.8 g         | Spices, coriander seed: 1 tsp = 1.8 g                     |
| turmeric                | 3 g           | Spices, turmeric, ground: 1 tsp = 3 g                     |
| ground chili            | 1.8 g         | Spices, pepper, red or cayenne: 1 tsp = 1.8 g             |
| dried thyme             | 1 g           | Spices, thyme, dried: 1 tsp, leaves = 1 g                 |
| dried rosemary          | 1.2 g         | Spices, rosemary, dried: 1 tsp = 1.2 g                    |
| dried marjoram          | 0.6 g         | Spices, marjoram, dried: 1 tsp = 0.6 g                    |
| caraway seeds           | 2.1 g         | Spices, caraway seed: 1 tsp = 2.1 g                       |
| bay leaf                | 0.6 g         | Spices, bay leaf: 1 tsp, crumbled = 0.6 g                 |
| allspice                | 1.9 g         | Spices, allspice, ground: 1 tsp = 1.9 g                   |
| curry powder            | 2 g           | Spices, curry powder: 1 tsp = 2 g                         |
| taco seasoning          | 2.9 g         | Seasoning mix, dry, taco, original: 2 tsp = 5.7 g         |
| grated horseradish      | 5 g           | Horseradish, prepared: 1 tsp = 5 g                        |
| capers                  | 2.9 g         | Capers, canned: 1 tbsp, drained = 8.6 g                   |
| dried yeast             | 4 g           | Leavening agents, yeast, baker's, active dry: 1 tsp = 4 g |
| baking powder           | 4.6 g         | Leavening agents, baking powder: 1 tsp = 4.6 g            |
| lemon juice, lime juice | 5 ml          | a teaspoon of 5 ml                                        |

Nutrition, the shopping list and the pantry go on by weight or volume. The lint
refuses a `perTeaspoon` on what is counted in pieces.

Lemon and lime juice are ingredients of their own (SR Legacy "Lemon juice, raw"
and "Lime juice, raw", per 100 ml with their density): a recipe that uses only
the juice of the fruit names the juice, in millilitres; a recipe that grates the
zest as well keeps the fruit.

## The kind of protein

`proteinKind` says which kind of protein an ingredient is, for the limits a
profile may set on how many meals of a day and of seven days hold the same kind:

| `proteinKind` | In `ingredients.json`                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `chicken`     | chicken breast, chicken thigh, chicken liver                                                                                    |
| `turkey`      | turkey breast                                                                                                                   |
| `beef`        | ground beef                                                                                                                     |
| `pork`        | pork tenderloin, bacon                                                                                                          |
| `fish`        | salmon, smoked salmon, cod, canned tuna, herring, mackerel, trout                                                               |
| `seafood`     | shrimp                                                                                                                          |
| `eggs`        | egg                                                                                                                             |
| `dairy`       | whole milk, kefir, Greek yogurt, heavy cream, sour cream, cheddar, gouda, mozzarella, feta, curd cheese, cottage cheese, butter |
| `legumes`     | chickpeas, red lentils, black beans, kidney beans, broad beans, edamame, tofu                                                   |

A meal is of a kind when the ingredients of that kind give at least a fifth of
its protein: chicken in a yogurt sauce is a chicken meal, and the spoon of yogurt
does not make it a dairy one as well. A meal may be of two kinds, or of none:
grains, vegetables, fruit, nuts and seeds (peanut butter among them) are of no
kind. The egg is under `dairy` as its `category`, the grouping of the shopping
list, and a kind of its own here. Duck and rabbit are of no kind, as nobody asks for fewer of
them; imported foods have none either.

## Packs

`packSize` is what one buys of an ingredient at a time, in its canonical unit:
500 for a tray of chicken, 550 for a carton of ten eggs, 1000 for a litre of
milk. A shopping list says how many packs a row takes, and whoever buys them
has the rest in the pantry. What is sold loose or by weight (tomato, potato,
apple, garlic) has no `packSize`.

`perishable: true` marks a pack that does not keep once it is opened: meat,
fish, dairy, bread, tofu, a punnet of berries, a head of broccoli, an opened
tin. What a plan leaves of such a pack is what it wastes, so the planner leans
towards meals that use an opened pack up, and a plan says what it buys of these
packs against what it uses. A pack used to four fifths counts as used: what is
left of it is no reason for another meal. Rice, pasta, oil, nuts and eggs keep,
and are left unmarked. The lint refuses `perishable` without a `packSize`.

The lint prints, for each diet, how much of these packs a week's plan uses. The
weight the planner gives them was chosen with
[`apps/api/scripts/tune-pack-weight.ts`](../apps/api/scripts/tune-pack-weight.ts),
which prints what each weight does to the packs, to the split and to the variety
of the plans of every diet; run it again when the catalogue has grown.

Fresh meat and fish keep from their purchase about as long as from their
opening, so a shopping list counts their packs day by day as a plan does and
says which of them to buy later and from which day. Meat and fish that keep
closed far longer carry a tag that leaves them out: `pantry` for a tin, `cured`
for what is smoked, salted or cured (smoked salmon, bacon).

See [docs/ops/curation-shipping.md](../docs/ops/curation-shipping.md) for how the
curation queue ships its batches.

## Substitutes

`substitutions.json` names, for an ingredient, another that can take its place
in a recipe:

```json
{ "from": "white-rice", "to": "buckwheat-groats" }
```

A rule goes one way: a pair that works both ways is two rules. Both are
ingredients of `ingredients.json`, as a food of an import is not in the
catalogue of every instance, and the lint refuses a name it does not know.
Every update of the catalogue makes the rules in the database those of the
file, so an instance keeps none of its own.

The engine uses them in two places:

- The window that swaps an ingredient of a planned meal says what the catalogue
  suggests, with no model asked. Of the substitutes the rules name for the
  ingredient, it is the one the profile's diet, allergens and excluded
  ingredients allow that moves a serving least; one the profile dislikes only
  where the rules name nothing else. Its amount holds the same energy as what it
  replaces, and is three times that amount at most.
- The proposals of a shopping list offer one ingredient in place of another
  where a rule joins two of its rows, at most two meals of the list's days use
  the first, and the list would then buy fewer packs.

Name a substitute a cook would use in most recipes of the ingredient, within
its kind: grains and groats for each other, lean meats, oily fish, beans,
yellow cheeses, cooking oils. The engine checks the diet, the allergens and the
amount, but it cannot tell a salad from a sauce: a swap that works in one and
not in the other goes one way only, or not at all. Fresh tomatoes take the
place of canned ones, and canned ones never that of fresh.

## What a dish is

A recipe may say what kind of dish it is, which decides whether a plan of sweet
breakfasts may hold it, and what may be put on its plate beside it when two
people eat it together and one of them needs more of something than the dish
gives:

```json
"taste": "savoury", "form": "plate", "starchBase": "rice"
```

`taste` is `savoury` or `sweet`. `form` is `plate`, `soup`, `salad`,
`sandwich` or `porridge_dessert` (a porridge, a dessert, a sweet bowl).
`starchBase` is the starch the dish is built on: `rice`, `pasta`, `potatoes`,
`groats` (oats, quinoa and couscous among them), `bread` (tortillas and
pancakes among them) or `none`. A key that is left out is read as the
ingredients and the title suggest: the starch that brings at least a tenth of
the dish's energy, sweet only where something sweet is in it and nothing
savoury (an egg, a pinch of salt and ginger are neither), the form its title
names in either language. A sweet dish holds neither meat nor fish: the
data lint refuses one that does. Something put on the
plate never adds a second starch, keeps the dish's taste and suits its form, so
a key that the suggestion gets wrong is worth writing. The curation queue
writes all three for a draft, as the administrator approved them.

## Recipes from elsewhere

A recipe that was taken in from somewhere else says so:

```json
"source": { "url": "https://recipes.example/salmon-rice-bowl", "license": "https://creativecommons.org/licenses/by/4.0/" }
```

`license` is the licence the recipe may be passed on under, by its address or
its name; `url`, when there is one, begins with `http://` or `https://`. Both
are shown with the recipe wherever it is read. A recipe written here has no
`source`. The curation queue writes the key for a draft that came from an
import; nothing else needs to.

`import-aliases.json` is what an import goes by when a recipe calls an
ingredient something the catalogue does not:

```json
{ "courgette": "zucchini", "prawns": "shrimp" }
```

A name on the left is matched in full, in a plain form: lower case, one of a
thing, without the words that say how it is cut or how big it is ("2 large
ripe courgettes, sliced" is `courgette`). The slug on the right has to be an
ingredient of the catalogue; `npm run data:lint` refuses the file otherwise.
Write down a name only when it is the same food: "dried apricots" are not
`apricot`, and "milk" is not `whole-milk`. A recipe whose ingredient is still
not known after that is refused by the import, with the name it did not know.
The file changes no recipe that exists and is not read by a database update.

## Choosing `FDC_DATA_TYPES`

The importer defaults to `Foundation` because that's the only FDC dataset
that's a good fit for a generic, worldwide meal planner. The other dataTypes
are documented here mostly so the choice doesn't get re-litigated:

| dataType                   | Size   | What you get                                                                                                                                                                                       | Use it?                           |
| -------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| **`Foundation`** (default) | ~330   | Clean generic names — `Beef, ground, raw`, `Spinach, raw`. USDA's modern curated subset.                                                                                                           | **Yes.**                          |
| `SR Legacy`                | ~7 000 | The retired (2019) Standard Reference release. Full of hyper-specific cuts (`Beef, New Zealand, imported, brisket point end, separable lean and fat, trimmed to 0" fat, choice, cooked, grilled`). | **No, unless you have a reason.** |
| `Branded`                  | ~1.5 M | Entirely brand-name packaged products.                                                                                                                                                             | No — not a whole-food source.     |
| `Survey (FNDDS)`           | ~7 000 | Composed meals / mixed dishes for dietary recall surveys, not ingredients.                                                                                                                         | No.                               |

The reason `SR Legacy` is the trap to avoid: every hyper-specific cut becomes an
ingredient a user searches past and the naming run has to name.
The recipes a model writes are drawn from the curated catalogue alone, whatever
an import brings, unless a run of the panel is asked for the whole catalogue.
The number of ingredients also drives seed time — Foundation seeds in seconds,
the full SR Legacy corpus takes ~11 minutes.

### What an import leaves out

A food whose record lacks protein, fat or carbohydrate is left out and named in
the report of the run: stored as zero, the missing one would make every recipe
that uses the food wrong. Forty of the 424 foods of the `Foundation` set are
left out so (read on 2026-12-26): seventeen dry beans measured without their
water, and fruit, vegetables, juices, mayonnaise and salt without their fat or
carbohydrate. Those of them that a kitchen here knows (leek, napa cabbage, spring
onion, shallot, mayonnaise, prunes and a few more) are in `ingredients.json`,
with the figures of SR Legacy.

A product named by its brand (`Candies, MARS SNACKFOOD US, SNICKERS Bar`, some 640
of the SR Legacy set) is left out as well ([`brands.ts`](../apps/api/src/admin/usda/brands.ts)):
its name does not tell what is in it, its allergens least of all. A catalogue update
takes away those an earlier import brought. One that a recipe or a pantry still uses
is retired instead, and flagged with every allergen its name leaves unsaid.

A fat is taken all the same. The set reports an oil's fat and nothing else, and
butter's fat and water, because there is next to nothing else in them; what is
fat for four fifths of its weight or more is taken with no protein and no
carbohydrate where its record names none. An oil's row then holds the fat of a
nutrition label, 93 to 95 g in 100 g: a few per cent under what the bottle
holds, which is all fat.

### Foods the catalogue already has

An import brings foods the curated file has under a name of its own: raw
chicken breast, strawberries, white rice. Left as two rows they are two foods to
the pantry, to a shopping list and to a plan, each with figures of its own. A
curated ingredient therefore names the rows of an import that are the same food,
by their slugs:

```json
{ "slug": "strawberries", "importedAs": ["strawberries-raw"] }
```

The catalogue leaves those rows out, and a recipe that names one of them means
the curated ingredient. Name a food only when it is the same in the form the
curated row describes: raw for raw, canned for canned. A stage of ripeness or of
harvest is the same food (overripe bananas, baby spinach), and so is a variety
of a fruit or a vegetable, named by the nearest kind the catalogue holds: Fuji
apples by apples, grape tomatoes by cherry tomatoes, crimini mushrooms by
mushrooms. Onions and peppers of another colour stay foods of their own, as do
another cut (a chicken breast with its skin) and another fat level
(milk at 2 %). `npm run data:lint` says how many foods of an import were left
out so, and refuses a name that is an ingredient of the curated file or that two
of them claim.

If a specific worldwide staple is missing (miso, tahini, plantain, kefir,
specific European fish), add it to `ingredients.json` rather than enabling
`SR Legacy` — you keep control of the name, density, allergen flags, and
diet-compatibility tags.
