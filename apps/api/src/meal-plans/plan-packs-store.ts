// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { Prisma } from '@prisma/client';
import { MealType, PlanOptions, type Locale, type PlanPacks, type Unit } from '@diet-app/shared';
import { heldForPlan } from '../engine/index.js';
import { kitchenFreezes } from '../engine/waste-levels.js';
import {
  pinKey,
  pinsOf,
  readThawAnswers,
  restTakenOut,
  type ThawAnswerRow,
} from '../thaw/thaw-store.js';
import { freezerOf, oneFreezer, type Freezer } from './generation-report.js';
import { isoDate } from './plan-days.js';
import {
  menuNeeds,
  onDaysOf,
  packedMealsOf,
  packedLinesIn,
  planPacks,
  thawDays,
  type CountedMeal,
  type LooseBuy,
  type PackedMeal,
} from './plan-menu.js';
import { packEffect, type PackEffect } from './swap-packs.js';
import { toppingFoodsOf, type ToppingFoods } from './toppings-store.js';

type Db = Pick<
  Prisma.TransactionClient,
  'recipe' | 'ingredient' | 'mealPlan' | 'shoppingListItem' | 'thawAnswer'
>;

/** A row of a plan's shopping list bought by weight, as the plan's packs read it: its days as `YYYY-MM-DD`. */
export interface LooseRow {
  ingredientId: string;
  unit: Unit;
  totalQuantity: number;
  alreadyHaveQuantity: number;
  purchasedQuantity: number | null;
  checked: boolean;
  boughtLooseOn: string;
  fromDate: string;
  toDate: string;
}

/**
 * What the plan holds of each purchase by weight of its lists (`heldForPlan`): all of what was bought, and of a row
 * ticked what was at home too, which left the pantry for the plan; each bought on its day, for its list's days.
 */
export function looseBuys(rows: readonly LooseRow[]): LooseBuy[] {
  return rows.flatMap((row) => {
    const quantity = heldForPlan({
      ...row,
      boughtLooseOn: new Date(`${row.boughtLooseOn}T00:00:00Z`),
    });
    return quantity > 0
      ? [
          {
            ingredientId: row.ingredientId,
            quantity,
            unit: row.unit,
            boughtOn: row.boughtLooseOn,
            fromDate: row.fromDate,
            toDate: row.toDate,
          },
        ]
      : [];
  });
}

/** What was bought by weight on the shopping lists of the plans `planIds` (`looseBuys`). */
export async function looseOfPlans(db: Db, planIds: readonly string[]): Promise<LooseBuy[]> {
  const rows = await db.shoppingListItem.findMany({
    where: { boughtLooseOn: { not: null }, list: { planId: { in: [...planIds] } } },
    select: {
      ingredientId: true,
      unit: true,
      totalQuantity: true,
      alreadyHaveQuantity: true,
      purchasedQuantity: true,
      checked: true,
      boughtLooseOn: true,
      list: { select: { fromDate: true, toDate: true } },
    },
  });
  return looseBuys(
    rows.map(({ list, ...row }) => ({
      ...row,
      boughtLooseOn: isoDate(row.boughtLooseOn!),
      fromDate: isoDate(list.fromDate),
      toDate: isoDate(list.toDate),
    })),
  );
}

/** A meal of a plan as it is read for the count of packs, without its recipe's lines. */
type MealRow = Omit<CountedMeal, 'recipe'>;

/** The fields of a planned meal `MealRow` reads: a select of `PlannedMeal`. */
export const MEAL_ROW = {
  id: true,
  mealType: true,
  recipeId: true,
  source: true,
  servings: true,
  quantityScale: true,
  leftoverFromDate: true,
  leftoverFromMealType: true,
  toppingKey: true,
  toppingAmount: true,
  rests: true,
  plate: true,
} as const;

/**
 * What the meals of a plan's days take of the packs (`packedMealsOf`), with
 * their recipes' lines and their toppings' foods read here. `days` are all the
 * days of the plan in order, each with the meals to count; the foods are named
 * in `locale`.
 */
