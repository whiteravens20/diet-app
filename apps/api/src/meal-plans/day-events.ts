// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The changes of plans' days, as their history tells them ("Historia dnia"). A write of plans (`writePlans`, and the
 * follow of a purchase by weight, `followKitchen`) marks what the days of the kitchens it is of hold before it
 * (`markBefore`), which days its own write changed (`ownDays`), and, once the rests of packs and the freezer followed,
 * keeps an event for each day it changed (`keepEvents`): what made it, whether the user changed that day or a change of
 * other days moved it, the meals it moved as they were and became, and what it did to the lists and the freezer.
 */
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import {
  KeptChoice,
  MAX_DAY_EVENTS,
  MealType,
  PlanChangeEffects,
  PlanOptions,
  DayEventCause,
  type ChangeUndo,
} from '@diet-app/shared';
import { levelOf } from '../engine/waste-levels.js';
import {
  isStale,
  loadIngredients,
  planLines,
  type StoredList,
} from '../shopping-lists/shopping-lists.service.js';
import { freezerOf } from './generation-report.js';
import { isoDate, mealNutrition } from './plan-days.js';
import { packsOfPlan } from './plan-packs-store.js';
import type { NotedLink, PartedLink } from './plan-write.js';
import { toppingFiguresOf, toppingFoodsOf } from './toppings-store.js';
import { pieced, pieceUsesOf } from './whole-pieces-store.js';

type Tx = Prisma.TransactionClient;

/** A day and one of its meals, or none for a day without meals, with its plan's revision: a row of a read of marks. */
interface MarkRow {
  dayId: string;
  planId: string;
  revision: number;
  date: Date;
  calorieTarget: number;
  overrides: unknown;
  keptChoice: string | null;
  id: string | null;
  mealType: string | null;
  recipeId: string | null;
  source: string | null;
  customName: string | null;
  customMacros: unknown;
  servings: number | null;
  quantityScale: number | null;
  eatenAt: Date | null;
  leftoverFromDate: Date | null;
  toppingKey: string | null;
  toppingAmount: number | null;
  rests: unknown;
  plate: unknown;
  caloriesPerServing: number | null;
  proteinPerServing: number | null;
  fatPerServing: number | null;
  carbsPerServing: number | null;
  /** The meal's whole row, which the undo of a whole change keeps of the meals it moved. */
  row: Record<string, unknown> | null;
  aim: unknown;
  /** The plan's whole row, which the undo of a whole change keeps where the change moved it: with one row of each plan. */
  planRow: Record<string, unknown> | null;
}

/** A meal as a mark holds it. */
interface MealMark {
  dayId: string;
  mealType: string;
  recipeId: string | null;
  customName: string | null;
  servings: number;
  scale: number;
  eaten: boolean;
  leftover: boolean;
  /** What else makes the meal what it is (its own macros, plate, topping, the rests it finishes): compared, not told. */
  print: string;
  /** What it comes to, its topping with it; null in a mark taken without figures. */
  calories: number | null;
  /** Its whole row, as `to_jsonb` reads it. */
  row: Record<string, unknown>;
}

/** A day as a mark holds it. */
interface DayMark {
  planId: string;
  date: string;
  target: number;
  overrides: string;
  kept: KeptChoice | null;
  /** What a day gone aims at, kept as the plan was (`keepDayAims`), as JSON's text. */
  aim: string;
}

interface Marks {
  days: Map<string, DayMark>;
  meals: Map<string, MealMark>;
  /** The revision of each plan as the mark was taken. */
  revisions: Map<string, number>;
  /** The whole row of each plan as the mark was taken. */
  plans: Map<string, Record<string, unknown>>;
}

/** What a plan says to take out of the freezer, and to put in it, by the day it says it: what is said, as one string. */
interface FreezerNotes {
  thaw: Map<string, string>;
  freeze: Map<string, string>;
}

/** What the plans of the kitchens of a write hold as it begins (`markBefore`). */
export interface Marked {
  plans: string[];
  kitchen: KitchenPlan[];
  marks: Marks;
  /** The lists of the plans from today on that matched them as the write began: one that no longer does is news. */
  lists: StoredList[];
  freezer: Map<string, FreezerNotes>;
}

/** A plan of a kitchen as the marks read it. */
interface KitchenPlan {
  id: string;
  profileId: string;
  options: unknown;
  report: unknown;
  jointPlanId: string | null;
  userId: string;
  /** A shopping list of the plan reaches today or later. */
  listed: boolean;
}

