// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Swaps that use up what a plan opens.
 *
 * While a plan is filled the planner leans towards the packs it has opened, a
 * meal at a time and without looking back. This looks at the plan as it
 * stands: for every meal that may be given another recipe, whether one of the
 * recipes that may take its place leaves less of the packs that do not keep.
 * It finds what the fill could not see, and what swaps since have left.
 */
import { fitServings } from './optimizer.js';
import {
  packsLeftBeyondAccepted,
  packUse,
  SPOONFUL,
  type DailyNeeds,
  type Pack,
  type PackUse,
} from './packs.js';

/** A recipe that may take the place of a meal. */
export interface UseUpCandidate {
  recipeId: string;
  caloriesPerServing: number;
  /** What one serving takes of each ingredient, in the ingredient's own unit. */
  amounts: ReadonlyMap<string, number>;
}

/** Another meal of the cooking of a meal, still to be eaten: what the meal is given, this one is given with it. */
export interface UseUpCompanion {
  id: string;
  /** Its own day in the plan. */
  on: number;
  held: number;
  amounts: ReadonlyMap<string, number>;
  /** The recipes that may stand on it: of any other, it keeps the dish it holds. */
  takes: ReadonlySet<string>;
}

/** A meal of a plan that may be given another recipe. */
export interface UseUpMeal {
  id: string;
  recipeId: string;
  /** The day of the plan its ingredients are taken on, by its place among the days: the day the dish is cooked. */
  day: number;
  /** Its own day, where its dish is cooked before it. */
  on?: number;
  /** The energy the meal holds now: what a recipe in its place is sized to. */
  held: number;
  /** What the meal takes of each ingredient now. */
  amounts: ReadonlyMap<string, number>;
  candidates: readonly UseUpCandidate[];
  /** The other meals its dish is cooked for. */
  cookedWith?: readonly UseUpCompanion[];
}

/** What a menu buys in packs that do not keep, against what it uses, and how many of them it leaves more than a fifth of. */
export interface PackTally {
  bought: number;
  used: number;
  wasted: number;
}

export const tallyOf = (use: PackUse): PackTally => ({
  bought: use.bought,
  used: use.used,
  wasted: use.open.filter((pack) => pack.wasted).length,
});

/** What a change of a menu does to its packs. */
export interface PacksSpared {
  before: PackTally;
  after: PackTally;
  /**
   * Of the foods the menu leaves more than a fifth of a pack of: how much more of each the swap takes, and what is then
   * left of it in its packs, all of them together, and in how many of them.
   */
  takes: Map<string, { amount: number; left: number; packs: number }>;
  /** What is left beyond the accepted fifth after it, over all packs together, in packs. */
  beyond: number;
}

/** A recipe in the place of a meal, and what that does to the packs. */
export interface UseUpSwap extends PacksSpared {
  mealId: string;
  recipeId: string;
  /** The other meals of its cooking that take the recipe with it: what the swap does counts them. */
  with: readonly string[];
}

/** What a menu leaves of an ingredient in its packs, all of them together, and in how many of them. */
const leftOf = (use: PackUse, ingredientId: string): { left: number; packs: number } => {
  const open = use.open.filter((pack) => pack.ingredientId === ingredientId);
  return { left: open.reduce((sum, pack) => sum + pack.left, 0), packs: open.length };
};

/** A menu counted in packs: what it takes of each food each day, and what that comes to. */
export interface CountedMenu {
  needs: DailyNeeds;
  use: PackUse;
  /** What it leaves beyond the accepted fifth, over all packs together. */
  beyond: number;
}

/** A menu counted in packs, a rest a freezer would take among what it leaves: what uses it up is better than the freezer. */
export function countMenu(needs: DailyNeeds, packs: ReadonlyMap<string, Pack>): CountedMenu {
  const use = packUse(needs, packs, false);
  return { needs, use, beyond: packsLeftBeyondAccepted(use) };
}

/**
 * What a change of a menu from `now` to `then` spares of its packs; null where it takes less than a spoonful of a pack
 * off what is left beyond the accepted fifth, over all packs together: one that finishes a pack by opening another and
 * leaving as much of that is no gain.
 */
export function packsSpared(now: CountedMenu, then: CountedMenu): PacksSpared | null {
  if (now.beyond - then.beyond < SPOONFUL) return null;
  const totalOf = (needs: DailyNeeds, ingredientId: string): number =>
    (needs.get(ingredientId) ?? []).reduce((sum, amount) => sum + amount, 0);
  const takes: PacksSpared['takes'] = new Map();
  for (const { ingredientId, wasted } of now.use.open) {
    const more = totalOf(then.needs, ingredientId) - totalOf(now.needs, ingredientId);
    if (wasted && more > 1e-6)
      takes.set(ingredientId, { amount: more, ...leftOf(then.use, ingredientId) });
  }
  return { before: tallyOf(now.use), after: tallyOf(then.use), takes, beyond: then.beyond };
}

/** Amounts taken away from a day of a menu (`-1`), or added to it. */
interface Move {
  day: number;
  amounts: ReadonlyMap<string, number>;
  sign: 1 | -1;
}