export async function packedOfDays(
  db: Db,
  days: readonly { date: Date; meals: readonly MealRow[] }[],
  mealPrepFriendly: boolean,
  locale: Locale = 'en',
): Promise<PackedMeal[]> {
  const meals = days.flatMap((day) => day.meals);
  const recipeIds = [
    ...new Set(
      meals.flatMap((meal) =>
        meal.source !== 'USER_CUSTOM' && meal.recipeId ? [meal.recipeId] : [],
      ),
    ),
  ];
  const [recipes, toppingFoods] = await Promise.all([
    recipeIds.length > 0
      ? db.recipe.findMany({
          where: { id: { in: recipeIds } },
          select: { id: true, servings: true, ingredients: packedLinesIn(locale) },
        })
      : [],
    meals.some((meal) => meal.toppingKey !== null)
      ? toppingFoodsOf(db)
      : (new Map() as ToppingFoods),
  ]);
  const recipeOf = new Map(recipes.map((recipe) => [recipe.id, recipe]));
  return packedMealsOf(
    days.map((day) => ({
      date: day.date,
      meals: day.meals.map((meal) => ({
        ...meal,
        recipe: (meal.recipeId && recipeOf.get(meal.recipeId)) || null,
      })),
    })),
    mealPrepFriendly,
    toppingFoods,
  );
}

/**
 * Of a plan of a joint plan, what the other plan's meals take of the packs, on
 * the days of this one: the two are cooked in one kitchen. Nothing for a plan
 * made alone, or one whose other plan is gone.
 */
export async function partnerPacked(
  db: Db,
  userId: string,
  plan: { id: string; jointPlanId: string | null; days: readonly { date: Date }[] },
  locale: Locale = 'en',
): Promise<PackedMeal[]> {
  if (!plan.jointPlanId) return [];
  const other = await db.mealPlan.findFirst({
    where: { jointPlanId: plan.jointPlanId, id: { not: plan.id }, profile: { userId } },
    select: {
      options: true,
      days: {
        orderBy: { date: 'asc' },
        select: { date: true, meals: { select: MEAL_ROW } },
      },
    },
  });
  if (!other) return [];
  return onDaysOf(
    await packedOfDays(db, other.days, PlanOptions.parse(other.options).mealPrepFriendly, locale),
    other.days.map((day) => isoDate(day.date)),
    plan.days.map((day) => isoDate(day.date)),
  );
}

/** A recipe as the count of packs reads it: its servings and its lines. */
type CountedRecipe = NonNullable<CountedMeal['recipe']>;

/** The days of a plan with the meals the count of packs reads, each without its recipe's lines. */
type RowDays = { date: Date; meals: MealRow[] }[];

/**
 * A plan's kitchen as its packs are counted (`packsOfPlan`): the plan's days with their meals, the other plan of a
 * joint plan on its own days, the lines of the recipes their meals hold, what the plans of the kitchen freeze and
 * froze, and what was bought by weight on their lists. Read once, and counted as it is, or with some meals holding
 * another dish (`packsOfKitchen`).
 */
export interface PackKitchen {
  locale: Locale;
  /** The plan's days, as `YYYY-MM-DD`. */
  dates: string[];
  own: { days: RowDays; mealPrepFriendly: boolean };
  partner: { days: RowDays; mealPrepFriendly: boolean; dates: string[] } | null;
  recipes: Map<string, CountedRecipe>;
  toppingFoods: ToppingFoods;
  freezes: ReturnType<typeof kitchenFreezes>;
  freezer: ReturnType<typeof oneFreezer>;
  loose: LooseBuy[];
  /** The plan's profile, whose answers quiet its days' notes. */
  profileId: string;
  /** What the kitchen's profiles answered for its days (`ThawAnswer`). */
  answers: ThawAnswerRow[];
}

