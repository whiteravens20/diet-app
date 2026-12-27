// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import {
  rebalanceDays as rebalanceDaysOn,
  sizeAssignments as sizeAssignmentsOn,
  sizeDay as sizeDayOn,
  sizeInProportion,
  type RebalanceMeal,
  type DayToRebalance,
} from './rebalance.js';
import type { OptimizerAssignment, OptimizerDay, OptimizerRecipe } from './optimizer.js';

function meal(
  id: string,
  calories: number,
  opts: Partial<Omit<RebalanceMeal, 'id' | 'calories'>> = {},
): RebalanceMeal {
  return {
    id,
    calories,
    servings: opts.servings ?? 1,
    quantityScale: opts.quantityScale ?? 1,
    locked: opts.locked ?? false,
    ...(opts.macros ? { macros: opts.macros } : {}),
    ...(opts.slot ? { slot: opts.slot } : {}),
    ...(opts.mostScale !== undefined ? { mostScale: opts.mostScale } : {}),
    ...(opts.leastScale !== undefined ? { leastScale: opts.leastScale } : {}),
    fiber: opts.fiber ?? 0,
  };
}

// These sizings are of a diet that counts all of its carbohydrate, where fibre changes nothing; a ceiling's count has
// its own tests below.
const sizeDay = (meals: RebalanceMeal[], target: number, aim: Parameters<typeof sizeDayOn>[2]) =>
  sizeDayOn(meals, target, aim, 'balanced');
const sizeAssignments = (
  days: Parameters<typeof sizeAssignmentsOn>[0],
  recipes: Parameters<typeof sizeAssignmentsOn>[1],
  assignments: Parameters<typeof sizeAssignmentsOn>[2],
  split: Parameters<typeof sizeAssignmentsOn>[3],
) => sizeAssignmentsOn(days, recipes, assignments, split, 'balanced');
/** A day to rebalance whose diet counts all of its carbohydrate, unless it says otherwise. */
type Day = Omit<DayToRebalance, 'dietType'> & { dietType?: string };
const rebalanceDays = (days: Day[], tolerance?: number) =>
  rebalanceDaysOn(
    days.map((day) => ({ dietType: 'balanced', ...day })),
    tolerance,
  );

/** A day that aims at nothing in particular: only its energy counts. */
const NO_AIM = { protein: 0, fat: 0, carbs: 0 };

const dayKcal = (meals: RebalanceMeal[], scales: Map<string, number>) =>
  meals.reduce((s, m) => s + m.calories * m.servings * (scales.get(m.id) ?? m.quantityScale), 0);