/** `needs` after `moves`. */
function changed(needs: DailyNeeds, moves: readonly Move[]): Map<string, number[]> {
  const out = new Map([...needs].map(([id, row]) => [id, [...row]]));
  for (const { day, amounts, sign } of moves)
    for (const [ingredientId, amount] of amounts) {
      const row = out.get(ingredientId);
      if (row) row[day] = Math.max(0, row[day]! + sign * amount);
    }
  return out;
}

/** The first of the days of `meals`: the one a dish cooked for them all is cooked on. */
const firstDay = (meals: readonly { on: number }[]): number =>
  Math.min(...meals.map((meal) => meal.on));

/**
 * The swaps after which the menu leaves less of its packs, counted day by day
 * (`packsSpared`): one for a meal, the one that leaves the least first, `most`
 * at most. A dish cooked for several meals goes from all of them that may hold
 * the recipe, as a swap takes it, and is one swap, whichever of them it is found
 * for.
 *
 * `fixed` is what the meals that cannot be changed take on each of the plan's
 * `days` days (eaten, of days that have passed, the user's own, the toppings),
 * `packs` the pack of each ingredient whose opened pack does not keep. A recipe
 * is sized to what the meal holds, as a swap sizes it.
 */
export function useUpSwaps(
  meals: readonly UseUpMeal[],
  fixed: DailyNeeds,
  packs: ReadonlyMap<string, Pack>,
  days: number,
  most = 5,
): UseUpSwap[] {
  const needs = new Map<string, number[]>();
  const add = (ingredientId: string, day: number, amount: number): void => {
    if (!packs.has(ingredientId) || day < 0 || day >= days) return;
    let row = needs.get(ingredientId);
    if (!row) {
      row = Array.from({ length: days }, () => 0);
      needs.set(ingredientId, row);
    }
    row[day]! += amount;
  };
  for (const [ingredientId, row] of fixed)
    row.forEach((amount, day) => add(ingredientId, day, amount));
  // A candidate may take what no meal takes now: its row is there, empty, to be added to.
  for (const meal of meals) {
    for (const [ingredientId, amount] of meal.amounts) add(ingredientId, meal.day, amount);
    for (const candidate of meal.candidates)
      for (const ingredientId of candidate.amounts.keys()) add(ingredientId, meal.day, 0);
  }
  const now = countMenu(needs, packs);
  if (now.beyond <= 0) return [];
  // The packs of which more than a fifth are left now: what a swap is looked at for.
  const leftOpen = new Set(
    now.use.open.filter((pack) => pack.wasted).map((pack) => pack.ingredientId),
  );

  const found: UseUpSwap[] = [];
  for (const meal of meals) {
    let best: UseUpSwap | null = null;
    for (const candidate of meal.candidates) {
      if (candidate.recipeId === meal.recipeId) continue;
      // Only a recipe that takes from a pack that is left open can use one up.
      if (![...candidate.amounts.keys()].some((ingredientId) => leftOpen.has(ingredientId)))
        continue;
      const others = meal.cookedWith ?? [];
      const itself = { ...meal, on: meal.on ?? meal.day };
      const takers = [itself, ...others.filter((other) => other.takes.has(candidate.recipeId))];
      const keepers = others.filter((other) => !other.takes.has(candidate.recipeId));
      const cooked = firstDay(takers);
      const takenBy = ({ held }: { held: number }): Map<string, number> => {
        const servings = fitServings(candidate.caloriesPerServing, held);
        return new Map(
          [...candidate.amounts].map(([id, perServing]) => [id, perServing * servings]),
        );
      };
      // The meals that keep the dish are cooked for themselves where the one it was cooked at leaves it.
      const later =
        keepers.length > 0 && takers.some((taker) => taker.on === meal.day)
          ? firstDay(keepers)
          : null;
      const then = countMenu(
        changed(needs, [
          ...takers.flatMap((taker): Move[] => [
            { day: meal.day, amounts: taker.amounts, sign: -1 },
            { day: cooked, amounts: takenBy(taker), sign: 1 },
          ]),
          ...(later === null
            ? []
            : keepers.flatMap(({ amounts }): Move[] => [
                { day: meal.day, amounts, sign: -1 },
                { day: later, amounts, sign: 1 },
              ])),
        ]),
        packs,
      );
      const spared = packsSpared(now, then);
      if (!spared) continue;
      const { beyond, after } = spared;
      const better =
        best === null ||
        beyond < best.beyond - 1e-9 ||
        (Math.abs(beyond - best.beyond) <= 1e-9 &&
          (after.bought < best.after.bought ||
            (after.bought === best.after.bought && candidate.recipeId < best.recipeId)));
      if (better)
        best = {
          ...spared,
          mealId: meal.id,
          recipeId: candidate.recipeId,
          with: takers.slice(1).map((taker) => taker.id),
        };
    }
    if (best) found.push(best);
  }
  // Among equals the meal that comes first in the plan, as the sort keeps their order.
  const said = new Set<string>();
  return found
    .sort(leastLeftFirst)
    .filter((swap) => {
      if (said.has(swap.mealId)) return false;
      for (const id of [swap.mealId, ...swap.with]) said.add(id);
      return true;
    })
    .slice(0, most);
}

/** The change that leaves the least of the packs first, and among equals the one that buys the least. */
export const leastLeftFirst = (a: PacksSpared, b: PacksSpared): number =>
  a.beyond - b.beyond || a.after.bought - b.after.bought;
