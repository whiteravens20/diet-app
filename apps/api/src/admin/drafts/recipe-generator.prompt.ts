// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Recipe draft generator prompt.
 *
 * Renders a single prompt asking the AI to author N recipes — locale-keyed
 * titles / descriptions / steps + structural metadata + an ingredient list
 * picked exclusively from the in-prompt catalogue. The model authors entirely
 * from its training-data knowledge of cooking; there is no internet fetch.
 * The ingredient catalogue is the hard whitelist.
 *
 * Few-shot files at `few-shot/recipe.<locale>.json` carry stratified exemplars
 * (~5 simple + ~5 medium + ~5 complex) sliced into the prompt. Each file is
 * locale-specific so PL exemplars anchor PL phrasing and EN exemplars anchor
 * EN structure.
 *
 * Prompt-version tag pins the rendered shape so drafts can be filtered by
 * which prompt iteration produced them — same as the ingredient namer.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locale, MealType, DietType, Complexity, CookingMethod } from '@diet-app/shared';
import { CUISINES } from '@diet-app/shared/constants';
import { carbFloor, macroSplitOf } from '../../engine/nutrition.js';
import { KETO_BELOW_CARB_ENERGY, LOW_CARB_BELOW_CARB_ENERGY } from '../../engine/recipe-facts.js';

/** A share as the prompt writes it: whole per cent. */
const percent = (share: number): number => Math.round(share * 100);
import { slugify } from '../seed/catalogue.js';
import { COMPLEXITY_BANDS } from './recipe-generator.complexity.js';

export const RECIPE_GENERATOR_PROMPT_VERSION = 'recipe-generator.v14';

const FEW_SHOT_DIR = join(__dirname, 'few-shot');

const LOCALE_LABEL: Record<string, string> = {
  pl: 'Polish',
  de: 'German',
  fr: 'French',
  es: 'Spanish',
  en: 'English',
};

/** Catalogue row sliced into the prompt. The model sees only what is needed to
 *  pick correctly — slug + display name + macros per 100 + diet flags. */
export interface CatalogueRow {
  slug: string;
  /** Display names keyed by locale; the prompt renders the EN form alongside
   *  the slug so the model can map intent to slug. */
  names: Record<string, string>;
  category: string;
  canonicalUnit: 'g' | 'ml' | 'piece';
  gramsPerPiece: number | null;
  density: number | null;
  caloriesPer100: number;
  proteinPer100: number;
  fatPer100: number;
  carbsPer100: number;
  /** Fibre in 100 g or ml where known: what keto and low-carb take off the carbohydrate. */
  fiberPer100: number | null;
  /** Sugars, salt and saturated fat in 100 g or ml where known: what a profile's limits of a label hold a day to. */
  sugarsPer100: number | null;
  saltPer100: number | null;
  saturatedFatPer100: number | null;
  allergens: string[];
  dietCompatibility: string[];
}

export interface RecipeGeneratorPromptInput {
  targetLocales: Locale[];
  /** How many recipes of each complexity band this call asks for. */
  targets: Record<Complexity, number>;
  dietTags?: DietType[];
  mealTypes?: MealType[];
  cuisine?: string;
  cookingMethod?: CookingMethod;
  kcalRange?: { min: number; max: number };
  avoidSlugs?: string[];
  preferSlugs?: string[];
  catalogue: CatalogueRow[];
  /** The recipes the model should not repeat: those of the shared library and
   *  the drafts that wait in the queue, newest first. The validator holds the
   *  answer to all of them; the prompt shows the first few. */
  existingRecipes?: ExistingRecipeSummary[];
}

/**
 * A recipe that already exists, as the prompt and the validator see it: its
 * slug and the slugs of its ingredients. Nothing else of it goes into a
 * prompt: a title or a step is text somebody wrote (a user's draft, a model's
 * answer), and text in a prompt is read as instructions.
 */
