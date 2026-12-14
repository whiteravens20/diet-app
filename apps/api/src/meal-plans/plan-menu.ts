// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  dayAfter,
  LAST_DAY,
  MEAL_SLOTS_BY_COUNT,
  THAWED_KEEPS_DAYS,
  type Locale,
  type PlanPacks,
  type PlannedMeal,
  type Unit,
} from '@diet-app/shared';
import {
  cookAhead,
  frozenLeft,
  thawAll,
  isDueSoon,
  keepDaysOf,
  looseWalk,
  packUse,
  pantryStock,
  SPOONFUL,
  toCanonical,
  UnitConversionError,
  type ConvertibleIngredient,
  type Frozen,
  type LoosePurchase,
  type Pack,
} from '../engine/index.js';
import { pickIngredient } from '../recipes/recipes.service.js';
import { isoDate, plateOfMeal, plateShare, restsOf } from './plan-days.js';
import type { Freezer } from './generation-report.js';

/** A line of a planned meal's recipe, as the count of packs reads it. */
export interface PackedLine {
  ingredientId: string;
  quantity: number;
  unit: Unit;
  ingredient: ConvertibleIngredient & {
    name: string;
    translations?: { locale: string; name: string }[];
    packSize: number | null;
    perishable: boolean;
    keepDays: number | null;
    category: string;
    /** What a person's own plate of a shared dish reads a line's part from (`plateShare`). */
    slug?: string | null;
    proteinKind?: string | null;
  };
}

/**
 * A meal that has a recipe: the lines of the recipe, how much of the recipe the meal is (`factor`: its servings over
 * the recipe's), and the day of the plan its ingredients are taken on, by its place among the days: the day the dish
 * is cooked, for a meal eaten from a dish cooked ahead.
 */
export interface PackedMeal {
  day: number;
  factor: number;
  lines: readonly PackedLine[];
  /** The meal, and its place among the meals of its day: what a pack it opens or a rest it takes is said at. */
  mealId?: string;
  rank?: number;
}

/**
 * What meals take of every ingredient whose opened pack does not keep, on each of `days` days, with the pack of each
 * and the ingredient itself. A line whose unit cannot be converted is left out, as a shopping list leaves it out.
 */
export function menuNeeds(
  meals: readonly PackedMeal[],
  days: number,
  freezes?: (ingredient: { category?: string | null }) => boolean,
): {
  needs: Map<string, number[]>;
  packs: Map<string, Pack>;
  known: Map<string, PackedLine['ingredient']>;
} {
  const needs = new Map<string, number[]>();
  const packs = new Map<string, Pack>();
  const known = new Map<string, PackedLine['ingredient']>();
  for (const meal of meals) {
    if (meal.day < 0 || meal.day >= days) continue;
    for (const line of meal.lines) {
      const { packSize, perishable } = line.ingredient;
      if (!perishable || !packSize || packSize <= 0) continue;
      let amount: number;
      try {
        amount = toCanonical(line.quantity * meal.factor, line.unit, line.ingredient);
      } catch (err) {
        if (!(err instanceof UnitConversionError)) throw err;
        continue;
      }
      let row = needs.get(line.ingredientId);
      if (!row) {
        row = Array.from({ length: days }, () => 0);
        needs.set(line.ingredientId, row);
      }
      row[meal.day]! += amount;
      packs.set(line.ingredientId, {
        size: packSize,
        keepDays: keepDaysOf(line.ingredient),
        ...(freezes?.(line.ingredient) ? { freezes: true } : {}),
      });
      known.set(line.ingredientId, line.ingredient);
    }
  }
  return { needs, packs, known };
}

/**
 * What was bought of a food by weight for a plan of the kitchen, on a shopping list of it (`ShoppingListItem.boughtLooseOn`):
 * `quantity` of `unit`, bought on `boughtOn` for the list's days.
 */
export interface LooseBuy {
  ingredientId: string;
  quantity: number;
  unit: Unit;
  boughtOn: string;
  fromDate: string;
  toDate: string;
}

/** A package of a plan's freezer as the menu takes it out (`thawedFromFreezer`): the day it is thawed for, by its place. */
export interface ThawedPackage {
  ingredientId: string;
  day: number;
  /** What the package holds, and what of it the days eat, to the unit. */
  amount: number;
  eaten: number;
  /** Its number, and whose freezer holds it where that is known (`FreezerPackage.profileId`). */
  parcel: number;
  profileId: string | null;
}

