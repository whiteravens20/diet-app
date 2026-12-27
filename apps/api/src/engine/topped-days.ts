// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * A day of one person of a joint plan sized with the toppings its shared meals
 * are given: where the day, sized as far as its portions go, stays off its
 * split or its calorie target, a topping is put on one of its shared meals
 * (`bestTopping`) and the day is sized again around it, the topping counted
 * and never moved; then the next, at most one a meal, as long as one brings
 * the day nearer. Of the toppings that bring the day back, the one the person
 * had least in the days around it comes first, so that the same one is not
 * put on day after day. A day that nothing brings nearer keeps what the rest
 * of it makes up, and says so as any day off its target does. In a run of the
 * planner each shared dish served on a plate is first given the person's own
 * plate of it (`plateDay`), which may bring the day back with no more food.
 *
 * A day of a diet whose carbohydrate is a band with a floor above nothing
 * (low-carb) that stays under that floor is given, last, one topping of good
 * carbohydrate (`bandTopAndSize`), in a plan of one as in a joint plan.
 *
 * Pure: the same day gives the same toppings and portions.
 */
import type { Macros, MealType } from '@diet-app/shared';
import type { PackKitchen } from './close-packs.js';
import {
  carbFloor,
  countedMacros,
  countedShares,
  dayDistance,
  energyShares,
  MACROS_OFF,
} from './nutrition.js';
import type { OptimizerDay, OptimizerRecipe } from './optimizer.js';
import {
  plateDay,
  shareOnPlate,
  withPlates,
  type Plate,
  type PlateDish,
  type PlatePlace,
} from './plates.js';
import {
  aimOfPlanned,
  assignedDayMeals,
  REBALANCE_TOLERANCE,
  sizeDay,
  type RebalanceMeal,
  type SizedAssignment,
} from './rebalance.js';
import {
  bestCarbTopping,
  bestTopping,
  carbToppingFits,
  type Figures,
  type LabelRoom,
  type ToppingChoice,
  type ToppingDish,
  type ToppingEater,
  type ToppingOption,
  type ToppingPlace,
} from './toppings.js';

/** The id a topping counts under when its meal's day is sized. */
const toppingId = (mealId: string): string => `topping:${mealId}`;

/** A meal's topping as a row the sizing of its day counts and never moves. */
function toppingRow(
  mealId: string,
  slot: MealType,
  option: Pick<ToppingOption, 'per100' | 'label'>,
  amount: number,
): RebalanceMeal {
  const part = amount / 100;
  const { per100 } = option;
  return {
    id: toppingId(mealId),
    slot,
    calories: per100.calories * part,
    servings: 1,
    quantityScale: 1,
    locked: true,
    macros: { protein: per100.protein * part, fat: per100.fat * part, carbs: per100.carbs * part },
    fiber: per100.fiber * part,
    label: {
      sugars: (option.label?.sugars ?? 0) * part,
      salt: (option.label?.salt ?? 0) * part,
    },
  };
}

/** What a day's meals hold at the given portions of the sugars and salt their foods say (`RebalanceMeal.label`). */
function labelOf(
  meals: readonly RebalanceMeal[],
  scales: ReadonlyMap<string, number>,
): { sugars: number; salt: number } {
  const held = { sugars: 0, salt: 0 };
  for (const meal of meals) {
    const amount = meal.servings * (scales.get(meal.id) ?? meal.quantityScale);
    held.sugars += (meal.label?.sugars ?? 0) * amount;
    held.salt += (meal.label?.salt ?? 0) * amount;
  }
  return held;
}

/** What a day's meals hold at the given portions. */
function figuresOf(meals: readonly RebalanceMeal[], scales: ReadonlyMap<string, number>): Figures {
  const held = { calories: 0, protein: 0, fat: 0, carbs: 0, fiber: 0 };
  for (const meal of meals) {
    const amount = meal.servings * (scales.get(meal.id) ?? meal.quantityScale);
    held.calories += meal.calories * amount;
    held.protein += (meal.macros?.protein ?? 0) * amount;
    held.fat += (meal.macros?.fat ?? 0) * amount;
    held.carbs += (meal.macros?.carbs ?? 0) * amount;
    held.fiber += (meal.macros ? meal.fiber : 0) * amount;
  }
  return held;
}