describe('sizing the meals of a day', () => {
  it('shrinks a meal to half the plate the plan gave it at least, and leaves the day over its target rather than less', () => {
    // An eaten breakfast, the rest of a pot of two portions at dinner, and a lunch the plan gave three servings of:
    // half a serving would be a sixth of its plate.
    const meals = [
      meal('breakfast', 700, { locked: true }),
      meal('lunch', 150, { servings: 3 }),
      meal('dinner', 400, { locked: true, quantityScale: 2 }),
    ];

    const { scales, feasibility } = sizeDay(meals, 1520, NO_AIM);

    expect(scales.get('lunch')).toBe(0.5);
    expect(dayKcal(meals, scales)).toBeCloseTo(1725, 5);
    expect(feasibility).toBe('best-effort');
  });

  it('brings a day inside the ±10% window to its target as well', () => {
    const meals = [meal('a', 700), meal('b', 700), meal('c', 650)]; // 2050 vs 2000 → 2.5%
    const { scales, feasibility } = sizeDay(meals, 2000, NO_AIM);
    expect(feasibility).toBe('in-window');
    expect(dayKcal(meals, scales)).toBeCloseTo(2000, 5);
  });

  it('scales unlocked meals down to pull an over-target day back into the window', () => {
    const meals = [meal('a', 1000), meal('b', 1000), meal('c', 1000)]; // 3000 vs 2000 → +50%
    const { scales, feasibility } = sizeDay(meals, 2000, NO_AIM);
    expect(feasibility).toBe('in-window');
    expect(dayKcal(meals, scales)).toBeCloseTo(2000, 5);
    // uniform factor preserves relative proportions
    expect(scales.get('a')).toBeCloseTo(2 / 3, 5);
    expect(scales.get('a')).toBeCloseTo(scales.get('b')!, 5);
  });

  it('scales unlocked meals up to close a deficit (the ±20% case)', () => {
    const meals = [meal('a', 800), meal('b', 800)]; // 1600 vs 2000 → -20%
    const { scales, feasibility } = sizeDay(meals, 2000, NO_AIM);
    expect(feasibility).toBe('in-window');
    expect(dayKcal(meals, scales)).toBeCloseTo(2000, 5);
  });

  it('pins eaten / custom meals and only scales the rest', () => {
    const meals = [meal('eaten', 1300, { locked: true }), meal('flex', 1000)]; // 2300 vs 2000 → +15% (outside): eaten fixed at 1300, flex must become 700
    const { scales, feasibility } = sizeDay(meals, 2000, NO_AIM);
    expect(feasibility).toBe('in-window');
    expect(scales.get('eaten')).toBe(1); // untouched
    expect(scales.get('flex')).toBeCloseTo(0.7, 5);
    expect(dayKcal(meals, scales)).toBeCloseTo(2000, 5);
  });

  it('returns best-effort when an impossible gap cannot be closed', () => {
    // A 2600 kcal locked custom meal already overshoots a 2000 target; the lone
    // flex meal can only scale down to SERVING_MIN (0.5), never below zero.
    const meals = [meal('huge', 2600, { locked: true }), meal('flex', 600)];
    const { scales, feasibility } = sizeDay(meals, 2000, NO_AIM);
    expect(feasibility).toBe('best-effort');
    expect(scales.get('flex')).toBeCloseTo(0.5, 5); // clamped to the floor
    expect(dayKcal(meals, scales)).toBeGreaterThan(2000 * 1.1);
  });

  it('is a no-op (best-effort) when every meal on the day is locked', () => {
    const meals = [meal('a', 1500, { locked: true }), meal('b', 1500, { locked: true })];
    const { scales, feasibility } = sizeDay(meals, 2000, NO_AIM);
    expect(feasibility).toBe('best-effort');
    expect([...scales.values()]).toEqual([1, 1]);
  });

  it('respects the per-meal serving clamp and redistributes the residual', () => {
    // 'big' starts at 2 servings → capped at 1.5× (3.0 servings); 'small' at 0.5 → capped at 2×, twice the
    // plan's portion (1 serving), though a serving would let it reach 3. A 1900 target makes 'big' clamp, and
    // 'small' absorbs the residual.
    const meals = [meal('big', 500, { servings: 2 }), meal('small', 500, { servings: 0.5 })];
    const { scales, feasibility } = sizeDay(meals, 1900, NO_AIM);
    expect(2 * scales.get('big')!).toBeCloseTo(3, 5);
    expect(0.5 * scales.get('small')!).toBeCloseTo(0.8, 5);
    expect(feasibility).toBe('in-window');
    // 3500 is out of reach: both clamp, 'small' at twice its portion, landing best-effort.
    const out = sizeDay(meals, 3500, NO_AIM);
    expect(2 * out.scales.get('big')!).toBeCloseTo(3, 5);
    expect(0.5 * out.scales.get('small')!).toBeCloseTo(1, 5);
    expect(out.feasibility).toBe('best-effort');
  });

  it('gives what a meal at its most cannot take to one held at its least, which can still grow', () => {
    // The breakfast is eaten and the lunch is all its pot holds. The dinner has grown to one and a half of its portion,
    // which a day made a training day leaves it at least; the day aims at 160 kcal more than it holds. An even share
    // would take the lunch past its most and the dinner under its least at once.
    const meals = [
      meal('breakfast', 500, { locked: true }),
      meal('lunch', 800, { mostScale: 1, leastScale: 1 }),
      meal('dinner', 400, { quantityScale: 1.5, leastScale: 1.5 }),
    ];
    const { scales } = sizeDay(meals, 2060, NO_AIM);

    expect(dayKcal(meals, scales)).toBeCloseTo(2060, 5);
    expect(scales.get('lunch')).toBe(1);
    expect(scales.get('dinner')).toBeCloseTo(1.9, 5);
  });

  it('takes what a meal at its least cannot give from one past its most, which can still shrink', () => {
    // The supper is at the least a serving may be, and the lunch's pot gives it six tenths of its portion at most.
    const meals = [meal('lunch', 500, { mostScale: 0.6 }), meal('supper', 400, { servings: 0.5 })];
    const { scales } = sizeDay(meals, 480, NO_AIM);

    expect(dayKcal(meals, scales)).toBeCloseTo(480, 5);
    expect(scales.get('supper')).toBe(1);
    expect(scales.get('lunch')).toBeCloseTo(0.56, 5);
  });

  it('grows no meal past what its pot holds for it, and gives the rest of the day to the others', () => {
    // A breakfast eaten from a pot cooked already: its pot holds a portion and a half of it.
    const meals = [
      meal('pot', 400, { servings: 1, quantityScale: 1, mostScale: 1.5, slot: 'breakfast' }),
      meal('lunch', 700, { slot: 'lunch' }),
      meal('dinner', 600, { slot: 'dinner' }),
    ];
    const { scales, feasibility } = sizeDay(meals, 2600, NO_AIM);

    expect(scales.get('pot')).toBeLessThanOrEqual(1.5 + 1e-9);
    expect(dayKcal(meals, scales)).toBeCloseTo(2600, 5);
    expect(feasibility).toBe('in-window');
    // Without its pot, the same day grows it past that.
    const free = sizeDay(
      meals.map(({ mostScale: _, ...one }) => one),
      2600,
      NO_AIM,
    );
    expect(free.scales.get('pot')).toBeGreaterThan(1.5);
  });

  it("takes no meal under the least it is held at, and gives the day's more to the others", () => {
    // A day made a training day: 1700 → 2000 kcal, its protein kept at 90 g, fat and carbohydrate taking the rest.
    const aim = { protein: 90, fat: 75, carbs: 241 };
    const dishes = (least?: number) => [
      meal('porridge', 400, {
        macros: { protein: 10, fat: 10, carbs: 65 },
        slot: 'breakfast',
        leastScale: least,
      }),
      meal('salad', 700, {
        macros: { protein: 20, fat: 30, carbs: 80 },
        slot: 'lunch',
        leastScale: least,
      }),
      meal('chicken', 600, {
        macros: { protein: 60, fat: 25, carbs: 30 },
        slot: 'dinner',
        leastScale: least,
      }),
    ];
    // Free, the dish rich in protein gives some of its portion to the others.
    const free = sizeDay(dishes(), 2000, aim);
    expect(free.scales.get('chicken')).toBeLessThan(1);
    // Held at the portions they had, none of them takes less, and the day still comes to its target.
    const held = sizeDay(dishes(1), 2000, aim);
    for (const id of ['porridge', 'salad', 'chicken'])
      expect(held.scales.get(id)).toBeGreaterThanOrEqual(1 - 1e-9);
    expect(dayKcal(dishes(1), held.scales)).toBeCloseTo(2000, 0);
  });

  it('grows no meal past twice the portion the plan gave it, and says the day is short', () => {
    // Breakfast and lunch eaten; a training day asks 2600 kcal: dinner alone would have to go from 600 to 1300.
    const meals = [
      meal('breakfast', 500, { locked: true }),
      meal('lunch', 700, { locked: true }),
      meal('dinner', 600),
    ];
    const { scales, feasibility } = sizeDay(meals, 2600, NO_AIM);
    expect(scales.get('dinner')).toBeCloseTo(2, 5);
    expect(dayKcal(meals, scales)).toBeCloseTo(2400, 5);
    expect(feasibility).toBe('in-window');
    const short = sizeDay(meals, 3000, NO_AIM);
    expect(short.scales.get('dinner')).toBeCloseTo(2, 5);
    expect(short.feasibility).toBe('best-effort');
  });
});