/** The plans of the kitchens of `planIds`: each of them, and the other plan of a joint plan, in one order. */
async function kitchenPlans(
  tx: Tx,
  planIds: readonly string[],
  today: string,
): Promise<KitchenPlan[]> {
  // The plans by their ids, worked out first: a condition of the plan or of its joint plan would have every plan of the
  // instance read.
  return tx.$queryRaw<KitchenPlan[]>`
    SELECT plan."id", plan."profileId", plan."options", plan."report", plan."jointPlanId", profile."userId",
      EXISTS (
        SELECT 1 FROM "ShoppingList" AS list
        WHERE list."planId" = plan."id" AND list."toDate" >= ${today}::date
      ) AS "listed"
    FROM "MealPlan" AS plan JOIN "Profile" AS profile ON profile."id" = plan."profileId"
    WHERE plan."id" = ANY(ARRAY(
      SELECT "id" FROM "MealPlan" WHERE "id" = ANY(${[...planIds]}::text[])
      UNION
      SELECT other."id" FROM "MealPlan" AS one JOIN "MealPlan" AS other ON other."jointPlanId" = one."jointPlanId"
      WHERE one."id" = ANY(${[...planIds]}::text[])
    ))
    ORDER BY plan."id"`;
}

const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a));

/** What the days of `planIds` and their meals hold, in one read; with what each meal comes to where `figures`. */
async function marksOf(tx: Tx, planIds: readonly string[], figures: boolean): Promise<Marks> {
  // A plan's own row comes once, with the first of its rows: it is long, and there is a row for every meal.
  const rows = await tx.$queryRaw<MarkRow[]>`
    SELECT day."id" AS "dayId", day."planId", plan."revision", day."date", day."calorieTarget", day."overrides",
      day."keptChoice", day."aim",
      CASE WHEN row_number() OVER (PARTITION BY plan."id") = 1 THEN to_jsonb(plan) END AS "planRow",
      meal."id", meal."mealType", meal."recipeId", meal."source"::text AS "source",
      meal."customName", meal."customMacros", meal."servings", meal."quantityScale", meal."eatenAt",
      meal."leftoverFromDate", meal."toppingKey", meal."toppingAmount", meal."rests", meal."plate",
      recipe."caloriesPerServing", recipe."proteinPerServing", recipe."fatPerServing", recipe."carbsPerServing",
      to_jsonb(meal) AS "row"
    FROM "MealPlanDay" AS day
    JOIN "MealPlan" AS plan ON plan."id" = day."planId"
    LEFT JOIN "PlannedMeal" AS meal ON meal."dayId" = day."id"
    LEFT JOIN "Recipe" AS recipe ON recipe."id" = meal."recipeId"
    WHERE day."planId" = ANY(${[...planIds]}::text[])`;
  const meals = rows.flatMap((row) =>
    row.id === null
      ? []
      : [
          {
            ...row,
            id: row.id,
            mealType: row.mealType!,
            source: row.source!,
            servings: row.servings!,
            quantityScale: row.quantityScale!,
            recipe:
              row.caloriesPerServing === null
                ? null
                : {
                    caloriesPerServing: row.caloriesPerServing,
                    proteinPerServing: row.proteinPerServing!,
                    fatPerServing: row.fatPerServing!,
                    carbsPerServing: row.carbsPerServing!,
                  },
          },
        ],
  );
  const uses = figures
    ? await pieceUsesOf(
        tx,
        meals.map((meal) => meal.id),
      )
    : new Map();
  const foods =
    figures && meals.some((meal) => meal.toppingKey !== null) ? await toppingFoodsOf(tx) : null;
  const marks: Marks = {
    days: new Map(),
    meals: new Map(),
    revisions: new Map(),
    plans: new Map(),
  };
  for (const row of rows) {
    marks.revisions.set(row.planId, row.revision);
    if (row.planRow) marks.plans.set(row.planId, row.planRow);
    if (marks.days.has(row.dayId)) continue;
    const kept = KeptChoice.safeParse(row.keptChoice);
    marks.days.set(row.dayId, {
      planId: row.planId,
      date: isoDate(row.date),
      target: row.calorieTarget,
      overrides: JSON.stringify(row.overrides ?? null),
      kept: kept.success ? kept.data : null,
      aim: JSON.stringify(row.aim ?? null),
    });
  }
  for (const meal of meals) {
    const topping = foods ? (toppingFiguresOf(meal, foods)?.nutrition.calories ?? 0) : 0;
    marks.meals.set(meal.id, {
      dayId: meal.dayId,
      mealType: meal.mealType,
      recipeId: meal.recipeId,
      customName: meal.customName,
      servings: meal.servings,
      scale: meal.quantityScale,
      eaten: meal.eatenAt !== null,
      leftover: meal.leftoverFromDate !== null,
      print: JSON.stringify([
        meal.source,
        meal.customMacros ?? null,
        meal.plate ?? null,
        meal.toppingKey,
        meal.toppingAmount,
        meal.rests ?? null,
      ]),
      calories: figures ? mealNutrition(pieced(meal, uses)).calories + topping : null,
      row: meal.row ?? {},
    });
  }
  return marks;
}