/**
 * The day's meals sized, with the toppings put on its `places`: the portions
 * of its meals by id, toppings left out, and the toppings in the order given.
 * The day is sized and judged by what the `eater`'s day is judged by, so that a
 * topping is put on a day off its split alone, never on one within its kinds.
 */
export function topAndSizeDay(
  meals: readonly RebalanceMeal[],
  target: number,
  aim: Macros,
  places: readonly ToppingPlace[],
  options: readonly ToppingOption[],
  eater: ToppingEater,
  used: ReadonlyMap<string, number> = new Map(),
  leavesMore?: (option: ToppingOption, amount: number) => number,
  /**
   * Of a day of a diet whose carbohydrate is a band, the profile's limits its topping of carbohydrate keeps to, and the
   * one a meal has already (`bandTopAndSize`).
   */
  band?: { limits: BandLimits; now?: ToppingChoice },
): { scales: Map<string, number>; toppings: ToppingChoice[] } {
  const optionOf = new Map(options.map((option) => [option.topping.key, option]));
  const rows = [...meals];
  const size = (of: RebalanceMeal[]) => sizeDay(of, target, aim, eater.diet, eater.kinds);
  let { scales } = size(rows);
  const toppings: ToppingChoice[] = [];
  // What the person had in the days around it, and what this day is given as it goes.
  const had = new Map(used);
  let open = [...places];
  while (open.length > 0) {
    const choice = bestTopping(
      figuresOf(rows, scales),
      target,
      aim,
      open,
      options,
      eater,
      had,
      leavesMore,
    );
    if (choice === null) break;
    const meal = open.find((place) => place.mealId === choice.mealId)!.meal;
    rows.push(toppingRow(choice.mealId, meal, optionOf.get(choice.key)!, choice.amount));
    toppings.push(choice);
    had.set(choice.key, (had.get(choice.key) ?? 0) + 1);
    open = open.filter((place) => place.mealId !== choice.mealId);
    ({ scales } = size(rows));
  }
  if (band) {
    const carb = bandTopAndSize(
      rows,
      target,
      aim,
      open,
      options,
      eater,
      band.limits,
      size,
      had,
      band.now,
    );
    if (carb.topping) {
      toppings.push(carb.topping);
      scales = carb.sized.scales;
    }
  }
  for (const choice of toppings) scales.delete(toppingId(choice.mealId));
  return { scales, toppings };
}

/** The limits a profile sets on a day's sugars and salt, in grams: null where it sets none. */
export interface BandLimits {
  sugars: number | null;
  salt: number | null;
}

/** Whether a day of `diet` may be given a topping of carbohydrate: its carbohydrate is a band with a floor above nothing. */
export const banded = (diet: string): boolean => (carbFloor(diet) ?? 0) > 0;

/** How many of the toppings `bestCarbTopping` gives in turn are sized before a day is left without one. */
const BAND_TRIES = 5;

/** Whether a day that held `before` of a figure with a limit, holding `after`, keeps to it as far as it kept. */
const keepsLimit = (limit: number | null, after: number, before: number): boolean =>
  limit === null || after <= Math.max(limit, before) + 1e-9;

/**
 * A day of a diet whose carbohydrate is a band with a floor above nothing (low-carb) sized by `size`, and given, where
 * its carbohydrate as the diet counts it stays under that floor, one topping of good carbohydrate on one of `places`
 * (`bestCarbTopping`), within what the profile's limits of sugars and salt leave it, the day sized again around it
 * by `size`, the caller's own sizing. The topping is kept only where the day so sized holds a larger share of
 * carbohydrate and is no further off its split nor its target, nor past a limit of sugars or salt it kept to, than
 * the day without it; else the next best is sized, up to `BAND_TRIES`. The topping a meal has already (`now`) is
 * sized first and kept where it may still go there and passes, so that a day sized again with nothing changed keeps
 * it. Any other diet, a day on its band, and a day nothing brings nearer it come back as `size` sizes them, with no
 * topping. The scales leave the topping out.
 */