describe('sizing the meals of a day for its macros', () => {
  // One meal nearly all protein, one nearly all carbohydrate, one nearly all fat, each 600 kcal a serving.
  const lean = { protein: 130, fat: 3, carbs: 5 };
  const starch = { protein: 10, fat: 2, carbs: 135 };
  const rich = { protein: 3, fat: 64, carbs: 3 };
  const day = () => [
    meal('lean', 600, { macros: lean }),
    meal('starch', 600, { macros: starch }),
    meal('rich', 600, { macros: rich }),
  ];
  const held = (meals: RebalanceMeal[], scales: Map<string, number>) =>
    meals.reduce(
      (sum, one) => {
        const amount = one.servings * scales.get(one.id)!;
        return {
          protein: sum.protein + one.macros!.protein * amount,
          fat: sum.fat + one.macros!.fat * amount,
          carbs: sum.carbs + one.macros!.carbs * amount,
        };
      },
      { protein: 0, fat: 0, carbs: 0 },
    );
  // What the day comes to with every meal at the same portion, and a target that wants more protein.
  const aim = { protein: 190, fat: 55, carbs: 130 };
  const away = (macros: { protein: number; fat: number; carbs: number }) =>
    4 * Math.abs(macros.protein - aim.protein) +
    9 * Math.abs(macros.fat - aim.fat) +
    4 * Math.abs(macros.carbs - aim.carbs);

  it('gives the meal that holds what the day lacks more of the same energy', () => {
    const meals = day();
    const even = sizeDay(
      meals.map(({ macros: _macros, ...rest }) => rest),
      1800,
      aim,
    ).scales;
    const { scales } = sizeDay(meals, 1800, aim);

    expect(scales.get('lean')!).toBeGreaterThan(even.get('lean')!);
    expect(away(held(meals, scales))).toBeLessThan(away(held(meals, even)) - 10);
    expect(dayKcal(meals, scales)).toBeCloseTo(1800, 5);
  });

  it('moves no meal more than a quarter from the portion that shares the day evenly', () => {
    const meals = day();
    const { scales } = sizeDay(meals, 1800, { protein: 400, fat: 0, carbs: 0 });

    for (const one of meals) {
      expect(scales.get(one.id)!).toBeGreaterThanOrEqual(0.75 - 1e-9);
      expect(scales.get(one.id)!).toBeLessThanOrEqual(1.25 + 1e-9);
    }
  });

  it('counts what a pinned meal holds, and leaves it alone', () => {
    const meals = [
      meal('eaten', 600, { locked: true, macros: rich, quantityScale: 1 }),
      meal('lean', 600, { macros: lean }),
      meal('starch', 600, { macros: starch }),
    ];
    const { scales } = sizeDay(meals, 1800, { protein: 200, fat: 64, carbs: 100 });

    expect(scales.get('eaten')).toBe(1);
    expect(scales.get('lean')!).toBeGreaterThan(scales.get('starch')!);
    expect(dayKcal(meals, scales)).toBeCloseTo(1800, 5);
  });

  it('stays inside the bounds of a serving', () => {
    const meals = [
      meal('lean', 600, { macros: lean, servings: 2.9 }),
      meal('starch', 600, { macros: starch, servings: 0.55 }),
    ];
    const { scales } = sizeDay(meals, 2070, { protein: 900, fat: 0, carbs: 0 });

    expect(2.9 * scales.get('lean')!).toBeLessThanOrEqual(3 + 1e-9);
    expect(0.55 * scales.get('starch')!).toBeGreaterThanOrEqual(0.5 - 1e-9);
  });

  it('sizes a day the same however often it is asked, whatever portions it had', () => {
    const meals = day();
    const first = sizeDay(meals, 1800, aim).scales;
    const again = sizeDay(
      meals.map((one) => ({ ...one, quantityScale: first.get(one.id)! })),
      1800,
      aim,
    ).scales;

    for (const one of meals) expect(again.get(one.id)!).toBeCloseTo(first.get(one.id)!, 9);
  });

  it('leaves a day on its target as it is where its macros have nothing much to gain', () => {
    const meals = [
      meal('a', 600, { macros: lean, quantityScale: 1.01 }),
      meal('b', 600, { macros: lean, quantityScale: 0.98 }),
    ];
    const { scales } = sizeDay(meals, 1200, { protein: 260, fat: 6, carbs: 10 });

    expect(scales.get('a')).toBe(1.01);
    expect(scales.get('b')).toBe(0.98);
  });

  it('shares a day evenly where nothing would bring it nearer', () => {
    const meals = [meal('a', 600, { macros: lean }), meal('b', 600, { macros: lean })];
    const { scales } = sizeDay(meals, 1200, { protein: 260, fat: 6, carbs: 10 });

    expect(scales.get('a')).toBeCloseTo(1, 9);
    expect(scales.get('b')).toBeCloseTo(1, 9);
  });

  it('leaves one meal to what is left of the target', () => {
    const meals = [meal('only', 600, { macros: lean })];
    const { scales } = sizeDay(meals, 900, aim);

    expect(scales.get('only')).toBeCloseTo(1.5, 9);
  });
});

