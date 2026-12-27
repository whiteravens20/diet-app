// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Deterministic quantity rebalancer.
 *
 * After a plan edit changes a day's total (a swap, a custom meal, an ingredient
 * substitution), the day may drift away from its calorie target. This module
 * brings it back **by changing the portions of the unchecked, non-custom meals
 * only** — it never swaps a meal and never invents macros, so the menu the user
 * approved stays intact (product invariant). Custom meals (user-entered macros)
 * and eaten meals are pinned.
 *
 * `sizeDay` sizes the meals of one day, apart from each other where that brings
 * the day nearer its macros. `rebalanceDays` shares what days are off by among
 * the days of a plan.
 *
 * Pure and deterministic: same inputs → same scales. No randomness, no I/O.
 */
import { KCAL_PER_GRAM, type MacroKinds, type Macros, type MealType } from '@diet-app/shared';
import {
  SERVING_MAX,
  SERVING_MIN,
  type OptimizerAssignment,
  type OptimizerDay,
  type OptimizerRecipe,
} from './optimizer.js';
import { countedMacros, KINDS_PULL } from './nutrition.js';

export interface RebalanceMeal {
  id: string;
  /** Calories per *baseline* serving (recipe.caloriesPerServing or custom kcal). */
  calories: number;
  /** The optimiser/swap baseline serving count. */
  servings: number;
  /** Current rebalancer multiplier (effective amount = servings * quantityScale). */
  quantityScale: number;
  /** Pinned out of the rebalance set: custom meal, eaten meal, or a locked day. */
  locked: boolean;
  /**
   * The most its scale may come to, where something else than the serving's bounds holds it: what a pot cooked already
   * holds for a meal eaten from it. Left out where nothing does.
   */
  mostScale?: number;
  /**
   * The least its scale may come to, where something else than the serving's bounds holds it: a dish the change of its
   * day to a training day keeps at least the portion it had. Left out where nothing does.
   */
  leastScale?: number;
  /** Grams of protein, fat and carbohydrate in a baseline serving. Left out: the meal is not sized for them. */
  macros?: Macros;
  /**
   * The known fibre of the catalogue's foods in a baseline serving, which a diet whose carbohydrate is a ceiling takes
   * off (`countedMacros`): none for a meal of the user's own, nor for what a product's label says.
   */
  fiber: number;
  /**
   * The time of day it is eaten at: a meal of the day, and what is eaten with it (the rests of packs it finishes, its
   * topping). Left out for what stays on the day by itself, such as its diary.
   */
  slot?: MealType;
  /**
   * The sugars and salt a baseline serving holds, in grams, as far as its foods say them: what a day's limits of a
   * label are kept by where it is given a topping (`bandTopAndSize`). The sizing reads nothing of it. Left out: none.
   */
  label?: { sugars: number; salt: number };
}

type Feasibility = 'in-window' | 'best-effort';

export interface RebalanceResult {
  /** New quantityScale per meal id (unchanged meals keep their current scale). */
  scales: Map<string, number>;
  feasibility: Feasibility;
}

/** The window a plan holds a day to: within ±10% of its target it is on target. */
export const REBALANCE_TOLERANCE = 0.1;

/**
 * The most a meal grows past the portion the plan gave it (`servings`), in any
 * change of its day: twice that portion. What a day needs past it is left for
 * other days, not put into one plate.
 */
const GROWTH_MAX = 2;

/**
 * The least a meal shrinks to in any change of its day: half the portion the plan gave it, as it grows to twice that
 * at most. A smaller plate is no meal; what a day cannot take off its meals within it stays over the day's target.
 */
const SHRINK_MIN = 0.5;

/** The largest scale a meal may take: the serving's bound, twice the plan's portion, and what its pot holds for it. */
const highestScale = (m: RebalanceMeal) =>
  Math.min(SERVING_MAX / m.servings, GROWTH_MAX, m.mostScale ?? Infinity);

/**
 * The smallest scale a meal may take: the serving's bound, half the plan's portion, and what holds it besides
 * (`leastScale`), under its largest.
 */
const lowestScale = (m: RebalanceMeal) =>
  Math.min(highestScale(m), Math.max(SERVING_MIN / m.servings, SHRINK_MIN, m.leastScale ?? 0));

const effectiveKcal = (m: RebalanceMeal, scale: number) => m.calories * m.servings * scale;

const totalKcal = (meals: RebalanceMeal[], scales: Map<string, number>) =>
  meals.reduce((s, m) => s + effectiveKcal(m, scales.get(m.id) ?? m.quantityScale), 0);

