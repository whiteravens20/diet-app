// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { Prisma } from '@prisma/client';
import { PlanOptions, type Locale, type PlanPacks, type Unit } from '@diet-app/shared';
import { heldForPlan } from '../engine/index.js';
import { kitchenFreezes } from '../engine/waste-levels.js';
import { freezerOf, oneFreezer } from './generation-report.js';
import { isoDate } from './plan-days.js';
import {
  onDaysOf,
  packedMealsOf,
  packedLinesIn,
  planPacks,
  type CountedMeal,
  type LooseBuy,
  type PackedMeal,
} from './plan-menu.js';
import { toppingFoodsOf, type ToppingFoods } from './toppings-store.js';

type Db = Pick<Prisma.TransactionClient, 'recipe' | 'ingredient' | 'mealPlan' | 'shoppingListItem'>;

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
          report: true,
          options: true,
          days: { orderBy: { date: 'asc' }, select: { date: true, meals: { select: MEAL_ROW } } },
        },
      })
    : null;
  const theirOptions = other ? PlanOptions.parse(other.options) : null;
  const meals = [...plan.days, ...(other?.days ?? [])].flatMap((day) => day.meals);
  const recipes = new Map<string, CountedRecipe>();
  const [, toppingFoods, loose] = await Promise.all([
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
  ]);
  return {
    locale,
    dates: plan.days.map((day) => isoDate(day.date)),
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
    freezer: oneFreezer(freezerOf(plan.report), other ? freezerOf(other.report) : null),
    loose,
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
  return kitchen && packsOfKitchen(kitchen);
}