export function bandTopAndSize<R extends { scales: Map<string, number> }>(
  meals: readonly RebalanceMeal[],
  target: number,
  aim: Macros,
  places: readonly ToppingPlace[],
  options: readonly ToppingOption[],
  eater: ToppingEater,
  limits: BandLimits,
  size: (meals: RebalanceMeal[]) => R,
  used: ReadonlyMap<string, number> = new Map(),
  now?: ToppingChoice,
): { sized: R; topping: ToppingChoice | null } {
  const first = size([...meals]);
  const floor = carbFloor(eater.diet);
  const aimed = energyShares(aim);
  if (floor === null || floor <= 0 || aimed === null || places.length === 0 || target <= 0)
    return { sized: first, topping: null };
  const sharesOf = (held: Figures) => countedShares(countedMacros(eater.diet, held, held.fiber));
  const day = figuresOf(meals, first.scales);
  const before = sharesOf(day);
  if (before === null || before.carbs >= floor) return { sized: first, topping: null };
  const offOf = (calories: number) => Math.abs(calories - target) / target;
  const splitAt = Math.max(MACROS_OFF, dayDistance(before, aimed, eater));
  const targetAt = Math.max(REBALANCE_TOLERANCE, offOf(day.calories));
  const held = labelOf(meals, first.scales);
  const room: LabelRoom = {
    ...(limits.sugars !== null ? { sugars: limits.sugars - held.sugars } : {}),
    ...(limits.salt !== null ? { salt: limits.salt - held.salt } : {}),
  };
  const optionOf = new Map(options.map((option) => [option.topping.key, option]));
  /** The day sized with `choice` on it, where it passes. */
  const passing = (choice: ToppingChoice): R | null => {
    const place = places.find((one) => one.mealId === choice.mealId)!;
    const rows = [
      ...meals,
      toppingRow(choice.mealId, place.meal, optionOf.get(choice.key)!, choice.amount),
    ];
    const sized = size(rows);
    const after = figuresOf(rows, sized.scales);
    const shares = sharesOf(after);
    const label = labelOf(rows, sized.scales);
    if (
      shares === null ||
      shares.carbs <= before.carbs ||
      dayDistance(shares, aimed, eater) > splitAt ||
      offOf(after.calories) > targetAt ||
      !keepsLimit(limits.sugars, label.sugars, held.sugars) ||
      !keepsLimit(limits.salt, label.salt, held.salt)
    )
      return null;
    sized.scales.delete(toppingId(choice.mealId));
    return sized;
  };
  const nowPlace = now && places.find((one) => one.mealId === now.mealId);
  const nowOption = now && optionOf.get(now.key);
  if (
    now &&
    nowPlace &&
    nowOption &&
    carbToppingFits(nowOption, now.amount, nowPlace, eater, room)
  ) {
    const sized = passing(now);
    if (sized) return { sized, topping: now };
  }
  const tried = new Set<string>();
  const named = (choice: ToppingChoice) => `${choice.mealId}|${choice.key}|${choice.amount}`;
  if (now) tried.add(named(now));
  for (let turn = 0; turn < BAND_TRIES; turn += 1) {
    const choice = bestCarbTopping(day, target, aim, places, options, eater, used, room, (one) =>
      tried.has(named(one)),
    );
    if (choice === null) break;
    tried.add(named(choice));
    const sized = passing(choice);
    if (sized) return { sized, topping: choice };
  }
  return { sized: first, topping: null };
}

/**
 * A meal a run of the planner placed and sized, with the topping its plate is
 * given, if any, and the person's own plate of a shared dish served on one
 * where it is not the recipe's (`plateDay`).
 */
export type ToppedAssignment = SizedAssignment & {
  topping: { key: string; amount: number } | null;
  plate?: Plate;
};

/**
 * The meals a run of the planner placed and sized (`sizeAssignments`), each
 * day of them plated, topped and sized again: `plateDishOf` names the parts of
 * a shared dish served on a plate, whose plate for the person is chosen first
 * (`plateDay`), null for any other meal; `dishOf` names the traits of a meal
 * that is a place for a topping, null for one that is not, and the day is
 * topped and sized with its plates (`topAndSizeDay`); `eaterOn` is the person
 * as the check reads them on that day. The toppings of the six days before a
 * day count as what the person had of late. In a plan that wastes less,
 * `kitchen` holds the packs of the plans cooked together, which the plates
 * take from or give back to and the toppings are chosen by (`bestTopping`)
 * and taken from, day by day. A day of a diet whose carbohydrate is a band is
 * given its topping of carbohydrate last, on a shared meal still without one,
 * within `limits` (`bandTopAndSize`).
 */
