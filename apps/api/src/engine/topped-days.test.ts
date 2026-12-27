// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { Macros } from '@diet-app/shared';
import { describe, expect, it } from 'vitest';
import {
  countedMacros,
  countedShares,
  energyShares,
  MACROS_OFF,
  splitDistance,
} from './nutrition.js';
import type { OptimizerDay, OptimizerRecipe } from './optimizer.js';
import {
  REBALANCE_TOLERANCE,
  sizeDay,
  type RebalanceMeal,
  type SizedAssignment,
} from './rebalance.js';
import { packKitchen } from './close-packs.js';
import {
  bandTopAndSize,
  bandTopAssignments,
  fullKindsOn,
  topAndSizeDay,
  topAssignments,
  type BandLimits,
} from './topped-days.js';
import { plateChange, type PlateDish } from './plates.js';
import {
  BAND_CARB_TOPPINGS,
  TOPPING_BY_KEY,
  type ToppingDish,
  type ToppingEater,
  type ToppingOption,
} from './toppings.js';

const anyone: ToppingEater = {
  diet: 'balanced',
  kinds: null,
  banded: true,
  allergens: [],
  excluded: new Set(),
  disliked: new Set(),
  fullKinds: new Set(),
};
const PLATE: ToppingDish = {
  taste: 'savoury',
  form: 'plate',
  starchBase: 'none',
  meatStandIn: false,
};

/** Turkey and bread, as the catalogue has them. */
const OPTIONS: ToppingOption[] = [
  {
    topping: TOPPING_BY_KEY.get('turkey')!,
    food: {
      id: 'turkey',
      allergens: [],
      dietCompatibility: ['balanced', 'high_protein'],
      proteinKind: 'turkey',
    },
    per100: { calories: 114, protein: 23.3, fat: 2.3, carbs: 0, fiber: 0 },
  },
  {
    topping: TOPPING_BY_KEY.get('rye_bread')!,
    food: { id: 'rye', allergens: ['gluten'], dietCompatibility: ['balanced'], proteinKind: null },
    per100: { calories: 259, protein: 8.5, fat: 3.3, carbs: 48.3, fiber: 0 },
  },
];

/** Dishes low in protein: a pasta lunch and a vegetable dinner, 1,000 kcal and 800 kcal a serving. */
const meal = (id: string, calories: number, macros: Macros): RebalanceMeal => ({
  id,
  calories,
  servings: 1,
  quantityScale: 1,
  locked: false,
  macros,
  fiber: 0,
});
const LUNCH = meal('lunch', 1000, { protein: 30, fat: 35, carbs: 143 });
const DINNER = meal('dinner', 800, { protein: 20, fat: 30, carbs: 112 });
// A high-protein day of 2,000 kcal: 175 g of protein, 67 g of fat, 175 g of carbohydrate.
const HIGH_PROTEIN: Macros = { protein: 175, fat: 67, carbs: 175 };

const held = (meals: readonly RebalanceMeal[], scales: ReadonlyMap<string, number>) =>
  meals.reduce(
    (sum, one) => {
      const amount = one.servings * (scales.get(one.id) ?? one.quantityScale);
      return {
        calories: sum.calories + one.calories * amount,
        protein: sum.protein + one.macros!.protein * amount,
        fat: sum.fat + one.macros!.fat * amount,
        carbs: sum.carbs + one.macros!.carbs * amount,
      };
    },
    { calories: 0, protein: 0, fat: 0, carbs: 0 },
  );
const distance = (figures: Macros, aim: Macros) =>
  splitDistance(energyShares(figures)!, energyShares(aim)!);

