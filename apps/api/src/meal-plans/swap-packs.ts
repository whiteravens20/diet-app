// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What a swap of a meal's dish does to the packs of the plan's kitchen, as the plan counts them (`planPacks`), and the
 * order a swap offers dishes in by it.
 *
 * Pure.
 */
import type { MealSwapPackFood, MealSwapPacks, PlanPacks } from '@diet-app/shared';

/**
 * What a dish does to the packs (`packEffect`): how many more opened ones it leaves more than a fifth full, or fewer
 * (under nought), and of which foods.
 */
export interface PackEffect extends Pick<MealSwapPacks, 'closed' | 'opened'> {
  more: number;
}

/**
 * The place a dish takes among those a swap may offer, by what it does to the packs, the least first: that of a dish
 * that closes one, then that of a dish that leaves them as they are, then by how many more it leaves opened.
 */
export const packRank = (packs: Pick<PackEffect, 'more'> | undefined): number =>
  Math.max(packs?.more ?? 0, -1);

/**
 * At most how many dishes an offer counts fully, each count as long as the swap itself. Of 880 offers measured without
 * it 8 counted more, up to 34, and 3 of them came to a better dish by it.
 */
export const MOST_COUNTED = 6;

/** Of a count of packs, the opened packs left more than a fifth full, by food: how many of them. */
function wastedOf(packs: PlanPacks): Map<string, MealSwapPackFood & { count: number }> {
  const wasted = new Map<string, MealSwapPackFood & { count: number }>();
  for (const pack of packs.open) {
    if (!pack.wasted) continue;
    const food = wasted.get(pack.ingredientId);
    if (food) food.count += 1;
    else
      wasted.set(pack.ingredientId, { ingredientId: pack.ingredientId, name: pack.name, count: 1 });
  }
  return wasted;
}

/**
 * What going from the packs `before` to the packs `after` does: the foods of which fewer opened packs are left more
 * than a fifth full, and those of which more are; and how many more such packs there are in all.
 */
export function packEffect(before: PlanPacks, after: PlanPacks): PackEffect {
  const was = wastedOf(before);
  const now = wastedOf(after);
  const count = (foods: ReadonlyMap<string, { count: number }>): number =>
    [...foods.values()].reduce((sum, food) => sum + food.count, 0);
  const closed: MealSwapPackFood[] = [];
  const opened: MealSwapPackFood[] = [];
  for (const [ingredientId, food] of was)
    if ((now.get(ingredientId)?.count ?? 0) < food.count)
      closed.push({ ingredientId, name: food.name });
  for (const [ingredientId, food] of now)
    if (food.count > (was.get(ingredientId)?.count ?? 0))
      opened.push({ ingredientId, name: food.name });
  const byName = (a: MealSwapPackFood, b: MealSwapPackFood) =>
    a.name.localeCompare(b.name) || (a.ingredientId < b.ingredientId ? -1 : 1);
  return {
    more: count(now) - count(was),
    closed: closed.sort(byName),
    opened: opened.sort(byName),
  };
}

/** What a dish does to the packs, as an offer says it. */
export const saidOfPacks = ({ more, closed, opened }: PackEffect): MealSwapPacks => ({
  standing: more < 0 ? 'closes' : more > 0 ? 'worsens' : 'same',
  closed,
  opened,
});

/**
 * Of `candidates`, in their order, those of the least rank any of them has (`packRank`): those that close a pack where
 * any does, else those that leave the packs as they are, else those that leave the fewest more opened.
 */
export function firstByPacks<T>(candidates: readonly T[], rankOf: (candidate: T) => number): T[] {
  const least = Math.min(...candidates.map(rankOf));
  return candidates.filter((candidate) => rankOf(candidate) === least);
}

/**
 * The dishes of `offered` an offer picks among, by what each does to the packs (`rankOf`) and by the day: `nearest`
 * gives of a list the dishes that bring the day nearest what it aims at. In a plan that wastes less or nothing the packs
 * come first: of all the dishes, those that close a pack, or else those that leave the packs as they are, and of these
 * the nearest. Where every dish leaves another pack opened, and in any other plan, the day comes first: of the nearest,
 * those that do best by the packs.
 */
export function byPacksAndDay<T>(
  offered: readonly T[],
  nearest: (dishes: readonly T[]) => T[],
  rankOf: (dish: T) => number,
  wastesLess: boolean,
): T[] {
  return wastesLess && offered.some((dish) => rankOf(dish) <= 0)
    ? nearest(firstByPacks(offered, rankOf))
    : firstByPacks(nearest(offered), rankOf);
}

/**
 * The dish to offer, and what it does to the packs, as `full` counts it: `choose` picks of the dishes by their ranks
 * (`packRank`), each dish ranked as `quick` counts it, or as `full` did where it counted it. The dish chosen is counted
 * fully; one that comes out worse than it stood is ranked by what the full count found, and a dish is chosen again, until
 * one stands where its full count puts it, or better (a dish chosen again once counted fully). A full count takes as long
 * as the swap itself: after `MOST_COUNTED` of them the best of those counted is offered. Without `full`, the quick count
 * is all there is to count, and the first dish chosen is offered.
 */
export async function chooseByPacks<T extends { id: string }, P extends { more: number }>(
  choose: (rankOf: (dish: T) => number) => T,
  quick: (dish: T) => P | undefined,
  full: ((dish: T) => Promise<P>) | null,
): Promise<{ dish: T; packs: P | undefined }> {
  const counted = new Map<string, { dish: T; packs: P }>();
  const pick = (): T => choose((one) => packRank(counted.get(one.id)?.packs ?? quick(one)));
  if (!full) {
    const dish = pick();
    return { dish, packs: quick(dish) };
  }
  while (counted.size < MOST_COUNTED) {
    const dish = pick();
    const known = counted.get(dish.id);
    if (known) return known;
    const packs = await full(dish);
    counted.set(dish.id, { dish, packs });
    if (packRank(packs) <= packRank(quick(dish))) return { dish, packs };
  }
  return [...counted.values()].reduce((best, one) =>
    packRank(one.packs) < packRank(best.packs) ? one : best,
  );
}