describe('a day of a plan that wastes less', () => {
  // A low-carb day of 2280 kcal, as its plan closed its packs: breakfast eaten, lunch rich, dinner lean.
  const day = (): RebalanceMeal[] => [
    meal('breakfast', 345, {
      servings: 1.75,
      quantityScale: 1.04,
      locked: true,
      slot: 'breakfast',
      macros: { protein: 23, fat: 27, carbs: 4 },
    }),
    meal('lunch', 639, {
      servings: 1.5,
      slot: 'lunch',
      macros: { protein: 30, fat: 54, carbs: 15 },
    }),
    meal('dinner', 286, {
      servings: 2.5,
      slot: 'dinner',
      macros: { protein: 32, fat: 15, carbs: 6 },
    }),
  ];
  const aim = { protein: 171, fat: 152, carbs: 57 };

  it('keeps a day on its target as it is, where a plan made as usual moves energy into the dish its macros lack', () => {
    const usual = sizeDayOn(day(), 2280, aim, 'low_carb').scales;
    expect(usual.get('lunch')).toBeLessThan(1);
    expect(usual.get('dinner')).toBeGreaterThan(1);

    const kept = sizeDayOn(day(), 2280, aim, 'low_carb', null, true).scales;
    expect(kept.get('lunch')).toBe(1);
    expect(kept.get('dinner')).toBe(1);
  });

  it('sizes a day off its target as a plan made as usual does', () => {
    const over = day().map((one) => (one.id === 'lunch' ? { ...one, quantityScale: 1.3 } : one));

    const kept = sizeDayOn(over, 2280, aim, 'low_carb', null, true).scales;

    expect(dayKcal(over, kept)).toBeCloseTo(2280, 0);
    expect(kept).toEqual(sizeDayOn(over, 2280, aim, 'low_carb').scales);
  });
});

describe('a day whose dishes stay and which something small beside them moved', () => {
  it('gives every portion the same part of what it is', () => {
    // 400, 840 and 600 kcal on a day of 2024: each a tenth more.
    const meals = [
      meal('breakfast', 500, { quantityScale: 0.8 }),
      meal('lunch', 700, { quantityScale: 1.2 }),
      meal('dinner', 600),
    ];

    const { scales, feasibility } = sizeInProportion(meals, 2024, -100);

    expect(scales.get('breakfast')).toBeCloseTo(0.88, 9);
    expect(scales.get('lunch')).toBeCloseTo(1.32, 9);
    expect(scales.get('dinner')).toBeCloseTo(1.1, 9);
    expect(feasibility).toBe('in-window');
  });

  it('stays as it is on its target', () => {
    // 1840 kcal of 1870, 1.6 % under it.
    const meals = [
      meal('breakfast', 500, { quantityScale: 0.8 }),
      meal('lunch', 700, { quantityScale: 1.2 }),
      meal('dinner', 600),
    ];

    const { scales, feasibility } = sizeInProportion(meals, 1870, -30);

    expect([...scales.values()]).toEqual([0.8, 1.2, 1]);
    expect(feasibility).toBe('in-window');
  });

  it('stays as it is off its target where what moved brought it nearer', () => {
    // A plan left the day at 2087 kcal of 2000 with its rests of packs; one of 40 kcal has gone.
    const meals = [
      meal('rests', 47, { locked: true }),
      meal('breakfast', 500, { quantityScale: 0.8 }),
      meal('lunch', 700, { quantityScale: 1.2 }),
      meal('dinner', 760),
    ];

    const { scales } = sizeInProportion(meals, 2000, -40);

    expect([...scales.values()]).toEqual([1, 0.8, 1.2, 1]);
  });

  it('is brought back where what moved took it past its target, further than it was', () => {
    // From 2042 kcal of 2000 to 1942.
    const meals = [
      meal('breakfast', 500, { quantityScale: 0.8 }),
      meal('lunch', 700, { quantityScale: 1.2 }),
      meal('dinner', 702),
    ];

    const { scales } = sizeInProportion(meals, 2000, -100);

    expect(dayKcal(meals, scales)).toBeCloseTo(2000, 5);
  });

  it('counts what is pinned and moves only the rest of it', () => {
    // The rests of packs, a breakfast eaten, and 1440 kcal that have to come down to 1340.
    const meals = [
      meal('rests', 60, { locked: true }),
      meal('breakfast', 500, { locked: true }),
      meal('lunch', 700, { quantityScale: 1.2 }),
      meal('dinner', 600),
    ];

    const { scales } = sizeInProportion(meals, 1900, 60);

    expect(scales.get('rests')).toBe(1);
    expect(scales.get('breakfast')).toBe(1);
    expect(scales.get('lunch')! / scales.get('dinner')!).toBeCloseTo(1.2, 9);
    expect(dayKcal(meals, scales)).toBeCloseTo(1900, 5);
  });

  it('keeps every portion within its bounds, and leaves what they hold back to the others', () => {
    // A fifth more would take the first past twice what the plan gave it: it stops there, and the second takes the rest.
    const meals = [
      meal('lunch', 400, { quantityScale: 1.9 }),
      meal('dinner', 400, { quantityScale: 0.8 }),
    ];

    const { scales } = sizeInProportion(meals, 1296, -50);

    expect(scales.get('lunch')).toBe(2);
    expect(scales.get('dinner')).toBeCloseTo(1.24, 9);
  });

  it('says where the portions cannot bring it near', () => {
    const meals = [
      meal('breakfast', 900, { locked: true }),
      meal('lunch', 900, { locked: true }),
      meal('dinner', 400),
    ];

    const { scales, feasibility } = sizeInProportion(meals, 1500, 100);

    expect(scales.get('dinner')).toBe(0.5);
    expect(feasibility).toBe('best-effort');
  });
});

