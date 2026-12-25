// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import * as z from './zod.js';
import {
  ALLERGENS,
  COOKING_METHODS,
  CUISINES,
  DIET_TYPES,
  DISH_KINDS,
  FIRST_DAY,
  LAST_DAY,
  MEAL_TYPES,
  RECIPE_DIET_TAGS,
  RECIPE_FORMS,
  RECIPE_TASTES,
  STARCH_BASES,
} from './constants.js';
import { UNITS } from './units.js';

/** Biological sex — used only for the BMR formula; optional on profiles. */
export const Sex = z.enum(['male', 'female', 'non_binary']);
export type Sex = z.infer<typeof Sex>;

/** Physical Activity Level — maps to a maintenance-calorie multiplier. */
export const ActivityLevel = z.enum([
  'sedentary', // 1.4 — a desk and little movement besides
  'light', // 1.5 — light exercise or long walks 1-3 days a week
  'moderate', // 1.6 — exercise 3-5 days a week
  'active', // 1.8 — hard exercise 6-7 days a week
  'very_active', // 2.0 — a physical job or training twice a day
]);
export type ActivityLevel = z.infer<typeof ActivityLevel>;

/** Supported diet types. `custom` defers entirely to explicit preferences. */
export const DietType = z.enum(DIET_TYPES);
export type DietType = z.infer<typeof DietType>;

/**
 * The diets a recipe has to qualify for. A recipe's `dietTags` hold the ones it
 * does, and they are worked out from its ingredients, never written by hand.
 * The remaining diets (balanced, high-protein, custom) take any recipe: they
 * are a matter of how a day is put together, not of what a single recipe is.
 */
export const RecipeDietTag = z.enum(RECIPE_DIET_TAGS);
export type RecipeDietTag = z.infer<typeof RecipeDietTag>;

/** True when a recipe with these tags may be planned for someone on `diet`. */
export function fitsDiet(dietTags: readonly string[], diet: DietType): boolean {
  return !RecipeDietTag.safeParse(diet).success || dietTags.includes(diet);
}

/** Whether a diet holds neither meat nor fish at any meal: the vegetarian and the vegan one. */
export function meatFreeDiet(diet: DietType): boolean {
  return diet === 'vegetarian' || diet === 'vegan';
}

/**
 * What a plan holds its breakfasts to beside its diet: `sweet` dishes (`PlanOptions.sweetBreakfasts`), dishes without
 * meat or fish (`meatless`, `PlanOptions.meatlessBreakfasts`), or nothing (null). A sweet breakfast has neither meat
 * nor fish, so sweet breakfasts are the narrower rule and come first; on a diet without either (`meatFreeDiet`) the
 * other one has nothing to hold.
 */
export type BreakfastRule = 'sweet' | 'meatless' | null;

export function breakfastRule(
  diet: DietType,
  asked: { meatlessBreakfasts: boolean; sweetBreakfasts: boolean },
): BreakfastRule {
  if (asked.sweetBreakfasts) return 'sweet';
  return asked.meatlessBreakfasts && !meatFreeDiet(diet) ? 'meatless' : null;
}

/**
 * Whether a recipe may be a plan's `meal` under its rule of breakfasts: a breakfast carries the recipe's `vegetarian`
 * tag (no meat, no fish or seafood; eggs and dairy yes) under either rule and is a sweet dish (`RecipeTaste`) under
 * the sweet one, and every other meal is as it was.
 */
export function fitsBreakfast(
  recipe: { dietTags: readonly string[]; taste?: string | null },
  meal: string,
  rule: BreakfastRule,
): boolean {
  if (rule === null || meal !== 'breakfast') return true;
  return recipe.dietTags.includes('vegetarian') && (rule !== 'sweet' || recipe.taste === 'sweet');
}

/** Weekly fat-loss target in kg. Drives the daily calorie deficit. */
export const WeeklyLossTarget = z.enum(['0.25', '0.5', '0.75', '1.0']);
export type WeeklyLossTarget = z.infer<typeof WeeklyLossTarget>;

/** Meal slot within a day. The active set depends on the profile meal count (2-5). */
export const MealType = z.enum(MEAL_TYPES);
export type MealType = z.infer<typeof MealType>;