const within = (value: number, target: number, tolerance: number) =>
  Math.abs(value - target) <= tolerance * target;

/** What a time of day holds at these portions, in kcal: its meal and what is eaten with it. */
const kcalAt = (
  meals: readonly RebalanceMeal[],
  slot: MealType,
  scales: ReadonlyMap<string, number>,
) =>
  meals
    .filter((m) => m.slot === slot)
    .reduce((sum, m) => sum + effectiveKcal(m, scales.get(m.id) ?? m.quantityScale), 0);

/**
 * How far dinner stands above lunch at these portions, in kcal: zero or less where it does not, and zero on a day
 * without both. Lunch is the day's main meal, as the planner shares the day out (`SLOT_WEIGHT`): sizing keeps dinner
 * no larger than it wherever lunch can take more.
 */
function dinnerLead(meals: readonly RebalanceMeal[], scales: ReadonlyMap<string, number>): number {
  if (!meals.some((m) => m.slot === 'lunch') || !meals.some((m) => m.slot === 'dinner')) return 0;
  return kcalAt(meals, 'dinner', scales) - kcalAt(meals, 'lunch', scales);
}

/** The one meal of a time of day that sizing may change: none where there is no such meal, or more than one. */
function movableAt(meals: readonly RebalanceMeal[], slot: MealType): RebalanceMeal | undefined {
  const free = meals.filter(
    (m) => m.slot === slot && !m.locked && m.calories > 0 && m.servings > 0,
  );
  return free.length === 1 ? free[0] : undefined;
}

/**
 * Dinner brought down to lunch where it stands above it, whatever left it so (a lunch that could not hold its part of
 * the day, a dish swapped in): half the difference moves from dinner to lunch, as far as lunch's portion may grow and
 * dinner's may shrink. The day's energy stays what it was.
 */
function dinnerToLunch(
  meals: readonly RebalanceMeal[],
  scales: Map<string, number>,
): Map<string, number> {
  const lead = dinnerLead(meals, scales);
  const lunch = movableAt(meals, 'lunch');
  const dinner = movableAt(meals, 'dinner');
  if (lead <= 0 || !lunch || !dinner) return scales;
  const perLunch = lunch.calories * lunch.servings;
  const perDinner = dinner.calories * dinner.servings;
  const moved = Math.min(
    lead / 2,
    (highestScale(lunch) - scales.get(lunch.id)!) * perLunch,
    (scales.get(dinner.id)! - lowestScale(dinner)) * perDinner,
  );
  if (moved <= 0) return scales;
  const next = new Map(scales);
  next.set(lunch.id, scales.get(lunch.id)! + moved / perLunch);
  next.set(dinner.id, scales.get(dinner.id)! - moved / perDinner);
  return next;
}

/**
 * Water-filling solver: distribute `target` across `meals` by giving every
 * unlocked meal a single uniform factor of the plan's portion, or of the scale
 * `from` gives it, clamping any meal whose effective servings would leave the
 * [SERVING_MIN, SERVING_MAX] band, or grow past `GROWTH_MAX` times the plan's
 * portion or shrink under `SHRINK_MIN` of it, and redistributing the residual
 * among the rest. Where an even share would take some past their most and
 * others under their least, a pass settles only the side that comes to more:
 * what it takes or leaves may bring the other back within its bounds.
 * Converges in at most `flex.length` passes. Locked meals keep their current
 * scale. Returns the closest feasible scale map.
 */
function solve(
  meals: RebalanceMeal[],
  target: number,
  from: (meal: RebalanceMeal) => number = () => 1,
): Map<string, number> {
  const scales = new Map(meals.map((m) => [m.id, m.quantityScale]));
  const lockedKcal = meals
    .filter((m) => m.locked)
    .reduce((s, m) => s + effectiveKcal(m, scales.get(m.id)!), 0);

  let active = meals.filter((m) => !m.locked && m.calories > 0 && m.servings > 0);
  let remaining = target - lockedKcal;

  while (active.length > 0) {
    const base = active.reduce((s, m) => s + effectiveKcal(m, from(m)), 0);
    const f = remaining / base;
    const clamped = (m: RebalanceMeal) =>
      Math.min(highestScale(m), Math.max(lowestScale(m), f * from(m)));
    /** What its bounds add to a meal's even share, in kcal: less than nothing where they take off it. */
    const moved = new Map(active.map((m) => [m.id, effectiveKcal(m, clamped(m) - f * from(m))]));

    const outside = active.filter((m) => moved.get(m.id) !== 0);
    if (outside.length === 0) {
      for (const m of active) scales.set(m.id, f * from(m));
      break;
    }

    const together = outside.reduce((s, m) => s + moved.get(m.id)!, 0);
    const settled = outside.filter((m) => together === 0 || together > 0 === moved.get(m.id)! > 0);
    for (const m of settled) {
      scales.set(m.id, clamped(m));
      remaining -= effectiveKcal(m, clamped(m));
    }
    active = active.filter((m) => !settled.includes(m));
  }

  return scales;
}