/**
 * What the packages of the freezer the plan takes out (`freezer`) give the menu `needs` of the days of `dates`: each
 * thawed whole for its meal, in turn, and eaten within the days it keeps thawed (`thawAll`); `needs` is left with what
 * they do not give. A package taken out after a change of the plan is eaten from its own first day on; one past the
 * plan, not at all. What a plan says of its freezer (`PlanPacks.fromFreezer`), and what tells whether a choice of its
 * packages changed what it says (`keepChoice`).
 */
export function thawedFromFreezer(
  needs: Map<string, number[]>,
  dates: readonly string[],
  freezer: Freezer | null | undefined,
): ThawedPackage[] {
  const taken: ThawedPackage[] = [];
  const from = freezer ? dates.findIndex((date) => date >= freezer.from) : -1;
  for (const [ingredientId, packages] of from < 0 ? [] : freezer!.stock) {
    let row = needs.get(ingredientId);
    // A package taken out already is eaten on its day and the next alone, before any other comes out, and is said
    // with its day even where the menu no longer eats it: it is thawed.
    for (const one of packages) {
      const day = one.pinned === undefined ? -1 : dates.indexOf(one.pinned);
      if (day < 0 || Math.round(one.amount) < 1) continue;
      let left = one.amount;
      if (row) {
        row = [...row];
        for (
          let at = day;
          at < Math.min(row.length, day + THAWED_KEEPS_DAYS) && left > 0;
          at += 1
        ) {
          const eaten = Math.min(left, Math.max(0, row[at]!));
          row[at] = row[at]! - eaten;
          left -= eaten;
        }
        needs.set(ingredientId, row);
      }
      taken.push({
        ingredientId,
        day,
        amount: Math.round(one.amount),
        eaten: Math.round(one.amount - left),
        parcel: one.parcel,
        profileId: one.profileId ?? null,
      });
    }
    const firstOf = (one: (typeof packages)[number]): number =>
      one.from ? dates.findIndex((date) => date >= one.from!) : from;
    const whole = packages.filter(
      (one) => one.pinned === undefined && Math.round(one.amount) >= 1 && firstOf(one) >= 0,
    );
    if (!row || whole.length === 0) continue;
    const { thawed, rest } = thawAll(
      row,
      whole.map((one) => ({
        amount: one.amount,
        from: Math.max(from, firstOf(one)),
        due: isDueSoon(one.bestBefore, dates.at(-1)!),
      })),
    );
    needs.set(ingredientId, rest);
    thawed.forEach((one, at) => {
      if (one)
        taken.push({
          ingredientId,
          day: one.day,
          amount: Math.round(whole[at]!.amount),
          eaten: Math.round(one.eaten),
          parcel: whole[at]!.parcel,
          profileId: whole[at]!.profileId ?? null,
        });
    });
  }
  return taken;
}

/**
 * What a menu comes to in packs that do not keep once they are opened, counted day by day (see `engine/packs.ts`), as
 * a plan says it: on the days of `dates`, in order. The packages of the freezer the plan takes out (`freezer`) are
 * thawed whole one after another, each for the first meal from its day on whose day and the next eat it whole
 * (`thawAll`), and eaten like a pack just opened, within the days it keeps; the packs are counted for what is left to
 * eat. A plan that
 * wastes less or nothing puts what it does not eat fresh of meat and fish in the freezer (`freezes`), in portions: each rest
 * is said with the meal that opens its pack, and each later day that takes a portion of it with that day's first meal
 * that takes the ingredient. What was bought by weight (`loose`) is eaten after the freezer's packages and before any pack,
 * as `looseWalk` counts it, whatever the plan wastes: what the days it keeps fresh do not eat goes in the freezer on the
 * day it was bought.
 */