describe('lunch, the main meal of a day', () => {
  // One meal nearly all protein, one nearly all carbohydrate, one nearly all fat.
  const lean = { protein: 130, fat: 3, carbs: 5 };
  const starch = { protein: 10, fat: 2, carbs: 135 };
  const rich = { protein: 3, fat: 64, carbs: 3 };
  /** What a time of day holds at these portions: its meal and what is eaten with it. */
  const at = (meals: RebalanceMeal[], scales: Map<string, number>, slot: RebalanceMeal['slot']) =>
    dayKcal(
      meals.filter((one) => one.slot === slot),
      scales,
    );

  it('moves no energy into dinner past lunch, however near that would bring the macros', () => {
    const meals = [
      meal('breakfast', 600, { slot: 'breakfast', macros: rich }),
      meal('lunch', 600, { slot: 'lunch', macros: starch }),
      meal('dinner', 600, { slot: 'dinner', macros: lean }),
    ];
    const { scales } = sizeDay(meals, 1800, { protein: 400, fat: 0, carbs: 0 });

    expect(at(meals, scales, 'dinner')).toBeLessThanOrEqual(at(meals, scales, 'lunch') + 1e-6);
    expect(dayKcal(meals, scales)).toBeCloseTo(1800, 5);
  });

  it('moves no energy into dinner past a lunch typed in by hand, which stays as it is', () => {
    const meals = [
      meal('breakfast', 600, { slot: 'breakfast', macros: rich }),
      meal('lunch', 600, { slot: 'lunch', locked: true, macros: starch }),
      meal('dinner', 600, { slot: 'dinner', macros: lean }),
    ];
    const { scales } = sizeDay(meals, 1800, { protein: 400, fat: 0, carbs: 0 });

    expect(at(meals, scales, 'dinner')).toBeLessThanOrEqual(at(meals, scales, 'lunch') + 1e-6);
  });

  it('lets lunch grow for the macros as before', () => {
    const meals = [
      meal('breakfast', 600, { slot: 'breakfast', macros: rich }),
      meal('lunch', 600, { slot: 'lunch', macros: lean }),
      meal('dinner', 600, { slot: 'dinner', macros: starch }),
    ];
    const { scales } = sizeDay(meals, 1800, { protein: 400, fat: 0, carbs: 0 });

    expect(scales.get('lunch')!).toBeGreaterThan(1.2);
  });

  it('brings dinner down to lunch where the portions put it above, the day as it was', () => {
    const meals = [
      meal('breakfast', 600, { slot: 'breakfast' }),
      meal('lunch', 400, { slot: 'lunch' }),
      meal('dinner', 800, { slot: 'dinner' }),
    ];
    const { scales } = sizeDay(meals, 1800, NO_AIM);

    expect(at(meals, scales, 'lunch')).toBeCloseTo(600, 6);
    expect(at(meals, scales, 'dinner')).toBeCloseTo(600, 6);
    expect(scales.get('breakfast')).toBeCloseTo(1, 9);
    expect(dayKcal(meals, scales)).toBeCloseTo(1800, 6);
  });

  it('counts what is eaten with a meal, and moves only the meal', () => {
    const meals = [
      meal('lunch', 600, { slot: 'lunch' }),
      meal('dinner', 600, { slot: 'dinner' }),
      meal('rest:dinner:0', 200, { slot: 'dinner', locked: true }),
    ];
    const { scales } = sizeDay(meals, 1400, NO_AIM);

    expect(scales.get('rest:dinner:0')).toBe(1);
    expect(at(meals, scales, 'dinner')).toBeCloseTo(at(meals, scales, 'lunch'), 6);
  });

  it('moves no more than lunch may grow: up to the largest serving', () => {
    const meals = [
      meal('breakfast', 450, { slot: 'breakfast' }),
      meal('lunch', 300, { slot: 'lunch', servings: 2.5 }),
      meal('dinner', 1200, { slot: 'dinner' }),
    ];
    const { scales } = sizeDay(meals, 2400, NO_AIM);

    expect(2.5 * scales.get('lunch')!).toBeCloseTo(3, 9);
    expect(at(meals, scales, 'dinner')).toBeCloseTo(1050, 6);
  });

  it('leaves dinner to the rest of a day whose lunch is eaten', () => {
    const meals = [
      meal('breakfast', 600, { slot: 'breakfast', locked: true }),
      meal('lunch', 400, { slot: 'lunch', locked: true }),
      meal('dinner', 800, { slot: 'dinner' }),
    ];
    const { scales } = sizeDay(meals, 1800, NO_AIM);

    expect(scales.get('dinner')).toBe(1);
  });

  it('leaves a day without lunch as it is', () => {
    const meals = [
      meal('breakfast', 600, { slot: 'breakfast' }),
      meal('dinner', 1200, { slot: 'dinner' }),
    ];
    const { scales } = sizeDay(meals, 1800, NO_AIM);

    expect(scales.get('breakfast')).toBe(1);
    expect(scales.get('dinner')).toBe(1);
  });

  it('leaves a day on its target as it is where dinner stands no higher than lunch', () => {
    const meals = [
      meal('lunch', 600, { slot: 'lunch', quantityScale: 1.01 }),
      meal('dinner', 600, { slot: 'dinner', quantityScale: 0.98 }),
    ];
    const { scales } = sizeDay(meals, 1200, NO_AIM);

    expect(scales.get('lunch')).toBe(1.01);
    expect(scales.get('dinner')).toBe(0.98);
  });

  it('brings dinner down to lunch on a day the run of days sizes again', () => {
    const over: Day = {
      target: 1700,
      meals: [
        meal('a-breakfast', 600, { slot: 'breakfast' }),
        meal('a-lunch', 400, { slot: 'lunch' }),
        meal('a-dinner', 1000, { slot: 'dinner' }),
      ],
    };
    const other: Day = {
      target: 2000,
      meals: [
        meal('b-breakfast', 600, { slot: 'breakfast' }),
        meal('b-lunch', 800, { slot: 'lunch' }),
        meal('b-dinner', 600, { slot: 'dinner' }),
      ],
    };
    const { scales } = rebalanceDays([over, other]);

    expect(at(over.meals, scales, 'dinner')).toBeCloseTo(at(over.meals, scales, 'lunch'), 6);
    expect(dayKcal(over.meals, scales)).toBeCloseTo(1700, 6);
    for (const one of other.meals) expect(scales.get(one.id)).toBe(1);
  });

  it('sizes what the planner placed with dinner no larger than lunch', () => {
    const recipes = [
      {
        id: 'eggs',
        caloriesPerServing: 400,
        proteinPerServing: 25,
        fatPerServing: 28,
        carbsPerServing: 10,
      },
      {
        id: 'salad',
        caloriesPerServing: 300,
        proteinPerServing: 15,
        fatPerServing: 15,
        carbsPerServing: 25,
      },
      {
        id: 'stew',
        caloriesPerServing: 1000,
        proteinPerServing: 60,
        fatPerServing: 45,
        carbsPerServing: 90,
      },
    ] as OptimizerRecipe[];
    const sized = sizeAssignments(
      [{ mealSlots: ['breakfast', 'lunch', 'dinner'], dailyCalorieTarget: 2000 }],
      recipes,
      [
        { dayIndex: 0, slot: 'breakfast', recipeId: 'eggs', servings: 1 },
        { dayIndex: 0, slot: 'lunch', recipeId: 'salad', servings: 2 },
        { dayIndex: 0, slot: 'dinner', recipeId: 'stew', servings: 1 },
      ],
      { protein: 0.2, fat: 0.35, carbs: 0.45 },
    );
    const kcal = (slot: string) => {
      const one = sized.find((placed) => placed.slot === slot)!;
      const of = recipes.find((recipe) => recipe.id === one.recipeId)!;
      return of.caloriesPerServing * one.servings * one.quantityScale;
    };

    expect(kcal('dinner')).toBeLessThanOrEqual(kcal('lunch') + 0.01 * 2000);
  });
});

