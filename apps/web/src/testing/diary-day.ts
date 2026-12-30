// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { DiaryDay, DiaryEntry, DiaryPlanMeal } from '@diet-app/shared';
import { aProfile } from './plan';

const NO_LABEL = { fiber: null, sugars: null, salt: null, saturatedFat: null };

/** A soup of one's own written under lunch, its macronutrients estimated. */
export const anEntry = (over: Partial<DiaryEntry> = {}): DiaryEntry => ({
  id: '55555555-5555-4555-8555-555555555551',
  profileId: aProfile().id,
  date: '2026-01-05',
  mealType: 'lunch',
  kind: 'meal',
  name: 'Soup from the canteen',
  recipeId: null,
  ingredientId: null,
  productId: null,
  productCode: null,
  productSource: null,
  servings: 1,
  amount: null,
  nutrition: { calories: 300, protein: 19, fat: 10, carbs: 34 },
  label: null,
  labelAtLeast: [],
  estimated: true,
  alcohol: null,
  estimatedMacros: ['protein', 'fat', 'carbs'],
  takenFromPantry: false,
  createdAt: '2026-01-05T12:00:00.000Z',
  ...over,
});

/** A tomato soup the plan has for dinner, not eaten yet. */
export const aDinner = (over: Partial<DiaryPlanMeal> = {}): DiaryPlanMeal => ({
  id: '33333333-3333-4333-8333-333333333332',
  mealType: 'dinner',
  name: 'Tomato soup',
  recipeId: '44444444-4444-4444-8444-444444444444',
  dish: 'soup',
  eaten: false,
  nutrition: { calories: 600, protein: 25, fat: 20, carbs: 80 },
  label: NO_LABEL,
  fromPot: false,
  topping: null,
  ...over,
});

/** A day of the diary of the profile of `aProfile`, in a plan that has the dinner for it, with the soup written. */
export const aDiaryDay = (over: Partial<DiaryDay> = {}): DiaryDay => ({
  profileId: aProfile().id,
  date: '2026-01-05',
  target: {
    calories: 2000,
    protein: 125,
    fat: 67,
    carbs: 225,
    carbsFloor: null,
    kinds: null,
    from: 'plan',
  },
  weekKind: null,
  setting: null,
  meals: null,
  plan: {
    id: '11111111-1111-4111-8111-111111111111',
    dayId: '22222222-2222-4222-8222-222222222222',
    skipped: false,
    meals: [aDinner()],
    calorieDelta: 150,
    offTarget: null,
    resizes: false,
  },
  entries: [anEntry()],
  otherPlans: [],
  eaten: { calories: 300, protein: 19, fat: 10, carbs: 34 },
  eatenCountedCarbs: null,
  eatenLabel: NO_LABEL,
  eatenAlcohol: null,
  labelNotes: [],
  estimated: true,
  ...over,
});