/** Whether a meal is as it was: its figures as well where both marks hold them. */
function sameMeal(was: MealMark, now: MealMark): boolean {
  return (
    was.dayId === now.dayId &&
    was.mealType === now.mealType &&
    was.recipeId === now.recipeId &&
    was.customName === now.customName &&
    near(was.servings, now.servings) &&
    near(was.scale, now.scale) &&
    was.eaten === now.eaten &&
    was.leftover === now.leftover &&
    was.print === now.print &&
    (was.calories === null || now.calories === null || was.calories === now.calories)
  );
}

function sameDay(was: DayMark, now: DayMark): boolean {
  return was.target === now.target && was.overrides === now.overrides && was.kept === now.kept;
}

/** The days whose meals or settings differ between two marks. */
function changedDays(was: Marks, now: Marks): Set<string> {
  const changed = new Set<string>();
  for (const [dayId, day] of now.days) {
    const before = was.days.get(dayId);
    if (!before || !sameDay(before, day)) changed.add(dayId);
  }
  for (const [mealId, meal] of now.meals) {
    const before = was.meals.get(mealId);
    if (!before) changed.add(meal.dayId);
    else if (!sameMeal(before, meal)) {
      changed.add(meal.dayId);
      changed.add(before.dayId);
    }
  }
  for (const [mealId, meal] of was.meals) if (!now.meals.has(mealId)) changed.add(meal.dayId);
  return changed;
}

/** The lists of `plans` from today on that match their plans now. */
async function matchingLists(
  tx: Tx,
  plans: readonly string[],
  today: string,
): Promise<StoredList[]> {
  const lists: StoredList[] = await tx.shoppingList.findMany({
    where: { planId: { in: [...plans] }, toDate: { gte: new Date(today) } },
    include: { items: true },
  });
  const stale = await staleNow(tx, lists);
  return lists.filter((list) => !stale.has(list.id));
}

/** Which of `lists` no longer match their plans as they are now (`isStale`), by id: one read of each plan's lines. */
async function staleNow(tx: Tx, lists: readonly StoredList[]): Promise<Set<string>> {
  const stale = new Set<string>();
  if (lists.length === 0) return stale;
  const ingredients = await loadIngredients(tx, [
    ...new Set(lists.flatMap((list) => list.items.map((item) => item.ingredientId))),
  ]);
  for (const planId of new Set(lists.map((list) => list.planId))) {
    const own = lists.filter((list) => list.planId === planId);
    const lines = await planLines(
      tx,
      planId,
      new Date(Math.min(...own.map((list) => list.fromDate.getTime()))),
      new Date(Math.max(...own.map((list) => list.toDate.getTime()))),
    );
    // As the list's page tells it (`ShoppingListsService`): against the ingredients of the lists read with it.
    for (const list of own) if (isStale(list, lines, ingredients)) stale.add(list.id);
  }
  return stale;
}

/**
 * What a plan says to take out of the freezer and to put in it, by the day it says it (as the plan's days show it:
 * a portion comes out the day before the meal that takes it, or on the day where that is gone or no day of the plan);
 * null for a plan that neither freezes, nor was made with something in the freezer, nor shares its kitchen.
 */
