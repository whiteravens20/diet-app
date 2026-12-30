// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  AddCustomMealRequest,
  AiProviderConfigInput,
  alcoholGramsIn100,
  breakfastRule,
  ClearInventoryQuery,
  CookingReminderPayload,
  CopyDiaryDayRequest,
  CreateDiaryEntryRequest,
  CreateFavoriteSetRequest,
  CreateWeightEntryRequest,
  DiaryDaySettingRequest,
  DryRunQuery,
  fitsBreakfast,
  GenerateHouseholdListRequest,
  GeneratePlanRequest,
  GenerateShoppingListRequest,
  IngredientListQuery,
  IngredientNameGenerateSpec,
  IngredientNameRegenerateBody,
  KindLimit,
  LeftoverOfferQuery,
  MAX_CALENDAR_DAYS,
  OwnProductBody,
  PlanCalendarQuery,
  ProfilePatch,
  ProfilePreferencesPatch,
  PutLeftoverRequest,
  RebalanceRequest,
  RecipeGenerateSpec,
  RecipeSearchQuery,
  RemoveMealQuery,
  ReviewQueueQuery,
  riskOfLosingWeight,
  SwapMealRequest,
  UndoLeftoverQuery,
  UpdateDiaryEntryRequest,
  UpdateFavoriteSetRequest,
  WebAddress,
  weekdayOf,
  WeightDaysQuery,
} from './index.js';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const PROFILE = { profileId: id(9) };

/** What is wrong with a request, as the field it is about; nothing where it is taken. */
const wrong = (schema: z.ZodType, request: unknown): string[] =>
  (schema.safeParse(request).error?.issues ?? []).map(({ path }) => path.join('.'));

/** One rule of a request: what is taken, what is refused, and the field a client is to say it at. */
interface Rule {
  rule: string;
  schema: z.ZodType;
  taken: unknown[];
  refused: unknown[];
  at: string;
}
const rule = (rule: string, schema: z.ZodType, at: string, taken: unknown[], refused: unknown[]) =>
  ({ rule, schema, at, taken, refused }) satisfies Rule;

const NEW_PLAN = { ...PROFILE, startDate: '2026-03-01', durationDays: 7 };
const SWAP = { planId: id(1), plannedMealId: id(2), recipeId: id(3), revision: 0 };
const OWN_MEAL = { mealType: 'lunch', name: 'Soup', nutrition: { calories: 400 } };
const REBALANCE = { scope: 'day' };
const LEFTOVER = { mealType: 'lunch', left: 1 };
const KEY = { provider: 'openai', model: 'some-model', apiKey: 'a-key-long-enough-to-be-one' };
const DAYS = { fromDate: '2026-03-01', toDate: '2026-03-07' };
const NAMES = { reviewedByLabel: 'Admin' };
const PRODUCT = { name: 'Oat drink', per100: { calories: 45 }, unit: 'ml' };