export interface ExistingRecipeSummary {
  slug: string;
  ingredientSlugs: string[];
}

/** How many existing recipes a prompt shows, so that it does not grow with
 *  the library. They are the newest; the validator checks against all. */
const MAX_EXISTING_RECIPES_IN_PROMPT = 60;

interface FewShotRecipe {
  complexity: Complexity;
  title: Record<string, string>;
  description: Record<string, string>;
  steps: Record<string, string[]>;
  servings: number;
  mealTypes: string[];
  prepMinutes: number;
  cookMinutes: number;
  difficulty: 'easy' | 'medium' | 'hard';
  ingredients: { slug: string; quantity: number; unit: 'g' | 'ml' | 'piece'; note?: string }[];
}

function loadFewShot(locale: string): FewShotRecipe[] {
  const path = join(FEW_SHOT_DIR, `recipe.${locale}.json`);
  if (!existsSync(path)) return [];
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as FewShotRecipe[];
  } catch {
    return [];
  }
}

/** Pull a stratified slice — up to 2 of each band — from the few-shot pool.
 *  Keeps the prompt under control while showing the model what every band
 *  looks like in the target locale. */
function stratify(pool: FewShotRecipe[]): FewShotRecipe[] {
  const per: Record<Complexity, FewShotRecipe[]> = { simple: [], medium: [], complex: [] };
  for (const r of pool) per[r.complexity].push(r);
  const out: FewShotRecipe[] = [];
  for (const band of ['simple', 'medium', 'complex'] as const) {
    out.push(...per[band].slice(0, 2));
  }
  return out;
}

/** An example as a recipe of an answer: the keys an answer has, and the slug its English title makes. */
function asAnswered(recipe: FewShotRecipe): Record<string, unknown> {
  return {
    slug: slugify(recipe.title.en ?? ''),
    titles: recipe.title,
    descriptions: recipe.description,
    steps: recipe.steps,
    servings: recipe.servings,
    mealTypes: recipe.mealTypes,
    prepMinutes: recipe.prepMinutes,
    cookMinutes: recipe.cookMinutes,
    difficulty: recipe.difficulty,
    ingredients: recipe.ingredients,
  };
}

/** The examples of a language, each written as one recipe of an answer, under the band it is an example of. */
function renderFewShotForLocale(locale: string): string {
  const stratified = stratify(loadFewShot(locale));
  if (stratified.length === 0) return '';
  const label = LOCALE_LABEL[locale] ?? locale;
  const blocks = stratified
    .map((r) => `${r.complexity}:\n${JSON.stringify(asAnswered(r), null, 2)}`)
    .join('\n\n');
  return `Exemplar recipes — ${label} (${locale}). Each is one entry of "recipes", written as yours must be; the word above it is its complexity band and no part of the entry:\n${blocks}\n\n`;
}

function renderCatalogue(catalogue: CatalogueRow[], targetLocales: readonly string[]): string {
  // Single TSV-ish block to minimise token usage. Header row labels the columns
  // explicitly so the model can read it once and use slugs verbatim afterwards.
  // An ingredient is shown with its name in every language the run writes in:
  // a text that calls it something else than the shopping list does reads as
  // another ingredient.
  const others = targetLocales.filter((locale) => locale !== 'en');
  const header = [
    'slug',
    'name_en',
    ...others.map((locale) => `name_${locale}`),
    'category',
    'unit',
    'kcal/100',
    'P/100',
    'F/100',
    'C/100',
    'Fib/100',
    'Sug/100',
    'Salt/100',
    'SatF/100',
    'allergens',
    'diets',
  ].join('\t');
  const rows = catalogue.map((row) => {
    const enName = row.names.en ?? row.slug;
    const allergens = row.allergens.length > 0 ? row.allergens.join(',') : '-';
    const diets = row.dietCompatibility.length > 0 ? row.dietCompatibility.join(',') : '-';
    return [
      row.slug,
      enName,
      ...others.map((locale) => row.names[locale] ?? '-'),
      row.category,
      row.canonicalUnit,
      row.caloriesPer100,
      row.proteinPer100,
      row.fatPer100,
      row.carbsPer100,
      row.fiberPer100 ?? '-',
      row.sugarsPer100 ?? '-',
      row.saltPer100 ?? '-',
      row.saturatedFatPer100 ?? '-',
      allergens,
      diets,
    ].join('\t');
  });
  return [header, ...rows].join('\n');
}