describe('sizing what a run of the planner placed', () => {
  const recipe = (id: string, per: { kcal: number; protein: number; fat: number; carbs: number }) =>
    ({
      id,
      caloriesPerServing: per.kcal,
      proteinPerServing: per.protein,
      fatPerServing: per.fat,
      carbsPerServing: per.carbs,
    }) as OptimizerRecipe;
  const recipes = [
    recipe('lean', { kcal: 600, protein: 130, fat: 3, carbs: 5 }),
    recipe('starch', { kcal: 600, protein: 10, fat: 2, carbs: 135 }),
  ];
  const split = { protein: 0.5, fat: 0.05, carbs: 0.45 };
  const placed: OptimizerAssignment[] = [
    { dayIndex: 0, slot: 'lunch', recipeId: 'lean', servings: 1.75 },
    { dayIndex: 0, slot: 'dinner', recipeId: 'starch', servings: 1.75 },
  ];
  const day = (over: Partial<OptimizerDay> = {}): OptimizerDay => ({
    mealSlots: ['lunch', 'dinner'],
    dailyCalorieTarget: 2200,
    ...over,
  });

  it('brings the day to its target with a factor of two places, the servings as they were placed', () => {
    const sized = sizeAssignments([day()], recipes, placed, split);

    const kcal = sized.reduce((sum, meal) => sum + 600 * meal.servings * meal.quantityScale, 0);
    expect(Math.abs(kcal - 2200)).toBeLessThanOrEqual(12);
    expect(sized.map((meal) => meal.servings)).toEqual([1.75, 1.75]);
    for (const meal of sized)
      expect(Math.round(meal.quantityScale * 100) / 100).toBe(meal.quantityScale);
  });

  it('leaves a day it sized as it is when the day is sized again', () => {
    const sized = sizeAssignments([day()], recipes, placed, split);
    const meals = sized.map((one) => {
      const of = recipes.find((recipe) => recipe.id === one.recipeId)!;
      return meal(one.slot, of.caloriesPerServing, {
        servings: one.servings,
        quantityScale: one.quantityScale,
        macros: { protein: of.proteinPerServing, fat: of.fatPerServing, carbs: of.carbsPerServing },
      });
    });
    const { scales } = sizeDay(meals, 2200, {
      protein: (2200 * split.protein) / 4,
      fat: (2200 * split.fat) / 9,
      carbs: (2200 * split.carbs) / 4,
    });

    for (const one of sized) expect(scales.get(one.slot)).toBe(one.quantityScale);
  });

  it('counts the meals that stay on the day', () => {
    const sized = sizeAssignments(
      [
        day({
          kept: [
            { calories: 1000, servings: 1, macros: { protein: 40, fat: 40, carbs: 100 }, fiber: 0 },
          ],
        }),
      ],
      recipes,
      placed,
      split,
    );

    const kcal = sized.reduce((sum, meal) => sum + 600 * meal.servings * meal.quantityScale, 0);
    expect(Math.abs(kcal - 1200)).toBeLessThanOrEqual(12);
  });

  it('sizes each day of the plan by its own target and meals', () => {
    const sized = sizeAssignments(
      [day(), day()],
      recipes,
      [...placed, { dayIndex: 1, slot: 'lunch', recipeId: 'lean', servings: 3 }],
      split,
    );

    expect(sized).toHaveLength(3);
    expect(sized[2]!.dayIndex).toBe(1);
    expect(sized[2]!.servings * sized[2]!.quantityScale).toBeLessThanOrEqual(3);
  });
});