describe('what a request may say together', () => {
  it.each<Rule>([
    rule(
      'a plan is made together with another profile, not with its own',
      GeneratePlanRequest,
      'withProfileId',
      [NEW_PLAN, { ...NEW_PLAN, withProfileId: id(8) }],
      [{ ...NEW_PLAN, withProfileId: PROFILE.profileId }],
    ),
    rule(
      'a plan made together has no settings of its days',
      GeneratePlanRequest,
      'dayOverrides',
      [{ ...NEW_PLAN, withProfileId: id(8), dayOverrides: [] }],
      [{ ...NEW_PLAN, withProfileId: id(8), dayOverrides: [{ date: '2026-03-01' }] }],
    ),
    rule(
      'a calendar of plans ends no sooner than it begins, and is no longer than six weeks',
      PlanCalendarQuery,
      'to',
      [
        { ...PROFILE, from: '2026-03-01', to: '2026-03-01' },
        // The clocks change in it: its days are counted all the same.
        { ...PROFILE, from: '2026-03-01', to: '2026-04-11' },
      ],
      [
        { ...PROFILE, from: '2026-03-02', to: '2026-03-01' },
        { ...PROFILE, from: '2026-03-01', to: '2026-04-12' },
      ],
    ),
    rule(
      'a favourite put in the place of a meal is named',
      SwapMealRequest,
      'favoriteRecipeId',
      [
        { ...SWAP, strategy: 'favorite', favoriteRecipeId: id(4) },
        { ...SWAP, strategy: 'random' },
      ],
      [{ ...SWAP, strategy: 'favorite' }],
    ),
    rule(
      'a meal typed by hand has a name, and one of a recipe needs none',
      AddCustomMealRequest,
      'name',
      [OWN_MEAL, { mealType: 'lunch', of: { kind: 'recipe', recipeId: id(3), servings: 1 } }],
      [{ ...OWN_MEAL, name: undefined }],
    ),
    rule(
      'a meal typed by hand has its figures',
      AddCustomMealRequest,
      'nutrition',
      [OWN_MEAL],
      [{ ...OWN_MEAL, nutrition: undefined }],
    ),
    rule(
      'a day to be sized is named, or the meals put back are',
      RebalanceRequest,
      'date',
      [
        { ...REBALANCE, date: '2026-03-01' },
        { ...REBALANCE, restore: [{ mealId: id(1), scale: 1 }] },
        { scope: 'plan' },
      ],
      [REBALANCE, { ...REBALANCE, restore: [] }],
    ),
    rule(
      'a meal is put back once',
      RebalanceRequest,
      'restore',
      [{ ...REBALANCE, restore: [1, 2].map((n) => ({ mealId: id(n), scale: 1 })) }],
      [{ ...REBALANCE, restore: [1, 1].map((n) => ({ mealId: id(n), scale: 1 })) }],
    ),
    rule(
      'a leftover for both says what the other person left',
      PutLeftoverRequest,
      'theirLeft',
      [LEFTOVER, { ...LEFTOVER, forAll: true, theirLeft: 0.5 }],
      [{ ...LEFTOVER, forAll: true }],
    ),
    rule(
      'the rest of a pot goes whole and for one person',
      PutLeftoverRequest,
      'fromPot',
      [{ ...LEFTOVER, fromPot: true }],
      [
        { ...LEFTOVER, left: 0.5, fromPot: true },
        { ...LEFTOVER, forAll: true, theirLeft: 1, fromPot: true },
      ],
    ),
    rule(
      'a model on a server of one’s own has its address',
      AiProviderConfigInput,
      'baseUrl',
      [KEY, { provider: 'ollama', model: 'llama', baseUrl: 'http://192.0.2.7:11434' }],
      [{ provider: 'ollama', model: 'llama' }],
    ),
    rule(
      'names are written for the ingredients named, where that is asked for',
      IngredientNameGenerateSpec,
      'slugs',
      [{ scope: 'specific-slugs', slugs: ['oats'] }, { scope: 'rejected' }],
      [{ scope: 'specific-slugs' }, { scope: 'specific-slugs', slugs: [] }],
    ),
    rule(
      'names are written again for the drafts named, where that is asked for',
      IngredientNameRegenerateBody,
      'ids',
      [
        { ...NAMES, scope: 'named', ids: [id(1)] },
        { ...NAMES, scope: 'unapproved' },
      ],
      [{ ...NAMES, scope: 'named' }],
    ),
    rule(
      'a run that fills what the catalogue lacks chooses the diet and the meal itself',
      RecipeGenerateSpec,
      'fillCoverage',
      [
        { count: 5, fillCoverage: true },
        { count: 5, fillCoverage: false, dietTags: ['vegan'] },
      ],
      [
        { count: 5, fillCoverage: true, dietTags: ['vegan'] },
        { count: 5, fillCoverage: true, mealTypes: ['lunch'] },
      ],
    ),
    rule(
      'the energy a recipe is asked for lies between two figures in their order',
      RecipeGenerateSpec,
      'kcalRange',
      [{ count: 5, kcalRange: { min: 400, max: 400 } }],
      [{ count: 5, kcalRange: { min: 500, max: 400 } }],
    ),
    rule(
      'the library is narrowed by the marks of a profile that is named',
      RecipeSearchQuery,
      'profileId',
      [
        {},
        { favoriteIngredients: 'false' },
        { ...PROFILE, marked: 'often', favoriteIngredients: 'true' },
      ],
      [{ marked: 'often' }, { favoriteIngredients: 'true' }],
    ),
    rule(
      'a kind of protein held to numbers of its own has one of them',
      KindLimit,
      '',
      [
        { kind: 'fish', perDay: 1, perWeek: null },
        { kind: 'fish', perDay: null, perWeek: 3 },
      ],
      [{ kind: 'fish', perDay: null, perWeek: null }],
    ),
    rule(
      'a kind of protein is limited once',
      ProfilePreferencesPatch,
      'kindLimits',
      [{ kindLimits: ['fish', 'eggs'].map((kind) => ({ kind, perDay: 1, perWeek: null })) }],
      [{ kindLimits: [1, 2].map((perDay) => ({ kind: 'fish', perDay, perWeek: null })) }],
    ),
    rule(
      'a change of preferences names one',
      ProfilePreferencesPatch,
      '',
      [{ allergens: [] }],
      [{}],
    ),
    rule('a change of a profile names a part of it', ProfilePatch, '', [{ age: 31 }], [{}]),
    rule(
      'protein per kilogram goes by tenths',
      ProfilePatch,
      'customProteinPerKg',
      [{ customProteinPerKg: 1.6 }, { customProteinPerKg: 2.3 }, { customProteinPerKg: null }],
      [{ customProteinPerKg: 1.65 }],
    ),
    rule(
      'a change of an entry of the diary names what changes',
      UpdateDiaryEntryRequest,
      '',
      [{ mealType: 'lunch' }, { servings: 2 }, { name: 'Soup' }, { productId: id(3) }],
      [{}],
    ),
    rule(
      'a day of the diary takes a kind or a target, not both',
      DiaryDaySettingRequest,
      'dayType',
      [
        { ...PROFILE, date: '2026-03-01', dayType: 'training' },
        { ...PROFILE, date: '2026-03-01', calorieTarget: 2100 },
      ],
      [
        { ...PROFILE, date: '2026-03-01' },
        { ...PROFILE, date: '2026-03-01', dayType: 'training', calorieTarget: 2100 },
      ],
    ),
    rule(
      'a day of the diary is copied into another one',
      CopyDiaryDayRequest,
      'to',
      [{ ...PROFILE, from: '2026-03-01', to: '2026-02-28' }],
      [{ ...PROFILE, from: '2026-03-01', to: '2026-03-01' }],
    ),
    rule(
      'a shopping list ends no sooner than it begins, where both days are named',
      GenerateShoppingListRequest,
      'toDate',
      [{ planId: id(1), ...DAYS }, { planId: id(1), fromDate: DAYS.toDate }, { planId: id(1) }],
      [{ planId: id(1), fromDate: DAYS.toDate, toDate: DAYS.fromDate }],
    ),
    rule(
      'a household list ends no sooner than it begins',
      GenerateHouseholdListRequest,
      'toDate',
      [{ planIds: [id(1), id(2)], ...DAYS }],
      [{ planIds: [id(1), id(2)], fromDate: DAYS.toDate, toDate: DAYS.fromDate }],
    ),
    rule(
      'a household list joins different plans',
      GenerateHouseholdListRequest,
      'planIds',
      [{ planIds: [id(1), id(2)], ...DAYS }],
      [{ planIds: [id(1), id(1)], ...DAYS }],
    ),
    rule(
      'a new favourite set has a meal',
      CreateFavoriteSetRequest,
      'slots',
      [{ ...PROFILE, label: 'Weekday', slots: { lunch: id(3) } }],
      [{ ...PROFILE, label: 'Weekday', slots: {} }],
    ),
    rule(
      'a favourite set changed keeps a meal',
      UpdateFavoriteSetRequest,
      'slots',
      [{ label: 'Weekend' }, { slots: { lunch: id(3) } }],
      [{ slots: {} }],
    ),
    rule(
      'a product’s code is one that a shop prints',
      OwnProductBody,
      'code',
      [PRODUCT, { ...PRODUCT, code: null }, { ...PRODUCT, code: '5900512320359' }],
      [{ ...PRODUCT, code: '5900512320358' }],
    ),
    rule(
      'a weight was taken at a moment there is, not in years before the application’s nor to come',
      CreateWeightEntryRequest,
      'recordedAt',
      [
        { ...PROFILE, kg: 80 },
        { ...PROFILE, kg: 80, recordedAt: '2026-03-01T07:00:00.000Z' },
      ],
      [
        { ...PROFILE, kg: 80, recordedAt: '1999-12-31T23:59:59.000Z' },
        { ...PROFILE, kg: 80, recordedAt: new Date(Date.now() + 2 * 86_400_000).toISOString() },
      ],
    ),
    rule(
      'a reminder of the kitchen says something',
      CookingReminderPayload,
      '',
      [
        {
          date: '2026-03-01',
          dishes: [],
          thaw: [
            {
              planId: id(1),
              plannedMealId: id(2),
              name: 'Chicken',
              amount: 300,
              unit: 'g',
              mealType: 'lunch',
            },
          ],
        },
      ],
      [{ date: '2026-03-01', dishes: [] }],
    ),
  ])('is held to its rule: $rule', ({ schema, taken, refused, at }) => {
    for (const request of taken) expect(wrong(schema, request)).toEqual([]);
    for (const request of refused) expect(wrong(schema, request)).toEqual([at]);
  });

  it('is no more of a food than a day holds of it, each unit with a bound of its own', () => {
    const entry = (quantity: number, unit: string) =>
      wrong(CreateDiaryEntryRequest, {
        ...PROFILE,
        date: '2026-03-01',
        mealType: 'lunch',
        kind: 'ingredient',
        ingredientId: id(3),
        amount: { quantity, unit },
      });

    expect(entry(300, 'g')).toEqual([]);
    // As many pieces as grams are far beyond a day.
    expect(entry(300, 'piece')).toEqual(['amount.quantity']);
  });

  it('is of six weeks of plans at the most, the days a month is drawn in', () => {
    expect(MAX_CALENDAR_DAYS).toBe(6 * 7);
  });
});