export function topAssignments(
  days: readonly OptimizerDay[],
  recipes: readonly OptimizerRecipe[],
  sized: readonly SizedAssignment[],
  split: Macros,
  dishOf: (meal: SizedAssignment) => ToppingDish | null,
  options: readonly ToppingOption[],
  eaterOn: (dayIndex: number) => ToppingEater,
  kitchen?: PackKitchen,
  plateDishOf: (meal: SizedAssignment) => PlateDish | null = () => null,
  /**
   * The profile's limits of sugars and salt, which a day of a diet whose carbohydrate is a band keeps to with its topping
   * of carbohydrate (`bandTopAndSize`); left out, it is given none, as a plan made for grams that stand.
   */
  limits?: BandLimits,
): ToppedAssignment[] {
  const optionOf = new Map(options.map((option) => [option.topping.key, option]));
  const recipeOf = new Map(recipes.map((recipe) => [recipe.id, recipe]));
  const topped = new Map<
    SizedAssignment,
    { quantityScale: number; topping: ToppedAssignment['topping']; plate?: Plate }
  >();
  const given: { dayIndex: number; key: string }[] = [];
  days.forEach((day, dayIndex) => {
    const placed = sized.filter((meal) => meal.dayIndex === dayIndex);
    const places = placed.flatMap((meal) => {
      const dish = dishOf(meal);
      return dish ? [{ mealId: meal.slot, meal: meal.slot, dish }] : [];
    });
    const plating: PlatePlace[] = placed.flatMap((meal) => {
      const dish = plateDishOf(meal);
      return dish ? [{ mealId: meal.slot, dish }] : [];
    });
    if ((places.length === 0 || options.length === 0) && plating.length === 0) return;
    const rows = assignedDayMeals(day, placed, recipeOf);
    const aim = aimOfPlanned(day, split);
    const eater = eaterOn(dayIndex);
    const plates =
      plating.length > 0
        ? plateDay(
            rows,
            sizeDay(rows, day.dailyCalorieTarget, aim, eater.diet, eater.kinds).scales,
            plating,
            aim,
            eater,
          )
        : new Map<string, Plate>();
    const platingOf = new Map(plating.map((place) => [place.mealId, place]));
    // What a plate holds more or less of each ingredient comes out of the kitchen's packs, or goes back.
    if (kitchen)
      for (const meal of placed) {
        const plate = plates.get(meal.slot);
        const dish = platingOf.get(meal.slot)?.dish;
        if (!plate || !dish) continue;
        for (const [ingredientId, perServing] of recipeOf.get(meal.recipeId)?.amounts ?? []) {
          const part = dish.partOf.get(ingredientId) ?? 'rest';
          const by = shareOnPlate(plate, part) - 1;
          if (by !== 0)
            kitchen.take(
              ingredientId,
              dayIndex,
              perServing * meal.servings * meal.quantityScale * by,
            );
        }
      }
    const { scales, toppings } = topAndSizeDay(
      withPlates(rows, plates, platingOf),
      day.dailyCalorieTarget,
      aim,
      places,
      options,
      eater,
      given
        .filter((one) => one.dayIndex >= dayIndex - 6)
        .reduce(
          (had, one) => had.set(one.key, (had.get(one.key) ?? 0) + 1),
          new Map<string, number>(),
        ),
      kitchen
        ? (option, amount) =>
            option.pack ? kitchen.leavesMore(option.food.id, option.pack, dayIndex, amount) : 0
        : undefined,
      limits && banded(eater.diet) ? { limits } : undefined,
    );
    if (toppings.length === 0 && plates.size === 0) return;
    for (const choice of toppings) {
      given.push({ dayIndex, key: choice.key });
      const option = optionOf.get(choice.key);
      if (kitchen && option?.pack) kitchen.take(option.food.id, dayIndex, choice.amount);
    }
    for (const meal of placed) {
      const choice = toppings.find((one) => one.mealId === meal.slot);
      const plate = plates.get(meal.slot);
      topped.set(meal, {
        quantityScale: Math.round((scales.get(meal.slot) ?? meal.quantityScale) * 100) / 100,
        topping: choice ? { key: choice.key, amount: choice.amount } : null,
        ...(plate ? { plate } : {}),
      });
    }
  });
  return sized.map((meal) => {
    const change = topped.get(meal);
    return change ? { ...meal, ...change } : { ...meal, topping: null };
  });
}