async function freezerNotesOf(
  tx: Tx,
  plan: KitchenPlan,
  dates: readonly string[],
  today: string,
  /** What the plan takes out of the freezer was chosen again since `plan` was read. */
  chosenAgain: boolean,
): Promise<FreezerNotes | null> {
  const options = PlanOptions.safeParse(plan.options);
  if (
    !chosenAgain &&
    !(options.success && levelOf(options.data)?.freezes) &&
    !freezerOf(plan.report) &&
    !plan.jointPlanId
  )
    return null;
  const packs = await packsOfPlan(tx, plan.userId, plan.id, 'en');
  if (!packs) return null;
  const said = (into: Map<string, string[]>, date: string, what: string): void => {
    into.set(date, [...(into.get(date) ?? []), what]);
  };
  const thaw = new Map<string, string[]>();
  const freeze = new Map<string, string[]>();
  for (const held of [
    ...packs.fromFreezer.map((one) => ({ ...one, thawed: [one] })),
    ...packs.frozen,
  ])
    for (const taken of held.thawed) {
      const at = dates.indexOf(taken.date);
      if (at < 0) continue;
      const before = at > 0 ? dates[at - 1]! : null;
      said(
        thaw,
        before !== null && before >= today ? before : taken.date,
        `${held.ingredientId} ${taken.amount} ${taken.date} ${taken.mealId ?? ''}`,
      );
    }
  for (const rest of packs.frozen)
    said(
      freeze,
      rest.date,
      `${rest.ingredientId} ${rest.amount} ${rest.left} ${rest.thawed.map((one) => `${one.date}:${one.amount}`).join(',')}`,
    );
  const joined = (by: Map<string, string[]>) =>
    new Map([...by].map(([date, lines]) => [date, lines.sort().join(';')]));
  return { thaw: joined(thaw), freeze: joined(freeze) };
}

/** The dates of a plan's days, in order, by plan. */
function datesByPlan(marks: Marks): Map<string, string[]> {
  const by = new Map<string, string[]>();
  for (const day of marks.days.values())
    by.set(day.planId, [...(by.get(day.planId) ?? []), day.date]);
  for (const dates of by.values()) dates.sort();
  return by;
}

async function freezerOfPlans(
  tx: Tx,
  plans: readonly KitchenPlan[],
  marks: Marks,
  today: string,
  chosenAgain: ReadonlySet<string> = new Set(),
): Promise<Map<string, FreezerNotes>> {
  const dates = datesByPlan(marks);
  const notes = new Map<string, FreezerNotes>();
  for (const plan of plans) {
    const said = await freezerNotesOf(
      tx,
      plan,
      dates.get(plan.id) ?? [],
      today,
      chosenAgain.has(plan.id),
    );
    if (said) notes.set(plan.id, said);
  }
  return notes;
}

/** What the plans of the kitchens of `planIds` hold as a write of them begins: what its events are told against. */
export async function markBefore(
  tx: Tx,
  planIds: readonly string[],
  today: string,
): Promise<Marked> {
  const plans = await kitchenPlans(tx, planIds, today);
  const ids = plans.map((plan) => plan.id);
  const marks = await marksOf(tx, ids, true);
  const listed = plans.filter((plan) => plan.listed).map((plan) => plan.id);
  return {
    plans: ids,
    kitchen: plans,
    marks,
    lists: listed.length > 0 ? await matchingLists(tx, listed, today) : [],
    freezer: await freezerOfPlans(tx, plans, marks, today),
  };
}

/** The days the write itself changed, before the rests of packs and the freezer followed it: the user's own change. */
export async function ownDays(tx: Tx, marked: Marked): Promise<Set<string>> {
  return changedDays(marked.marks, await marksOf(tx, marked.plans, false));
}

/** The dates that hold another note in `now` than in `was`, from today on. */
function changedNotes(
  was: ReadonlyMap<string, string>,
  now: ReadonlyMap<string, string>,
  today: string,
): string[] {
  return [...new Set([...was.keys(), ...now.keys()])].filter(
    (date) => date >= today && was.get(date) !== now.get(date),
  );
}

/** A meal as an event keeps it: its recipe or its own name (told in the reader's language), servings and figures. */
interface StoredMealState {
  recipeId: string | null;
  customName: string | null;
  servings: number;
  scale: number;
  calories: number;
  eaten: boolean;
  leftover: boolean;
}

/** What stands on a meal's plate beside its portion: its topping, and how its plate parts the dish. */
interface StoredSide {
  toppingKey: string | null;
  toppingAmount: number | null;
  plate: unknown;
}

/** A meal an event moved, as it keeps it (`PlanDayEvent.changes`). */
export interface StoredEventMeal {
  mealId: string;
  mealType: string;
  before: StoredMealState | null;
  after: StoredMealState | null;
  /** What stood on its plate before, where the change moved that: not told, and put back with the portions. */
  side?: StoredSide;
}