describe('what an address of a request says', () => {
  it.each<[string, z.ZodType, object, string]>([
    ['the other person’s meal too', RemoveMealQuery, {}, 'forAll'],
    ['the rest of the pot', LeftoverOfferQuery, {}, 'fromPot'],
    ['both leftovers', UndoLeftoverQuery, {}, 'forAll'],
    ['the freezer too', ClearInventoryQuery, PROFILE, 'frozen'],
    ['only what it would give', DryRunQuery, {}, 'dryRun'],
    ['what was decided too', ReviewQueueQuery, { locale: 'pl' }, 'includeReviewed'],
  ])('switches on only by “true”: %s', (_what, schema, query, name) => {
    const read = (value?: string) =>
      (
        schema.parse({ ...query, ...(value === undefined ? {} : { [name]: value }) }) as Record<
          string,
          unknown
        >
      )[name];

    expect(read('true')).toBe(true);
    // Written out, "false" is off: a text that is not empty is no yes.
    expect(read('false')).toBe(false);
    expect(read() ?? false).toBe(false);
    expect(schema.safeParse({ ...query, [name]: 'yes' }).success).toBe(false);
  });

  it('lists what it names with commas, an empty place naming nothing', () => {
    const ids = [id(1), id(2)];

    expect(RecipeSearchQuery.parse({ ingredientIds: `${ids.join(',')},` }).ingredientIds).toEqual(
      ids,
    );
    expect(RecipeSearchQuery.parse({ withoutAllergens: 'gluten,nuts' }).withoutAllergens).toEqual([
      'gluten',
      'nuts',
    ]);
    expect(IngredientListQuery.parse({ ids: ids.join(',') }).ids).toEqual(ids);
    expect(wrong(RecipeSearchQuery, { withoutAllergens: 'gluten,luck' })).toEqual([
      'withoutAllergens.1',
    ]);
    expect(wrong(IngredientListQuery, { ids: 'oats' })).toEqual(['ids.0']);
  });

  it('names a time zone there is', () => {
    const query = { ...PROFILE, since: '2026-03-01T00:00:00.000Z' };

    expect(wrong(WeightDaysQuery, { ...query, timeZone: 'Europe/Warsaw' })).toEqual([]);
    expect(wrong(WeightDaysQuery, { ...query, timeZone: 'Europe/Atlantis' })).toEqual(['timeZone']);
  });
});