describe('rebalancing a run of days', () => {
  const TARGET = 2000;
  /** A day of three meals that add up to its target. */
  const onTarget = (name: string): Day => ({
    target: TARGET,
    meals: [meal(`${name}-1`, 700), meal(`${name}-2`, 700), meal(`${name}-3`, 600)],
  });
  /** A day the user skips: it has no meals, and keeps its target. */
  const skipped = (): Day => ({ target: TARGET, meals: [] });
  const totals = (days: Day[], scales: Map<string, number>) =>
    days.map((day) => Math.round(dayKcal(day.meals, scales)));
  const insideItsWindow = (day: Day, scales: Map<string, number>) =>
    Math.abs(dayKcal(day.meals, scales) - day.target) <= 0.1 * day.target + 1e-6;

  it('leaves days alone of which every one is inside its window', () => {
    const days = [
      { target: TARGET, meals: [meal('a', 700), meal('b', 700), meal('c', 650)] },
      onTarget('d2'),
    ];

    const result = rebalanceDays(days);

    expect(result).toMatchObject({ feasibility: 'in-window', unabsorbed: 0 });
    expect([...result.scales.values()].every((scale) => scale === 1)).toBe(true);
  });

  it('does not fill a skipped day with the meals of the others', () => {
    // Before, six days on target and one skipped day gave every eaten day 2333 kcal; two skipped days gave 2800.
    for (const skips of [1, 2]) {
      const eaten = Array.from({ length: 7 - skips }, (_, i) => onTarget(`d${i}`));
      const days = [...eaten, ...Array.from({ length: skips }, skipped)];

      const result = rebalanceDays(days);

      expect(result.feasibility).toBe('in-window');
      expect(totals(eaten, result.scales)).toEqual(eaten.map(() => TARGET));
    }
  });

  it('brings a day that is over back with its own meals, and leaves the other days as they are', () => {
    // Day 1 was corrected earlier: a custom meal of 900 kcal, and its two meals scaled to 0.55 to make room.
    const corrected: Day = {
      target: TARGET,
      meals: [
        meal('custom', 900, { locked: true }),
        meal('c1', 1000, { quantityScale: 0.55 }),
        meal('c2', 1000, { quantityScale: 0.55 }),
      ],
    };
    // Day 5 has just taken a snack of 600 kcal: 30 % over.
    const over: Day = {
      target: TARGET,
      meals: [meal('snack', 600, { locked: true }), meal('o1', 1000), meal('o2', 1000)],
    };
    const days = [
      corrected,
      onTarget('d2'),
      onTarget('d3'),
      onTarget('d4'),
      over,
      onTarget('d6'),
      onTarget('d7'),
    ];

    const result = rebalanceDays(days);

    expect(result).toMatchObject({ feasibility: 'in-window', unabsorbed: 0 });
    expect(totals(days, result.scales)).toEqual([2000, 2000, 2000, 2000, 2000, 2000, 2000]);
    // The earlier correction stands: one factor for all the days would have reset it.
    expect(result.scales.get('c1')).toBe(0.55);
    expect(result.scales.get('o1')).toBeCloseTo(0.7, 6);
    expect(result.scales.get('d2-1')).toBe(1);
  });

  it('spreads what a day cannot absorb itself over the others, and takes none of them out of its window', () => {
    // A custom lunch of 1500 kcal on a day of 1570; its three other meals cannot go under half a serving.
    const heavy: Day = {
      target: 1570,
      meals: [
        meal('lunch', 1500, { locked: true }),
        meal('h1', 400),
        meal('h2', 400),
        meal('h3', 370),
      ],
    };
    // A day that was at the lower edge already: 7.4 % under.
    const low: Day = {
      target: 1570,
      meals: [meal('l1', 500), meal('l2', 500), meal('l3', 454)],
    };
    const others = Array.from({ length: 5 }, (_, i): Day => ({
      target: 1570,
      meals: [meal(`n${i}-1`, 550), meal(`n${i}-2`, 550), meal(`n${i}-3`, 470)],
    }));
    const days = [low, heavy, ...others];

    const result = rebalanceDays(days);

    // The heavy day is at the least its meals allow, and still over.
    expect(result.scales.get('h1')).toBe(0.5);
    expect(dayKcal(heavy.meals, result.scales)).toBeCloseTo(1500 + 585, 5);
    expect(result.feasibility).toBe('best-effort');
    // Every other day gave something, and each is still inside its own window.
    for (const day of [low, ...others]) {
      expect(dayKcal(day.meals, result.scales)).toBeLessThan(dayKcal(day.meals, new Map()));
      expect(insideItsWindow(day, result.scales)).toBe(true);
    }
    // The day with the least room gave the least.
    const given = (day: Day) => dayKcal(day.meals, new Map()) - dayKcal(day.meals, result.scales);
    expect(given(low)).toBeLessThan(given(others[0]!));
    // What the days could not take is said, not hidden.
    const absorbed = [low, ...others].reduce((sum, day) => sum + given(day), 0);
    expect(result.unabsorbed).toBeCloseTo(1500 + 585 - 1570 - absorbed, 3);
    expect(result.unabsorbed).toBeGreaterThanOrEqual(0);
  });

  it('absorbs a surplus whole when the other days have the room', () => {
    // 300 kcal over on a day whose meals are all eaten; six days with room for 200 each.
    const eaten: Day = {
      target: TARGET,
      meals: [meal('e1', 1150, { locked: true }), meal('e2', 1150, { locked: true })],
    };
    const others = Array.from({ length: 6 }, (_, i) => onTarget(`d${i}`));

    const result = rebalanceDays([eaten, ...others]);

    expect(result.unabsorbed).toBeCloseTo(0, 6);
    expect(totals(others, result.scales)).toEqual(others.map(() => 1950));
    // The eaten day stays over: nothing of it can be changed.
    expect(result.feasibility).toBe('best-effort');
  });

  it('says what is left when the other days have not the room for it', () => {
    // 2000 kcal over, all of it eaten; six days with room for 200 each.
    const eaten: Day = {
      target: TARGET,
      meals: [meal('e1', 2000, { locked: true }), meal('e2', 2000, { locked: true })],
    };
    const others = Array.from({ length: 6 }, (_, i) => onTarget(`d${i}`));

    const result = rebalanceDays([eaten, ...others]);

    // Each of them went to the edge of its window and no further.
    expect(totals(others, result.scales)).toEqual(others.map(() => 1800));
    expect(result.unabsorbed).toBeCloseTo(800, 6);
  });

  it('spreads a shortfall the same way, upwards', () => {
    const short: Day = {
      target: TARGET,
      meals: [meal('s1', 700, { locked: true }), meal('s2', 700, { locked: true })],
    };
    const others = Array.from({ length: 6 }, (_, i) => onTarget(`d${i}`));

    const result = rebalanceDays([short, ...others]);

    expect(totals(others, result.scales)).toEqual(others.map(() => 2100));
    expect(result.unabsorbed).toBeCloseTo(0, 6);
  });
});

