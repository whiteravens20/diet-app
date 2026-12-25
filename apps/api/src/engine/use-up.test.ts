// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { packUse, type Pack } from './packs.js';
import { tallyOf, useUpSwaps, type UseUpCandidate, type UseUpMeal } from './use-up.js';

/** Beef in packs of 500 g that keep two days once opened, feta in packs of 200 g for four days, yogurt in tubs of 400 g for a week. */
const PACKS = new Map<string, Pack>([
  ['beef', { size: 500, keepDays: 2 }],
  ['feta', { size: 200, keepDays: 4 }],
  ['yogurt', { size: 400, keepDays: 7 }],
]);
/** The plans here are of four days. */
const DAYS = 4;
const amounts = (of: Record<string, number>): Map<string, number> => new Map(Object.entries(of));
const recipe = (
  recipeId: string,
  caloriesPerServing: number,
  of: Record<string, number>,
): UseUpCandidate => ({ recipeId, caloriesPerServing, amounts: amounts(of) });
const meal = (
  id: string,
  recipeId: string,
  held: number,
  of: Record<string, number>,
  candidates: UseUpCandidate[] = [],
  day = 0,
): UseUpMeal => ({ id, recipeId, day, held, amounts: amounts(of), candidates });
/** What meals that cannot be changed take of each ingredient on each day, given as `[day, amount]`. */
const daily = (needs: Record<string, [number, number][]>) =>
  new Map(
    Object.entries(needs).map(([id, list]) => {
      const row = Array.from({ length: DAYS }, () => 0);
      for (const [day, amount] of list) row[day]! += amount;
      return [id, row];
    }),
  );
const NOTHING = new Map<string, number[]>();