describe('a day topped and sized', () => {
  it('puts a topping on a shared plate of a day off its split, and sizes the day again around it to its target', () => {
    const before = sizeDay([LUNCH, DINNER], 2000, HIGH_PROTEIN, anyone.diet).scales;
    expect(distance(held([LUNCH, DINNER], before), HIGH_PROTEIN)).toBeGreaterThan(MACROS_OFF);

    const { scales, toppings } = topAndSizeDay(
      [LUNCH, DINNER],
      2000,
      HIGH_PROTEIN,
      [{ mealId: 'lunch', meal: 'lunch', dish: PLATE }],
      OPTIONS,
      anyone,
    );
    expect(toppings).toEqual([{ mealId: 'lunch', key: 'turkey', amount: 150 }]);
    expect([...scales.keys()].sort()).toEqual(['dinner', 'lunch']);

    const turkey = { calories: 171, protein: 34.95, fat: 3.45, carbs: 0 };
    const meals = held([LUNCH, DINNER], scales);
    const after = {
      calories: meals.calories + turkey.calories,
      protein: meals.protein + turkey.protein,
      fat: meals.fat + turkey.fat,
      carbs: meals.carbs + turkey.carbs,
    };
    expect(Math.abs(after.calories - 2000)).toBeLessThanOrEqual(REBALANCE_TOLERANCE * 2000);
    expect(distance(after, HIGH_PROTEIN)).toBeLessThan(
      distance(held([LUNCH, DINNER], before), HIGH_PROTEIN),
    );
  });

  it('puts on a day that needs two another topping for the second, where another brings it back as well', () => {
    // 16 % of the dishes' energy from protein: the day takes a topping at each of its two plates.
    const share = (id: string, kcal: number) =>
      meal(id, kcal, {
        protein: (kcal * 0.16) / 4,
        fat: (kcal * 0.31) / 9,
        carbs: (kcal * 0.53) / 4,
      });
    const alike: ToppingOption[] = ['turkey', 'tofu'].map((key) => ({
      ...OPTIONS[0]!,
      topping: TOPPING_BY_KEY.get(key)!,
      food: { ...OPTIONS[0]!.food, id: key, proteinKind: null },
    }));
    const { toppings } = topAndSizeDay(
      [share('lunch', 1000), share('dinner', 800)],
      2000,
      HIGH_PROTEIN,
      [
        { mealId: 'lunch', meal: 'lunch', dish: PLATE },
        { mealId: 'dinner', meal: 'dinner', dish: PLATE },
      ],
      alike,
      anyone,
    );
    expect(toppings.map((choice) => choice.key)).toEqual(['turkey', 'tofu']);
  });

  it('puts at most one topping on a place, and none where there is no place or the day stands on its split', () => {
    const one = topAndSizeDay(
      [LUNCH, DINNER],
      2000,
      HIGH_PROTEIN,
      [{ mealId: 'lunch', meal: 'lunch', dish: PLATE }],
      OPTIONS,
      anyone,
    );
    expect(one.toppings.filter((choice) => choice.mealId === 'lunch')).toHaveLength(1);
    expect(topAndSizeDay([LUNCH, DINNER], 2000, HIGH_PROTEIN, [], OPTIONS, anyone)).toEqual({
      scales: sizeDay([LUNCH, DINNER], 2000, HIGH_PROTEIN, anyone.diet).scales,
      toppings: [],
    });
    const ownSplit = held([LUNCH, DINNER], new Map());
    const aimed = { protein: ownSplit.protein, fat: ownSplit.fat, carbs: ownSplit.carbs };
    expect(
      topAndSizeDay(
        [LUNCH, DINNER],
        1800,
        aimed,
        [{ mealId: 'lunch', meal: 'lunch', dish: PLATE }],
        OPTIONS,
        anyone,
      ).toppings,
    ).toEqual([]);
  });
});

describe('a day of kinds topped and sized', () => {
  const limits: ToppingEater = {
    ...anyone,
    kinds: { protein: 'least', fat: 'most', carbs: 'most' },
  };
  const places = [{ mealId: 'lunch', meal: 'lunch' as const, dish: PLATE }];
  /** 2,000 kcal of a balanced day: 125 g of protein, 67 g of fat, 225 g of carbohydrate. */
  const BALANCED: Macros = { protein: 125, fat: 67, carbs: 225 };
  // A dish of protein beside one of the split itself: 232 g of protein in the day, 107 over what it aims at.
  const meat = meal('lunch', 1000, { protein: 170, fat: 20, carbs: 35 });
  const plain = meal('dinner', 1000, { protein: 62, fat: 33.5, carbs: 112.5 });
  // The bread of the list brings such a day nearer its split.
  const bread = [OPTIONS[1]!];

  it('is given nothing where it is within them, and its portions are those its kinds size', () => {
    const byAims = topAndSizeDay([meat, plain], 2000, BALANCED, places, bread, anyone);
    expect(byAims.toppings).toEqual([expect.objectContaining({ key: 'rye_bread' })]);

    const byKinds = topAndSizeDay([meat, plain], 2000, BALANCED, places, bread, limits);
    expect(byKinds.toppings).toEqual([]);
    expect(byKinds.scales).toEqual(
      sizeDay([meat, plain], 2000, BALANCED, limits.diet, limits.kinds).scales,
    );
  });

  it('is given what it lacks where it is not within them', () => {
    const { toppings } = topAndSizeDay(
      [LUNCH, DINNER],
      2000,
      HIGH_PROTEIN,
      places,
      OPTIONS,
      limits,
    );
    expect(toppings).toEqual([{ mealId: 'lunch', key: 'turkey', amount: 150 }]);
  });
});