function renderExistingRecipes(existing: ExistingRecipeSummary[] | undefined): string {
  if (!existing || existing.length === 0) return '';
  const trimmed = existing.slice(0, MAX_EXISTING_RECIPES_IN_PROMPT);
  // Data, not prose: one JSON object a line, made of slugs alone.
  const lines = trimmed.map((r) =>
    JSON.stringify({ slug: r.slug, ingredients: r.ingredientSlugs }),
  );
  const suffix =
    existing.length > trimmed.length
      ? `\n(+ ${existing.length - trimmed.length} more not shown)`
      : '';
  return `Recipes that already exist, one JSON object a line: a slug and the slugs
of its ingredients. DO NOT duplicate them. You may share individual
ingredients (yogurt + apples vs yogurt + bananas is fine), but a recipe whose
entire ingredient set substantially overlaps an existing one (≥ 75 % Jaccard
similarity) will be REJECTED. Pick distinct flavour profiles, swap a hero
protein/veg, or shift cuisine. A slug listed here is taken: give every recipe
a slug and a title that no other recipe has.
${lines.join('\n')}${suffix}

`;
}

function renderComplexityBands(): string {
  return COMPLEXITY_BANDS.map(
    (b) =>
      `- ${b.name}: ${b.minIngredients}-${b.maxIngredients} ingredients, ≤ ${b.maxSteps} steps, ≤ ${b.maxTotalMinutes} min total (prep + cook)`,
  ).join('\n');
}