/** What a meal of a kitchen holds in the place of what it holds now: what a swap and the sizing after it change of it. */
export type HeldInstead = Partial<
  Pick<
    MealRow,
    | 'recipeId'
    | 'source'
    | 'servings'
    | 'quantityScale'
    | 'rests'
    | 'plate'
    | 'toppingKey'
    | 'toppingAmount'
  >
>;

/** Reads the lines of the recipes `ids` that `recipes` does not hold yet into it, the foods named in `locale`. */
export async function readCountedRecipes(
  db: Db,
  ids: readonly string[],
  locale: Locale,
  recipes: Map<string, CountedRecipe>,
): Promise<void> {
  const missing = [...new Set(ids)].filter((id) => !recipes.has(id));
  if (missing.length === 0) return;
  for (const recipe of await db.recipe.findMany({
    where: { id: { in: missing } },
    select: { id: true, servings: true, ingredients: packedLinesIn(locale) },
  }))
    recipes.set(recipe.id, recipe);
}

/** The kitchen of the plan `planId` of `userId` (`PackKitchen`); null for a plan the user does not have. */
export async function kitchenOfPlan(
  db: Db,
  userId: string,
  planId: string,
  locale: Locale,
): Promise<PackKitchen | null> {
  const plan = await db.mealPlan.findFirst({
    where: { id: planId, profile: { userId } },
    select: {
      id: true,
      profileId: true,
      options: true,
      report: true,
      jointPlanId: true,
      days: { orderBy: { date: 'asc' }, select: { date: true, meals: { select: MEAL_ROW } } },
    },
  });
  if (!plan) return null;
  const options = PlanOptions.parse(plan.options);
  const other = plan.jointPlanId
    ? await db.mealPlan.findFirst({
        where: { jointPlanId: plan.jointPlanId, id: { not: plan.id }, profile: { userId } },
        select: {
          id: true,
          profileId: true,
          report: true,
          options: true,
          days: { orderBy: { date: 'asc' }, select: { date: true, meals: { select: MEAL_ROW } } },
        },
      })
    : null;
  const theirOptions = other ? PlanOptions.parse(other.options) : null;
  const meals = [...plan.days, ...(other?.days ?? [])].flatMap((day) => day.meals);
  const recipes = new Map<string, CountedRecipe>();
  const dates = plan.days.map((day) => isoDate(day.date));
  const [, toppingFoods, loose, answers] = await Promise.all([
    readCountedRecipes(
      db,
      meals.flatMap((meal) =>
        meal.source !== 'USER_CUSTOM' && meal.recipeId ? [meal.recipeId] : [],
      ),
      locale,
      recipes,
    ),
    meals.some((meal) => meal.toppingKey !== null)
      ? toppingFoodsOf(db)
      : (new Map() as ToppingFoods),
    looseOfPlans(db, [plan.id, ...(other ? [other.id] : [])]),
    dates.length > 0
      ? readThawAnswers(
          db,
          [plan.profileId, ...(other ? [other.profileId] : [])],
          dates[0]!,
          dates.at(-1)!,
        )
      : Promise.resolve([]),
  ]);
  const pins = pinsOf(answers);
  return {
    locale,
    dates,
    own: { days: plan.days, mealPrepFriendly: options.mealPrepFriendly },
    partner:
      other && theirOptions
        ? {
            days: other.days,
            mealPrepFriendly: theirOptions.mealPrepFriendly,
            dates: other.days.map((day) => isoDate(day.date)),
          }
        : null,
    recipes,
    toppingFoods,
    // One kitchen freezes where either plan of it does.
    freezes: kitchenFreezes(options, ...(theirOptions ? [theirOptions] : [])),
    freezer: oneFreezer(
      ownedFreezer(freezerOf(plan.report), plan.profileId, pins),
      other ? ownedFreezer(freezerOf(other.report), other.profileId, pins) : null,
    ),
    loose,
    profileId: plan.profileId,
    answers,
  };
}