export function planPacks(
  meals: readonly PackedMeal[],
  dates: readonly string[],
  locale: Locale,
  freezes?: (ingredient: { category?: string | null }) => boolean,
  freezer?: Freezer | null,
  /** The freezers of the kitchen's profiles as they are now, for what the plan leaves in them; none: nothing is said. */
  freezersNow: readonly FreezerNow[] = [],
  loose: readonly LooseBuy[] = [],
): PlanPacks {
  const { needs, packs, known } = menuNeeds(meals, dates.length, freezes);
  // What the menu eats of each food, before the freezer takes any: what a rest frozen is portioned by.
  const eaten = new Map([...needs].map(([ingredientId, row]) => [ingredientId, [...row]]));
  const staysFrozen = keptFrozen(needs, known, freezersNow, locale, dates);
  /** The first meal of a day, in the order they are eaten, that takes the ingredient. */
  const mealOf = (ingredientId: string, day: number): string | null =>
    meals
      .filter(
        (meal) =>
          meal.day === day &&
          meal.mealId !== undefined &&
          meal.lines.some((line) => line.ingredientId === ingredientId),
      )
      .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))[0]?.mealId ?? null;
  const fromFreezer: PlanPacks['fromFreezer'] = thawedFromFreezer(needs, dates, freezer).map(
    (one) => {
      const ingredient = known.get(one.ingredientId)!;
      return {
        ingredientId: one.ingredientId,
        name: pickIngredient(locale, ingredient.translations, ingredient.name),
        unit: ingredient.canonicalUnit,
        date: dates[one.day]!,
        mealId: mealOf(one.ingredientId, one.day),
        amount: one.amount,
        eaten: one.eaten,
        parcel: one.parcel,
        profileId: one.profileId,
      };
    },
  );
  const bought = looseBought(needs, packs, known, dates, loose);
  const use = packUse(needs, packs);
  const frozen = [...use.frozen.map((rest) => ({ ...rest, loose: false })), ...bought.frozen].sort(
    (a, b) => a.day - b.day || (a.ingredientId < b.ingredientId ? -1 : 1),
  );
  return {
    bought: clean(use.bought + bought.bought),
    used: clean(use.used + bought.eaten),
    // What is left is said to the gram, as it is read; under half a gram is the noise of converting units.
    open: use.open
      .filter((pack) => Math.round(pack.left) >= 1)
      .map((pack) => {
        const ingredient = known.get(pack.ingredientId)!;
        // The days of a pack counted from the plan's first, the last of them past the plan's end where it keeps longer.
        const day = (index: number): string => dayAfter(dates[0]!, index);
        return {
          ingredientId: pack.ingredientId,
          name: pickIngredient(locale, ingredient.translations, ingredient.name),
          unit: ingredient.canonicalUnit,
          packSize: pack.packSize,
          packs: pack.packs,
          left: Math.round(pack.left),
          wasted: pack.wasted,
          date: day(pack.until - packs.get(pack.ingredientId)!.keepDays + 1),
          // A plan on the calendar's last days keeps its packs no further than the calendar goes.
          until: [day(pack.until), LAST_DAY].sort()[0]!,
          // A spoonful of the pack or more: less is no rest to speak of, for a meal or for the pantry.
          forThePantry: pack.left >= SPOONFUL * pack.packSize,
          // Read from the plan by whoever reads it (`keptMarked`).
          inPantry: false,
        };
      }),
    frozen: frozen
      .filter((rest) => Math.round(rest.amount) >= 1)
      .map((rest) => {
        const ingredient = known.get(rest.ingredientId)!;
        return {
          ingredientId: rest.ingredientId,
          name: pickIngredient(locale, ingredient.translations, ingredient.name),
          unit: ingredient.canonicalUnit,
          date: dates[rest.day]!,
          mealId: mealOf(rest.ingredientId, rest.day),
          amount: Math.round(rest.amount),
          thawed: rest.thawed
            .filter((taken) => Math.round(taken.amount) >= 1)
            .map((taken) => ({
              date: dates[taken.day]!,
              mealId: mealOf(rest.ingredientId, taken.day),
              amount: Math.round(taken.amount),
            })),
          left: Math.max(0, Math.round(frozenLeft(rest))),
          portion: portionOf(eaten.get(rest.ingredientId)),
          loose: rest.loose,
          // Read from the plan by whoever reads it (`keptMarked`).
          inPantry: false,
        };
      }),
    fromFreezer: fromFreezer.sort((a, b) =>
      a.date === b.date ? a.name.localeCompare(b.name) : a.date < b.date ? -1 : 1,
    ),
    staysFrozen,
    // Said day by day by the reader of a plan (`packsOfPlan`), which knows what was answered.
    thaw: [],
  };
}

/** A package a day takes out of the freezer, as `thawDays` says it: its meal by id, which the reader names. */
interface ThawParcelDraft {
  parcel: number | null;
  profileId: string | null;
  amount: number;
  /** The meal it is for; null where no meal of the day or the next eats it. */
  mealId: string | null;
  date: string;
}

/** A food a day takes out of the freezer, as `thawDays` groups it, before the reader adds its plan and what was said. */
export interface ThawFoodDraft {
  ingredientId: string;
  name: string;
  unit: 'g' | 'ml';
  parcels: ThawParcelDraft[];
  amount: number;
  /** The meals of the day that eat it, in the order of the day. */
  mealIds: string[];
  later: { amount: number; date: string; mealId: string | null } | null;
  left: number;
}

