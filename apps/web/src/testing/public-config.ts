// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/** The public configuration a component under test finds already loaded. */
import { ALLERGENS, CUISINES } from '@diet-app/shared/constants';
import {
  DietType,
  MEAL_SLOTS_BY_COUNT,
  NamedDiet,
  PLAN_RELAXATIONS,
  type CatalogueSupply,
  type LessWasteEffect,
  type PublicConfig,
  type Supply,
} from '@diet-app/shared';

/** What the API says of a diet at a number of meals a day where the catalogue has plenty. */
const ENOUGH: Supply = { level: 'enough', recipes: 9, fewerMeals: null };

/** A catalogue with enough for every diet at every number of meals a day, as the API says it; a test changes the cells it is about. */
export function aSupply(): CatalogueSupply {
  return Object.fromEntries(
    DietType.options.map((diet) => [diet, { 2: ENOUGH, 3: ENOUGH, 4: ENOUGH, 5: ENOUGH }]),
  ) as CatalogueSupply;
}

/** What a plan that wastes less does on each diet, each diet's figures its own, so that a test sees whose it shows. */
function aLessWaste(): Record<NamedDiet, LessWasteEffect> {
  return Object.fromEntries(
    NamedDiet.options.map((diet, i) => [
      diet,
      {
        pantry: { now: 30 + i, less: 60 + i },
        packs: { now: 70 + i, less: 80 + i },
        fewerRecipes: 10 + i,
      },
    ]),
  ) as Record<NamedDiet, LessWasteEffect>;
}

/** What a plan that wastes nothing does on each diet, told apart from `aLessWaste` by its figures. */
function aNoWaste(): Record<NamedDiet, LessWasteEffect> {
  return Object.fromEntries(
    NamedDiet.options.map((diet, i) => [
      diet,
      {
        pantry: { now: 30 + i, less: 40 + i },
        packs: { now: 70 + i, less: 90 + i },
        fewerRecipes: 50 + i,
      },
    ]),
  ) as Record<NamedDiet, LessWasteEffect>;
}

/** Nothing switched on, nothing published by the operator, plenty of recipes; a test overrides what it is about. */
export function aPublicConfig(overrides: Partial<PublicConfig> = {}): PublicConfig {
  return {
    turnstile: { enabled: false, siteKey: null },
    email: { enabled: false, confirmationUnlocksAi: false },
    ai: { ollamaUserPolicy: 'off', operator: null },
    instance: { supportUrl: null, operatorContact: null, androidAppUrl: null, version: '0.0.0' },
    catalogue: { supply: aSupply(), recipes: 183, ingredients: 419 },
    accounts: { maxProfiles: 2 },
    products: { offered: false, lookups: false, alcohol: true },
    plans: {
      maxRepeatsPerRecipe: null,
      mealSlots: {
        2: MEAL_SLOTS_BY_COUNT[2]!,
        3: MEAL_SLOTS_BY_COUNT[3]!,
        4: MEAL_SLOTS_BY_COUNT[4]!,
        5: MEAL_SLOTS_BY_COUNT[5]!,
      },
      relaxations: [...PLAN_RELAXATIONS],
      lessWaste: aLessWaste(),
      noWaste: aNoWaste(),
      waste: {
        less: { restsOfDay: 3 },
        none: {
          restsOfDay: 5,
          daysInARow: 3,
          timesAWeek: 5,
          twiceADay: true,
          meatAndFishDays: 3,
          otherDays: 5,
        },
      },
      // What the API's engine aims each named diet's day at.
      splits: {
        balanced: { protein: 25, fat: 30, carbs: 45 },
        high_protein: { protein: 35, fat: 30, carbs: 35 },
        low_carb: { protein: 30, fat: 50, carbs: 20 },
        vegetarian: { protein: 22, fat: 30, carbs: 48 },
        vegan: { protein: 20, fat: 28, carbs: 52 },
        keto: { protein: 25, fat: 70, carbs: 5 },
        mediterranean: { protein: 22, fat: 37, carbs: 41 },
      },
      // The diets whose carbohydrate it counts less its fibre.
      carbsLessFibre: ['low_carb', 'keto'],
      // The breakfasts without meat or fish of each diet, the sweet ones, and the fewest a diet is offered them with.
      meatlessBreakfasts: {
        least: 6,
        byDiet: {
          balanced: 63,
          high_protein: 63,
          low_carb: 28,
          vegetarian: 63,
          vegan: 20,
          keto: 22,
          mediterranean: 28,
          custom: 63,
        },
      },
      sweetBreakfasts: {
        least: 6,
        byDiet: {
          balanced: 44,
          high_protein: 44,
          low_carb: 21,
          vegetarian: 44,
          vegan: 19,
          keto: 11,
          mediterranean: 22,
          custom: 44,
        },
      },
    },
    profiles: {
      diaryOnly: true,
      macroGrams: true,
      macroKinds: { protein: ['aim', 'least'], fat: ['aim', 'most'], carbs: ['aim', 'most'] },
      cuisines: [...CUISINES],
      allergens: [...ALLERGENS],
      weekKinds: true,
      diaryReminders: true,
      goalDate: true,
      mealShares: true,
    },
    pantry: { clear: true },
    diary: { recent: true },
    ...overrides,
  };
}