/** How far a meal may go from the portion that shares the day evenly, either way, to bring the day nearer its macros. */
const MACRO_BAND = 0.25;
/** The moves between two meals that are tried, as shares of the day's target: the larger first. */
const MACRO_STEPS = [0.04, 0.02, 0.01, 0.005] as const;
/** What a move has to bring the day nearer its macros, as a share of its target: less is not worth an odder portion. */
const MACRO_GAIN = 0.002;

/**
 * A day this near its target, as a share of it, is on it, and stays as it is
 * unless sizing would bring its macros nearer by more than `NOTHING_MUCH`: the
 * portions of a plan are rounded, and a meal is not moved for what rounding does.
 */
const ON_TARGET = 0.02;
const NOTHING_MUCH = 0.01;

/** Whether a day of `kcal` is on its `target` (`ON_TARGET`): a day a plan keeps as it is (`sizeDay`'s `keepOnTarget`). */
export const onTarget = (kcal: number, target: number): boolean => within(kcal, target, ON_TARGET);

/**
 * How far what a day holds is from what it aims at, in kcal of protein, fat and carbohydrate, as its kinds have it
 * (`MacroKinds`): above a least and under a most counts `KINDS_PULL` of what the other way does. Without kinds every
 * macro is an aim.
 */
export const energyAway = (held: Macros, aim: Macros, kinds: MacroKinds | null = null): number =>
  KCAL_PER_GRAM.protein * awayBy(held.protein - aim.protein, kinds?.protein) +
  KCAL_PER_GRAM.fat * awayBy(held.fat - aim.fat, kinds?.fat) +
  KCAL_PER_GRAM.carbs * awayBy(held.carbs - aim.carbs, kinds?.carbs);

/** How far a macro `by` grams off its aim is, by its kind. */
const awayBy = (by: number, kind: MacroKinds[keyof MacroKinds] | undefined): number =>
  kind === 'least'
    ? Math.max(0, -by) + KINDS_PULL * Math.max(0, by)
    : kind === 'most'
      ? Math.max(0, by) + KINDS_PULL * Math.max(0, -by)
      : Math.abs(by);

/** What a day holds of protein, fat and carbohydrate at these portions. */
function heldBy(meals: RebalanceMeal[], scales: Map<string, number>): Macros {
  const held: Macros = { protein: 0, fat: 0, carbs: 0 };
  for (const m of meals) {
    if (!m.macros) continue;
    const amount = m.servings * scales.get(m.id)!;
    held.protein += m.macros.protein * amount;
    held.fat += m.macros.fat * amount;
    held.carbs += m.macros.carbs * amount;
  }
  return held;
}

/**
 * From portions that share the day evenly, move energy from one meal to another
 * while that brings the day nearer `aim`. The day's energy stays what it was, a
 * meal stays within `MACRO_BAND` of where it began, within the bounds of a
 * serving and of its growth, and a meal that is pinned, or that says nothing of
 * its macros, stays. No move leaves dinner further above lunch (`dinnerLead`).
 * Nearer is as the day's kinds judge it (`energyAway`).
 */