describe('the meals of a plan topped', () => {
  const recipes: OptimizerRecipe[] = [
    {
      id: 'pasta',
      caloriesPerServing: 1000,
      proteinPerServing: 30,
      fatPerServing: 35,
      carbsPerServing: 143,
      fiberPerServing: 0,
    },
    {
      id: 'veg',
      caloriesPerServing: 800,
      proteinPerServing: 20,
      fatPerServing: 30,
      carbsPerServing: 112,
      fiberPerServing: 0,
    },
  ].map((recipe) => ({
    ...recipe,
    mealTypes: ['lunch', 'dinner'],
    dietTags: [],
    ingredientIds: [],
    difficulty: 'easy',
    isFavorite: false,
    totalMinutes: 30,
  }));
  const day: OptimizerDay = {
    mealSlots: ['lunch', 'dinner'],
    dailyCalorieTarget: 2000,
    macroAim: HIGH_PROTEIN,
  };
  const sized: SizedAssignment[] = [0, 1].flatMap((dayIndex) => [
    { dayIndex, slot: 'lunch' as const, recipeId: 'pasta', servings: 1, quantityScale: 1 },
    { dayIndex, slot: 'dinner' as const, recipeId: 'veg', servings: 1, quantityScale: 1 },
  ]);
  const split = energyShares(HIGH_PROTEIN)!;

  it('tops only the days and meals that are places, the rest as sized', () => {
    const topped = topAssignments(
      [day, day],
      recipes,
      sized,
      split,
      (meal) => (meal.dayIndex === 0 && meal.slot === 'lunch' ? PLATE : null),
      OPTIONS,
      () => anyone,
    );
    expect(topped.find((one) => one.dayIndex === 0 && one.slot === 'lunch')!.topping).toEqual({
      key: 'turkey',
      amount: 150,
    });
    expect(topped.filter((one) => one.topping !== null)).toHaveLength(1);
    expect(topped.filter((one) => one.dayIndex === 1)).toEqual(
      sized.filter((one) => one.dayIndex === 1).map((one) => ({ ...one, topping: null })),
    );
  });
});