describe('sizing a day of a diet whose carbohydrate is a ceiling', () => {
  // Keto at 2000 kcal: 125 g of protein, 156 g of fat and 25 g of carbohydrate as the diet counts it.
  const aim = { protein: 125, fat: 156, carbs: 25 };
  const steak = meal('steak', 1600, { macros: { protein: 120, fat: 133, carbs: 0 } });
  // A salad of 60 g of carbohydrate, of which 30 g are fibre: the day holds 60 g, or 30 g as keto counts it.
  const salad = (fiber: number) =>
    meal('salad', 400, { macros: { protein: 5, fat: 10, carbs: 60 }, fiber });

  it('holds the carbohydrate it counts against the aim, not the fibre in it', () => {
    const counted = sizeDayOn([salad(30), steak], 2000, aim, 'keto').scales.get('salad')!;
    const whole = sizeDayOn([salad(0), steak], 2000, aim, 'keto').scales.get('salad')!;
    // Both days take some energy off the salad; the one whose fibre is not carbohydrate keeps more of it.
    expect(whole).toBeLessThan(1);
    expect(counted).toBeGreaterThan(whole);
  });

  it('counts all of it on a diet whose carbohydrate is an aim', () => {
    expect(sizeDayOn([salad(30), steak], 2000, aim, 'balanced').scales).toEqual(
      sizeDayOn([salad(0), steak], 2000, aim, 'balanced').scales,
    );
  });
});

describe('sizing a day by the kinds of its macros', () => {
  // A fat breakfast and a lean second one, 40 g of fat and 145 of carbohydrate as even portions give them: energy moved
  // to the first brings fat up towards its 60 g, carbohydrate down from its number. (No lunch: what leaves a lunch is
  // held as a dinner grown past it, `dinnerToLunch`.)
  const meals = (scale = 1, carbs = 95) => [
    meal('breakfast', 500, {
      slot: 'breakfast',
      quantityScale: scale,
      macros: { protein: 20, fat: 40, carbs: 50 },
    }),
    meal('second', 500, {
      slot: 'second_breakfast',
      quantityScale: scale,
      macros: { protein: 20, fat: 0, carbs },
    }),
  ];
  const aim = { protein: 40, fat: 60, carbs: 145 };
  const FAT_MOST = { protein: 'aim', fat: 'most', carbs: 'aim' } as const;
  const fatOf = (scales: ReadonlyMap<string, number>) => 40 * scales.get('breakfast')!;

  it('weighs fat under its most at half: what carbohydrate loses for it outweighs it', () => {
    // A day 30 % over its target is sized to it. Each move of 40 kcal gives 3.2 g of fat and takes 3.6 g of
    // carbohydrate: by aims a gain, under a most none.
    expect(fatOf(sizeDayOn(meals(1.3), 1000, aim, 'balanced').scales)).toBeGreaterThan(41);
    expect(fatOf(sizeDayOn(meals(1.3), 1000, aim, 'balanced', FAT_MOST).scales)).toBeCloseTo(40, 6);
    // On its target and under its most, a day stays as it is.
    expect(fatOf(sizeDayOn(meals(), 1000, aim, 'balanced', FAT_MOST).scales)).toBeCloseTo(40, 6);
  });

  it('still brings fat under its most towards its number, where little else is lost, and not past it', () => {
    // A second breakfast of 60 g of carbohydrate: each move takes 0.8 g of it for 3.2 g of fat.
    const low = { ...aim, carbs: 110 };
    const fat = fatOf(
      sizeDayOn(meals(1.3, 60), 1000, { ...low, fat: 44 }, 'balanced', FAT_MOST).scales,
    );
    expect(fat).toBeGreaterThan(41);
    expect(fat).toBeLessThanOrEqual(44 + 1e-9);
  });

  it('rebalances a day off its target by its kinds as well', () => {
    const day = (kinds: DayToRebalance['kinds']) =>
      rebalanceDaysOn([{ target: 1000, aim, dietType: 'balanced', kinds, meals: meals(1.3) }]);
    expect(fatOf(day(null).scales)).toBeGreaterThan(41);
    expect(fatOf(day(FAT_MOST).scales)).toBeCloseTo(40, 6);
  });
});