/**
 * The meals a run of the planner placed and sized for a plan of one (`sizeAssignments`), each day of a diet whose
 * carbohydrate is a band with a floor above nothing given its topping of carbohydrate where it stays under that floor
 * (`bandTopAndSize`): on a meal `dishOf` names the traits of, sized as `sizeAssignments` sizes the day, within
 * `limits`; `eaterOn` is the person as the check reads them on that day. The toppings of the six days before a day
 * count as what the person had of late. In a plan that wastes less, a topping is taken from the packs of `kitchen`.
 * A plan of any other diet comes back as it was given.
 */
export function bandTopAssignments(
  days: readonly OptimizerDay[],
  recipes: readonly OptimizerRecipe[],
  sized: readonly SizedAssignment[],
  split: Macros,
  diet: string,
  dishOf: (meal: SizedAssignment) => ToppingDish | null,
  options: readonly ToppingOption[],
  eaterOn: (dayIndex: number) => ToppingEater,
  limits: BandLimits,
  kitchen?: PackKitchen,
): Omit<ToppedAssignment, 'plate'>[] {
  if (!banded(diet) || options.length === 0)
    return sized.map((meal) => ({ ...meal, topping: null }));
  const optionOf = new Map(options.map((option) => [option.topping.key, option]));
  const recipeOf = new Map(recipes.map((recipe) => [recipe.id, recipe]));
  const topped = new Map<
    SizedAssignment,
    { quantityScale: number; topping: ToppedAssignment['topping'] }
  >();
  const given: { dayIndex: number; key: string }[] = [];
  days.forEach((day, dayIndex) => {
    const placed = sized.filter((meal) => meal.dayIndex === dayIndex);
    const places = placed.flatMap((meal) => {
      const dish = dishOf(meal);
      return dish ? [{ mealId: meal.slot, meal: meal.slot, dish }] : [];
    });
    if (places.length === 0) return;
    const aim = aimOfPlanned(day, split);
    const eater = eaterOn(dayIndex);
    const { sized: daySized, topping } = bandTopAndSize(
      assignedDayMeals(day, placed, recipeOf),
      day.dailyCalorieTarget,
      aim,
      places,
      options,
      eater,
      limits,
      (rows) => sizeDay(rows, day.dailyCalorieTarget, aim, eater.diet, eater.kinds),
      given
        .filter((one) => one.dayIndex >= dayIndex - 6)
        .reduce(
          (had, one) => had.set(one.key, (had.get(one.key) ?? 0) + 1),
          new Map<string, number>(),
        ),
    );
    if (topping === null) return;
    given.push({ dayIndex, key: topping.key });
    const option = optionOf.get(topping.key);
    if (kitchen && option?.pack) kitchen.take(option.food.id, dayIndex, topping.amount);
    for (const meal of placed)
      topped.set(meal, {
        // To two places, as `sizeAssignments` gives them.
        quantityScale:
          Math.round((daySized.scales.get(meal.slot) ?? meal.quantityScale) * 100) / 100,
        topping: meal.slot === topping.mealId ? { key: topping.key, amount: topping.amount } : null,
      });
  });
  return sized.map((meal) => {
    const change = topped.get(meal);
    return change ? { ...meal, ...change } : { ...meal, topping: null };
  });
}

/**
 * The kinds of protein a day of a plan has no more meals of: as many of the
 * day's meals hold the kind as its limit for a day allows, or as many of some
 * seven days the day is one of as its limit for seven days allows.
 */
export function fullKindsOn(
  dayIndex: number,
  meals: readonly { dayIndex: number; recipeId: string }[],
  kindsOf: (recipeId: string) => readonly string[],
  limits: ReadonlyMap<string, { perDay?: number; perWeek?: number }>,
): Set<string> {
  const held = (kind: string, from: number, to: number): number =>
    meals.filter(
      (meal) =>
        meal.dayIndex >= from && meal.dayIndex <= to && kindsOf(meal.recipeId).includes(kind),
    ).length;
  const full = new Set<string>();
  for (const [kind, limit] of limits) {
    if (limit.perDay !== undefined && held(kind, dayIndex, dayIndex) >= limit.perDay)
      full.add(kind);
    else if (limit.perWeek !== undefined) {
      for (let start = Math.max(0, dayIndex - 6); start <= dayIndex; start += 1) {
        if (held(kind, start, start + 6) >= limit.perWeek) {
          full.add(kind);
          break;
        }
      }
    }
  }
  return full;
}