describe('the meals of a plan plated', () => {
  const recipes: OptimizerRecipe[] = [
    {
      id: 'chicken-pasta',
      caloriesPerServing: 1000,
      proteinPerServing: 30,
      fatPerServing: 35,
      carbsPerServing: 143,
      fiberPerServing: 0,
      amounts: new Map([
        ['chicken', 100],
        ['pasta', 120],
        ['oil', 25],
      ]),
    },
    {
      id: 'bean-stew',
      caloriesPerServing: 1010,
      proteinPerServing: 70,
      fatPerServing: 30,
      carbsPerServing: 100,
      fiberPerServing: 0,
    },
  ].map((recipe) => ({
    ...recipe,
    mealTypes: ['lunch', 'dinner'],
    dietTags: [],
    ingredientIds: [],
    difficulty: 'easy',
    isFavorite: false,
    totalMinutes: 30,
  }));
  /** The pasta's parts: a little chicken, much pasta, some broccoli and the oil of the sauce. */
  const part = (protein: number, fat: number, carbs: number) => ({
    protein,
    fat,
    carbs,
    calories: protein * 4 + fat * 9 + carbs * 4,
  });
  const none = { fiber: 0, sugars: 0, salt: 0, saturatedFat: 0 };
  const PASTA: PlateDish = {
    parts: {
      protein: part(20, 5, 0),
      starch: part(8, 2, 130),
      vegetables: part(2, 1, 13),
      rest: part(0, 27, 0),
    },
    labels: { protein: none, starch: none, vegetables: none, rest: none },
    partOf: new Map([
      ['chicken', 'protein'],
      ['pasta', 'starch'],
      ['oil', 'rest'],
    ]),
  };
  const day: OptimizerDay = {
    mealSlots: ['lunch', 'dinner'],
    dailyCalorieTarget: 2000,
    macroAim: HIGH_PROTEIN,
  };
  // The shared pasta is the dinner: the stew at lunch may grow for the day's protein, as lunch is the main meal.
  const sized: SizedAssignment[] = [
    { dayIndex: 0, slot: 'lunch', recipeId: 'bean-stew', servings: 1, quantityScale: 1 },
    { dayIndex: 0, slot: 'dinner', recipeId: 'chicken-pasta', servings: 1, quantityScale: 1 },
  ];
  const dinnerOnly = (meal: SizedAssignment) => (meal.slot === 'dinner' ? PLATE : null);
  const run = (plated: boolean, kitchen?: ReturnType<typeof packKitchen>) =>
    topAssignments(
      [day],
      recipes,
      sized,
      energyShares(HIGH_PROTEIN)!,
      dinnerOnly,
      OPTIONS,
      () => anyone,
      kitchen,
      (meal) => (plated && meal.slot === 'dinner' ? PASTA : null),
    );

  /** How far the day of a run is from its split: its meals at their portions and plates, with their toppings. */
  const awayOf = (meals: ReturnType<typeof run>): number => {
    const day = { protein: 0, fat: 0, carbs: 0 };
    for (const meal of meals) {
      const recipe = recipes.find((one) => one.id === meal.recipeId)!;
      const change = meal.plate ? plateChange(PASTA, meal.plate).perServing : null;
      const amount = meal.servings * meal.quantityScale;
      const topping = meal.topping
        ? OPTIONS.find((one) => one.topping.key === meal.topping!.key)
        : null;
      const part = (meal.topping?.amount ?? 0) / 100;
      day.protein +=
        (recipe.proteinPerServing + (change?.protein ?? 0)) * amount +
        (topping?.per100.protein ?? 0) * part;
      day.fat +=
        (recipe.fatPerServing + (change?.fat ?? 0)) * amount + (topping?.per100.fat ?? 0) * part;
      day.carbs +=
        (recipe.carbsPerServing + (change?.carbs ?? 0)) * amount +
        (topping?.per100.carbs ?? 0) * part;
    }
    return splitDistance(energyShares(day)!, energyShares(HIGH_PROTEIN)!);
  };

  it('give a shared dish served on a plate the person’s own plate first, and a topping only where the day stays off', () => {
    const dinner = run(true).find((meal) => meal.slot === 'dinner')!;

    expect(dinner.plate!.protein).toBeGreaterThan(1);
    expect(dinner.plate!.starch).toBeLessThan(1);
    // The day the topping brought back without the plate is brought back by the plate, with no more food.
    expect(run(false).find((meal) => meal.slot === 'dinner')!.topping).not.toBeNull();
    expect(dinner.topping).toBeNull();
    expect(awayOf(run(true))).toBeLessThanOrEqual(MACROS_OFF);
    // The plate is the person's at the dish both eat, and nowhere else.
    expect(run(false).find((meal) => meal.slot === 'dinner')!.plate).toBeUndefined();
    expect(run(true).find((meal) => meal.slot === 'lunch')!.plate).toBeUndefined();
  });

  it('take what the plate holds more of an ingredient from the kitchen’s packs, and give back what it holds less of', () => {
    const needs = new Map<string, number[]>();
    const dinner = run(true, packKitchen(needs, 1)).find((meal) => meal.slot === 'dinner')!;

    expect(needs.get('chicken')![0]).toBeCloseTo(100 * (dinner.plate!.protein - 1), 6);
    expect(needs.get('pasta')![0]).toBeCloseTo(120 * (dinner.plate!.starch - 1), 6);
    expect(needs.get('oil')).toBeUndefined();
  });
});