/**
 * The packages of a plan's freezer with whose freezer holds them, and the day each taken out already was taken out for
 * (`pinsOf`): what the plan's packs eat on that day and the next alone.
 */
export function ownedFreezer(
  freezer: Freezer | null,
  profileId: string,
  pins: ReadonlyMap<string, string>,
): Freezer | null {
  if (!freezer) return null;
  return {
    from: freezer.from,
    stock: new Map(
      [...freezer.stock].map(([ingredientId, list]) => [
        ingredientId,
        list.map((one) => {
          const pinned = pins.get(pinKey(profileId, ingredientId, one.parcel));
          return { ...one, profileId, ...(pinned ? { pinned } : {}) };
        }),
      ]),
    ),
  };
}

/** The days of a kitchen's plan with each meal's recipe, its meals as they are or as `instead` says of them. */
function withRecipes(
  kitchen: PackKitchen,
  days: RowDays,
  instead: ReadonlyMap<string, HeldInstead>,
): { date: Date; meals: CountedMeal[] }[] {
  return days.map((day) => ({
    date: day.date,
    meals: day.meals.map((meal) => {
      const row = { ...meal, ...instead.get(meal.id) };
      return {
        ...row,
        recipe:
          (row.source !== 'USER_CUSTOM' && row.recipeId && kitchen.recipes.get(row.recipeId)) ||
          null,
      };
    }),
  }));
}

/** What the meals of a kitchen take of the packs (`packedMealsOf`), the other plan's on the plan's days. */
function packedOfKitchen(
  kitchen: PackKitchen,
  instead: ReadonlyMap<string, HeldInstead>,
): PackedMeal[] {
  const own = packedMealsOf(
    withRecipes(kitchen, kitchen.own.days, instead),
    kitchen.own.mealPrepFriendly,
    kitchen.toppingFoods,
  );
  const theirs = kitchen.partner
    ? onDaysOf(
        packedMealsOf(
          withRecipes(kitchen, kitchen.partner.days, instead),
          kitchen.partner.mealPrepFriendly,
          kitchen.toppingFoods,
        ),
        kitchen.partner.dates,
        kitchen.dates,
      )
    : [];
  return [...own, ...theirs];
}

/**
 * What the menu of a plan's kitchen takes each day of the foods whose opened packs do not keep, and the pack of each
 * (`menuNeeds`), the other plan of a joint plan counted with it. Null for a plan the user does not have.
 */
export async function needsOfPlan(
  db: Db,
  userId: string,
  planId: string,
): Promise<ReturnType<typeof menuNeeds> | null> {
  const kitchen = await kitchenOfPlan(db, userId, planId, 'en');
  return kitchen && menuNeeds(packedOfKitchen(kitchen, new Map()), kitchen.dates.length);
}

/** What packed meals come to in packs, in the kitchen's plan (`planPacks`). */
function packsOfPacked(kitchen: PackKitchen, packed: readonly PackedMeal[]): PlanPacks {
  return planPacks(
    packed,
    kitchen.dates,
    kitchen.locale,
    kitchen.freezes,
    kitchen.freezer,
    [],
    kitchen.loose,
  );
}

/**
 * What a kitchen comes to in packs (`planPacks`), its meals as they are, or those of `instead` holding what it says of
 * them: the plan's meals and the other plan's of a joint plan, on the plan's days.
 */
export function packsOfKitchen(
  kitchen: PackKitchen,
  instead: ReadonlyMap<string, HeldInstead> = new Map(),
): PlanPacks {
  return packsOfPacked(kitchen, packedOfKitchen(kitchen, instead));
}

/** What a change of some meals of a kitchen does to its packs, worked out without counting the whole kitchen again. */
export interface KitchenCount {
  /** The packs of the kitchen as it is. */
  before: PlanPacks;
  /** What the meals of `instead` holding what it says of them would do to the packs (`packEffect`). */
  effect(instead: ReadonlyMap<string, HeldInstead>): PackEffect;
}