/** Less than half a gram is the noise of converting units: no meal and no rest to speak of. */
const HALF = 0.5;

/**
 * What each day of `dates` takes out of the freezer the day before, food by food (`PlanPacks.thaw`): the packages of
 * the pantry's freezer the plan takes out for it (`fromFreezer`) and the portions of the rests it froze itself
 * (`frozen`), with the meals of the day that eat the food, what the next day eats of it (thawed food keeps
 * `THAWED_KEEPS_DAYS`), and what neither does. Each package is said with the meal it is for: in the order of the day,
 * a meal takes first the packages it eats whole, the largest first, then the smallest that gives it the rest, and what
 * a package holds past its meal goes to the next. A food counted in pieces is left out, as the reminder leaves it.
 */
export function thawDays(
  meals: readonly PackedMeal[],
  dates: readonly string[],
  packs: Pick<PlanPacks, 'fromFreezer' | 'frozen'>,
): { date: string; foods: ThawFoodDraft[] }[] {
  const days = new Map<string, Map<string, ThawFoodDraft>>();
  const add = (
    date: string,
    held: { ingredientId: string; name: string; unit: Unit },
    parcel: Pick<ThawParcelDraft, 'parcel' | 'profileId' | 'amount'>,
  ): void => {
    if (held.unit !== 'g' && held.unit !== 'ml') return;
    const foods = days.get(date) ?? new Map<string, ThawFoodDraft>();
    days.set(date, foods);
    const food = foods.get(held.ingredientId) ?? {
      ingredientId: held.ingredientId,
      name: held.name,
      unit: held.unit,
      parcels: [],
      amount: 0,
      mealIds: [],
      later: null,
      left: 0,
    };
    foods.set(held.ingredientId, food);
    food.parcels.push({ ...parcel, mealId: null, date });
    food.amount += parcel.amount;
  };
  for (const held of packs.fromFreezer)
    add(held.date, held, { parcel: held.parcel, profileId: held.profileId, amount: held.amount });
  for (const rest of packs.frozen)
    for (const taken of rest.thawed)
      add(taken.date, rest, { parcel: null, profileId: null, amount: taken.amount });

  /** The meals of the day at `day` that eat the food, in the order of the day, with what each eats of it. */
  const eatersOn = (ingredientId: string, day: number): { mealId: string; need: number }[] =>
    meals
      .filter((meal) => meal.day === day && meal.mealId !== undefined)
      .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))
      .map((meal) => {
        let need = 0;
        for (const line of meal.lines) {
          if (line.ingredientId !== ingredientId) continue;
          try {
            need += toCanonical(line.quantity * meal.factor, line.unit, line.ingredient);
          } catch (err) {
            if (!(err instanceof UnitConversionError)) throw err;
          }
        }
        return { mealId: meal.mealId!, need };
      })
      .filter((meal) => meal.need >= HALF);

  const said: { date: string; foods: ThawFoodDraft[] }[] = [];
  for (const date of [...days.keys()].sort()) {
    const day = dates.indexOf(date);
    const foods = [...days.get(date)!.values()].sort((a, b) => a.name.localeCompare(b.name));
    for (const food of foods) {
      const today = day < 0 ? [] : eatersOn(food.ingredientId, day);
      const next = day < 0 || day + 1 >= dates.length ? [] : eatersOn(food.ingredientId, day + 1);
      const sum = (list: { need: number }[]) => list.reduce((all, meal) => all + meal.need, 0);
      const eatenToday = Math.min(food.amount, sum(today));
      const eatenNext = Math.min(food.amount - eatenToday, sum(next));
      food.mealIds = today.map((meal) => meal.mealId);
      food.later =
        eatenNext >= HALF
          ? { amount: Math.round(eatenNext), date: dates[day + 1]!, mealId: next[0]!.mealId }
          : null;
      food.left = Math.max(0, Math.round(food.amount - eatenToday - eatenNext));
      // Each meal in turn takes the packages it eats whole, the largest first, then the smallest that gives it the rest.
      const open = [...food.parcels];
      let carry = 0;
      let last: { mealId: string | null; date: string } = { mealId: null, date };
      for (const [meal, mealDate] of [
        ...today.map((one) => [one, date] as const),
        ...next.map((one) => [one, dates[day + 1]!] as const),
      ]) {
        let need = meal.need;
        const fromCarry = Math.min(carry, need);
        need -= fromCarry;
        carry -= fromCarry;
        last = { mealId: meal.mealId, date: mealDate };
        while (need >= HALF && open.length > 0) {
          const whole = open
            .filter((one) => one.amount <= need + HALF)
            .sort((a, b) => b.amount - a.amount)[0];
          const one = whole ?? [...open].sort((a, b) => a.amount - b.amount)[0]!;
          open.splice(open.indexOf(one), 1);
          one.mealId = meal.mealId;
          one.date = mealDate;
          carry = Math.max(0, one.amount - need);
          need = Math.max(0, need - one.amount);
        }
      }
      // What no meal reaches is said with the last meal that eats the food, or with the day alone.
      for (const one of open) {
        one.mealId = last.mealId;
        one.date = last.date;
      }
    }
    said.push({ date, foods });
  }
  return said;
}