/** The changes of a day that its history takes back whole (`PlanDayEvent.undo`), not by their portions alone. */
export const WHOLE_UNDO: ReadonlySet<DayEventCause> = new Set([
  'meal-removed',
  'own-meal',
  'favorite-set',
  'day-variant',
  'reroll',
  'day-settings',
  'meal-count',
  'week-evened',
  'retarget',
]);

/**
 * What `PlanDayEvent.undo` keeps of a change of a day that is taken back whole: the rows of the meals it moved, as they
 * were (null for one it put in) and as it left them (null for one it took off), and the day's target and overrides
 * where it moved them.
 */
export interface StoredUndo {
  meals: {
    id: string;
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
  }[];
  day: { before: StoredDay; after: StoredDay } | null;
  /** The plan's columns of `PLAN_UNDONE_COLUMNS`, where the change moved one of them. */
  plan: { before: Record<string, unknown>; after: Record<string, unknown> } | null;
  /** Whether the change moved days of another plan as well (a joint plan's): such a change is not taken back whole. */
  across: boolean;
  /**
   * The dishes both people of a joint plan ate that the change made this day's eater's own, as they were shared: taking
   * it back shares again those both meals hold then. Left out by a change kept before they were, and where there are none.
   */
  links?: NotedLink[];
}

/** A day's columns the undo of a whole change writes back. */
interface StoredDay {
  target: number;
  overrides: unknown;
  aim: unknown;
  /** The user's choice of its portions (`MealPlanDay.keptChoice`). */
  kept: KeptChoice | null;
}

/** A plan's columns the undo of a whole change writes back: what it was made with and what it says of itself. */
export const PLAN_UNDONE_COLUMNS = [
  'dietType',
  'calorieTarget',
  'macroSplit',
  'weekKinds',
  'reuseScore',
  'options',
  'report',
  'seed',
] as const;