export function buildRecipeGeneratorPrompt(input: RecipeGeneratorPromptInput): string {
  const targetLocales = input.targetLocales.includes('en' as Locale)
    ? input.targetLocales
    : (['en', ...input.targetLocales] as Locale[]);
  const localeList = targetLocales.map((l) => `${LOCALE_LABEL[l] ?? l} (${l})`).join(', ');
  const targetCounts = input.targets;
  const count = targetCounts.simple + targetCounts.medium + targetCounts.complex;
  const fewShot = targetLocales.map((l) => renderFewShotForLocale(l)).join('');
  const existingBlock = renderExistingRecipes(input.existingRecipes);

  const constraints: string[] = [];
  if (input.dietTags && input.dietTags.length > 0) {
    constraints.push(
      `- Diets every recipe MUST qualify for: ${input.dietTags.join(', ')}. For vegetarian, vegan and mediterranean, every ingredient must list the diet in its diets column. For low_carb under ${percent(LOW_CARB_BELOW_CARB_ENERGY)} % of the recipe's calories may come from carbohydrate less its fibre (C/100 less Fib/100, all of C where Fib/100 is -), for keto under ${percent(KETO_BELOW_CARB_ENERGY)} %: build those recipes around protein, fat and low-carbohydrate vegetables. The validator works this out from your ingredient list and rejects a recipe that misses.`,
    );
  }
  // What the plans of a diet aim at is what its recipes are for: a dish that only passes the diet's rule leaves its plans far from their split.
  for (const diet of input.dietTags ?? []) {
    // The custom diet aims at what a profile says, which no run knows.
    if (diet === 'custom') continue;
    const aim = macroSplitOf(diet);
    // Where carbohydrate is a ceiling, a day under it (and over its floor) is as near its aim as one at it.
    const floor = carbFloor(diet);
    const carbohydrate =
      floor === null
        ? null
        : floor > 0
          ? `takes ${percent(floor)} to ${percent(aim.carbs)} % of its energy from carbohydrate less its fibre`
          : `takes at most ${percent(aim.carbs)} % of its energy from carbohydrate less its fibre`;
    // A dish under a diet's floor pulls its day under it: models write such dishes unless the dish is given the band.
    const dish =
      floor !== null && floor > 0
        ? `Write dishes whose own carbohydrate less fibre takes ${percent(floor)} to ${percent(aim.carbs)} % of their energy, with that protein: a dish under ${percent(floor)} % pulls its day under the floor`
        : `Write dishes that keep their own carbohydrate less fibre at or under ${percent(aim.carbs)} %, with that protein`;
    constraints.push(
      carbohydrate
        ? `- A day on the ${diet} diet ${carbohydrate} and about ${percent(aim.protein)} % from protein, fat carrying the rest; anywhere in that range is as good as its top. ${dish}; the engine works a dish's split out from your ingredient list.`
        : `- A day on the ${diet} diet aims at about ${percent(aim.protein)} % of its energy from protein, ${percent(aim.fat)} % from fat and ${percent(aim.carbs)} % from carbohydrate. Write dishes whose own energy is split near that; the engine works a dish's split out from your ingredient list.`,
    );
  }
  if (input.mealTypes && input.mealTypes.length > 0) {
    constraints.push(
      `- Every recipe MUST suit at least one of these meals: ${input.mealTypes.join(', ')}. It names the other meals it suits as well (rule 14).`,
    );
  }
  if (input.cuisine) {
    constraints.push(`- Cuisine direction: ${input.cuisine}.`);
  }
  if (input.cookingMethod) {
    constraints.push(`- Cooking method: ${input.cookingMethod.replace(/_/g, ' ')}.`);
  }
  if (input.kcalRange) {
    constraints.push(
      `- Per-serving calorie target: ${input.kcalRange.min}–${input.kcalRange.max} kcal. The deterministic engine recomputes this from your ingredient list, so pick quantities that land in range.`,
    );
  }
  if (input.preferSlugs && input.preferSlugs.length > 0) {
    constraints.push(
      `- Lean on these slugs where they fit naturally: ${input.preferSlugs.join(', ')}. Do not force them where they don't.`,
    );
  }
  if (input.avoidSlugs && input.avoidSlugs.length > 0) {
    constraints.push(`- NEVER use these slugs: ${input.avoidSlugs.join(', ')}.`);
  }
  const constraintsBlock =
    constraints.length > 0 ? `\nAdditional constraints:\n${constraints.join('\n')}\n` : '';

  const localeKeyHints = targetLocales.map((l) => `      "${l}": "..."`).join(',\n');
  const localeStepsHints = targetLocales
    .map((l) => `      "${l}": ["step 1", "step 2"]`)
    .join(',\n');

  return `You are a recipe author for a self-hosted diet and meal-planning
application. You will draft ${count} ORIGINAL home-cook recipes from your
own training knowledge of cooking. You MUST pick every ingredient from the
catalogue at the end of this prompt — you may NOT invent or rename ingredients.

╔════════════════════════════════════════════════════════════════════════╗
║  CRITICAL HARD-LIMITS — violations REJECT the whole batch:             ║
║                                                                        ║
║  • Every recipe MUST have at least 3 ingredients.                      ║
║    (Not 2. A 2-ingredient recipe is rejected. Add olive oil, salt,     ║
║     garlic, lemon, or any other catalogue staple to reach 3.)          ║
║  • Every recipe MUST have at most 16 ingredients.                      ║
║  • Total time (prepMinutes + cookMinutes) MUST be ≤ 120 min.           ║
║  • Step count MUST be ≤ 25.                                            ║
║  • \`unit\` MUST be exactly "g", "ml", or "piece" — never tbsp / cup.  ║
║  • \`difficulty\` MUST be exactly "easy", "medium", or "hard".         ║
║  • Every ingredient slug MUST be a literal string from the catalogue.  ║
║                                                                        ║
║  The labels "simple/medium/complex" below describe BAND BOUNDARIES,    ║
║  not "smaller is simpler". Even a "simple" recipe must hit the         ║
║  3-ingredient minimum.                                                 ║
╚════════════════════════════════════════════════════════════════════════╝

Target locales: ${localeList}. Every text field MUST be filled for every
listed locale. English (en) is the canonical source — write it first, then
write the other locale(s) as natural-sounding translations a native speaker
would actually write on a recipe card.

Complexity bands (every recipe MUST fit inside ONE band — outside every band = reject):
${renderComplexityBands()}

Requested complexity mix for this batch (${count} total): ${targetCounts.simple} simple, ${targetCounts.medium} medium, ${targetCounts.complex} complex.
${constraintsBlock}
Hard rules — follow strictly. The validator rejects the WHOLE batch on a
single violation, so be precise:

1. Use ONLY slugs that appear in the catalogue below. Copy each slug
   character-for-character. Do NOT invent slugs (no \`lemon\`, \`salt\`,
   \`soy-sauce\` unless that exact string is in the catalogue). Do NOT
   strip suffixes, pluralise, capitalise, or substitute hyphens. If a
   common cooking ingredient isn't in the catalogue, REWRITE the recipe
   around what IS available — never reach for a slug that doesn't exist.
2. \`unit\` must be EXACTLY one of: \`"g"\`, \`"ml"\`, or \`"piece"\`. Never
   \`tbsp\`, \`tsp\`, \`cup\`, \`oz\`, \`pcs\`. Use the slug's canonical unit
   (the \`unit\` column in the catalogue). Convert to grams or millilitres
   as needed (1 tbsp olive oil ≈ 14 ml; 1 pinch salt ≈ 1 g).
3. Quantities are positive NUMBERS — no ranges, no "to taste", no
   string fractions. Decimals are fine.
4. Every recipe MUST include EVERY structural field: \`slug\`, \`titles\`,
   \`descriptions\`, \`steps\`, \`servings\`, \`mealTypes\` (non-empty array),
   \`prepMinutes\`, \`cookMinutes\`, \`difficulty\` (exactly \`"easy"\`,
   \`"medium"\`, or \`"hard"\`), and \`ingredients\`. Skipping \`difficulty\` is
   the most common rejection — always emit it.
5. Mix sensible, recognisable home cooking. Avoid contrived combinations
   (no "cucumber baked with coconut oil"). Cuisine inspirations are fine
   (Italian, Polish, Mediterranean, Asian-fusion, etc.) — pick coherent
   flavour profiles.
6. NEVER author nutrition, calorie, or macro values yourself. They are
   recomputed deterministically from your ingredient list by the engine.
7. Do NOT label a recipe with diets or allergens. Which diets a recipe
   suits, and which allergens it contains, is worked out from its
   ingredients.
8. Servings: pick the natural family-meal serving size (usually 1–4).
   Larger only when the recipe genuinely scales that way (stews, bakes).
9. Steps are imperative-form sentences. Number is implicit — do NOT
   prefix with "Step 1:" / "1." / "Krok 1:". The array order IS the
   numbering. Every locale has the same steps, one for one: as many of
   them, in the same order. A recipe whose locales differ in the number
   of their steps is rejected.
10. Ingredient count and step count and total time (prep + cook) must
    ALL fall inside ONE complexity band from the table above. A recipe
    with fewer than ${COMPLEXITY_BANDS[0]!.minIngredients} ingredients or more than ${COMPLEXITY_BANDS.at(-1)!.maxIngredients}, with more than ${COMPLEXITY_BANDS.at(-1)!.maxSteps} steps,
    or that takes more than ${COMPLEXITY_BANDS.at(-1)!.maxTotalMinutes} min is rejected.
11. Output literal characters in JSON values. Never HTML-escape.
12. Each recipe MUST have a stable \`slug\` (kebab-case, ASCII, lowercase,
    derived from the English title). Slugs are unique within the batch.
13. A title names the dish as a cookbook would: what it is made of and
    how it is made, and names nothing the ingredient list does not hold.
    NEVER put a diet, a complexity band or praise into a title or a slug:
    no "Keto ...", "Low-carb ...", "High-protein ...", "Vegan ...",
    "Vegetarian ...", "Simple ...", "Easy ...", "Quick ...", "Healthy ...".
    A recipe with such a title is rejected. The diets a recipe suits are
    shown beside it, worked out from its ingredients; a description says
    what the dish is like, not which diet it is for.
14. \`mealTypes\` lists every meal the dish suits. A dish is EITHER a main
    dish OR a small one, never both:
    - a main dish is \`lunch\`, \`dinner\`, or as a rule both;
    - a small dish is any of \`breakfast\`, \`second_breakfast\`, \`snack\`
      that suit it (a breakfast is often a second_breakfast as well, and
      so is a snack).
    A recipe that mixes the two kinds is rejected. Asked for a snack, write
    a snack: something small, eaten between meals. Asked for a breakfast,
    write a breakfast. Every recipe is a meal of its own, never a side dish.
15. A step uses nothing the ingredient list does not hold, water alone
    excepted. If a step seasons with salt and pepper, \`salt\` and
    \`black-pepper\` are in the list with their amounts; if it finishes with
    lemon juice, \`lemon\` is. A recipe whose title, description or steps
    name a catalogue ingredient that its list lacks is rejected, and so is
    one whose list holds an ingredient that no step uses.
16. Name what the dish is, for what may be put on its plate beside it:
    \`taste\` is \`"savoury"\` or \`"sweet"\`; \`form\` is \`"plate"\`,
    \`"soup"\`, \`"salad"\`, \`"sandwich"\` or \`"porridge_dessert"\` (a
    porridge, a dessert, a sweet bowl); \`starchBase\` is the starch the
    dish is built on, \`"rice"\`, \`"pasta"\`, \`"potatoes"\`, \`"groats"\`
    (groats, oats, quinoa, couscous), \`"bread"\` (bread, tortilla,
    pancakes), or \`"none"\`.
17. Name the kitchen the dish is of: \`cuisine\` is ${CUISINES.map((one) => `\`"${one}"\``).join(', ')},
    or \`null\`. Name one only for a dish of that kitchen, or one that clearly
    tastes of it (bacon and cheddar: american; soy sauce and ginger: asian;
    feta, olives and tomato: greek; buckwheat, or curd cheese with dill:
    polish); a dish of no kitchen in particular (an omelette, a porridge, a
    bowl of grains) is \`null\`.

Return ONLY a JSON object of this exact shape — no prose, no fences:

{
  "recipes": [
    {
      "slug": "<kebab-case-id>",
      "titles": {
${localeKeyHints}
      },
      "descriptions": {
${localeKeyHints}
      },
      "steps": {
${localeStepsHints}
      },
      "servings": 2,
      "mealTypes": ["lunch"],
      "prepMinutes": 15,
      "cookMinutes": 25,
      "difficulty": "medium",
      "taste": "savoury",
      "form": "plate",
      "starchBase": "rice",
      "cuisine": "<one of the kitchens of rule 17, or null>",
      "ingredients": [
        { "slug": "<catalogue slug>", "quantity": 250, "unit": "g" }
      ]
    }
  ]
}

${existingBlock}${fewShot}Ingredient catalogue (slugs you MUST pick from). In the text of each
language call an ingredient by the name its row has for that language, in
whatever form the sentence needs. Fib, Sug, Salt and SatF are the fibre, sugars,
salt and saturated fat in 100 of the unit, - where the food gives none: a
direction that asks for little salt, sugar or saturated fat, or for much fibre,
is met by the foods and amounts these columns show:
${renderCatalogue(input.catalogue, targetLocales)}

Now write ${count} recipe(s).`;
}
