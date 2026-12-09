// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What a swap of a meal's dish does to the packs of the plan's kitchen, as the plan counts them (`planPacks`), and the
 * order a swap offers dishes in by it.
 *
 * Pure.
 */
import type { MealSwapPackFood, MealSwapPacks, PlanPacks } from '@diet-app/shared';

/** Which way a dish moves the count of opened packs left more than a fifth full. */
export type PackStanding = MealSwapPacks['standing'];

/** The order a swap offers dishes in by their packs: those that close one first, those that leave one more last. */
export const PACK_ORDER: readonly PackStanding[] = ['closes', 'same', 'worsens'];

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
 * than a fifth full, and those of which more are; and which way the count of such packs goes.
 */
export function packEffect(before: PlanPacks, after: PlanPacks): MealSwapPacks {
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
  const difference = count(now) - count(was);
  return {
    standing: difference < 0 ? 'closes' : difference > 0 ? 'worsens' : 'same',
    closed: closed.sort(byName),
    opened: opened.sort(byName),
  };
}

/**
 * Of `candidates`, in their order, those of the first standing of `PACK_ORDER` any of them has (`standingOf`): those
 * that close a pack where any does, else those that leave the packs as they are, else every one.
 */
export function firstByPacks<T>(
  candidates: readonly T[],
  standingOf: (candidate: T) => PackStanding,
): T[] {
  for (const standing of PACK_ORDER) {
    const of = candidates.filter((candidate) => standingOf(candidate) === standing);
    if (of.length > 0) return of;
  }
  return [...candidates];
}

/**
 * The dish to offer, and what it does to the packs, as `full` counts it: `choose` picks of the dishes by their standings,
 * each dish standing as `quick` counts it, or as `full` did where it counted it. The dish chosen is counted fully; one
 * that comes out worse than it stood is weighed by what the full count found, and a dish is chosen again, until one
 * stands where its full count puts it, or better (a dish chosen again once counted fully). Without `full`, the quick
 * count is all there is to count, and the first dish chosen is offered.
 */
export async function chooseByPacks<T extends { id: string }, P extends { standing: PackStanding }>(
  choose: (standingOf: (dish: T) => PackStanding) => T,
  quick: (dish: T) => P | undefined,
  full: ((dish: T) => Promise<P>) | null,
): Promise<{ dish: T; packs: P | undefined }> {
  const counted = new Map<string, P>();
  const standingOf = (dish: T): PackStanding =>
    (counted.get(dish.id) ?? quick(dish))?.standing ?? 'same';
  for (;;) {
    const dish = choose(standingOf);
    const known = counted.get(dish.id);
    if (!full || known) return { dish, packs: known ?? quick(dish) };
    const stood = standingOf(dish);
    const packs = await full(dish);
    counted.set(dish.id, packs);
    if (PACK_ORDER.indexOf(packs.standing) <= PACK_ORDER.indexOf(stood)) return { dish, packs };
  }
}