/** A frozen row of a profile's pantry as it is kept: a package of one food, its number and when it went in. */
export interface FrozenRow {
  ingredientId: string;
  quantity: number;
  unit: Unit;
  parcel: number;
  frozenAt: Date;
}

/** A freezer of a profile of the plan's kitchen as it is now, for what the plan leaves in it (`keptFrozen`). */
export interface FreezerNow {
  /** Its packages. */
  rows: readonly FrozenRow[];
  /** The numbers of the packages the profile's plan takes out, by food (`thawedParcels`). */
  taken: ReadonlyMap<string, ReadonlySet<number>>;
  /** When the profile's plan was made: a package frozen later is no part of the freezer it took out of. */
  madeAt: Date;
  /** The day it is for whoever reads the plan: a package comes out for a day after it at the earliest. */
  today: string;
}

/** The most `row` takes on a day and the next, in its own unit. */
export function mostInTwoDaysOf(row: readonly number[]): number {
  return Math.max(0, ...row.map((need, day) => need + (row[day + 1] ?? 0)));
}

const clean = (n: number): number => Math.round(n * 1e6) / 1e6;

const DAY_MS = 86_400_000;

/**
 * What was bought by weight of each food, as the days of `dates` count it (`LoosePurchase`): the purchases of one day
 * added up, each for the days of all the lists it was bought on, in the food's own unit. A purchase in a unit its food
 * does not convert from, or of a food `known` does not hold, is left out. The plan's packs (`looseBought`) and the rests
 * of its meals (`followRests`) count them alike.
 */
export function loosePurchases(
  loose: readonly LooseBuy[],
  known: ReadonlyMap<string, ConvertibleIngredient>,
  dates: readonly string[],
): Map<string, LoosePurchase[]> {
  const dayOf = (date: string): number =>
    Math.round((Date.parse(date) - Date.parse(dates[0]!)) / DAY_MS);
  const byFood = new Map<string, Map<number, LoosePurchase>>();
  for (const buy of loose) {
    const ingredient = known.get(buy.ingredientId);
    if (!ingredient) continue;
    let amount: number;
    try {
      amount = toCanonical(buy.quantity, buy.unit, ingredient);
    } catch (err) {
      if (!(err instanceof UnitConversionError)) throw err;
      continue;
    }
    const day = dayOf(buy.boughtOn);
    const days = byFood.get(buy.ingredientId) ?? new Map<number, LoosePurchase>();
    byFood.set(buy.ingredientId, days);
    const same = days.get(day);
    days.set(day, {
      day,
      amount: (same?.amount ?? 0) + amount,
      from: Math.min(same?.from ?? Infinity, dayOf(buy.fromDate)),
      to: Math.max(same?.to ?? -Infinity, dayOf(buy.toDate)),
    });
  }
  return new Map([...byFood].map(([ingredientId, days]) => [ingredientId, [...days.values()]]));
}

/**
 * What was bought by weight does to a menu's `needs` (`looseWalk`), which it changes: of each food the menu takes from
 * packs, its purchases (`loosePurchases`). Returns what they came to, what the menu eats of them, and each rest they
 * put in the freezer. A purchase of a food the menu does not take from packs is none of the menu's.
 */
function looseBought(
  needs: Map<string, number[]>,
  packs: ReadonlyMap<string, Pack>,
  known: ReadonlyMap<string, ConvertibleIngredient>,
  dates: readonly string[],
  loose: readonly LooseBuy[],
): {
  bought: number;
  eaten: number;
  frozen: (Frozen & { ingredientId: string; packSize: number; loose: boolean })[];
} {
  const result: ReturnType<typeof looseBought> = { bought: 0, eaten: 0, frozen: [] };
  for (const [ingredientId, purchases] of loosePurchases(loose, known, dates)) {
    const row = needs.get(ingredientId);
    if (!row) continue;
    const pack = packs.get(ingredientId)!;
    const walked = looseWalk(row, purchases, pack.keepDays, SPOONFUL * pack.size);
    needs.set(ingredientId, walked.rest);
    result.bought += walked.bought;
    result.eaten += walked.eaten;
    for (const rest of walked.frozen)
      result.frozen.push({ ...rest, ingredientId, packSize: pack.size, loose: true });
  }
  return result;
}