describe('the toppings of a run, day after day', () => {
  // Dishes just off a high-protein split: 22.5 % of their energy from protein, 31 % from fat, 46.5 % from carbohydrate.
  const recipes: OptimizerRecipe[] = [
    {
      id: 'lunch-dish',
      caloriesPerServing: 1000,
      proteinPerServing: 56.25,
      fatPerServing: 34.4,
      carbsPerServing: 116.25,
      fiberPerServing: 0,
    },
    {
      id: 'dinner-dish',
      caloriesPerServing: 800,
      proteinPerServing: 45,
      fatPerServing: 27.6,
      carbsPerServing: 93,
      fiberPerServing: 0,
    },
  ].map((recipe) => ({
    ...recipe,
    mealTypes: ['lunch', 'dinner'],
    dietTags: [],
    ingredientIds: [],
    difficulty: 'easy',
    isFavorite: false,
    totalMinutes: 30,
  }));
  const day: OptimizerDay = {
    mealSlots: ['lunch', 'dinner'],
    dailyCalorieTarget: 2000,
    macroAim: HIGH_PROTEIN,
  };
  const sized: SizedAssignment[] = [0, 1, 2].flatMap((dayIndex) => [
    { dayIndex, slot: 'lunch' as const, recipeId: 'lunch-dish', servings: 1, quantityScale: 1 },
    { dayIndex, slot: 'dinner' as const, recipeId: 'dinner-dish', servings: 1, quantityScale: 1 },
  ]);
  // Two toppings alike: either brings such a day back onto its split, as near.
  const alike: ToppingOption[] = ['turkey', 'tofu'].map((key) => ({
    ...OPTIONS[0]!,
    topping: TOPPING_BY_KEY.get(key)!,
    food: { ...OPTIONS[0]!.food, id: key, proteinKind: null },
  }));

  it('are given in turn where more than one brings a day back, the one had least of late first', () => {
    const topped = topAssignments(
      [day, day, day],
      recipes,
      sized,
      energyShares(HIGH_PROTEIN)!,
      (meal) => (meal.slot === 'lunch' ? PLATE : null),
      alike,
      () => anyone,
    );
    expect(topped.flatMap((one) => (one.topping ? [one.topping.key] : []))).toEqual([
      'turkey',
      'tofu',
      'turkey',
    ]);
  });
  it('in a plan that wastes less, come from a pack the kitchen opened while it keeps, before one had less of late', () => {
    // Turkey in packs of 500 g that keep two days once opened, tofu in packs of 300 g for four.
    const packed = alike.map((one) => ({
      ...one,
      pack: one.topping.key === 'turkey' ? { size: 500, keepDays: 2 } : { size: 300, keepDays: 4 },
    }));
    const topped = topAssignments(
      [day, day, day],
      recipes,
      sized,
      energyShares(HIGH_PROTEIN)!,
      (meal) => (meal.slot === 'lunch' ? PLATE : null),
      packed,
      () => anyone,
      packKitchen(new Map(), 3),
    );
    // The second day takes from the pack the first opened; by the third it no longer keeps.
    expect(topped.flatMap((one) => (one.topping ? [one.topping.key] : []))).toEqual([
      'turkey',
      'turkey',
      'tofu',
    ]);
  });
});