/** The plan's columns of `PLAN_UNDONE_COLUMNS` as a row holds them. */
const planColumns = (row: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(PLAN_UNDONE_COLUMNS.map((column) => [column, row[column] ?? null]));

/**
 * A meal's columns the undo of a whole change writes back, and finds as the change left them before it does: what
 * makes the meal the dish and the portion it is. Never what was eaten of it or what the pantry gave for it.
 */
export const UNDONE_COLUMNS = [
  'recipeId',
  'mealType',
  'servings',
  'swapHistory',
  'source',
  'customName',
  'customMacros',
  'estimated',
  'quantityScale',
  'wholePieces',
  'keptPieces',
  'modelPicked',
  'modelReason',
  'toppingKey',
  'toppingAmount',
  'plate',
  'rests',
  'cookedServings',
  'potHeld',
  'sharedMealId',
] as const;

const asJson = (value: unknown): string => JSON.stringify(value ?? null);

/**
 * Whether what a change moved stands as it left it: its meals (`rows` are those there now, by id), its day's target,
 * overrides and aims (`day`, as it is now), and the plan's columns it moved (`plan`, the plan's row as it is now).
 */
export function standsAsLeft(
  undo: StoredUndo,
  rows: ReadonlyMap<string, Record<string, unknown>>,
  day: { calorieTarget: number; overrides: unknown; aim: unknown } | null,
  plan: Record<string, unknown> | null,
): boolean {
  const meals = undo.meals.every(({ id, after }) => {
    const now = rows.get(id);
    if (after === null) return now === undefined;
    return (
      now !== undefined &&
      UNDONE_COLUMNS.every((column) => asJson(now[column]) === asJson(after[column]))
    );
  });
  const dayStands =
    undo.day === null ||
    (day !== null &&
      day.calorieTarget === undo.day.after.target &&
      asJson(day.overrides) === asJson(undo.day.after.overrides) &&
      asJson(day.aim) === asJson(undo.day.after.aim));
  const planStands =
    undo.plan === null ||
    (plan !== null &&
      PLAN_UNDONE_COLUMNS.every(
        (column) => asJson(plan[column]) === asJson(undo.plan!.after[column]),
      ));
  return meals && dayStands && planStands;
}

/**
 * Whether a change can be taken back whole: a meal it took off is made again only where nothing else hangs on it — not
 * eaten, no pantry take, no rest of a meal, no meal shared with another plan.
 */
export function takenBackWhole(undo: StoredUndo): boolean {
  return (
    !undo.across &&
    undo.meals.every(
      ({ before, after }) =>
        before === null ||
        after !== null ||
        (before.eatenAt === null &&
          asJson(before.pantryMoves) === '[]' &&
          before.leftoverFromDate === null &&
          before.givenLeftoverId === null &&
          before.sharedMealId === null),
    )
  );
}

/**
 * The meals of `dayId` a change moved, by their whole rows as they were and as it left them: every meal of the day in
 * either mark whose dish or portion is not what it was, whatever the history pairs into one line.
 */
function undoMeals(dayId: string, was: Marks, now: Marks): StoredUndo['meals'] {
  const ids = new Set<string>();
  for (const marks of [was, now])
    for (const [id, meal] of marks.meals) if (meal.dayId === dayId) ids.add(id);
  return [...ids].flatMap((id) => {
    const before = was.meals.get(id)?.row ?? null;
    const after = now.meals.get(id)?.row ?? null;
    const same =
      before !== null &&
      after !== null &&
      UNDONE_COLUMNS.every((column) => asJson(before[column]) === asJson(after[column]));
    return same ? [] : [{ id, before, after }];
  });
}

/** A day's columns the undo of a whole change writes back, as a mark holds them. */
const storedDay = (day: DayMark): StoredDay => ({
  target: day.target,
  overrides: JSON.parse(day.overrides),
  aim: JSON.parse(day.aim),
  kept: day.kept,
});

/** The plan's columns a change moved (`PLAN_UNDONE_COLUMNS`), as they were and as it left them; null where it moved none. */
function planMoved(was: Marks, now: Marks, planId: string): StoredUndo['plan'] {
  const before = was.plans.get(planId);
  const after = now.plans.get(planId);
  if (!before || !after) return null;
  const [then, is] = [planColumns(before), planColumns(after)];
  return PLAN_UNDONE_COLUMNS.every((column) => asJson(then[column]) === asJson(is[column]))
    ? null
    : { before: then, after: is };
}

/** What an event keeps in `PlanDayEvent.changes`. */
export interface StoredEventChanges {
  meals: StoredEventMeal[];
  target: { before: number; after: number } | null;
  choice: { before: KeptChoice | null; after: KeptChoice | null } | null;
}

function stateOf(meal: MealMark): StoredMealState {
  return {
    recipeId: meal.recipeId,
    customName: meal.customName,
    servings: meal.servings * meal.scale,
    scale: meal.scale,
    calories: meal.calories ?? 0,
    eaten: meal.eaten,
    leftover: meal.leftover,
  };
}

const sideOf = (meal: MealMark): StoredSide => ({
  toppingKey: (meal.row.toppingKey ?? null) as string | null,
  toppingAmount: (meal.row.toppingAmount ?? null) as number | null,
  plate: meal.row.plate ?? null,
});

const typeOrder = (mealType: string): number => {
  const at = (MealType.options as readonly string[]).indexOf(mealType);
  return at < 0 ? MealType.options.length : at;
};

/** The meals of a day a change moved, a meal it took off paired with one it put in at the same time of day. */
function movedMeals(dayId: string, was: Marks, now: Marks): StoredEventMeal[] {
  const of = (marks: Marks) => [...marks.meals].filter(([, meal]) => meal.dayId === dayId);
  const before = new Map(of(was));
  const after = new Map(of(now));
  const moved: StoredEventMeal[] = [];
  const gone: [string, MealMark][] = [];
  for (const [mealId, meal] of before) {
    const then = after.get(mealId);
    if (!then) gone.push([mealId, meal]);
    else if (!sameMeal(meal, then)) {
      const side = sideOf(meal);
      moved.push({
        mealId,
        mealType: then.mealType,
        before: stateOf(meal),
        after: stateOf(then),
        ...(asJson(side) === asJson(sideOf(then)) ? {} : { side }),
      });
    }
  }
  for (const [mealId, meal] of after) {
    if (before.has(mealId)) continue;
    const place = gone.findIndex(([, left]) => left.mealType === meal.mealType);
    const left = place >= 0 ? gone.splice(place, 1)[0]![1] : null;
    moved.push({
      mealId,
      mealType: meal.mealType,
      before: left ? stateOf(left) : null,
      after: stateOf(meal),
    });
  }
  for (const [mealId, meal] of gone)
    moved.push({ mealId, mealType: meal.mealType, before: stateOf(meal), after: null });
  return moved.sort((a, b) => typeOrder(a.mealType) - typeOrder(b.mealType));
}

/** The shared meals a write parted, with the two meals each was of as `was` holds them, by the days of those meals. */
function asLinked(was: Marks, parted: readonly PartedLink[]): Map<string, NotedLink[]> {
  const byDay = new Map<string, NotedLink[]>();
  for (const link of parted) {
    const [one, other, ...more] = [...was.meals].filter(
      ([, meal]) => meal.row.sharedMealId === link.id,
    );
    if (!one || !other || more.length > 0) continue;
    for (const [, { dayId }] of [one, other])
      byDay.set(dayId, [...(byDay.get(dayId) ?? []), { ...link, meals: [one[0], other[0]] }]);
  }
  return byDay;
}

/**
 * Keep an event for each day of the kitchens of `marked` the write changed: `own` the days its own write changed
 * (`ownDays`), the rest moved by it through the rests of packs, with the dates of the days it was of. Each carries
 * what the write did to the lists that matched their plans as it began, and to the freezer's notes from today on, and
 * its plan's revision as the write leaves it. A day keeps its latest `MAX_DAY_EVENTS`.
 */
export async function keepEvents(
  tx: Tx,
  marked: Marked,
  own: ReadonlySet<string>,
  cause: DayEventCause,
  today: string,
  /** The plans whose choice of what to take out of the freezer the write changed (`repickFreezer`). */
  chosenAgain: ReadonlySet<string>,
  /** The shared meals the write parted (`unlinkDiverged`). */
  parted: readonly PartedLink[] = [],
): Promise<void> {
  const now = await marksOf(tx, marked.plans, true);
  const changed = changedDays(marked.marks, now);
  if (changed.size === 0) return;

  const stale = await staleNow(tx, marked.lists);
  const lists: PlanChangeEffects['lists'] = marked.lists
    .filter((list) => stale.has(list.id))
    .map((list) => ({
      id: list.id,
      planId: list.planId,
      profileId: marked.kitchen.find((plan) => plan.id === list.planId)!.profileId,
      fromDate: isoDate(list.fromDate),
      toDate: isoDate(list.toDate),
      householdId: list.householdId,
    }));
  const plans = marked.kitchen;
  const notes = await freezerOfPlans(tx, plans, now, today, chosenAgain);
  const thaw = new Set<string>();
  const freeze = new Set<string>();
  for (const plan of plans) {
    const was = marked.freezer.get(plan.id);
    const is = notes.get(plan.id);
    if (!was && !is) continue;
    const none = new Map<string, string>();
    for (const date of changedNotes(was?.thaw ?? none, is?.thaw ?? none, today)) thaw.add(date);
    for (const date of changedNotes(was?.freeze ?? none, is?.freeze ?? none, today))
      freeze.add(date);
  }
  const effects: PlanChangeEffects = {
    lists: lists.sort((a, b) => a.fromDate.localeCompare(b.fromDate)),
    thaw: [...thaw].sort(),
    freeze: [...freeze].sort(),
  };

  const from = [...own]
    .filter((dayId) => changed.has(dayId))
    .map((dayId) => now.days.get(dayId)!.date)
    .sort();
  const change = randomUUID();
  const days = [...changed].filter((dayId) => now.days.has(dayId));
  const across = new Set(days.map((dayId) => now.days.get(dayId)!.planId)).size > 1;
  const links = asLinked(marked.marks, parted);
  const rows = days.map((dayId) => {
    const was = marked.marks.days.get(dayId);
    const is = now.days.get(dayId)!;
    const changes: StoredEventChanges = {
      meals: movedMeals(dayId, marked.marks, now),
      target: was && was.target !== is.target ? { before: was.target, after: is.target } : null,
      choice: was && was.kept !== is.kept ? { before: was.kept, after: is.kept } : null,
    };
    const mine = own.has(dayId);
    const undo: StoredUndo | null = WHOLE_UNDO.has(cause)
      ? {
          meals: undoMeals(dayId, marked.marks, now),
          day:
            was &&
            (was.target !== is.target ||
              was.overrides !== is.overrides ||
              was.aim !== is.aim ||
              was.kept !== is.kept)
              ? { before: storedDay(was), after: storedDay(is) }
              : null,
          plan: planMoved(marked.marks, now, is.planId),
          across,
          ...(links.has(dayId) ? { links: links.get(dayId) } : {}),
        }
      : null;
    return Prisma.sql`(${randomUUID()}, ${dayId}, ${change}, ${cause}, ${mine},
      ${mine ? null : JSON.stringify({ from })}::jsonb, ${JSON.stringify(changes)}::jsonb,
      ${JSON.stringify(effects)}::jsonb, ${undo === null ? null : JSON.stringify(undo)}::jsonb,
      ${now.revisions.get(is.planId) ?? 0})`;
  });
  // A day keeps its latest changes, by its plan's revisions, the latest first: of those it held, one fewer than it
  // keeps stay, and the change written now is the one more. The removal reads the table as it was before the write.
  // A change is taken back whole only while it is its day's newest: what the older changes that stay kept for it goes,
  // in the same statement, off the rows the removal leaves.
  await tx.$executeRaw`
    WITH "gone" AS (
      DELETE FROM "PlanDayEvent" WHERE "id" IN (
        SELECT "id" FROM (
          SELECT "id", row_number() OVER (
            PARTITION BY "dayId" ORDER BY "revision" DESC, "at" DESC, "id" DESC
          ) AS "place"
          FROM "PlanDayEvent" WHERE "dayId" = ANY(${days}::text[])
        ) AS "ranked" WHERE "place" >= ${MAX_DAY_EVENTS}
      )
      RETURNING "id"
    ), "cleared" AS (
      UPDATE "PlanDayEvent" SET "undo" = NULL
      WHERE "dayId" = ANY(${days}::text[]) AND "undo" IS NOT NULL
        AND "id" NOT IN (SELECT "id" FROM "gone")
    )
    INSERT INTO "PlanDayEvent" ("id", "dayId", "change", "cause", "own", "detail", "changes", "effects", "undo", "revision")
    VALUES ${Prisma.join(rows)}`;
}

/**
 * What stood on the plates of the meals before the change that left the plan `planId` at `revision`, for those whose
 * plate it moved, on the days `restore` puts portions of back: a day the change moved besides, through the rests of its
 * packs, keeps the plates its portions were sized with. None where `restore` is not of that change, its scales other
 * than those its meals had before it.
 */
export async function platesBefore(
  db: Pick<Tx, 'planDayEvent'>,
  planId: string,
  revision: number,
  restore: readonly { mealId: string; scale: number }[],
): Promise<{ mealId: string; side: StoredSide }[]> {
  const events = await db.planDayEvent.findMany({
    where: { revision, day: { planId } },
    select: { changes: true },
  });
  const days = events.map((event) => (event.changes as unknown as StoredEventChanges).meals);
  const before = new Map(days.flat().map((meal) => [meal.mealId, meal.before?.scale]));
  if (!restore.every(({ mealId, scale }) => near(before.get(mealId) ?? NaN, scale))) return [];
  const back = new Set(restore.map(({ mealId }) => mealId));
  return days
    .filter((meals) => meals.some(({ mealId }) => back.has(mealId)))
    .flatMap((meals) => meals.flatMap(({ mealId, side }) => (side ? [{ mealId, side }] : [])));
}

/**
 * What the answer to the change that left the plan `planId` at `revision` says of it, in one read of its events
 * (`keepEvents`): what it did to the lists and the freezer (null where nothing, or it moved none of the plan's days),
 * and its undo where it is one taken back whole (`ChangeUndo`): just written, it is its days' newest and they stand as
 * it left them, so what is left to ask is what `takenBackWhole` asks.
 */
export async function changeAnswerOf(
  db: Pick<Tx, 'planDayEvent'>,
  planId: string,
  revision: number,
): Promise<{ effects: PlanChangeEffects | null; undo: ChangeUndo | null }> {
  const events = await db.planDayEvent.findMany({
    where: { revision, day: { planId } },
    orderBy: [{ day: { date: 'asc' } }, { id: 'asc' }],
    select: { id: true, dayId: true, cause: true, own: true, effects: true, undo: true },
  });
  const said = PlanChangeEffects.safeParse(events[0]?.effects ?? null);
  const effects =
    said.success && said.data.lists.length + said.data.thaw.length + said.data.freeze.length > 0
      ? said.data
      : null;
  const own = events.find((event) => event.own);
  const cause = DayEventCause.safeParse(own?.cause);
  const whole =
    own !== undefined &&
    cause.success &&
    WHOLE_UNDO.has(cause.data) &&
    events.every(
      (event) => event.undo !== null && takenBackWhole(event.undo as unknown as StoredUndo),
    );
  return { effects, undo: whole ? { dayId: own.dayId, eventId: own.id } : null };
}