/**
 * The count of a kitchen's packs as some of its meals change (`KitchenCount`): what the change does is what counting
 * the whole kitchen again with it gives (`packsOfKitchen`), counted again only for the foods the meals it changes take,
 * before or after it: each food's packs are counted of that food alone (`planPacks`). A kitchen of a plan made for
 * cooking ahead, whose pots join the meals of a dish, is counted whole each time.
 */
export function countOfKitchen(kitchen: PackKitchen): KitchenCount {
  const before = packsOfKitchen(kitchen);
  const whole = (instead: ReadonlyMap<string, HeldInstead>): PackEffect =>
    packEffect(before, packsOfKitchen(kitchen, instead));
  if (kitchen.own.mealPrepFriendly || kitchen.partner?.mealPrepFriendly)
    return { before, effect: whole };

  // Each meal on its own: on a plan not made for cooking ahead what a meal takes of the packs, on the day it is cooked,
  // is its own (`cookedDaysOf`). The meal, the plan it is of and the place of its day among that plan's days.
  const places = [
    ...kitchen.own.days.map((day, at) => ({ day, at, partner: false })),
    ...(kitchen.partner?.days ?? []).map((day, at) => ({ day, at, partner: true })),
  ].flatMap(({ day, at, partner }) => day.meals.map((meal) => ({ meal, day, at, partner })));
  const alone = (
    place: (typeof places)[number],
    instead: ReadonlyMap<string, HeldInstead>,
  ): PackedMeal[] => {
    const plan = place.partner ? kitchen.partner! : kitchen.own;
    // A meal cooked on its own day is packed on that day alone; a leftover, cooked with the meal it was left of, among
    // the plan's days.
    const packed = place.meal.leftoverFromDate
      ? packedMealsOf(
          withRecipes(
            kitchen,
            plan.days.map((day) => ({
              date: day.date,
              meals: day.meals.filter((meal) => meal.id === place.meal.id),
            })),
            instead,
          ),
          false,
          kitchen.toppingFoods,
        )
      : packedMealsOf(
          withRecipes(kitchen, [{ date: place.day.date, meals: [place.meal] }], instead),
          false,
          kitchen.toppingFoods,
        ).map((one) => ({ ...one, day: place.at }));
    return place.partner ? onDaysOf(packed, kitchen.partner!.dates, kitchen.dates) : packed;
  };
  const none = new Map<string, HeldInstead>();
  const packedOf = new Map(places.map((place) => [place.meal.id, alone(place, none)]));
  const placeOf = new Map(places.map((place) => [place.meal.id, place]));
  // Only a food whose opened pack does not keep is counted in packs (`menuNeeds`): only such foods are counted again.
  const foodsOf = (packed: readonly PackedMeal[]): string[] =>
    packed.flatMap((one) =>
      one.lines.flatMap(({ ingredientId, ingredient }) =>
        ingredient.perishable && ingredient.packSize && ingredient.packSize > 0
          ? [ingredientId]
          : [],
      ),
    );
  /** The meals whose packed lines take each food. */
  const takers = new Map<string, Set<string>>();
  for (const [mealId, packed] of packedOf)
    for (const food of foodsOf(packed)) {
      const of = takers.get(food) ?? new Set<string>();
      of.add(mealId);
      takers.set(food, of);
    }

  return {
    before,
    effect(instead) {
      const changed = new Map<string, PackedMeal[]>();
      for (const mealId of instead.keys()) {
        const place = placeOf.get(mealId);
        if (place) changed.set(mealId, alone(place, instead));
      }
      // The foods the change touches: those the meals it changes take before it or after it.
      const foods = new Set<string>();
      for (const [mealId, packed] of changed)
        for (const food of [...foodsOf(packedOf.get(mealId)!), ...foodsOf(packed)]) foods.add(food);
      const meals = new Set<string>(changed.keys());
      for (const food of foods) for (const mealId of takers.get(food) ?? []) meals.add(mealId);
      const touched = [...meals].flatMap((mealId) =>
        (changed.get(mealId) ?? packedOf.get(mealId)!).flatMap((one) => {
          const lines = one.lines.filter((line) => foods.has(line.ingredientId));
          return lines.length > 0 ? [{ ...one, lines }] : [];
        }),
      );
      const after = packsOfPacked(kitchen, touched);
      return packEffect(before, {
        ...after,
        open: [...before.open.filter((pack) => !foods.has(pack.ingredientId)), ...after.open],
      });
    },
  };
}