function evenOutMacros(
  meals: RebalanceMeal[],
  even: Map<string, number>,
  aim: Macros,
  target: number,
  kinds: MacroKinds | null = null,
): Map<string, number> {
  const scales = new Map(even);
  const free = meals.filter((m) => !m.locked && m.calories > 0 && m.servings > 0 && m.macros);
  if (free.length < 2) return scales;
  const bounds = new Map(
    free.map((m) => {
      const start = even.get(m.id)!;
      return [
        m.id,
        {
          lowest: Math.max(lowestScale(m), start * (1 - MACRO_BAND)),
          highest: Math.min(highestScale(m), start * (1 + MACRO_BAND)),
        },
      ];
    }),
  );
  const held = heldBy(meals, scales);
  /** What the day holds once `kcal` of energy moved from one meal to another. */
  const movedTo = (from: RebalanceMeal, to: RebalanceMeal, kcal: number): Macros => {
    const less = kcal / from.calories;
    const more = kcal / to.calories;
    return {
      protein: held.protein - from.macros!.protein * less + to.macros!.protein * more,
      fat: held.fat - from.macros!.fat * less + to.macros!.fat * more,
      carbs: held.carbs - from.macros!.carbs * less + to.macros!.carbs * more,
    };
  };
  /** Whether moving `kcal` from one meal to another would leave dinner above lunch, and further than it stands. */
  const widensDinnerLead = (from: RebalanceMeal, to: RebalanceMeal, kcal: number): boolean => {
    if (!meals.some((m) => m.slot === 'lunch')) return false;
    const by =
      (to.slot === 'dinner' ? kcal : 0) -
      (from.slot === 'dinner' ? kcal : 0) +
      (from.slot === 'lunch' ? kcal : 0) -
      (to.slot === 'lunch' ? kcal : 0);
    return by > 0 && dinnerLead(meals, scales) + by > 0;
  };
  for (const step of MACRO_STEPS) {
    const kcal = step * target;
    for (;;) {
      let best: { from: RebalanceMeal; to: RebalanceMeal; after: Macros } | null = null;
      let nearest = energyAway(held, aim, kinds) - MACRO_GAIN * target;
      for (const from of free) {
        const lower = scales.get(from.id)! - kcal / (from.calories * from.servings);
        if (lower < bounds.get(from.id)!.lowest) continue;
        for (const to of free) {
          if (to === from) continue;
          const higher = scales.get(to.id)! + kcal / (to.calories * to.servings);
          if (higher > bounds.get(to.id)!.highest) continue;
          if (widensDinnerLead(from, to, kcal)) continue;
          const after = movedTo(from, to, kcal);
          const away = energyAway(after, aim, kinds);
          if (away < nearest) {
            nearest = away;
            best = { from, to, after };
          }
        }
      }
      if (best === null) break;
      scales.set(
        best.from.id,
        scales.get(best.from.id)! - kcal / (best.from.calories * best.from.servings),
      );
      scales.set(
        best.to.id,
        scales.get(best.to.id)! + kcal / (best.to.calories * best.to.servings),
      );
      Object.assign(held, best.after);
    }
  }
  return scales;
}

/**
 * Size the meals of a day that are not pinned: together they come to what is
 * left of `target`, within that each takes the portion that brings the day
 * nearest `aim`, and dinner comes no larger than lunch where lunch can take it
 * (`dinnerToLunch`). A day that is on its target already, with nothing much to
 * gain for its macros or for its dinner, stays as it is: a portion does not
 * change for less, so a day asked again stays. `best-effort` flags a day that
 * the bounds of a serving keep outside the window (e.g. a huge custom meal that
 * overshoots the target alone). `kinds` are how the day's macros are judged
 * (`energyAway`): those the planner held, none for aims alone.
 */
export function sizeDay(
  day: RebalanceMeal[],
  target: number,
  aim: Macros,
  dietType: string,
  kinds: MacroKinds | null = null,
  /** A day on its target stays as it is, whatever its macros and its dinner: a plan's own choice (`keepsOnTarget`). */
  keepOnTarget = false,
): RebalanceResult {
  const meals = countedMeals(day, dietType);
  const sized = dinnerToLunch(
    meals,
    evenOutMacros(meals, solve(meals, target), aim, target, kinds),
  );
  const now = new Map(meals.map((m) => [m.id, m.quantityScale]));
  const stays =
    within(totalKcal(meals, now), target, ON_TARGET) &&
    (keepOnTarget ||
      (energyAway(heldBy(meals, now), aim, kinds) <=
        energyAway(heldBy(meals, sized), aim, kinds) + NOTHING_MUCH * target &&
        Math.max(0, dinnerLead(meals, now)) - Math.max(0, dinnerLead(meals, sized)) <=
          NOTHING_MUCH * target));
  const scales = stays ? now : sized;
  return {
    scales,
    feasibility: within(totalKcal(meals, scales), target, REBALANCE_TOLERANCE)
      ? 'in-window'
      : 'best-effort',
  };
}