/** What to freeze a rest in, by what the menu eats of its food on a day and the next (`PlanFrozenRest.portion`). */
function portionOf(row: readonly number[] | undefined): number | null {
  const most = row ? Math.round(mostInTwoDaysOf(row)) : 0;
  return most >= 1 ? most : null;
}

/**
 * The packages of the freezers of a menu's foods that its plan leaves frozen (`PlanPacks.staysFrozen`): of every food
 * the menu takes from packs (`needs`, before the freezer takes any), the packages the plan does not take out, as those
 * frozen after it was made and the others, with the most the menu eats of the food on a day and the next: from
 * tomorrow on (`FreezerNow.today`), a package taken out today being eaten tomorrow at the earliest, where a day from
 * then takes the food, and of every day of the plan where none does.
 */
function keptFrozen(
  needs: ReadonlyMap<string, readonly number[]>,
  known: ReadonlyMap<string, PackedLine['ingredient']>,
  freezersNow: readonly FreezerNow[],
  locale: Locale,
  dates: readonly string[],
): PlanPacks['staysFrozen'] {
  const kept: PlanPacks['staysFrozen'] = [];
  for (const now of freezersNow) {
    // A package taken out today is eaten tomorrow at the earliest.
    const first = dates.findIndex((date) => date > now.today);
    for (const ingredientId of new Set(now.rows.map((one) => one.ingredientId))) {
      const all = needs.get(ingredientId);
      const ingredient = known.get(ingredientId);
      if (!all || !ingredient || !all.some((need) => need > SPOONFUL)) continue;
      // What the days from tomorrow on eat where any of them takes the food, the days a package can still come out
      // for; else what the plan's days eat.
      const ahead = first < 0 ? [] : all.map((need, day) => (day < first ? 0 : need));
      const row = ahead.some((need) => need > SPOONFUL) ? ahead : all;
      const taken = now.taken.get(ingredientId);
      const left = now.rows
        .filter((one) => one.ingredientId === ingredientId && !taken?.has(one.parcel))
        .map((one) => ({
          ...one,
          amount: pantryStock([{ ...one, bestBefore: null }], ingredient).quantity,
        }));
      const mostInTwoDays = Math.round(mostInTwoDaysOf(row));
      for (const why of ['whole', 'later'] as const) {
        const these = left.filter((one) => one.frozenAt > now.madeAt === (why === 'later'));
        const amount = Math.round(these.reduce((sum, one) => sum + one.amount, 0));
        if (amount < 1) continue;
        kept.push({
          ingredientId,
          name: pickIngredient(locale, ingredient.translations, ingredient.name),
          unit: ingredient.canonicalUnit,
          amount,
          packages: these.length,
          why,
          mostInTwoDays,
        });
      }
    }
  }
  return kept.sort((a, b) => a.name.localeCompare(b.name, locale) || (a.why < b.why ? -1 : 1));
}

/** A meal of a day as the cooking ahead reads it. */
export interface MenuMeal {
  id: string;
  mealType: string;
  /** Null for a meal without a recipe. */
  recipeId: string | null;
  leftoverFromDate: Date | null;
  leftoverFromMealType: string | null;
}

/**
 * A place a cooking feeds: a meal of the plan, or the place a leftover was
 * left at (`stand`), where the meal it was left of was eaten nothing of and
 * left its day. `meal` is then the leftover.
 */
export interface CookingPlace<M> {
  day: number;
  meal: M;
  stand: boolean;
}

/** The meals of a day in the order they are eaten. */
const EATEN_IN_ORDER: readonly string[] = MEAL_SLOTS_BY_COUNT[5]!;
const rankOf = (mealType: string): number => {
  const rank = EATEN_IN_ORDER.indexOf(mealType);
  return rank === -1 ? EATEN_IN_ORDER.length : rank;
};

/**
 * The cookings of a plan made for cooking ahead, as `cookAhead` finds them in
 * the dishes of its days, and the mark each meal gets. A leftover cooks
 * nothing: it was cooked with the meal it was left of. Where that meal left its
 * day, nothing of it eaten, the leftover stands at its place, done with, so
 * that what was cooked there for a later meal stays cooked. `days` are the
 * days of the plan in order, each with its meals in any order.
 */