describe('the swaps that use up what a plan opens', () => {
  /** A dinner of beef that takes 180 g of a pack of 500, and a lunch of lentils that could be beef as well. */
  const beefDinner = meal('dinner-1', 'beef-pasta', 700, { beef: 180, pasta: 90 });
  const beefBowl = recipe('beef-bowl', 700, { beef: 240, rice: 80 });
  const lentilLunch = (candidates: UseUpCandidate[]) =>
    meal('lunch-2', 'lentil-soup', 700, { lentils: 90 }, candidates);

  it('are the recipes that take from a pack the menu leaves more than a fifth of', () => {
    const [swap, ...others] = useUpSwaps(
      [beefDinner, lentilLunch([beefBowl, recipe('veg-curry', 700, { rice: 90 })])],
      NOTHING,
      PACKS,
      DAYS,
    );

    expect(others).toEqual([]);
    expect(swap).toMatchObject({ mealId: 'lunch-2', recipeId: 'beef-bowl', with: [] });
    // 180 g of 500 were used: with the bowl 420 g are, and the pack counts as used.
    expect(swap!.before).toEqual({ bought: 500, used: 180, wasted: 1 });
    expect(swap!.after).toEqual({ bought: 500, used: 420, wasted: 0 });
    expect([...swap!.takes]).toEqual([['beef', { amount: 240, left: 80, packs: 1 }]]);
  });

  it('add up what is left in every pack of a food, and say in how many of them', () => {
    // A second pack of beef is opened on the last day, once the first no longer keeps.
    const [swap] = useUpSwaps(
      [beefDinner, lentilLunch([beefBowl])],
      daily({ beef: [[3, 100]] }),
      PACKS,
      DAYS,
    );

    // 80 g are left of the first pack, 400 g of the second.
    expect(swap!.takes.get('beef')).toEqual({ amount: 240, left: 480, packs: 2 });
  });

  it('leave no pack open where the recipe takes all that was left', () => {
    const [swap] = useUpSwaps(
      [beefDinner, lentilLunch([recipe('beef-stew', 700, { beef: 320 })])],
      NOTHING,
      PACKS,
      DAYS,
    );

    expect(swap!.takes.get('beef')).toEqual({ amount: 320, left: 0, packs: 0 });
  });

  it('size the recipe to what the meal holds, as a swap does', () => {
    // A lunch of 875 kcal takes a serving and a quarter of the bowl: 300 g of beef.
    const [swap] = useUpSwaps(
      [beefDinner, meal('lunch-2', 'lentil-soup', 875, { lentils: 110 }, [beefBowl])],
      NOTHING,
      PACKS,
      DAYS,
    );

    expect(swap!.after).toEqual({ bought: 500, used: 480, wasted: 0 });
    expect(swap!.takes.get('beef')).toEqual({ amount: 300, left: 20, packs: 1 });
  });

  it('are none where the menu leaves no pack more than a fifth full', () => {
    const used = meal('dinner-1', 'beef-pasta', 700, { beef: 420 });

    expect(useUpSwaps([used, lentilLunch([beefBowl])], NOTHING, PACKS, DAYS)).toEqual([]);
    expect(useUpSwaps([], NOTHING, PACKS, DAYS)).toEqual([]);
  });

  it('leave out a swap that finishes one pack by opening another and leaving as much of that', () => {
    // The feta salad would take the feta that is left, and open a tub of yogurt for a spoonful of it.
    const fetaBreakfast = meal('breakfast-1', 'feta-toast', 400, { feta: 60 });
    const salad = recipe('feta-yogurt-salad', 700, { feta: 110, yogurt: 60 });

    expect(useUpSwaps([fetaBreakfast, lentilLunch([salad])], NOTHING, PACKS, DAYS)).toEqual([]);
  });

  it('count what the swap takes away with the recipe that leaves: a meal that held the pack does not use it up by leaving', () => {
    // The only beef of the menu is the dinner's: another beef dish in its place changes nothing.
    const dinner = meal('dinner-1', 'beef-pasta', 700, { beef: 180 }, [
      recipe('beef-stew', 700, { beef: 190 }),
    ]);

    expect(useUpSwaps([dinner], NOTHING, PACKS, DAYS)).toEqual([]);
  });

  it('count what the meals that cannot be changed take', () => {
    // Yesterday's dinner, eaten, opened the beef: today's lunch can still use it.
    const today = meal('lunch-2', 'lentil-soup', 700, { lentils: 90 }, [beefBowl], 1);
    const [swap] = useUpSwaps([today], daily({ beef: [[0, 180]] }), PACKS, DAYS);

    expect(swap).toMatchObject({
      mealId: 'lunch-2',
      recipeId: 'beef-bowl',
      before: { used: 180, wasted: 1 },
      after: { used: 420, wasted: 0 },
    });
  });

  it('give one swap for a meal, the one that leaves the least, and the meals in the order of what is left', () => {
    const feta = meal('breakfast-1', 'feta-toast', 400, { feta: 40 });
    const lunch = lentilLunch([recipe('beef-wrap', 700, { beef: 120 }), beefBowl]);
    const snack = meal('snack-2', 'apple', 300, { apple: 180 }, [
      recipe('feta-plate', 300, { feta: 110 }),
    ]);

    const swaps = useUpSwaps([beefDinner, feta, lunch, snack], NOTHING, PACKS, DAYS);

    // The bowl takes more of the beef than the wrap; the plate brings the feta to three quarters.
    expect(swaps.map((swap) => [swap.mealId, swap.recipeId])).toEqual([
      ['snack-2', 'feta-plate'],
      ['lunch-2', 'beef-bowl'],
    ]);
    expect(swaps[0]!.before).toEqual(swaps[1]!.before);
  });

  it('count a pack only while it keeps: three days after it was opened another meal of beef opens a new one', () => {
    // The dinner of the first day opened the beef; a lunch of the fourth comes after the pack is thrown away.
    const late = meal('lunch-4', 'lentil-soup', 700, { lentils: 90 }, [beefBowl], 3);
    const early = meal('lunch-2', 'lentil-soup', 700, { lentils: 90 }, [beefBowl], 1);

    expect(useUpSwaps([beefDinner, late], NOTHING, PACKS, DAYS)).toEqual([]);
    expect(useUpSwaps([beefDinner, early], NOTHING, PACKS, DAYS)).toHaveLength(1);
  });

  it('give no more than asked for', () => {
    const lunches = Array.from({ length: 8 }, (_, index) =>
      meal(`lunch-${index}`, 'lentil-soup', 700, { lentils: 90 }, [beefBowl]),
    );

    expect(useUpSwaps([beefDinner, ...lunches], NOTHING, PACKS, DAYS)).toHaveLength(5);
    expect(useUpSwaps([beefDinner, ...lunches], NOTHING, PACKS, DAYS, 2)).toHaveLength(2);
  });

  describe('of a dish cooked for several meals', () => {
    /** A pot of lentils for a lunch of the second day and a dinner of the third, each with what may take its place. */
    const pot = (takes: readonly string[], ...candidates: UseUpCandidate[]): UseUpMeal[] => {
      const lunch = { id: 'lunch-2', on: 1, held: 700, amounts: amounts({ lentils: 90 }) };
      const dinner = { ...lunch, id: 'dinner-3', on: 2 };
      return [
        { ...lunch, recipeId: 'lentil-soup', day: 1, candidates, cookedWith: [dinner] },
        { ...dinner, recipeId: 'lentil-soup', day: 1, candidates, cookedWith: [lunch] },
      ].map((one) => ({
        ...one,
        cookedWith: one.cookedWith.map((other) => ({ ...other, takes: new Set(takes) })),
      }));
    };
    const wrap = recipe('beef-wrap', 700, { beef: 120 });

    it('count it on every meal that takes it, and are one swap', () => {
      const swaps = useUpSwaps([beefDinner, ...pot(['beef-wrap'], wrap)], NOTHING, PACKS, DAYS);

      expect(swaps).toHaveLength(1);
      expect(swaps[0]).toMatchObject({ mealId: 'lunch-2', with: ['dinner-3'] });
      // Two wraps take 240 g of the 320 left.
      expect([...swaps[0]!.takes]).toEqual([['beef', { amount: 240, left: 80, packs: 1 }]]);
    });

    it('are none where the meals together open another pack and leave as much of that', () => {
      // One bowl would bring the pack to four fifths; two take 480 g, and 340 g of a second pack would be left.
      expect(
        useUpSwaps([beefDinner, ...pot(['beef-bowl'], beefBowl)], NOTHING, PACKS, DAYS),
      ).toEqual([]);
    });

    it('leave the dish to a meal the recipe may not stand on, which is then cooked for itself', () => {
      const [swap] = useUpSwaps([beefDinner, ...pot([], beefBowl)], NOTHING, PACKS, DAYS);
      expect(swap).toMatchObject({ mealId: 'lunch-2', with: [] });
      expect([...swap!.takes]).toEqual([['beef', { amount: 240, left: 80, packs: 1 }]]);

      // The pot opened the feta at the lunch, where a snack of the first day had it open: the dinner that keeps the dish
      // opens it again a day later, within the four days it keeps.
      const withFeta = pot([], beefBowl).map((one) => ({
        ...one,
        amounts: amounts({ feta: 40 }),
        cookedWith: one.cookedWith!.map((other) => ({ ...other, amounts: amounts({ feta: 40 }) })),
      }));
      const [kept] = useUpSwaps([beefDinner, ...withFeta], daily({ feta: [[0, 60]] }), PACKS, DAYS);
      expect(kept).toMatchObject({ mealId: 'lunch-2', with: [] });
      expect(kept!.after).toEqual({ bought: 700, used: 520, wasted: 1 });
    });
  });

  it('never offer a meal the recipe it holds', () => {
    const dinner = meal('dinner-1', 'beef-pasta', 700, { beef: 180 });
    const again = meal('dinner-2', 'beef-bowl', 700, { beef: 20, rice: 80 }, [beefBowl]);

    expect(useUpSwaps([dinner, again], NOTHING, PACKS, DAYS)).toEqual([]);
  });
});

describe('what a menu buys in packs, in three numbers', () => {
  it('is what it buys, what it uses, and how many packs it leaves more than a fifth of', () => {
    expect(
      tallyOf(packUse(daily({ beef: [[0, 180]], feta: [[0, 170]], yogurt: [[0, 100]] }), PACKS)),
    ).toEqual({
      bought: 1100,
      used: 450,
      wasted: 2,
    });
  });
});