describe('a low-carb day under the floor of its band', () => {
  // A low-carb day of 2,030 kcal aims at 30 % of its energy from protein, 50 % from fat and 20 % from carbohydrate:
  // its band runs from 10 % to 20 %, of carbohydrate less fibre.
  const AIM: Macros = { protein: 152, fat: 113, carbs: 101 };
  const lowCarb: ToppingEater = { ...anyone, diet: 'low_carb' };
  const NO_LIMITS: BandLimits = { sugars: null, salt: null };
  // Two dishes of meat and fat, 10 g of carbohydrate each: the day holds 4 % of its energy from carbohydrate.
  const dish = (id: string, label = { sugars: 2, salt: 1 }): RebalanceMeal => ({
    ...meal(id, 1015, { protein: 75, fat: 75, carbs: 10 }),
    slot: id === 'lunch' ? 'lunch' : 'dinner',
    label,
  });
  const MEALS = [dish('lunch'), dish('dinner')];
  /** The five toppings of good carbohydrate, and white rice, as the catalogue has them. */
  const food = (
    key: string,
    per100: ToppingOption['per100'],
    label: { sugars: number; salt: number },
  ): ToppingOption => ({
    topping: TOPPING_BY_KEY.get(key)!,
    food: { id: key, allergens: [], dietCompatibility: ['balanced'], proteinKind: null },
    per100,
    label,
  });
  const CARBS: ToppingOption[] = [
    food(
      'rye_bread',
      { calories: 259, protein: 8.5, fat: 3.3, carbs: 48.3, fiber: 5.8 },
      { sugars: 3.9, salt: 1.51 },
    ),
    food(
      'buckwheat',
      { calories: 346, protein: 11.7, fat: 2.7, carbs: 75, fiber: 10.3 },
      { sugars: 2.8, salt: 0.03 },
    ),
    food(
      'chickpeas',
      { calories: 139, protein: 7.1, fat: 2.8, carbs: 22.5, fiber: 6.4 },
      { sugars: 4, salt: 0.61 },
    ),
    food(
      'banana',
      { calories: 89, protein: 1.1, fat: 0.3, carbs: 23, fiber: 2.6 },
      { sugars: 12.2, salt: 0 },
    ),
    food(
      'blueberries',
      { calories: 57, protein: 0.7, fat: 0.3, carbs: 14, fiber: 2.4 },
      { sugars: 10, salt: 0 },
    ),
    food(
      'rice',
      { calories: 365, protein: 7.1, fat: 0.7, carbs: 80, fiber: 1.3 },
      { sugars: 0.1, salt: 0.01 },
    ),
  ];
  const LUNCH_PLACE = { mealId: 'lunch', meal: 'lunch' as const, dish: PLATE };
  const DINNER_PLACE = { mealId: 'dinner', meal: 'dinner' as const, dish: PLATE };
  const size = (rows: RebalanceMeal[]) => sizeDay(rows, 2030, AIM, 'low_carb');
  const optionOf = (key: string) => CARBS.find((one) => one.topping.key === key)!;
  /** The day at its portions with its topping: what it holds, its share of carbohydrate less fibre, sugars and salt. */
  const dayOf = (
    rows: readonly RebalanceMeal[],
    scales: ReadonlyMap<string, number>,
    topping: { key: string; amount: number } | null,
  ) => {
    const part = (topping?.amount ?? 0) / 100;
    const per100 = topping ? optionOf(topping.key).per100 : null;
    const label = topping ? optionOf(topping.key).label! : null;
    const meals = held(rows, scales);
    const figures = {
      calories: meals.calories + (per100?.calories ?? 0) * part,
      protein: meals.protein + (per100?.protein ?? 0) * part,
      fat: meals.fat + (per100?.fat ?? 0) * part,
      carbs: meals.carbs + (per100?.carbs ?? 0) * part,
    };
    const fiber = (per100?.fiber ?? 0) * part;
    const amount = (one: RebalanceMeal) => one.servings * (scales.get(one.id) ?? one.quantityScale);
    return {
      ...figures,
      carbsShare: countedShares(countedMacros('low_carb', figures, fiber))!.carbs,
      sugars:
        rows.reduce((sum, one) => sum + (one.label?.sugars ?? 0) * amount(one), 0) +
        (label?.sugars ?? 0) * part,
      salt:
        rows.reduce((sum, one) => sum + (one.label?.salt ?? 0) * amount(one), 0) +
        (label?.salt ?? 0) * part,
    };
  };

  it('is given one topping of good carbohydrate, never rice, and sized again around it to its target', () => {
    const before = dayOf(MEALS, size(MEALS).scales, null);
    expect(before.carbsShare).toBeLessThan(0.1);

    const { sized, topping } = bandTopAndSize(
      MEALS,
      2030,
      AIM,
      [LUNCH_PLACE, DINNER_PLACE],
      CARBS,
      lowCarb,
      NO_LIMITS,
      size,
    );

    expect(BAND_CARB_TOPPINGS.has(topping!.key)).toBe(true);
    expect([...sized.scales.keys()].sort()).toEqual(['dinner', 'lunch']);
    const after = dayOf(MEALS, sized.scales, topping);
    expect(after.carbsShare).toBeGreaterThan(before.carbsShare);
    expect(Math.abs(after.calories - 2030)).toBeLessThanOrEqual(REBALANCE_TOLERANCE * 2030);
  });

  it('is given none on any other diet, nor on keto, nor where it keeps to its band: sized as by its own sizing', () => {
    for (const diet of ['balanced', 'keto', 'high_protein']) {
      const sizing = (rows: RebalanceMeal[]) => sizeDay(rows, 2030, AIM, diet);
      const { sized, topping } = bandTopAndSize(
        MEALS,
        2030,
        AIM,
        [LUNCH_PLACE],
        CARBS,
        { ...lowCarb, diet },
        NO_LIMITS,
        sizing,
      );
      expect(topping).toBeNull();
      expect(sized.scales).toEqual(sizing([...MEALS]).scales);
    }
    const onBand = [
      { ...dish('lunch'), macros: { protein: 75, fat: 60, carbs: 45 } },
      { ...dish('dinner'), macros: { protein: 75, fat: 60, carbs: 45 } },
    ];
    expect(
      bandTopAndSize(onBand, 2030, AIM, [LUNCH_PLACE], CARBS, lowCarb, NO_LIMITS, size).topping,
    ).toBeNull();
  });

  it('keeps a topping only where the day its own sizing gives holds to its target, and else tries the next', () => {
    let sizings = 0;
    // A sizing that moves nothing: with any topping on it the day goes over its target.
    const still = (rows: RebalanceMeal[]) => {
      sizings += 1;
      const scales = new Map(rows.map((one) => [one.id, one.locked ? 1 : 1.1]));
      return { scales };
    };
    const { sized, topping } = bandTopAndSize(
      MEALS,
      2030,
      AIM,
      [LUNCH_PLACE, DINNER_PLACE],
      CARBS,
      lowCarb,
      NO_LIMITS,
      still,
    );

    expect(topping).toBeNull();
    expect(sized.scales).toEqual(
      new Map([
        ['lunch', 1.1],
        ['dinner', 1.1],
      ]),
    );
    // The day without a topping, then five toppings in turn.
    expect(sizings).toBe(6);
  });

  it('keeps within the limits of sugars and salt, and on a day over a limit gives only a food that adds none of it', () => {
    // The dishes hold 4 g of sugars and 2 g of salt at their portions: 2 g of sugars left under a limit of 6 g.
    const sweet = bandTopAndSize(
      MEALS,
      2030,
      AIM,
      [LUNCH_PLACE, DINNER_PLACE],
      CARBS,
      lowCarb,
      { sugars: 6, salt: null },
      size,
    );
    const withIt = dayOf(MEALS, sweet.sized.scales, sweet.topping);
    expect(sweet.topping).not.toBeNull();
    expect(withIt.sugars).toBeLessThanOrEqual(6);

    // Over a limit of salt of 1 g already: at a sweet breakfast only fruit, which holds no salt, may be given.
    const breakfast = [{ ...dish('breakfast'), slot: 'breakfast' as const }, dish('dinner')];
    const porridge = {
      mealId: 'breakfast',
      meal: 'breakfast' as const,
      dish: { ...PLATE, taste: 'sweet' as const, form: 'porridge_dessert' as const },
    };
    const fruit = bandTopAndSize(
      breakfast,
      2030,
      AIM,
      [porridge],
      CARBS,
      lowCarb,
      { sugars: null, salt: 1 },
      size,
    );
    expect(['banana', 'blueberries']).toContain(fruit.topping!.key);
    expect(dayOf(breakfast, fruit.sized.scales, fruit.topping).salt).toBeLessThanOrEqual(
      dayOf(breakfast, size([...breakfast]).scales, null).salt + 1e-9,
    );
  });

  it('keeps the topping a meal has already where it may still go there, and gives another where it may not', () => {
    const now = { mealId: 'lunch', key: 'buckwheat', amount: 75 };
    // Had of late more than any other: a day given its topping afresh would take another.
    const used = new Map([['buckwheat', 5]]);
    const afresh = bandTopAndSize(
      MEALS,
      2030,
      AIM,
      [LUNCH_PLACE, DINNER_PLACE],
      CARBS,
      lowCarb,
      NO_LIMITS,
      size,
      used,
    );
    expect(afresh.topping!.key).not.toBe('buckwheat');

    const kept = bandTopAndSize(
      MEALS,
      2030,
      AIM,
      [LUNCH_PLACE, DINNER_PLACE],
      CARBS,
      lowCarb,
      NO_LIMITS,
      size,
      used,
      now,
    );
    expect(kept.topping).toEqual(now);

    // The lunch's dish has a starch of its own now: no groats beside it.
    const withRice = { ...LUNCH_PLACE, dish: { ...PLATE, starchBase: 'rice' as const } };
    const moved = bandTopAndSize(
      MEALS,
      2030,
      AIM,
      [withRice, DINNER_PLACE],
      CARBS,
      lowCarb,
      NO_LIMITS,
      size,
      used,
      now,
    );
    expect(moved.topping).not.toEqual(now);
    expect(moved.topping).not.toBeNull();
  });

  it('of a joint plan, is given last, on a shared meal still without a topping, and only where its limits are given', () => {
    const places = [LUNCH_PLACE, DINNER_PLACE];
    const plain = topAndSizeDay(MEALS, 2030, AIM, places, [...OPTIONS, ...CARBS], lowCarb);
    expect(plain.toppings).toEqual([]);

    const banded = topAndSizeDay(
      MEALS,
      2030,
      AIM,
      places,
      [...OPTIONS, ...CARBS],
      lowCarb,
      new Map(),
      undefined,
      { limits: NO_LIMITS },
    );
    expect(banded.toppings).toHaveLength(1);
    expect(BAND_CARB_TOPPINGS.has(banded.toppings[0]!.key)).toBe(true);
    expect([...banded.scales.keys()].sort()).toEqual(['dinner', 'lunch']);
  });

  describe('in a plan of one', () => {
    const recipes: OptimizerRecipe[] = [
      { id: 'steak', caloriesPerServing: 1015, proteinPerServing: 75, fatPerServing: 75 },
      { id: 'salmon', caloriesPerServing: 1015, proteinPerServing: 75, fatPerServing: 75 },
    ].map((recipe) => ({
      ...recipe,
      carbsPerServing: 10,
      fiberPerServing: 0,
      mealTypes: ['lunch', 'dinner'],
      dietTags: ['low_carb'],
      ingredientIds: [],
      difficulty: 'easy',
      isFavorite: false,
      totalMinutes: 30,
    }));
    const day: OptimizerDay = {
      mealSlots: ['lunch', 'dinner'],
      dailyCalorieTarget: 2030,
      macroAim: AIM,
    };
    const sized: SizedAssignment[] = [0, 1, 2].flatMap((dayIndex) => [
      { dayIndex, slot: 'lunch' as const, recipeId: 'steak', servings: 1, quantityScale: 1 },
      { dayIndex, slot: 'dinner' as const, recipeId: 'salmon', servings: 1, quantityScale: 1 },
    ]);
    const run = (diet: string) =>
      bandTopAssignments(
        [day, day, day],
        recipes,
        sized,
        energyShares(AIM)!,
        diet,
        () => PLATE,
        CARBS,
        () => ({ ...lowCarb, diet }),
        NO_LIMITS,
      );

    it('gives each day under the floor one topping of good carbohydrate, the one had least of late first', () => {
      const topped = run('low_carb');
      const given = topped.flatMap((one) => (one.topping ? [one.topping.key] : []));

      expect(given).toHaveLength(3);
      expect(given.every((key) => BAND_CARB_TOPPINGS.has(key))).toBe(true);
      expect(given[1]).not.toBe(given[0]);
      for (const dayIndex of [0, 1, 2])
        expect(topped.filter((one) => one.dayIndex === dayIndex && one.topping)).toHaveLength(1);
    });

    it('leaves a plan of any other diet as it was given', () => {
      for (const diet of ['balanced', 'keto', 'mediterranean'])
        expect(run(diet)).toEqual(sized.map((one) => ({ ...one, topping: null })));
    });
  });
});

describe('the kinds of protein a day has no more meals of', () => {
  const meals = [
    { dayIndex: 0, recipeId: 'omelette' },
    { dayIndex: 0, recipeId: 'salmon' },
    { dayIndex: 3, recipeId: 'omelette' },
    { dayIndex: 9, recipeId: 'omelette' },
  ];
  const kindsOf = (recipeId: string) => (recipeId === 'omelette' ? ['eggs'] : ['fish']);

  it('are those its day, or seven days it is one of, hold as many meals of as their limits allow', () => {
    expect(fullKindsOn(0, meals, kindsOf, new Map([['fish', { perDay: 1 }]]))).toEqual(
      new Set(['fish']),
    );
    expect(fullKindsOn(1, meals, kindsOf, new Map([['fish', { perDay: 1 }]]))).toEqual(new Set());
    // Days 0 and 3 hold eggs: day 6 is in their seven days, day 10 in none that holds two.
    expect(fullKindsOn(6, meals, kindsOf, new Map([['eggs', { perWeek: 2 }]]))).toEqual(
      new Set(['eggs']),
    );
    expect(fullKindsOn(10, meals, kindsOf, new Map([['eggs', { perWeek: 2 }]]))).toEqual(new Set());
  });
});
