// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { CUISINES } from '@diet-app/shared/constants';
import type {
  Complexity,
  CookingMethod,
  Cuisine,
  DietType,
  Locale,
  MealType,
} from '@diet-app/shared';
import { COMPLEXITY_BANDS } from '../admin/drafts/recipe-generator.complexity.js';
import { KETO_BELOW_CARB_ENERGY, LOW_CARB_BELOW_CARB_ENERGY } from '../engine/recipe-facts.js';
import { MAIN_MEALS } from './model-recipe-rules.js';

/** An ingredient as the prompt of a draft lists it. */
export interface OfferedIngredient {
  id: string;
  slug: string;
  /** Its name in each language the recipe is written in, English always. */
  names: Partial<Record<Locale, string>> & { en: string };
  category: string;
  canonicalUnit: 'g' | 'ml' | 'piece';
  caloriesPer100: number;
  proteinPer100: number;
  carbsPer100: number;
  /** Null where its fibre is not known. */
  fiberPer100: number | null;
  /** Null where the food gives none: what a profile's limits of a label hold a day to. */
  sugarsPer100: number | null;
  saltPer100: number | null;
  saturatedFatPer100: number | null;
  gramsPerPiece: number | null;
}

/**
 * The limits the profile sets on a day's label, as every 1000 kcal of a dish keeps to them (the day's limit over the
 * day's energy); a figure the profile sets no limit of is left out.
 */
export interface DraftLabelLimits {
  saltAtMost?: number;
  saturatedFatAtMost?: number;
  sugarsAtMost?: number;
  fiberAtLeast?: number;
}

export interface DraftPromptInput {
  mealType?: MealType;
  dietType: DietType;
  cuisine?: Cuisine;
  cookingMethod?: CookingMethod;
  complexity?: Complexity;
  kcalTarget?: number;
  prepTimeMaxMinutes?: number;
  catalogue: readonly OfferedIngredient[];
  favouriteIds: ReadonlySet<string>;
  /** English first, then the user's language when it is another. */
  targetLocales: readonly Locale[];
  /**
   * The recipes the account has already for the meal and the cuisine asked
   * for, each by the slugs of its ingredients: a draft is asked to be another
   * dish. Slugs only, never a title or a step: those are text somebody wrote,
   * and text in a prompt is read as instructions.
   */
  existing: readonly (readonly string[])[];
  /**
   * The English names of the spices the account's last dish of this meal and
   * cuisine was seasoned with, which the catalogue leaves out this time: a
   * model that is not told reaches for them all the same.
   */
  rested: readonly string[];
  /** The profile's limits of a label, in every 1000 kcal of the dish; none where it sets none. */
  limits?: DraftLabelLimits;
}

/** How many ingredients and steps a draft has when no complexity was asked for. */
const DEFAULT_SIZE = { minIngredients: 3, maxIngredients: 12, maxSteps: 12 } as const;

/** A figure as the catalogue's line gives it: tenths below a hundred, whole numbers above. */
const figure = (value: number): string =>
  value < 100 ? String(Math.round(value * 10) / 10) : String(Math.round(value));

/** Salt as the catalogue's line gives it: hundredths, as a food holds little of it. */
const saltFigure = (value: number): string => String(Math.round(value * 100) / 100);

const percent = (share: number): number => Math.round(share * 100);

const LANGUAGES = new Intl.DisplayNames(['en'], { type: 'language' });

/** "Polish": a language by its English name, which a model reads best. */
const languageName = (locale: Locale): string => LANGUAGES.of(locale) ?? locale;

/** "English (en), Polish (pl)": the languages of a draft. */
const languages = (locales: readonly Locale[]): string =>
  locales.map((locale) => `${languageName(locale)} (${locale})`).join(', ');

/** One line of the catalogue: the slug, the names, and what 100 g or ml of it holds. */
function catalogueLine(
  ingredient: OfferedIngredient,
  locales: readonly Locale[],
  favouriteIds: ReadonlySet<string>,
  carbs: boolean,
  limits: DraftLabelLimits = {},
): string {
  const names = locales.map((locale) => ingredient.names[locale] ?? ingredient.names.en);
  const per = ingredient.canonicalUnit === 'ml' ? 'ml' : 'g';
  const piece = ingredient.gramsPerPiece ? `, a piece ${figure(ingredient.gramsPerPiece)} g` : '';
  const star = favouriteIds.has(ingredient.id) ? ' ⭐' : '';
  // Where carbohydrate less fibre is the rule, what it is counted from.
  const carbohydrate = carbs
    ? `, ${figure(ingredient.carbsPer100)} g carbohydrate, ` +
      (ingredient.fiberPer100 === null
        ? 'fibre not known'
        : `${figure(ingredient.fiberPer100)} g fibre`)
    : '';
  // Where the profile limits a figure of the label, what each food gives of it.
  const labelled = (
    [
      ['fiberAtLeast', ingredient.fiberPer100, 'fibre'],
      ['saltAtMost', ingredient.saltPer100, 'salt'],
      ['saturatedFatAtMost', ingredient.saturatedFatPer100, 'saturated fat'],
      ['sugarsAtMost', ingredient.sugarsPer100, 'sugars'],
    ] as const
  )
    .filter(([limit]) => limits[limit] !== undefined && !(carbs && limit === 'fiberAtLeast'))
    .map(([, value, name]) =>
      value === null
        ? `, ${name} not known`
        : `, ${name === 'salt' ? saltFigure(value) : figure(value)} g ${name}`,
    )
    .join('');
  return (
    `- ${ingredient.slug}: ${names.join(' / ')} (${ingredient.category}; per 100 ${per}: ` +
    `${Math.round(ingredient.caloriesPer100)} kcal, ${figure(ingredient.proteinPer100)} g protein` +
    `${carbohydrate}${labelled}${piece})${star}`
  );
}