/** Whether a dish is savoury or sweet. */
export const RecipeTaste = z.enum(RECIPE_TASTES);
export type RecipeTaste = z.infer<typeof RecipeTaste>;

/** What is drawn for a dish (`DISH_KINDS`). */
export const DishKind = z.enum(DISH_KINDS);
export type DishKind = z.infer<typeof DishKind>;

/** What a dish is as it is eaten: a plate, a soup, a salad, a sandwich, or a porridge or dessert. */
export const RecipeForm = z.enum(RECIPE_FORMS);
export type RecipeForm = z.infer<typeof RecipeForm>;

/** The starch a dish is built on, or none. */
export const StarchBase = z.enum(STARCH_BASES);
export type StarchBase = z.infer<typeof StarchBase>;

/** A dish's taste, form and starch base: what decides what may be put on its plate. */
export const DishTraits = z.object({
  taste: RecipeTaste,
  form: RecipeForm,
  starchBase: StarchBase,
});
export type DishTraits = z.infer<typeof DishTraits>;

/**
 * A calendar day a client names, as `2026-03-01`: a day there is, in the
 * years the application is for. Dates in this form compare as text.
 */
export const CalendarDay = z
  .string()
  .date()
  .refine((day) => day >= FIRST_DAY && day <= LAST_DAY, {
    message: `Must be a day from ${FIRST_DAY} to ${LAST_DAY}.`,
  });
export type CalendarDay = z.infer<typeof CalendarDay>;

/**
 * A moment a client names, at any offset from UTC, as a `date-time` of the
 * contract may be written: `2026-03-01T08:00:00Z`, `2026-03-01T10:00:00+02:00`.
 * The answers write theirs in UTC.
 */
export const Moment = z.string().datetime({ offset: true });