/**
 * What a plan's menu comes to in packs, as reading the plan says it (`planPacks`): the other plan of its kitchen
 * counted with it, freezing where either plan does, what the freezer held when each was made taken first, and then what
 * was bought by weight on the lists of either. Null for a plan the user does not have.
 */
export async function packsOfPlan(
  db: Db,
  userId: string,
  planId: string,
  locale: Locale,
): Promise<PlanPacks | null> {
  const kitchen = await kitchenOfPlan(db, userId, planId, locale);
  if (!kitchen) return null;
  const packed = packedOfKitchen(kitchen, new Map());
  const packs = packsOfPacked(kitchen, packed);
  return { ...packs, thaw: thawOfKitchen(kitchen, packed, packs, planId) };
}

/**
 * What each day of a plan takes out of the freezer, food by food (`thawDays`): its meals named by their time of day
 * (none for a meal of the other plan of the kitchen), each package said taken out where an answer of the kitchen's
 * profiles took it out, and a day quiet where the plan's profile said "Nic nie wyjmuję" of it.
 */
export function thawOf(args: {
  /** The kitchen's meals on the plan's days, as its packs were counted from them. */
  packed: readonly PackedMeal[];
  dates: readonly string[];
  packs: PlanPacks;
  planId: string;
  profileId: string;
  /** What the kitchen's profiles answered for the plan's days. */
  answers: readonly ThawAnswerRow[];
  /** The plan's own meals by id, with their time of day. */
  mealTypes: ReadonlyMap<string, string>;
}): PlanPacks['thaw'] {
  const mealType = (mealId: string | null): MealType | null => {
    const type = mealId ? args.mealTypes.get(mealId) : undefined;
    return type ? MealType.parse(type) : null;
  };
  const pins = pinsOf(args.answers);
  return thawDays(args.packed, args.dates, args.packs).map(({ date, foods }) => ({
    date,
    quiet: args.answers.some(
      (answer) => answer.profileId === args.profileId && answer.date === date && answer.none,
    ),
    foods: foods.map((food) => ({
      planId: args.planId,
      ingredientId: food.ingredientId,
      name: food.name,
      unit: food.unit,
      amount: Math.round(food.amount),
      parcels: food.parcels.map((one) => ({
        parcel: one.parcel,
        profileId: one.profileId,
        amount: one.amount,
        mealType: mealType(one.mealId),
        date: one.date,
        out:
          one.parcel === null
            ? restTakenOut(args.answers, date, food.ingredientId)
            : one.profileId !== null &&
              pins.has(pinKey(one.profileId, food.ingredientId, one.parcel)),
      })),
      mealTypes: [
        ...new Set(food.mealIds.map(mealType).filter((type): type is MealType => type !== null)),
      ],
      later: food.later && {
        amount: food.later.amount,
        date: food.later.date,
        mealType: mealType(food.later.mealId),
      },
      left: food.left,
    })),
  }));
}

/** What each day of a kitchen's plan takes out of the freezer (`thawOf`). */
function thawOfKitchen(
  kitchen: PackKitchen,
  packed: readonly PackedMeal[],
  packs: PlanPacks,
  planId: string,
): PlanPacks['thaw'] {
  return thawOf({
    packed,
    dates: kitchen.dates,
    packs,
    planId,
    profileId: kitchen.profileId,
    answers: kitchen.answers,
    mealTypes: new Map(
      kitchen.own.days.flatMap((day) => day.meals.map((meal) => [meal.id, meal.mealType] as const)),
    ),
  });
}