describe('an address shown as a link', () => {
  it.each(['https://recipes.example.org/oats', 'HTTP://recipes.example.org'])(
    'is one of the web: %s',
    (address) => {
      expect(wrong(WebAddress, address)).toEqual([]);
    },
  );

  it.each(['javascript:alert(1)', 'data:text/html,hello', 'ftp://recipes.example.org', 'oats'])(
    'is no other: %s',
    (address) => {
      expect(wrong(WebAddress, address)).not.toEqual([]);
    },
  );
});

describe('the breakfasts of a plan', () => {
  const EGGS = { dietTags: ['vegetarian'], taste: 'savoury' };
  const OATS = { dietTags: ['vegetarian', 'vegan'], taste: 'sweet' };
  const HAM = { dietTags: [], taste: 'savoury' };
  const asked = (meatlessBreakfasts: boolean, sweetBreakfasts: boolean) => ({
    meatlessBreakfasts,
    sweetBreakfasts,
  });

  it('are held to the narrower rule of the two asked for, and to none where the diet holds it already', () => {
    expect(breakfastRule('balanced', asked(false, false))).toBeNull();
    expect(breakfastRule('balanced', asked(true, false))).toBe('meatless');
    expect(breakfastRule('balanced', asked(true, true))).toBe('sweet');
    expect(breakfastRule('vegetarian', asked(true, false))).toBeNull();
    expect(breakfastRule('vegan', asked(true, false))).toBeNull();
    expect(breakfastRule('vegan', asked(true, true))).toBe('sweet');
  });

  it.each([
    [null, [true, true, true]],
    ['meatless', [true, true, false]],
    ['sweet', [false, true, false]],
  ] as const)(
    'are of the dishes the rule lets in (%s), and the other meals of any',
    (rule, fits) => {
      const dishes = [EGGS, OATS, HAM];

      expect(dishes.map((dish) => fitsBreakfast(dish, 'breakfast', rule))).toEqual(fits);
      expect(dishes.map((dish) => fitsBreakfast(dish, 'dinner', rule))).toEqual([true, true, true]);
    },
  );
});

describe('what is worked out of a day, a body and a label', () => {
  it('counts the week from Monday', () => {
    expect(['2026-03-02', '2026-03-07', '2026-03-08'].map(weekdayOf)).toEqual([0, 5, 6]);
  });

  it('says why losing weight is a risk, by age, by weight or by both', () => {
    const body = (age: number, weightKg: number) =>
      riskOfLosingWeight({ age, heightCm: 180, weightKg });

    expect(body(18, 80)).toEqual([]);
    expect(body(17, 80)).toEqual(['minor']);
    // A body-mass index of 18.5 at 180 cm is 59.94 kg.
    expect(body(30, 60)).toEqual([]);
    expect(body(30, 59.9)).toEqual(['underweight']);
    expect(body(17, 50)).toEqual(['minor', 'underweight']);
  });

  it('weighs the alcohol a label gives by volume', () => {
    // 100 ml of a beer of 5 % vol: 5 ml of ethanol of 0.789 g each.
    expect(alcoholGramsIn100(5)).toBeCloseTo(3.945, 6);
  });
});