export function cookingsOf<M extends MenuMeal>(
  days: readonly { date: Date; meals: readonly M[] }[],
): { marks: Map<string, PlannedMeal['cookAhead']>; cookings: CookingPlace<M>[][] } {
  const dayOf = new Map(days.map((day, index) => [isoDate(day.date), index]));
  const menu = days.map((day) =>
    day.meals.map((meal) => ({
      meal,
      stand: false,
      mealType: meal.mealType,
      recipeId: meal.leftoverFromDate ? null : meal.recipeId,
    })),
  );
  for (const day of days)
    for (const meal of day.meals) {
      if (!meal.leftoverFromDate || !meal.recipeId) continue;
      const at = dayOf.get(isoDate(meal.leftoverFromDate));
      if (at === undefined) continue;
      // A meal of the dish at that place stands for itself: the meal it was left of, eaten in part, among them.
      const place = menu[at]!;
      if (
        place.some(
          (entry) =>
            entry.mealType === meal.leftoverFromMealType && entry.recipeId === meal.recipeId,
        )
      )
        continue;
      place.push({
        meal,
        stand: true,
        mealType: meal.leftoverFromMealType ?? meal.mealType,
        recipeId: meal.recipeId,
      });
    }
  for (const entries of menu) entries.sort((a, b) => rankOf(a.mealType) - rankOf(b.mealType));
  const found = cookAhead(menu.map((entries) => entries.map((entry) => entry.recipeId)));
  const marks = new Map<string, PlannedMeal['cookAhead']>();
  menu.forEach((entries, day) =>
    entries.forEach((entry, index) => {
      if (!entry.stand) marks.set(entry.meal.id, found.marks[day]![index] ?? null);
    }),
  );
  return {
    marks,
    cookings: found.cookings.map((places) =>
      places.map(({ day, meal }) => ({
        day,
        meal: menu[day]![meal]!.meal,
        stand: menu[day]![meal]!.stand,
      })),
    ),
  };
}

/** The lines of a recipe as the count of packs reads them: a select of `RecipeIngredient`. */
export const PACKED_LINES = {
  select: {
    ingredientId: true,
    quantity: true,
    unit: true,
    ingredient: {
      select: {
        name: true,
        canonicalUnit: true,
        gramsPerPiece: true,
        density: true,
        packSize: true,
        perishable: true,
        keepDays: true,
        category: true,
        slug: true,
        proteinKind: true,
      },
    },
  },
} as const;

/** `PACKED_LINES` with each ingredient's name in `locale`, and in English where it has none: packs named to a reader. */
export const packedLinesIn = (locale: Locale) =>
  ({
    select: {
      ...PACKED_LINES.select,
      ingredient: {
        select: {
          ...PACKED_LINES.select.ingredient.select,
          translations: {
            where: { locale: { in: locale === 'en' ? ['en'] : [locale, 'en'] } },
            select: { locale: true, name: true },
          },
        },
      },
    },
  }) as const;

/** A meal of a plan as the count of its packs reads it. */
export interface CountedMeal extends MenuMeal {
  source: string;
  servings: number;
  quantityScale: number;
  toppingKey: string | null;
  toppingAmount: number | null;
  /** The rests of packs it finishes (`restsOf`): they are taken from those packs with it. */
  rests: unknown;
  /** A person's own plate of a shared dish (`plateOfMeal`): each line taken at its part's share. */
  plate: unknown;
  /** Null for a meal of the user's own. */
  recipe: { servings: number; ingredients: readonly PackedLine[] } | null;
}

/** The food a topping is of, as the count of packs reads it. */
type ToppingFood = PackedLine['ingredient'] & { id: string };

/**
 * The day each meal of a plan that cooks a dish is cooked on, by the meal: a meal on its day, one eaten from a dish
 * cooked ahead on the day the dish is cooked (in a plan made for cooking ahead), a leftover on the day the meal it was
 * left of was cooked, since it was cooked with it. A leftover of a dish cooked before the plan's days has none: it takes
 * nothing of the plan's packs. `days` are the days of the plan in order, each with its meals.
 */