/**
 * Bring a day back to its `target` with its meals in the proportions they are in: each that is not pinned takes the
 * same factor of its present portion, within its bounds. For a day whose dishes stay and which something small beside
 * them moved, a rest of a pack that came or went: `sizeDay` chooses every portion anew, and with that undoes what the
 * portions were chosen for, such as the packs a plan that wastes less closes. A day on its target stays as it is, and
 * so does one that is no further from it than it was before what moved brought it `moved` kcal, or took them from it:
 * a plan gives the rests on top of its sized days, and leaves some of them over their target by that much.
 */
export function sizeInProportion(
  meals: RebalanceMeal[],
  target: number,
  moved: number,
): RebalanceResult {
  const now = new Map(meals.map((m) => [m.id, m.quantityScale]));
  const kcal = totalKcal(meals, now);
  const stays =
    onTarget(kcal, target) || Math.abs(kcal - target) <= Math.abs(kcal - moved - target);
  const scales = stays ? now : solve(meals, target, (m) => m.quantityScale);
  return {
    scales,
    feasibility: within(totalKcal(meals, scales), target, REBALANCE_TOLERANCE)
      ? 'in-window'
      : 'best-effort',
  };
}

/** The meals of a day with their macros as its diet counts them (`countedMacros`): what sizing holds against the aim. */
function countedMeals(meals: readonly RebalanceMeal[], dietType: string): RebalanceMeal[] {
  return meals.map((m) =>
    m.macros ? { ...m, macros: countedMacros(dietType, m.macros, m.fiber) } : m,
  );
}

/** A meal a run of the planner placed, with the factor that sizes it on its day. */
export type SizedAssignment = OptimizerAssignment & { quantityScale: number };

/** What a planned day aims at of protein, fat and carbohydrate, in grams: its own aim, or the plan's split of its target. */
export function aimOfPlanned(day: OptimizerDay, split: Macros): Macros {
  const target = day.dailyCalorieTarget;
  return (
    day.macroAim ?? {
      protein: (target * split.protein) / KCAL_PER_GRAM.protein,
      fat: (target * split.fat) / KCAL_PER_GRAM.fat,
      carbs: (target * split.carbs) / KCAL_PER_GRAM.carbs,
    }
  );
}

/**
 * The meals of a planned day as its sizing counts them: what stays on it from
 * its diary, locked, and the meals placed on it, each by its time of day.
 */
export function assignedDayMeals(
  day: OptimizerDay,
  placed: readonly OptimizerAssignment[],
  recipeOf: ReadonlyMap<string, OptimizerRecipe>,
): RebalanceMeal[] {
  return [
    ...(day.kept ?? []).map((meal, index) => ({
      id: `kept:${index}`,
      calories: meal.calories,
      servings: 1,
      quantityScale: 1,
      locked: true,
      ...(meal.macros ? { macros: meal.macros } : {}),
      fiber: meal.fiber,
      label: {
        sugars: (meal.label?.sugars?.grams ?? 0) + (meal.apart?.grams.sugars ?? 0),
        salt: (meal.label?.salt?.grams ?? 0) + (meal.apart?.grams.salt ?? 0),
      },
    })),
    ...placed.map((meal) => {
      const recipe = recipeOf.get(meal.recipeId)!;
      return {
        id: meal.slot,
        slot: meal.slot,
        calories: recipe.caloriesPerServing,
        servings: meal.servings,
        quantityScale: 1,
        locked: false,
        macros: {
          protein: recipe.proteinPerServing,
          fat: recipe.fatPerServing,
          carbs: recipe.carbsPerServing,
        },
        fiber: recipe.fiberPerServing,
        label: {
          sugars: recipe.nutrients?.sugars.grams ?? 0,
          salt: recipe.nutrients?.salt.grams ?? 0,
        },
      };
    }),
  ];
}

/**
 * What a run of the planner placed, with the meals of each day sized as
 * `sizeDay` sizes them: to what is left of the day's target once the meals that
 * stay on it are counted, and within that for the split the plan aims at. The
 * servings stay what the planner gave; the factor is what any later change of
 * the day starts from as well, so that a day sized again comes to the same.
 */