/**
 * The prompt of a recipe a user asks a model for. Every choice of the request
 * is a fixed value, never free text, so this is all the model reads beyond
 * the catalogue. What the request asks for is asked as a requirement: the
 * draft is held to the meal, the time and the calories afterwards, and to the
 * rules of `model-recipe-rules.ts` that the prompt states.
 */
export function buildDraftPrompt(input: DraftPromptInput): { system: string; user: string } {
  const locales = input.targetLocales;
  const several = locales.length > 1;
  const keyed = (type: string): string =>
    `{${locales.map((locale) => `"${locale}":${type}`).join(',')}}`;
  const shape =
    (several
      ? `{"titles":${keyed('string')},"descriptions":${keyed('string')},`
      : '{"title":string,"description":string,') +
    '"servings":1,"mealTypes":string[],"prepMinutes":int,"cookMinutes":int,' +
    '"difficulty":"easy"|"medium"|"hard",' +
    `"cuisine":${CUISINES.map((one) => `"${one}"`).join('|')}|null,` +
    '"ingredients":[{"slug":string,"quantity":number,"unit":"g"|"ml"|"piece"}],' +
    (several ? `"steps":${keyed('string[]')}}` : '"steps":string[]}');

  const system =
    'You write one cooking recipe for a meal-planning app. Every ingredient comes from the ' +
    'catalogue in the request, named by its slug: you never invent one and never rename one. ' +
    'You never write calories, protein, fat or carbohydrate: the app works them out from the ' +
    'catalogue. ' +
    (several
      ? `You write the title, the description and the steps in each of these languages: ${languages(locales)}. ` +
        'Each reads as a native speaker would write a recipe card, not word for word, with the ' +
        'same ingredients and the same steps. '
      : `You write the title, the description and the steps in ${languages(locales)}. `) +
    'In "cuisine" you name the kitchen the dish is of: one only where the dish is of that kitchen or ' +
    'clearly tastes of it, and null for a dish of no kitchen in particular. ' +
    'Respond with one JSON object of exactly this shape, with no prose, no markdown fences and ' +
    `no other keys:\n${shape}`;

  const band = input.complexity
    ? COMPLEXITY_BANDS.find((one) => one.name === input.complexity)
    : undefined;
  const size = band ?? DEFAULT_SIZE;

  const asks: string[] = [];
  const carbs =
    input.dietType === 'keto'
      ? KETO_BELOW_CARB_ENERGY
      : input.dietType === 'low_carb'
        ? LOW_CARB_BELOW_CARB_ENERGY
        : null;
  asks.push(
    carbs !== null
      ? `- Diet: ${input.dietType}: under ${percent(carbs)} % of the dish's calories come from ` +
          'carbohydrate less its fibre (all of it where the fibre is not known). Build it on protein, fat and ' +
          'low-carbohydrate vegetables.'
      : input.dietType === 'high_protein'
        ? `- Diet: ${input.dietType}. Every ingredient of the catalogue fits it. The dish is built on ` +
          'a protein-rich main ingredient.'
        : `- Diet: ${input.dietType}. Every ingredient of the catalogue fits it.`,
  );
  if (input.mealType) {
    const kind = MAIN_MEALS.has(input.mealType)
      ? 'a main dish'
      : 'a small dish, eaten between or before the main ones';
    asks.push(
      `- Meal: ${input.mealType}, ${kind}. "mealTypes" names every meal the dish suits, ` +
        `${input.mealType} among them.`,
    );
  }
  if (input.cuisine) {
    const kitchen = input.cuisine.replace(/_/g, ' ');
    asks.push(
      `- Cuisine: ${kitchen}. Write a dish a home cook of the ${kitchen} kitchen would ` +
        'recognise as theirs: one of its known dishes, or a home dish built on its typical ' +
        'ingredients, seasoning and way of cooking.',
    );
  }
  if (input.cookingMethod) {
    asks.push(
      `- Cooking method: ${input.cookingMethod.replace(/_/g, ' ')}: the main ingredient is ` +
        'prepared this way.',
    );
  }
  if (band) {
    asks.push(
      `- Complexity: ${band.name}: ${band.minIngredients} to ${band.maxIngredients} ` +
        `ingredients, at most ${band.maxSteps} steps, at most ${band.maxTotalMinutes} minutes in all.`,
    );
  }
  if (input.kcalTarget) {
    asks.push(
      `- Calories: about ${input.kcalTarget} kcal in the serving. Work the quantities out from ` +
        "the catalogue's figures so that the serving lands within a tenth of it.",
    );
  }
  const limits = input.limits ?? {};
  const kept = [
    limits.saltAtMost !== undefined ? `at most ${figure(limits.saltAtMost)} g of salt` : null,
    limits.saturatedFatAtMost !== undefined
      ? `at most ${figure(limits.saturatedFatAtMost)} g of saturated fat`
      : null,
    limits.sugarsAtMost !== undefined ? `at most ${figure(limits.sugarsAtMost)} g of sugars` : null,
    limits.fiberAtLeast !== undefined ? `at least ${figure(limits.fiberAtLeast)} g of fibre` : null,
  ].filter((one): one is string => one !== null);
  if (kept.length > 0) {
    asks.push(
      `- Limits of the person's day: in every 1000 kcal of the dish ${kept.join(', ')}. ` +
        "Work the amounts out from the catalogue's figures of each food.",
    );
  }
  if (input.prepTimeMaxMinutes) {
    asks.push(
      `- Time: preparing and cooking together take at most ${input.prepTimeMaxMinutes} minutes.`,
    );
  }
  if (input.rested.length > 0) {
    const names = new Intl.ListFormat('en', { type: 'conjunction' }).format(
      input.rested.map((name) => name.toLowerCase()),
    );
    asks.push(
      `- Seasoning: the person's last dish of this kind was seasoned with ${names}, which the ` +
        'catalogue leaves out this time. Season this one otherwise, and never name them.',
    );
  }
  if (input.favouriteIds.size > 0) {
    asks.push(
      "- Favourites: the ingredients marked ⭐ are the person's favourites; build on them where " +
        'they fit.',
    );
  }

  const already: string[] = [];
  if (input.existing.length > 0) {
    const meal = input.mealType ? ` for ${input.mealType}` : '';
    const kitchen = input.cuisine ? ` of the ${input.cuisine.replace(/_/g, ' ')} kitchen` : '';
    already.push(
      '',
      `Recipes the person already has${meal}${kitchen}, one a line, by the slugs of their ` +
        'ingredients. Write a dish unlike any of them: another main ingredient, or the same one ' +
        'cooked another way, and seasoned otherwise than they are.',
      ...input.existing.map((slugs) => JSON.stringify(slugs)),
    );
  }

  const rules = [
    `1. Use ${size.minIngredients} to ${size.maxIngredients} ingredients of the catalogue below, ` +
      'each named by its slug: the part of its line before the colon, copied exactly.',
    '2. The catalogue is all there is. A dish that needs something it lacks (a spice, a sauce, ' +
      'a dough, a stock) is not written: choose a dish that does without it. Never name an ' +
      'ingredient the catalogue lacks, in the list or in any text.',
    '3. A quantity is a number above 0, for the one serving, as a cook measures it: whole grams ' +
      'or millilitres, in fives from 20 up, and whole or half pieces. The unit is "g", or "ml" ' +
      'for an ingredient the catalogue gives per 100 ml; "piece" only for an ingredient whose ' +
      'line gives the weight of a piece.',
    `4. 2 to ${size.maxSteps} steps, each an imperative sentence with no number in front ` +
      '("Slice the chicken"). A step uses nothing the list does not hold, water alone excepted, ' +
      'and water is never on the list: a step that seasons with salt and pepper means salt and ' +
      'black pepper are on the list with their amounts. Every ingredient on the list is used ' +
      'in a step, and how it is cut or made ready is said in that step ("Dice the avocado"): ' +
      'the list holds nothing beside its slug, quantity and unit.',
    '5. A dish home cooks make: no contrived combinations. It is a meal of its own, never a side ' +
      'dish, and a main dish and a small one are never mixed in "mealTypes".',
    '6. The title names the dish as a cookbook would: what it is made of and how. It names no ' +
      'ingredient the list does not hold, not even to say it is left out, and never a diet, ' +
      'praise, a complexity or a kitchen (no "American ...", "Healthy ...", "Quick ..."), ' +
      "unless the place belongs to the dish's own name, as in Greek salad.",
    several
      ? '7. In each language, call an ingredient by the name its catalogue line gives in that ' +
        'language, in whatever form the sentence needs.'
      : '7. Call an ingredient by the name its catalogue line gives, in whatever form the ' +
        'sentence needs.',
    '8. "difficulty" follows the steps and the technique.',
  ];

  const user = [
    'The recipe:',
    ...asks,
    ...already,
    '',
    'Rules:',
    ...rules,
    '',
    `Ingredient catalogue (slug: ${locales.map((locale) => `${languageName(locale)} name`).join(' / ')}):`,
    ...input.catalogue.map((ingredient) =>
      catalogueLine(ingredient, locales, input.favouriteIds, carbs !== null, limits),
    ),
    '',
    'Respond with the JSON object only.',
  ].join('\n');

  return { system, user };
}
