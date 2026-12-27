# AI model recommendations

Practical guidance for picking provider + model combinations that work for
this app's AI surfaces. The deterministic engine owns every quantitative
claim — the AI's job is structure, names, and prose. The hard requirements
are JSON-shape compliance, an answer inside the wait of the request (see
[Limits on every request](#limits-on-every-request)), and reasonable Polish
when a non-`en` locale is in scope.

The recommendations below are opinionated and grounded in the actual prompt
sizes and JSON shapes this codebase produces. They are not a survey of "good
models" — they are picks that fit _this_ app.

---

## Surface vs. demand

Different AI surfaces stress the model differently. Pick the cheapest
provider/model that clears the demand bar for the surface you actually use.

| Surface                                | Endpoint / file                                                                                                                                                                                                                                  | Input                                                                                                                              | Output                                              | JSON strictness                                    | Locale-keyed                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------- | ------------------------------------ |
| **Recipe draft from prompt**           | `POST /api/recipes/drafts/from-prompt` ([ai-recipe-draft.service.ts](../../apps/api/src/recipes/ai-recipe-draft.service.ts))                                                                                                                     | ~5.4–5.9k tok (the curated catalogue in English and the user's language, the account's recipes of the meal and cuisine, the rules) | ~1.5k tok per locale                                | strict, nested                                     | yes                                  |
| **Admin recipe batch**                 | `POST /api/admin/drafts/recipes/generate` ([recipe-generator.runner.ts](../../apps/api/src/admin/drafts/recipe-generator.runner.ts))                                                                                                             | ~16–17k tok a call (the rules, six examples, the curated catalogue with its names in each language)                                | ~1.5k tok per locale                                | strict, nested                                     | yes                                  |
| **AI meal swap**                       | `POST /api/meal-plans/ai-swap-meal`                                                                                                                                                                                                              | ~1.8–2.2k tok (candidate pool)                                                                                                     | ~100 tok (pick + reason)                            | lenient                                            | no                                   |
| **AI ingredient swap suggest**         | `POST /api/meal-plans/swap-ingredient/ai-suggest`                                                                                                                                                                                                | ~600–800 tok                                                                                                                       | ~100 tok                                            | lenient                                            | no                                   |
| **Swap rewrite**                       | `POST /api/meal-plans/swap-ingredient/apply` with `rewriteWithAi: true`, only when the user ticks it                                                                                                                                             | ~350 tok (sentences only)                                                                                                          | ~500 tok                                            | strict (two keys)                                  | no: one call, in the user's language |
| **Weighing what the planner proposes** | `POST /api/meal-plans/:id/days/:dayId/variations`, `POST /api/meal-plans/:id/use-up` and `POST /api/shopping-lists/:id/proposals`, each with `weigh: true`, only when the user asks ([weigh.service.ts](../../apps/api/src/ai/weigh.service.ts)) | ~700–900 tok (up to eight options, a line each)                                                                                    | ~200 tok (an order, and a sentence for each option) | lenient                                            | no: one call, in the user's language |
| **Admin missing language**             | `POST /api/admin/drafts/translations/generate` ([translation.runner.ts](../../apps/api/src/admin/drafts/translation.runner.ts))                                                                                                                  | one recipe a call, ~600 tok (the title, the description and the steps, with two examples)                                          | ~300 tok                                            | strict (three keys, as many steps as it was given) | no: one call, one language           |
| **Admin ingredient-name draft**        | `POST /api/admin/drafts/ingredient-names/generate` and `.../regenerate` ([ingredient-namer.runner.ts](../../apps/api/src/admin/drafts/ingredient-namer.runner.ts))                                                                               | per-row, ~150 tok                                                                                                                  | ~80 tok                                             | strict                                             | yes                                  |

The prompts were counted on 2026-12-26 with the tokenizers of Llama 3.2 and Qwen 3, those of a
draft and a batch with English and Polish. A name in another language or a larger catalogue
moves them.

"Strict JSON" means: locale-keyed nested shape, every required key present,
every required locale populated, no markdown fences, no prose preamble. Small
or aggressively-quantised models fail this consistently; the
`AI_DRAFT_INVALID` toast traces back to this almost every time. The API then
logs a warning that begins with `AI_DRAFT_INVALID`
([ai-recipe-draft.service.ts](../../apps/api/src/recipes/ai-recipe-draft.service.ts)):
the provider, the model, what was wrong and the first 500 characters of what the
model answered, so the cause can be read and need not be guessed.

---

## Limits on every request

Every request to a model carries three limits, set per kind of request in
[apps/api/src/ai/operations.ts](../../apps/api/src/ai/operations.ts). No request
runs on a provider's defaults, save the temperature of one made to OpenAI or
Anthropic directly (below).

| Request                                | Wait           | Output cap                                                                              | Temperature |
| -------------------------------------- | -------------- | --------------------------------------------------------------------------------------- | ----------- |
| AI meal swap, AI ingredient suggestion | 60 s           | 400 tokens                                                                              | 0.2         |
| Weighing what the planner proposes     | 60 s           | 700 tokens                                                                              | 0.2         |
| Recipe draft from prompt               | 60 s           | 2,800 tokens for one language, 1,200 more for each further one                          | 0.7         |
| Swap rewrite                           | 20 s           | 3,000 tokens                                                                            | 0.3         |
| Admin recipe batch                     | 180 s per call | 1,500 tokens, and about 1,100 per recipe in one language, 700 more for each further one | 0.2         |
| Admin ingredient names                 | 180 s per call | 1,500 tokens, and about 80 per name in one language                                     | 0.2         |
| Admin missing language                 | 180 s per call | 1,800 tokens, and 120 more for each step of the recipe                                  | 0.2         |

- **Names written again cost a little more going in.** The model is told the names people
  refused for an ingredient, up to the last five, each with up to 200 characters of its reason,
  so a prompt grows with what was refused and an ingredient nobody refused a name of adds
  nothing to it.
- **The wait covers the whole failover chain.** With one provider it gets the
  full wait. With several, each provider still to be tried gets an equal share
  of what is left: a chain of a local model and a cloud model gives the local
  one 30 seconds, and the cloud one everything that remains. A provider that
  fails at once (a wrong key, a refused connection) costs the next one nothing.
- **A provider is called once.** The API does not let the provider libraries
  retry on their own; trying the next provider is the router's decision.
- **A request made to OpenAI or Anthropic directly carries no temperature.** No
  model of OpenAI's since GPT-5 takes one, and Anthropic's Messages API refuses
  one on every model, so the model samples as it does by default; OpenRouter, which
  leaves out what a model does not take, and Ollama get the temperature of the table.
- **A request made to Ollama says how much context it needs.** The window is that of
  the prompt and the longest answer allowed: 4,096 tokens for the short requests,
  12,288 for a recipe draft and about 28,672 for a batch. Without it Ollama opens
  4,096 on a machine with less than 24 GB of graphics memory and cuts a longer prompt
  to half of that without a word. A prompt that a model cannot hold all the same (its own
  limit is smaller) fails the request instead of being cut.
- **A wait that runs out is reported as such.** The user sees that the model
  was too slow, and the engine's own pick is used where there is one.
- **An answer that reaches its cap is treated as cut off.** The caps are about
  twice a typical answer. Admin runs ask again and show `answer-cut-off`.
- **What a user waits for is asked for without thinking, a recipe draft with
  a little.** A model that thinks before it answers is billed for the thinking
  as output, and the thinking counts against the cap: asked to weigh three
  options, `openai/gpt-6-luna` spent all 700 tokens on it and answered
  nothing, and so did Claude Haiku 5.5 with the 400 of a meal swap. The short
  requests an account makes (a swap, a substitute, a rewording, a weighing)
  therefore say that there is to be no thinking, each provider in its own words:
  `reasoning.effort: "none"` to OpenRouter, `reasoning_effort: "none"` to OpenAI,
  `thinking: {type: "disabled"}` to Anthropic, `think: false` to Ollama. A model
  that cannot do without (GPT-6.1 Sol, Claude Sonnet 5.6) refuses such a request at
  once and unbilled; it is asked again for the least it takes, with 1,500 tokens of
  room for it beside the answer, in the time that is left. A recipe draft asks for a
  little (`"low"`): it keeps the draft to what was asked (measured below), and its cap
  holds a thousand tokens more than the answer needs. A recipe batch of the
  administrator's panel asks for it as well, with 1,500 tokens of room; a local model
  is asked for none in either, and its cap is a thousand tokens lower. The panel's other runs say nothing of it, and their caps
  hold the same 1,500 for a model that thinks by itself: without them Claude Haiku 5.5 was
  cut off in one translation of two (2026-12-26).
- **A model that translates writes words and nothing else.** The run that
  fills a language recipes lack sends the title, the description and the steps
  of one recipe, and no ingredient, amount or figure. What comes back has to
  have as many steps as the English and no number the English does not have,
  and must not be the English again; an answer that fails is asked for once
  more and then left. What passes goes into the curation queue as a draft: a
  person approves it before anything a user sees changes.
- **A model that weighs adds nothing.** Other ways to fill a day, swaps that
  use up an opened pack and what a shopping list could do without are worked
  out by the engine, with or without a model, and are the same either way. A
  model is shown them under letters with the figures the engine counted, and
  answers with an order and a sentence for each. A letter it makes up is
  ignored, an option it leaves out keeps its place after the ones it named,
  and an answer that names none leaves the engine's order with a line that
  says so.
- **Admin batches are split into calls.** A run of 25 recipes in two languages
  is nine calls of three recipes or fewer; each call sees what the earlier ones
  wrote, so the run does not repeat itself. A rejected call fails only its own
  recipes.
- **An account's own recipes are limited.** An account holds at most 200
  recipes of its own (drafts a model wrote, recipes with a swapped ingredient
  and recipes written by hand). A model writes at most 20 recipes for it in 24
  hours, whoever pays for the calls, and its owner writes or edits at most 50
  by hand in 24 hours. None of the numbers is a setting. A recipe its owner
  deleted, and the version an edit replaced, is removed for good by the worker
  a week later, once no plan, favourite or pending curation draft uses it.
- **Which users' recipes reach the curation queue.** A recipe a user drafts
  with the instance's own model (the setting "Use the instance default") goes
  there as soon as it is written, and the drafting window says so beforehand.
  Any other recipe of a user's own reaches it only when the owner sends it in
  ("Suggest for the shared library" on their recipes); a recipe made by
  swapping an ingredient cannot be sent in. The draft in the queue shows the
  recipe, not who made it.
- **An ingredient swap asks no model unless the user ticks the box.** The
  substitute's name then replaces the old one in the text of every language.
  With the box ticked, one call rewords the text in the language the user
  reads; the other languages keep the plain replacement. An answer that still
  names the removed ingredient, changes the number of steps or adds a number
  is thrown away, and the plain replacement stands.

The web front-end and any reverse proxy in front of it must wait longer than
the API does; see [Reverse proxy](deployment.md#reverse-proxy).

---

## Recommendations by hardware tier

### Tier 1 — Cloud (recommended starting point)

**Pick a cloud provider for recipe drafting and admin batch generation
unless you have real GPU hardware on hand.** The strict-JSON + 2-locale
prompt is the single most demanding thing this app ever asks a model to do,
and the cost is small (drafting a recipe is one short request).

#### What the project uses

An instance has one operator model (`AI_DEFAULT_MODEL`), and the project is
developed and checked against one: `openai/gpt-6-luna` through OpenRouter, for
what an account asks and for the runs of the administrator's panel alike.

| For                                                                                      | What was measured of it                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What an account asks: a swap, a substitute, a rewording, a recipe of its own, a weighing | Every call answered whole in one to five seconds, the seven of them for a tenth of a cent. It needs the setting for no thinking that the short requests carry (see [Limits on every request](#limits-on-every-request)): without it every weighing was cut off. A recipe of its own is asked with a little thinking, which kept it to what was asked (below). |
| The admin recipe batch, which writes the drafts of the shared catalogue                  | Wrote every recipe it was asked for, drew on the widest part of the catalogue, kept to the rules of the prompt, and cost the least of the models tried.                                                                                                                                                                                                       |
| The admin naming run, which names imported ingredients in a language                     | What it does least well. On a sample of 25 it kept the qualifiers of the description ("Kotlet schabowy ze środkowej części schabu") where `google/gemini-3.1-flash-lite` gave the name a shop shelf has ("Kotlet schabowy"). A name is a draft either way, and is shortened in the queue; of the other model's, about one in fifteen needed that as well.     |

A draft for the shared catalogue is held to the rules by the validator, and
approved by a person in each language before it ships.

#### Measured for what an account asks

The six calls an account makes (a meal swap, a substitute, a recipe of its
own and the three weighings), with the prompts the application sent, in
Polish, on 2026-10-13 through OpenRouter. "As it is set up" is a request
without the setting for no thinking; "asked not to think" carries it.

| Model                          | Request                   | Answered whole                                         | Time a call   | The six cost |
| ------------------------------ | ------------------------- | ------------------------------------------------------ | ------------- | ------------ |
| `openai/gpt-6-luna`            | asked not to think        | 6 of 6                                                 | 1.5 to 4.6 s  | $0.0009      |
| `openai/gpt-6-luna`            | as it is set up           | 3 of 6: each weighing spent its 700 tokens on thinking | 4.5 to 11.6 s | $0.0019      |
| `google/gemini-3.1-flash-lite` | either; it does not think | 6 of 6                                                 | 1.0 to 5.9 s  | $0.0032      |

Two of the weighings were also put to the models that had failed the recipe
batch by thinking:

| Model                         | As it is set up                    | Asked not to think                                                                                               |
| ----------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `deepseek/deepseek-v4-pro`    | cut off at the cap after 7 to 12 s | whole in 2.5 to 2.7 s                                                                                            |
| `qwen/qwen3.7-plus`           | cut off after 13 s                 | whole in 2.5 to 3.1 s                                                                                            |
| `mistralai/mistral-large-4-0` | cut off after 10 to 32 s           | whole in 6 to 12 s                                                                                               |
| `openai/gpt-5.4-mini`         | whole in 1.6 to 2.0 s              | whole in 1.3 to 1.5 s                                                                                            |
| `google/gemini-3.8-flash`     | cut off after 6 s                  | refuses the setting ("Reasoning is mandatory for this endpoint"), so it is asked as it is set up, and is cut off |

On an instance with `openai/gpt-6-luna` as its model, the same calls and a
rewording made through the application all completed, in 1.2 to 5.4 seconds
each and none at its cap.

On 2026-12-01, `openai/gpt-6-luna` through OpenRouter as accounts' own keys,
for eaters of every diet: 40 meal swaps, 24 substitutes, 16 weighings of a
day's other ways, 8 of the swaps that use food up, 8 of a list's proposals
and 12 swaps of a dish two people eat. Every swap was of the eater's diet and
none held an allergen of theirs; 23 substitutes left the dish valid by the
engine, and for one ingredient the catalogue had no substitute to offer;
every weighing of the ways and of the swaps that use food up kept the
engine's offers and their figures. On keto and low-carb days the way it put
first kept the day inside its band of carbohydrate on all four days asked.
The 108 calls cost $0.018.

On 2026-12-06, the same model and way, for a low-carb eater whose profile
limits a day to 5 g of salt beside the limits of fibre and saturated fat a
profile starts with: told each candidate's salt, saturated fat and fibre and
what the rest of the day holds of them, the swap picked dishes with a median
0.8 and 0.9 g of salt in every 1000 kcal in two runs of 14 swaps, against
2.3 g in both runs before. The weighing of the day's other ways put one
within the salt limit first in 8 of 14, against 7 of 14 before. Its reasons
named the limits without figures of their own, and two of 42 took fibre above
its floor for too much. $0.03 in all.

On 2026-12-07, the same way, on the catalogue of 330 recipes: told where each
figure of a way stands against its limit ("salt 6.1 g, over its limit of
5 g", "fibre 32 g, reaching its least of 25 g") and that fibre beyond its
least never counts against a way, none of the weighing's 42 reasons counted
fibre against a way; without that last sentence one reason held 63 g of
fibre against its way. The larger catalogue left most days with every way
within the salt limit, so how often the weighing put one within it first
says little there: on the five days whose ways the limit split, it did so on
four. $0.02 in all.

#### Measured for a recipe a user drafts

On 2026-11-06, through OpenRouter, for one profile of a live instance
(balanced diet, fish and shellfish left out, seven ingredients skipped): the
prompt that instance sent for "Obiad" + "Amerykańska" replayed exactly (2,313
tokens, as the instance logged), then ten requests (cuisines, meals, one with
500 kcal and 30 minutes) asked twice in each way. A dish counts as one of its
cuisine when a cook of that kitchen would call it theirs, judged draft by
draft. 181 calls cost $0.13.

| How it was asked                                                         | Kept by the app's rules | And by the panel's batch rules | A dish of the cuisine | Calories against 500 asked | Time a call |
| ------------------------------------------------------------------------ | ----------------------- | ------------------------------ | --------------------- | -------------------------- | ----------- |
| As before: 60 ingredients dealt from the whole catalogue, the old prompt | 15 of 20                | 12 of 20                       | 0 of 20               | about 10 % off             | 5.0 s       |
| The curated catalogue whole, the old prompt                              | 20 of 20                | 20 of 20                       | 7 of 20               | about 2 % off              | 5.6 s       |
| The curated catalogue, the prompt of today, no thinking                  | 38 of 40                | 27 of 40                       | 22 of 40              | about 20 % off             | 5.1 s       |
| The curated catalogue, the prompt of today, a little thinking            | 40 of 40                | 39 of 40                       | 26 of 40              | within 1 %                 | 6.5 s       |
| The same with `deepseek/deepseek-v4-flash`, no thinking                  | 35 of 40                | 34 of 40                       | 23 of 40              | about 10 % off             | 8.2 s       |
| The same with `qwen/qwen3.7-plus`, no thinking                           | 19 of 20                | 17 of 20                       | 12 of 20              | within 1 %                 | 16.1 s      |

- **The ingredients offered decide most.** Of 60 dealt from the whole
  catalogue, 41 were foods of the USDA import with the import's names, and no
  onion, garlic, tomato, rice, olive oil or salt among them: the dish was
  built from the few plain names left. A draft is therefore offered every
  curated ingredient the profile may eat, as the panel's batch is.
- **A little thinking keeps a draft to what was asked,** for about 1.5 seconds
  and $0.0001 more a draft. Its thinking took at most 564 tokens.
- **The other models were not better.** One reached for ingredients the
  catalogue lacks (cumin, ketchup, red onion), which the app refuses; the
  other was three times slower and four times dearer, and wrote dumplings
  without dough.
- **Without the account's recipes in the prompt, one request gives one dish.**
  Of eight drafts of "Obiad, włoska" all eight were pasta with chicken and
  tomato. The prompt now lists, by their ingredients alone, the recipes the
  account and the library have for the meal and the cuisine asked for: five
  drafts in a row of one request then gave five dishes.
- **A spice rests after a dish it seasoned.** With the kitchens' spices in the
  catalogue, cumin seasoned four of every five Indian, Mexican and Middle
  Eastern dishes in a row, the account's recipes in the prompt
  notwithstanding. A dry spice or blend the account's newest recipe of the
  meal and cuisine was seasoned with (salt, pepper and a favourite aside) is
  therefore left out of the next draft's catalogue, and the prompt says so: a
  model not told listed the spice all the same, which the app refuses. Cumin
  then seasoned three of five, every other dish, and all twenty drafts were
  kept. The rotation goes by the account's recipes, so drafts asked one at a
  time, days apart, rotate alike.

On 2026-11-22, `openai/gpt-6-luna` through OpenRouter as an account's own
key: 82 drafts for eaters with filters (balanced; vegan with gluten and soy
left out; keto with dairy left out; vegetarian with eggs and nuts left out,
foods never to plan, one disliked and favourites; high-protein in English and
in Polish; low-carb with gluten left out; seven allergens at once), $0.051 in
all. 77 were kept and 5 refused by the app's own rules (keto 3 of 10); none of
the 77 held an allergen, a food never to plan, a disliked food or one off the
diet; the median call took 6.2 s and the slowest 8.3 s. Two things changed the
request after it:

- **A high-protein draft is offered every ingredient the profile may eat.**
  The offer was narrowed to the ingredients marked as fitting the diet, and the
  catalogue marks as high-protein only the protein-rich foods (50 of the 114
  curated ones): thirteen high-protein drafts were meat or fish with a green
  vegetable, no fat, onion, garlic, tomato or potato, at 220 to 386 kcal for a
  main meal, where the same profile asked as balanced got cod stewed with
  potatoes and tomatoes. A diet a recipe does not have to qualify for
  (balanced, high-protein, custom) now narrows nothing, and the prompt says
  that the dish is built on a protein-rich main ingredient. The substitutes a
  model may choose among for a high-protein plan's meal were narrowed the same
  way (36 of 40 lines had one, against 40 of 40 as balanced) and are not now.
- **A draft's amounts are what a cook measures.** Asked for a number of
  kilocalories, the model met it to the kilocalorie with amounts like 34.4 ml
  of olive oil or 94.3 g of mozzarella in 6 of 10 drafts. The app now rounds
  grams and millilitres to fives from 20 up and to whole ones below, pieces to
  halves, before the engine counts the dish, and holds the rounded dish to the
  fifth of the calories asked; the prompt asks for such amounts.

On 2026-12-01, the same model and way, 100 drafts for eaters of every diet: 98
kept by the app's rules (one used an ingredient that was not offered, one
came back malformed), none with an allergen of the eater, off the diet or for
another meal; a keto draft held a median 3.1 % of its energy in carbohydrate
less fibre. $0.06 in all.

On 2026-12-06, the same model and way, for eaters of five diets whose
profiles limit a day to 5 g of salt and 20 g of saturated fat and ask for at
least 25 g of fibre, a breakfast and a dinner each in two runs: told each
food's salt, saturated fat and fibre and the limits in every 1000 kcal of the
dish, every one of the 18 drafts the app kept stayed within the salt
and the saturated fat its kilocalories allow and reached its share of the
fibre; before, 13 of 20 kept to the salt, 8 to the saturated fat and 3
reached the fibre. Two of the 20 were refused by the app's rules, none
before: a keto dinner whose carbohydrate made it low-carb only, and a dinner
whose method named ginger its list did not hold. $0.02 in all.

On 2026-12-27, the same model and way, offered the 146 foods the catalogue holds
since that day: 40 drafts for eaters of seven diets, eight eaters at once. 38 were
kept; two keto main meals held too much carbohydrate. 25 of the 38 are built with
one of the 32 foods new to it (sauerkraut, breadcrumbs, napa cabbage, capers), most
of the Polish ones among them. The median call took 8.3 s and the slowest 18.8 s.
$0.04 in all.

#### Measured for the admin recipe batch

The same run on 2026-10-13, through OpenRouter: twelve recipes in English and
Polish for the diets and meals the catalogue had fewest of (low-carb and keto
mostly), from an empty queue, against the 93 curated ingredients. Prices are
those of the day, per million tokens.

| Model                          | Price, in / out | Recipes written            | Time  | The run cost | What came back                                                                                                                                              |
| ------------------------------ | --------------- | -------------------------- | ----- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `openai/gpt-6-luna`            | $0.10 / $0.50   | 12 of 12                   | 171 s | $0.014       | 35 different ingredients, fat-rich keto dishes, each dish filed under the meals it is, natural Polish. One recipe seasoned with salt its list did not hold. |
| `google/gemini-3.1-flash-lite` | $0.25 / $1.50   | 11 of 12                   | 56 s  | $0.025       | The fastest. 22 ingredients, the same few dishes over again, and a title that named an ingredient the catalogue does not have.                              |
| `openai/gpt-5.4-mini`          | $0.75 / $4.50   | 7 of 12                    | 80 s  | $0.116       | Nine recipes refused for missing the diet they were asked for.                                                                                              |
| `deepseek/deepseek-v4-pro`     | $0.44 / $0.87   | 3, stopped after 8 min     |       | $0.020       | Answers cut off at the output cap.                                                                                                                          |
| `qwen/qwen3.7-plus`            | $0.32 / $1.28   | none, stopped after 11 min |       | $0.060       | Every answer cut off.                                                                                                                                       |
| `mistralai/mistral-large-4-0`  | $0.68 / $2.09   | none in 13 min             |       | $0.080       | Cut off, then timed out.                                                                                                                                    |
| `google/gemini-3.8-flash`      | $0.75 / $3.75   | none, stopped after 3 min  |       | $0.042       | Every answer cut off.                                                                                                                                       |

- **A model that thinks before it answers may write nothing.** Four of the
  seven spent the output cap of a call on thinking and returned an empty
  answer. On 2026-12-24 the best of them did as well: asked for sweet keto
  breakfasts, a hard ask, `openai/gpt-6-luna` came back empty from call after
  call, 45 to 70 seconds each. A recipe batch has since asked for a little
  thinking (`reasoning.effort: "low"`), and the same calls came back whole in
  about 11 seconds: 65 of the 68 recipes asked for, for $0.123. The other
  models of the table were not tried with it. A run whose answers are cut off
  says so as `answer-cut-off`; stop it, since every call is paid for.
- **Price is no guide.** The model that did best was the cheapest of the
  seven; the dearest one that answered wrote the least.
- **What the table does not say.** Model ids and prices change within weeks:
  read the provider's list before copying one. No model of Anthropic and no
  free model was measured. The free models this guide used to name have left
  OpenRouter's list, and the one tried on that day
  (`google/gemma-4-31b-it:free`) answered 429 at once. A whole batch on a paid
  model costs one to three cents.
- **A direct OpenAI or Anthropic key is asked the same questions**: set the
  provider and one of its models; the test of the key lists them. The figures above
  are for the models named, not for a provider.

On the same day `openai/gpt-6-luna` wrote the thirty recipes that brought every
diet to six for every meal, in two runs and for under four cents, and after
them the recipes asked for by diet and meal, every run complete.

Whatever the model, a batch is held to the same rules by the validator: a
recipe that breaks one is refused and asked for again, and a person approves
every draft before it ships.

On 2026-12-01, `openai/gpt-6-luna` in 50 runs of two drafts each, every diet
and meal: 99 drafts, the engine's energy equal to the draft's in every one.
Told the band of a low-carb dish (10 to 25 % of its energy from carbohydrate
less fibre), it kept to it in 20 low-carb drafts of 20; before the prompt
named that band, in 5 of 20. The runs cost $0.17.

On 2026-12-06, the same model, in two runs asked for keto and low-carb
breakfasts and snacks with little salt and saturated fat (at most 2.5 g of
salt and a tenth of the energy from saturated fat in every 1000 kcal, keto
15 %) and for vegan dishes without legumes: with each food's sugars, salt and
saturated fat per 100 in the table beside its fibre, 75 drafts of 94 kept to
what they were asked, against 69 of 93 when the table gave fibre alone. Keto
drafts asked to be rich in fibre reached 12.5 g in every 1000 kcal no more
often: 24 of 45, against 25 of 45. A run cost about $0.10, as before.

### Tier 2 — Self-hosted Ollama on a real GPU

"Real" means **≥12 GB VRAM** so a 14B Q4 model fits entirely on the GPU.
Anything less and you are partial-offloading, which collapses to <5 tok/s
and runs out of the 60-second wait on the recipe-draft prompt.

| Class           | Model                                   | Fits in    | Notes                                                                                        |
| --------------- | --------------------------------------- | ---------- | -------------------------------------------------------------------------------------------- |
| **Recommended** | `qwen2.5:14b` or `qwen2.5:14b-instruct` | 9 GB VRAM  | Excellent structured output, usable Polish, ~40 tok/s on a 3060 12 GB.                       |
|                 | `qwen2.5:7b-instruct`                   | 5 GB VRAM  | Lower bar; works for swaps and translation, often misses the locale-keyed recipe JSON shape. |
| **Acceptable**  | `llama3.1:8b`                           | 5 GB VRAM  | Reliable, weaker Polish. Good fallback when Qwen is unavailable.                             |
|                 | `mistral-nemo:12b`                      | 7 GB VRAM  | Strong Polish, slightly less disciplined JSON than Qwen.                                     |
| **High-end**    | `qwen2.5:32b`                           | 19 GB VRAM | Production-grade output; needs a 24 GB card (3090, 4090).                                    |

Set the model on the BYOK provider config in **Settings → AI providers** or
via `AI_DEFAULT_MODEL` for admin-mode.

The sizes are those of the model alone. The context it reads takes memory of its own beside
it, the more the larger the model: a recipe draft asks for 12,288 tokens, about 2.4 GB for
`qwen2.5:14b`, and a batch for 28,672. `ollama ps` says how much of a loaded model is on the
GPU, and `OLLAMA_KV_CACHE_TYPE=q8_0` in the environment of the Ollama server about halves what
the context takes ([Ollama's FAQ](https://docs.ollama.com/faq)).

### Tier 3 — Self-hosted Ollama without a real GPU

Honest answer: this tier is **not viable for recipe drafting or the admin
recipe batch generator**. The combination of strict JSON and 2-locale output
needs a model that simply does not run fast enough on CPU/iGPU to answer
inside the 60-second wait. Use cloud for those surfaces and reserve local
Ollama for the lighter ones.

| Surface                         | Viable model on CPU/iGPU    | Notes                                     |
| ------------------------------- | --------------------------- | ----------------------------------------- |
| AI meal/ingredient swap         | `llama3.2:3b`, `qwen2.5:3b` | Borderline: see the times below.          |
| Admin missing language          | `qwen2.5:3b`, `gemma3:4b`   | One recipe a call; works but slow on CPU. |
| Admin ingredient-name draft     | `qwen2.5:3b`                | Per-row request is small.                 |
| **Recipe draft / recipe batch** | — none —                    | Use cloud.                                |

Measured on 2026-12-26 with `llama3.2:3b` on six threads of a laptop's processor (i7-10710U)
that had other work: it read 39 tokens a second and wrote 8 to 10. An ingredient took 22
seconds, a shopping list 24, other ways to fill a day 31, what uses packs up 38, and a meal
swap 59 of the 60 it may take; a recipe draft ran out of time. The picks were usable, the
sentences beside them were not good Polish.

`gemma3:1b` and `gemma3:4b` are too dumb for the locale-keyed JSON shape
even when they're fast. Symptom: a string of `AI_DRAFT_INVALID` toasts with
WARN lines showing prose preambles or missing locale keys.

---

## Calibration notes from this codebase

- **Locale-keyed shape is non-negotiable.** The prompt asks for
  `{titles:{en,pl}, descriptions:{en,pl}, steps:{en:[],pl:[]}, ...}`. Models
  under ~7B reliably collapse this to a flat `{title, description, steps}`,
  which the parser rejects. The pre-fix path was a generic toast; the post-fix
  log shows you exactly what the model emitted.
- **The context is the application's to ask for.** Nothing has to be set on the Ollama server
  for it. `OLLAMA_CONTEXT_LENGTH` there is the default for programs that do not ask, and a request
  that asks for another size than the model was loaded with loads it again, which takes a few
  seconds: the short requests stay at Ollama's own 4,096 for that reason.
- **JSON-mode helps, doesn't save.** OpenAI/Ollama support `response_format:
json_object` / `format: 'json'` and this app uses both. It eliminates
  markdown fences and prose preambles but does not enforce the _shape_. A
  3B model in JSON mode will still drop the locale keys.
- **Polish prose quality follows model size.** 7B–13B Polish is "good enough
  with operator polish in /admin/curation"; ≥24B is "ships unedited". The
  reviewer interface is the right surface for polishing low-end output rather
  than jumping to a bigger model.
- **An admin batch is judged recipe by recipe.** A model repeats itself: in a
  run of 25 recipes it proposes again a dish it wrote two calls earlier, or the
  same ingredients under another name, and it writes a slug as its language
  spells the word (`sauté`). A recipe that is refused costs that one recipe:
  the others of the answer are kept, the next attempt of the call asks only
  for those still missing and says what was refused, and a slug is taken as
  the plain one it means. The naming run judges a name the same way: one
  name refused leaves the other nineteen of its call standing. Measured on 2026-10-13 with
  `google/gemini-3.1-flash-lite` through OpenRouter: 23 of 25 recipes in
  English and Polish written in a minute and a half for about seven US cents,
  and no answer cut off by the output cap. The lighter surfaces (a swap, a
  substitute, a rewording, a weighing) answered in one to two seconds each.
- **A model fills what it was asked for the cheapest way it can.** Asked for
  a snack on a diet that has few, it files a dinner under "lunch, dinner,
  snack". It puts the diet or the band into the title ("Keto ...",
  "Simple ..."), names in a title or a step what its ingredient list does not
  hold (a "parmesan crust" of feta, "season with salt" without salt), and
  breaks off its second language halfway. The validator refuses each of
  these: a dish is a main one or a small one, a title names the dish and no
  diet, a title or a step names no ingredient of the catalogue that the list
  lacks, and every language has as many steps as the others. A refused
  recipe is asked for again with the reason.
- **A run for a diet is told what the diet aims at.** A recipe that only
  passes a diet's rule can leave its plans far from their split: "keto"
  dishes of lean turkey pass the limit on carbohydrate and bring a third of
  the fat a keto day wants. The prompt gives the split a day on the diet aims
  at, and the words of the run (`cuisine`) can ask for more: "lean cuts,
  low-fat dairy, little oil" moved the plans of the high-protein diet from 14
  points off their split to under 4.
- **Temperature.** A recipe draft runs at `0.7` for variety; picking from a
  list, naming and translation run at `0.2` for fidelity. Don't raise the
  translation temperature — it produces "creative" mistranslations that pass
  the validator.

---

## How to switch

- **BYOK** (per-user): Settings → AI providers → edit the row. Test with
  the "Test connection" button before saving so the model list populates
  and you confirm the credential works.
- **Admin default** (operator-wide): set `AI_DEFAULT_PROVIDER` +
  `AI_DEFAULT_MODEL` (and the matching `*_API_KEY` or `OLLAMA_BASE_URL`)
  in `.env`, then restart the api + worker containers. See
  [env-reference.md](env-reference.md).

The router's failover means you can chain providers — e.g. a free
OpenRouter primary with local Ollama secondary. When the primary times out
or rate-limits, the request moves on to the next one; the providers of a
chain share the wait of the request, as described under
[Limits on every request](#limits-on-every-request).

---

## Quick-pick

If you don't want to read the table:

- **You want it to work today, for cents** → OpenRouter with
  `openai/gpt-6-luna` as the admin default, for everything.
- **You have a 12 GB+ GPU** → local Ollama with `qwen2.5:14b`.
- **You self-host and have no GPU** → a cloud model for recipe drafting and
  batches; local Ollama only for the lighter surfaces (Tier 3).