export function sizeAssignments(
  days: readonly OptimizerDay[],
  recipes: readonly OptimizerRecipe[],
  assignments: readonly OptimizerAssignment[],
  split: Macros,
  dietType: string,
  kinds: MacroKinds | null = null,
): SizedAssignment[] {
  const recipeOf = new Map(recipes.map((recipe) => [recipe.id, recipe]));
  const sized = new Map<OptimizerAssignment, number>();
  days.forEach((day, dayIndex) => {
    const placed = assignments.filter((meal) => meal.dayIndex === dayIndex);
    if (placed.length === 0) return;
    const { scales } = sizeDay(
      assignedDayMeals(day, placed, recipeOf),
      day.dailyCalorieTarget,
      aimOfPlanned(day, split),
      dietType,
      kinds,
    );
    for (const meal of placed) sized.set(meal, scales.get(meal.slot)!);
  });
  // To two places: nobody weighs out the third, and what a meal shows is rounded anyway.
  return assignments.map((meal) => ({
    ...meal,
    quantityScale: Math.round((sized.get(meal) ?? 1) * 100) / 100,
  }));
}

export interface DayToRebalance {
  target: number;
  /** The day's meals; none for a day the user skips. */
  meals: RebalanceMeal[];
  /** What the day aims at of protein, fat and carbohydrate, in grams: what is moved on it keeps to that. */
  aim?: Macros;
  /** The day's diet, by which its carbohydrate is counted against `aim` (`countedMacros`). */
  dietType: string;
  /** How the day's macros are judged against `aim` (`energyAway`); none for aims alone. */
  kinds?: MacroKinds | null;
}

export interface DaysRebalanceResult extends RebalanceResult {
  /**
   * The kcal the days are still off by after everything that can move has
   * moved: positive when more was eaten than the targets allow, negative when
   * less. Zero when the other days took it all.
   */
  unabsorbed: number;
}

/**
 * Rebalance a run of days together, in two steps.
 *
 *  1. A day that is outside its window is brought back with its own meals. A
 *     day inside its window is not touched.
 *  2. What such a day could not absorb itself (its meals were eaten, or would
 *     go under the smallest serving) is spread over the other days, each of
 *     which gives in proportion to the room it has inside its own window. So
 *     no day that was inside its window is taken out of it.
 *
 * A day without meals is one the user skips: it is neither a target to fill
 * nor a day to test. `in-window` says that every day with meals ended inside
 * its own window; `unabsorbed` is what the days could not make up for.
 */
export function rebalanceDays(
  days: DayToRebalance[],
  tolerance: number = REBALANCE_TOLERANCE,
): DaysRebalanceResult {
  const live = days.filter((d) => d.meals.length > 0);
  const scales = new Map(live.flatMap((d) => d.meals).map((m) => [m.id, m.quantityScale]));
  const total = (d: DayToRebalance) => totalKcal(d.meals, scales);
  const inside = (d: DayToRebalance) => within(total(d), d.target, tolerance);
  /** Solve one day against `target` with the scales it has now, and keep the result. */
  const settle = (d: DayToRebalance, target: number): void => {
    const now = countedMeals(d.meals, d.dietType).map((m) => ({
      ...m,
      quantityScale: scales.get(m.id)!,
    }));
    const even = solve(now, target);
    const sized = dinnerToLunch(
      now,
      d.aim ? evenOutMacros(now, even, d.aim, target, d.kinds ?? null) : even,
    );
    for (const [id, scale] of sized) scales.set(id, scale);
  };

  if (live.every(inside)) return { scales, feasibility: 'in-window', unabsorbed: 0 };

  const outside = live.filter((d) => !inside(d));
  for (const d of outside) settle(d, d.target);

  // What the days that are still outside could not make up for themselves.
  const stillOutside = outside.filter((d) => !inside(d));
  let left = stillOutside.reduce((sum, d) => sum + (total(d) - d.target), 0);
  if (stillOutside.length > 0 && Math.abs(left) > 1e-9) {
    const over = left > 0;
    // The room a day has: how far it can move towards the edge of its own window.
    const givers = live
      .filter(
        (d) =>
          !stillOutside.includes(d) &&
          d.meals.some((m) => !m.locked && m.calories > 0 && m.servings > 0),
      )
      .map((d) => ({
        day: d,
        room: over ? total(d) - d.target * (1 - tolerance) : d.target * (1 + tolerance) - total(d),
      }))
      .filter((giver) => giver.room > 1e-9);
    const room = givers.reduce((sum, giver) => sum + giver.room, 0);
    const taken = Math.min(Math.abs(left), room);
    for (const { day, room: own } of givers) {
      const before = total(day);
      settle(day, before - (over ? 1 : -1) * taken * (own / room));
      left -= before - total(day);
    }
  }

  return {
    scales,
    feasibility: live.every(inside) ? 'in-window' : 'best-effort',
    unabsorbed: Math.abs(left) < 1e-6 ? 0 : left,
  };
}