/** The day `days` days after `day`, in the same form. */
export function dayAfter(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The day of the week of `day`, Monday first: 0 for a Monday, 6 for a Sunday, as a profile's week counts them. */
export function weekdayOf(day: string): number {
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/**
 * The kind of a day: a training day aims about 15 % over a usual day of its week and a rest day about 15 % under, and
 * the days of the week aim at the target on average.
 */
export const DayKind = z.enum(['normal', 'rest', 'training']);
export type DayKind = z.infer<typeof DayKind>;

/** A profile's week (`Profile.weekKinds`): the kind of each of its days, Monday first. */
export const WeekKinds = z.array(DayKind).length(7);
export type WeekKinds = z.infer<typeof WeekKinds>;

/** How hard a recipe is to make. */
export const Difficulty = z.enum(['easy', 'medium', 'hard']);
export type Difficulty = z.infer<typeof Difficulty>;

/** Canonical product categories — also the shopping-list grouping keys. */
export const ProductCategory = z.enum([
  'vegetables',
  'fruits',
  'dairy',
  'meat',
  'fish',
  'grains',
  'legumes',
  'nuts_seeds',
  'fats_oils',
  'spices',
  'pantry',
  'beverages',
  'other',
]);
export type ProductCategory = z.infer<typeof ProductCategory>;

/**
 * The kind of protein a food is, for the limits on how often one kind comes to
 * the meals of a day or of seven days: chicken is a breast or a thigh alike,
 * and dairy is every milk product but eggs. A food of no kind (a vegetable, a
 * grain, a spice) is not counted.
 */
export const ProteinKind = z.enum([
  'chicken',
  'turkey',
  'beef',
  'pork',
  'fish',
  'seafood',
  'eggs',
  'dairy',
  'legumes',
]);
export type ProteinKind = z.infer<typeof ProteinKind>;

/** Canonical measurement units. The engine normalises everything to these. */
export const Unit = z.enum(UNITS);
export type Unit = z.infer<typeof Unit>;

/**
 * What one piece of an ingredient is called, for the ingredients people count
 * instead of weigh: an egg (`piece`), a `slice` of bread, a `clove` of garlic,
 * a `handful` of spinach. Its weight is the ingredient's `gramsPerPiece`.
 */
export const NaturalUnit = z.enum(['piece', 'slice', 'clove', 'handful']);
export type NaturalUnit = z.infer<typeof NaturalUnit>;

/**
 * What is measured with a teaspoon rather than weighed, shown in its measures: a
 * teaspoon (`tsp`, 5 ml) and a `pinch`, a sixteenth of one. How much of the
 * ingredient a teaspoon holds is its `perTeaspoon`.
 */
export const SpoonUnit = z.enum(['tsp', 'pinch']);
export type SpoonUnit = z.infer<typeof SpoonUnit>;

/** Every unit a quantity can be shown in. */
export const DisplayUnit = z.enum(['g', 'ml', ...NaturalUnit.options, ...SpoonUnit.options]);
export type DisplayUnit = z.infer<typeof DisplayUnit>;

/**
 * A quantity as a person reads it: rounded by the API (grams and millilitres
 * to the nearest 5 above 10, pieces to halves, teaspoons to a quarter and then
 * to halves, pinches to whole ones) and in the unit the ingredient is handled
 * in. The exact quantity next to it is what the engine works with.
 */
export const DisplayAmount = z.object({
  quantity: z.number().min(0),
  unit: DisplayUnit,
  /**
   * Its weight, for an amount shown in the pieces of what is counted: what a piece is taken to
   * weigh times as many, rounded as grams are. A piece is an average, and one who weighs knows how
   * much it stands for.
   */
  grams: z.number().min(0).optional(),
});
export type DisplayAmount = z.infer<typeof DisplayAmount>;

/**
 * The most of one ingredient a pantry row or a shopping row may hold: 100 kg,
 * 100 l or 1000 pieces. Far beyond any kitchen, and a bound on what a typing
 * slip can do to every later shopping list.
 */
export const MAX_QUANTITY: Record<Unit, number> = { g: 100_000, ml: 100_000, piece: 1_000 };

/**
 * The largest amount a request may carry, whatever its unit: far over every ceiling of `MAX_QUANTITY`, so that an amount
 * no kitchen holds is refused by its unit's own refusal (`QUANTITY_TOO_LARGE`), which says the most there may be.
 */
export const LARGEST_SENT_QUANTITY = 1_000_000_000_000;

/** Recognised allergen flags. */
export const Allergen = z.enum(ALLERGENS);
export type Allergen = z.infer<typeof Allergen>;

/** The data sets of USDA FoodData Central the importer can read. */
export const FdcDataType = z.enum(['Foundation', 'SR Legacy']);
export type FdcDataType = z.infer<typeof FdcDataType>;

/**
 * One or more of them, each named once, given as a comma-separated list or as
 * a list. Parsed to the comma-separated form the source's own API takes.
 */
export const FdcDataTypes = z
  .union([z.string().max(100), z.array(z.string().max(40)).max(8)])
  .transform((value) =>
    (Array.isArray(value) ? value : value.split(','))
      .map((name) => name.trim())
      .filter((name) => name.length > 0),
  )
  .pipe(
    z
      .array(FdcDataType)
      .min(1)
      .refine((list) => new Set(list).size === list.length, {
        message: 'A data set is named twice.',
      }),
  )
  .transform((list) => list.join(','));

/** What an import of the food database may be started with: the data sets to read, in the place of the configured ones. */
export const UsdaImportQuery = z.object({ dataTypes: FdcDataTypes.optional() });
export type UsdaImportQuery = z.infer<typeof UsdaImportQuery>;

/** Supported AI providers. */
export const AiProvider = z.enum(['openai', 'anthropic', 'openrouter', 'ollama']);
export type AiProvider = z.infer<typeof AiProvider>;

/**
 * The cuisines a recipe may be tagged with, a profile may prefer and a draft
 * may be asked for. A recipe has one or none: many a dish belongs to no
 * kitchen in particular. A preference leans the planner towards a recipe, and
 * a request leans a model towards a cuisine; neither rules anything out.
 */
export const Cuisine = z.enum(CUISINES);
export type Cuisine = z.infer<typeof Cuisine>;

/** How a recipe a model is asked for is cooked: a hint to the model, which it may not take. */
export const CookingMethod = z.enum(COOKING_METHODS);
export type CookingMethod = z.infer<typeof CookingMethod>;

/**
 * Recipe complexity band — shared by the curation queue's recipe generator
 * and the user-facing AI recipe drafter.
 */
export const Complexity = z.enum(['simple', 'medium', 'complex']);
export type Complexity = z.infer<typeof Complexity>;