export function cookedDaysOf(
  days: readonly {
    date: Date;
    meals: readonly (MenuMeal & { source: string; recipe: unknown })[];
  }[],
  mealPrepFriendly: boolean,
): Map<string, number> {
  const cookedOnDay = new Map<string, number>();
  if (mealPrepFriendly)
    for (const places of cookingsOf(
      days.map((day) => ({
        date: day.date,
        meals: day.meals.map((meal) => ({
          ...meal,
          recipeId: meal.source === 'USER_CUSTOM' || !meal.recipe ? null : meal.recipeId,
        })),
      })),
    ).cookings)
      for (const place of places) cookedOnDay.set(place.meal.id, places[0]!.day);
  const dayOf = new Map(days.map((day, index) => [isoDate(day.date), index]));
  days.forEach((day, dayIndex) => {
    for (const meal of day.meals) {
      if (meal.source === 'USER_CUSTOM' || !meal.recipe || cookedOnDay.has(meal.id)) continue;
      if (!meal.leftoverFromDate) {
        cookedOnDay.set(meal.id, dayIndex);
        continue;
      }
      const at = dayOf.get(isoDate(meal.leftoverFromDate));
      if (at === undefined) continue;
      // The meal it was left of, where it was eaten in part and stays: the day its dish was cooked.
      const source = days[at]!.meals.find(
        (one) =>
          !one.leftoverFromDate &&
          one.mealType === meal.leftoverFromMealType &&
          one.recipeId === meal.recipeId,
      );
      cookedOnDay.set(meal.id, (source && cookedOnDay.get(source.id)) ?? at);
    }
  });
  return cookedOnDay;
}

/**
 * What the meals of a plan take of the packs, as every count of a plan reads
 * them: a meal on the day it is cooked (`cookedDaysOf`), a leftover with it on
 * the day the meal it was left of was cooked, a topping with its meal, a meal
 * of the user's own not at all. `days` are the days of the plan in order, each
 * with the meals to count.
 */
export function packedMealsOf(
  days: readonly { date: Date; meals: readonly CountedMeal[] }[],
  mealPrepFriendly: boolean,
  toppingFoods: ReadonlyMap<string, ToppingFood>,
): PackedMeal[] {
  const cookedOnDay = cookedDaysOf(days, mealPrepFriendly);
  const packed: PackedMeal[] = [];
  days.forEach((day, dayIndex) => {
    for (const meal of day.meals) {
      const cooked = cookedOnDay.get(meal.id);
      if (meal.source !== 'USER_CUSTOM' && meal.recipe && cooked !== undefined) {
        const plate = plateOfMeal(meal.plate);
        packed.push({
          day: cooked,
          // A pack is said at a meal that cooks, not at a leftover of one.
          ...(meal.leftoverFromDate ? {} : { mealId: meal.id, rank: rankOf(meal.mealType) }),
          factor: (meal.servings * meal.quantityScale) / Math.max(1, meal.recipe.servings),
          // A person's own plate takes each line at its part's share.
          lines: plate
            ? meal.recipe.ingredients.map((line) => ({
                ...line,
                quantity: line.quantity * plateShare(plate, line.ingredient),
              }))
            : meal.recipe.ingredients,
        });
        // A rest is of an ingredient of the recipe: taken from the same pack, on the same day.
        for (const rest of restsOf(meal.rests)) {
          const line = meal.recipe.ingredients.find(
            (one) => one.ingredientId === rest.ingredientId,
          );
          if (line)
            packed.push({
              day: cooked,
              factor: 1,
              lines: [
                {
                  ingredientId: rest.ingredientId,
                  quantity: rest.amount,
                  unit: line.ingredient.canonicalUnit,
                  ingredient: line.ingredient,
                },
              ],
            });
        }
      }
      const food = meal.toppingKey !== null ? toppingFoods.get(meal.toppingKey) : undefined;
      if (food && meal.toppingAmount !== null)
        packed.push({
          day: dayIndex,
          factor: 1,
          lines: [
            {
              ingredientId: food.id,
              quantity: meal.toppingAmount,
              unit: food.canonicalUnit,
              ingredient: food,
            },
          ],
        });
    }
  });
  return packed;
}

/**
 * The meals of another plan on the days of this one: the days of the plan made
 * together with it, each moved to the place of its date among this plan's days;
 * a day this plan does not have counts nothing.
 */
export function onDaysOf(
  packed: readonly PackedMeal[],
  theirDates: readonly string[],
  ourDates: readonly string[],
): PackedMeal[] {
  const ours = new Map(ourDates.map((date, index) => [date, index]));
  return packed.flatMap((meal) => {
    const at = ours.get(theirDates[meal.day] ?? '');
    return at === undefined ? [] : [{ ...meal, day: at }];
  });
}
