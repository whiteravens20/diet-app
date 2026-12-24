// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { LabelNutrient, LabelTotals, ProteinKind } from '@diet-app/shared';
import { describe, expect, it } from 'vitest';
import { heldApart, NUTRIENT_ROWS, type NutrientFigures } from './nutrient-rows.js';
import {
  LESS_WASTE_WEIGHTS,
  OptimizerError,
  SCORE_WEIGHTS,
  fitServings,
  kindPace,
  optimisePlan,
  proteinKindsOf,
  recipeCoverage,
  requirementsPerServing,
  slotBudgets,
  uniformDays,
  type KeptMeal,
  type OptimizerInput,
  type OptimizerRecipe,
  type ScoreWeights,
} from './optimizer.js';

function recipe(
  id: string,
  slots: OptimizerRecipe['mealTypes'],
  cals: number,
  totalMinutes = 20,
): OptimizerRecipe {
  return {
    id,
    mealTypes: slots,
    dietTags: ['balanced'],
    caloriesPerServing: cals,
    proteinPerServing: 20,
    fatPerServing: 15,
    carbsPerServing: 40,
    fiberPerServing: 0,
    ingredientIds: [`${id}-a`, `${id}-b`, 'shared'],
    difficulty: 'easy',
    isFavorite: false,
    totalMinutes,
  };
}

const baseInput: OptimizerInput = {
  recipes: [
    recipe('b1', ['breakfast'], 450),
    recipe('b2', ['breakfast'], 500),
    recipe('l1', ['lunch'], 650),
    recipe('l2', ['lunch'], 700),
    recipe('d1', ['dinner'], 600),
    recipe('d2', ['dinner'], 550),
  ],
  days: uniformDays(3, ['breakfast', 'lunch', 'dinner'], 2000),
  dietType: 'balanced',
  mealPrepFriendly: false,
  seed: 1,
};

describe('slotBudgets', () => {
  it('produces per-slot budgets that sum to the daily target', () => {
    const budgets = slotBudgets(['breakfast', 'lunch', 'dinner'], 2000);
    const sum = [...budgets.values()].reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(2000);
  });
});

describe('fitServings', () => {
  it('quantises to quarter servings within bounds', () => {
    expect(fitServings(500, 650)).toBe(1.25);
    expect(fitServings(500, 100)).toBe(0.5); // clamped to min
    expect(fitServings(100, 2000)).toBe(3); // clamped to max
  });
});

describe('optimisePlan', () => {
  it('fills every slot for every day', () => {
    const result = optimisePlan(baseInput);
    expect(result.assignments).toHaveLength(3 * 3);
    for (let day = 0; day < 3; day++) {
      const slots = result.assignments.filter((a) => a.dayIndex === day).map((a) => a.slot);
      expect(slots.sort()).toEqual(['breakfast', 'dinner', 'lunch']);
    }
  });

  it('is deterministic — same input yields the same plan', () => {
    expect(optimisePlan(baseInput)).toEqual(optimisePlan(baseInput));
  });

  it('can vary the plan via the seed (regenerate)', () => {
    const base = optimisePlan({ ...baseInput, seed: 1 })
      .assignments.map((x) => x.recipeId)
      .join();
    const differs = [2, 3, 4, 5, 6, 7, 8, 9, 10].some(
      (seed) =>
        optimisePlan({ ...baseInput, seed })
          .assignments.map((x) => x.recipeId)
          .join() !== base,
    );
    expect(differs).toBe(true);
  });

  it('draws one plan from a seed and a catalogue, whatever ids a database gave the recipes', () => {
    // The same catalogue installed twice: its recipes keep their slugs and get other ids.
    const installed = (as: string): OptimizerInput => ({
      ...baseInput,
      recipes: baseInput.recipes.map((r) => ({ ...r, id: `${as}-${r.id}`, slug: r.id })),
    });
    const drawn = (input: OptimizerInput): string[] => {
      const slugOf = new Map(input.recipes.map((r) => [r.id, r.slug]));
      return optimisePlan(input).assignments.map(
        (a) => `${a.dayIndex} ${a.slot} ${slugOf.get(a.recipeId)}`,
      );
    };

    for (let seed = 1; seed <= 20; seed++) {
      expect(drawn({ ...installed('here'), seed }), `seed ${seed}`).toEqual(
        drawn({ ...installed('elsewhere'), seed }),
      );
    }
  });

  it('reports an ingredient-reuse score in [0, 1]', () => {
    const { ingredientReuseScore } = optimisePlan(baseInput);
    expect(ingredientReuseScore).toBeGreaterThan(0); // every recipe shares "shared"
    expect(ingredientReuseScore).toBeLessThanOrEqual(1);
  });

  it('throws when a slot has no eligible recipe, and says which meal and diet', () => {
    const attempt = () =>
      optimisePlan({ ...baseInput, days: uniformDays(1, ['breakfast', 'snack'], 2000) });

    expect(attempt).toThrow(OptimizerError);
    expect(attempt).toThrow(
      expect.objectContaining({ gap: { slot: 'snack', dietType: baseInput.dietType } }),
    );
  });

  /**
   * Reported failure mode: a 28-day plan would fill every breakfast slot with
   * the same recipe because the reuse score formed a positive-feedback loop.
   * The hard repetition cap must break that loop even when the candidate
   * pool is small.
   */
  it('honours maxConsecutiveDaysSameMeal and maxTimesPerWeekSameMeal on long plans', () => {
    // Three eligible recipes per slot: the cap is achievable. With only two
    // it isn't (3+3 < 7), and the optimiser correctly falls back to the
    // un-capped pool rather than throwing.
    const slots: OptimizerRecipe['mealTypes'] = ['breakfast', 'lunch', 'dinner'];
    const longInput: OptimizerInput = {
      ...baseInput,
      recipes: [
        ...baseInput.recipes,
        recipe('b3', ['breakfast'], 480),
        recipe('l3', ['lunch'], 680),
        recipe('d3', ['dinner'], 580),
      ],
      days: uniformDays(28, slots, 2000),
      maxConsecutiveDaysSameMeal: 2,
      maxTimesPerWeekSameMeal: 3,
    };
    const result = optimisePlan(longInput);

    // No three identical recipes in a row at any slot.
    for (const slot of slots) {
      const ids = result.assignments
        .filter((a) => a.slot === slot)
        .sort((a, b) => a.dayIndex - b.dayIndex)
        .map((a) => a.recipeId);
      for (let i = 0; i + 2 < ids.length; i++) {
        expect(ids[i] === ids[i + 1] && ids[i] === ids[i + 2]).toBe(false);
      }
      // No recipe appears more than 3 times in any rolling 7-day window.
      for (let start = 0; start + 7 <= ids.length; start++) {
        const window = ids.slice(start, start + 7);
        const counts = new Map<string, number>();
        for (const id of window) counts.set(id, (counts.get(id) ?? 0) + 1);
        for (const c of counts.values()) expect(c).toBeLessThanOrEqual(3);
      }
    }
  });

  // ── Advanced per-day options ──────────────────────────────────────────

  it('honours a per-day calorie target (different servings per day)', () => {
    const result = optimisePlan({
      ...baseInput,
      recipes: [recipe('b1', ['breakfast'], 450)],
      days: [
        { mealSlots: ['breakfast'], dailyCalorieTarget: 450 },
        { mealSlots: ['breakfast'], dailyCalorieTarget: 1350 },
      ],
    });
    const day0 = result.assignments.find((a) => a.dayIndex === 0)!;
    const day1 = result.assignments.find((a) => a.dayIndex === 1)!;
    expect(day0.servings).toBe(1); // 450 / 450
    expect(day1.servings).toBe(3); // 1350 / 450
    expect(day1.servings).not.toBe(day0.servings);
  });

  it('honours a per-day meal count (different slot set per day)', () => {
    const result = optimisePlan({
      ...baseInput,
      days: [
        { mealSlots: ['breakfast', 'dinner'], dailyCalorieTarget: 2000 },
        { mealSlots: ['breakfast', 'lunch', 'dinner'], dailyCalorieTarget: 2000 },
      ],
    });
    expect(result.assignments.filter((a) => a.dayIndex === 0)).toHaveLength(2);
    expect(result.assignments.filter((a) => a.dayIndex === 1)).toHaveLength(3);
  });

  it('produces no meals for a skipped day', () => {
    const result = optimisePlan({
      ...baseInput,
      days: [
        { mealSlots: ['breakfast', 'lunch', 'dinner'], dailyCalorieTarget: 2000 },
        { mealSlots: ['breakfast', 'lunch', 'dinner'], dailyCalorieTarget: 2000, skip: true },
        { mealSlots: ['breakfast', 'lunch', 'dinner'], dailyCalorieTarget: 2000 },
      ],
    });
    expect(result.assignments.filter((a) => a.dayIndex === 1)).toHaveLength(0);
    expect(result.assignments.filter((a) => a.dayIndex === 0)).toHaveLength(3);
    expect(result.assignments.filter((a) => a.dayIndex === 2)).toHaveLength(3);
  });

  it('places a locked slot and fills the rest of the day around it', () => {
    const result = optimisePlan({
      ...baseInput,
      days: [
        {
          mealSlots: ['breakfast', 'lunch', 'dinner'],
          dailyCalorieTarget: 2000,
          lockedSlots: [{ slot: 'breakfast', recipeId: 'b2' }],
        },
      ],
    });
    const breakfast = result.assignments.find((a) => a.slot === 'breakfast')!;
    expect(breakfast.recipeId).toBe('b2');
    expect(result.assignments.map((a) => a.slot).sort()).toEqual(['breakfast', 'dinner', 'lunch']);
  });

  it('throws when a locked recipe is not in the candidate set', () => {
    expect(() =>
      optimisePlan({
        ...baseInput,
        days: [
          {
            mealSlots: ['breakfast'],
            dailyCalorieTarget: 2000,
            lockedSlots: [{ slot: 'breakfast', recipeId: 'does-not-exist' }],
          },
        ],
      }),
    ).toThrow(OptimizerError);
  });

  it('caps total uses of a recipe at maxRepeatsPerRecipe', () => {
    const result = optimisePlan({
      ...baseInput,
      recipes: [
        recipe('b1', ['breakfast'], 500),
        recipe('b2', ['breakfast'], 500),
        recipe('b3', ['breakfast'], 500),
      ],
      days: uniformDays(3, ['breakfast'], 500),
      maxRepeatsPerRecipe: 1,
    });
    const ids = result.assignments.map((a) => a.recipeId);
    expect(new Set(ids).size).toBe(3); // all distinct — none reused
  });

  it('falls back past the variety floor rather than failing generation', () => {
    const result = optimisePlan({
      ...baseInput,
      recipes: [recipe('b1', ['breakfast'], 500)],
      days: uniformDays(3, ['breakfast'], 500),
      maxRepeatsPerRecipe: 1,
    });
    // Only one recipe, cap of 1, three days → the cap is relaxed, not thrown.
    expect(result.assignments.map((a) => a.recipeId)).toEqual(['b1', 'b1', 'b1']);
  });

  it('respects a per-day cook-time budget, then falls back when it would empty the pool', () => {
    const recipes = [
      recipe('fast', ['breakfast'], 500, 10),
      recipe('slow', ['breakfast'], 500, 90),
    ];
    const picked = optimisePlan({
      ...baseInput,
      recipes,
      days: [{ mealSlots: ['breakfast'], dailyCalorieTarget: 500, cookTimeBudgetMinutes: 15 }],
    });
    expect(picked.assignments[0]!.recipeId).toBe('fast');

    // A budget no recipe can meet falls back to the eligible pool (no throw).
    const fallback = optimisePlan({
      ...baseInput,
      recipes,
      days: [{ mealSlots: ['breakfast'], dailyCalorieTarget: 500, cookTimeBudgetMinutes: 5 }],
    });
    expect(fallback.assignments).toHaveLength(1);
  });

  it('biases a day toward its inventory-coverage map (use-up-by)', () => {
    const recipes = [recipe('r1', ['breakfast'], 500), recipe('r2', ['breakfast'], 500)];
    const seeds = Array.from({ length: 30 }, (_, i) => i + 1);
    const countR2 = (coverage?: ReadonlyMap<string, number>) =>
      seeds.filter((seed) => {
        const out = optimisePlan({
          ...baseInput,
          recipes,
          seed,
          days: [
            { mealSlots: ['breakfast'], dailyCalorieTarget: 500, inventoryCoverage: coverage },
          ],
        });
        return out.assignments[0]!.recipeId === 'r2';
      }).length;

    // With r2 marked as covering expiring stock it wins more often than the
    // unbiased baseline — proving the per-day coverage map is honoured.
    expect(countR2(new Map([['r2', 1]]))).toBeGreaterThan(countR2(undefined));
  });
});

describe('lunch, the main meal of a day', () => {
  // A day of 2700 kcal: breakfast takes its 750, which leaves lunch a budget of 1050.
  const breakfast = recipe('porridge', ['breakfast'], 750);
  const dinner = recipe('stew', ['dinner'], 600);
  // A light lunch the person favours, which at three servings holds 780 kcal; and a hearty one that can hold 1200.
  const light = { ...recipe('salad', ['lunch'], 260), isFavorite: true, eatenOften: true };
  const hearty = recipe('goulash', ['lunch'], 400);
  const lunchOf = (recipes: OptimizerRecipe[], seed: number) =>
    optimisePlan({
      ...baseInput,
      recipes,
      days: uniformDays(1, ['breakfast', 'lunch', 'dinner'], 2700),
      seed,
    }).assignments.find((meal) => meal.slot === 'lunch')!;

  it('takes a dish that reaches its whole budget where there is one, whatever else it would rather', () => {
    for (let seed = 1; seed <= 12; seed += 1)
      expect(lunchOf([breakfast, light, hearty, dinner], seed).recipeId).toBe('goulash');
  });

  it('takes the dish it would rather where none reaches its budget', () => {
    const lighter = recipe('soup', ['lunch'], 250);
    for (let seed = 1; seed <= 12; seed += 1)
      expect(['salad', 'soup']).toContain(
        lunchOf([breakfast, light, lighter, dinner], seed).recipeId,
      );
  });
});

describe('a plan that wastes less', () => {
  it('takes the recipe the pantry covers far more often than one made as ever, against the variety of its week', () => {
    // Five breakfasts alike but for what they are made of; the pantry holds all of the first.
    const recipes = ['r1', 'r2', 'r3', 'r4', 'r5'].map((id) => recipe(id, ['breakfast'], 500));
    const covered = (weights: typeof SCORE_WEIGHTS): number =>
      Array.from({ length: 20 }, (_, i) => i + 1).reduce(
        (sum, seed) =>
          sum +
          optimisePlan(
            {
              ...baseInput,
              recipes,
              seed,
              days: uniformDays(7, ['breakfast'], 500),
              maxConsecutiveDaysSameMeal: 7,
              maxTimesPerWeekSameMeal: 7,
              inventoryCoverage: new Map([['r1', 1]]),
            },
            weights,
          ).assignments.filter((placed) => placed.recipeId === 'r1').length,
        0,
      );

    expect(covered(LESS_WASTE_WEIGHTS)).toBeGreaterThan(covered(SCORE_WEIGHTS) + 20);
  });
});

describe('a plan for somebody who would rather not eat something', () => {
  /** Seven days of a breakfast, a lunch and a dinner; the lunches may repeat, so that one lunch alone can fill the week. */
  const aWeek = (over: Partial<OptimizerInput>): OptimizerInput => ({
    ...baseInput,
    days: uniformDays(7, ['breakfast', 'lunch', 'dinner'], 2000),
    maxConsecutiveDaysSameMeal: 7,
    maxTimesPerWeekSameMeal: 7,
    ...over,
  });
  const lunches = (input: OptimizerInput): string[] =>
    optimisePlan(input)
      .assignments.filter((a) => a.slot === 'lunch')
      .map((a) => a.recipeId);

  it('holds no recipe with it at a meal that has another, whatever seed the choice is drawn with', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      // Without the dislike both lunches are planned: the choice between them is the seed's and the week's.
      expect(new Set(lunches(aWeek({ seed })))).toEqual(new Set(['l1', 'l2']));
      expect(new Set(lunches(aWeek({ seed, dislikedIngredientIds: new Set(['l1-a']) })))).toEqual(
        new Set(['l2']),
      );
    }
  });

  it('holds one all the same where every recipe left for the meal has it: a dislike rules nothing out', () => {
    // Every recipe of the plan holds the ingredient they share.
    const result = optimisePlan(aWeek({ dislikedIngredientIds: new Set(['shared']) }));

    expect(result.assignments).toHaveLength(7 * 3);
  });

  it('breaks no limit for it: once the limits leave only what is disliked, that is planned', () => {
    // Six days, a recipe at most three times in a week, and no limit that may give way: the lunch that is liked can fill three of them.
    const strict = aWeek({
      days: uniformDays(6, ['breakfast', 'lunch', 'dinner'], 2000),
      maxTimesPerWeekSameMeal: 3,
      dislikedIngredientIds: new Set(['l1-a']),
      allowRelaxations: new Set(),
    });

    // The liked one as long as it may be, then the other: not the two in turn, as a week without a dislike would have them.
    expect(lunches(strict)).toEqual(['l2', 'l2', 'l2', 'l1', 'l1', 'l1']);
  });

  it('changes nothing for somebody who dislikes nothing, or nothing that is in the catalogue', () => {
    const plain = optimisePlan(aWeek({})).assignments;

    expect(optimisePlan(aWeek({ dislikedIngredientIds: new Set() })).assignments).toEqual(plain);
    expect(
      optimisePlan(aWeek({ dislikedIngredientIds: new Set(['in-no-recipe']) })).assignments,
    ).toEqual(plain);
  });
});

describe('a plan for somebody who marked recipes', () => {
  /** Two lunches alike in everything but how they are marked. */
  const twoLunches = (
    first: Partial<OptimizerRecipe>,
    second: Partial<OptimizerRecipe>,
    seed: number,
  ): OptimizerInput => ({
    ...baseInput,
    recipes: [
      recipe('b1', ['breakfast'], 500),
      { ...recipe('l-first', ['lunch'], 700), ...first },
      { ...recipe('l-second', ['lunch'], 700), ...second },
      recipe('d1', ['dinner'], 600),
    ],
    days: uniformDays(1, ['breakfast', 'lunch', 'dinner'], 2000),
    seed,
  });
  const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);
  const firstChosen = (first: Partial<OptimizerRecipe>, second: Partial<OptimizerRecipe>): number =>
    SEEDS.filter(
      (seed) =>
        optimisePlan(twoLunches(first, second, seed)).assignments.find((a) => a.slot === 'lunch')!
          .recipeId === 'l-first',
    ).length;

  it('leans towards one that is eaten often more than towards one that is merely a favourite', () => {
    const favourite = firstChosen({ isFavorite: true }, {});
    const often = firstChosen({ isFavorite: true, eatenOften: true }, {});
    const oftenAgainstFavourite = firstChosen(
      { isFavorite: true, eatenOften: true },
      { isFavorite: true },
    );

    expect(often).toBeGreaterThan(favourite);
    // Against a favourite it still leads, and not every time: a lean, as every mark is.
    expect(oftenAgainstFavourite).toBeGreaterThan(SEEDS.length / 2);
    expect(oftenAgainstFavourite).toBeLessThan(SEEDS.length);
  });
});

describe('a plan for somebody who prefers a cuisine', () => {
  /** Two lunches alike in everything but where they come from. */
  const twoLunches = (over: Partial<OptimizerInput>): OptimizerInput => ({
    ...baseInput,
    recipes: [
      recipe('b1', ['breakfast'], 500),
      { ...recipe('l-asian', ['lunch'], 700), cuisine: 'asian' },
      { ...recipe('l-plain', ['lunch'], 700), cuisine: null },
      recipe('d1', ['dinner'], 600),
    ],
    days: uniformDays(1, ['breakfast', 'lunch', 'dinner'], 2000),
    ...over,
  });
  const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);
  const asianLunches = (over: Partial<OptimizerInput>): number =>
    SEEDS.filter(
      (seed) =>
        optimisePlan(twoLunches({ ...over, seed })).assignments.find((a) => a.slot === 'lunch')!
          .recipeId === 'l-asian',
    ).length;

  it('leans towards a recipe of that cuisine, and rules no other out', () => {
    const without = asianLunches({});
    const preferred = asianLunches({ preferredCuisines: new Set(['asian']) });

    // A lean: more often than chance has it, and not every time.
    expect(preferred).toBeGreaterThan(without);
    expect(preferred).toBeGreaterThan(SEEDS.length * 0.7);
    expect(preferred).toBeLessThan(SEEDS.length);
  });

  it('changes nothing for somebody who prefers none, or one no recipe has', () => {
    for (const seed of [1, 2, 3]) {
      const plain = optimisePlan(twoLunches({ seed })).assignments;

      expect(optimisePlan(twoLunches({ seed, preferredCuisines: new Set() })).assignments).toEqual(
        plain,
      );
      expect(
        optimisePlan(twoLunches({ seed, preferredCuisines: new Set(['polish']) })).assignments,
      ).toEqual(plain);
    }
  });

  it('takes Greek dishes in where Mediterranean is preferred, and leans to Greek ones alone where Greek is', () => {
    /** Two lunches, one of `cuisine`, the other of none. */
    const lunches = (cuisine: string, preferred: string[]) =>
      SEEDS.filter(
        (seed) =>
          optimisePlan({
            ...twoLunches({ seed, preferredCuisines: new Set(preferred) }),
            recipes: [
              recipe('b1', ['breakfast'], 500),
              { ...recipe('l-tagged', ['lunch'], 700), cuisine },
              { ...recipe('l-plain', ['lunch'], 700), cuisine: null },
              recipe('d1', ['dinner'], 600),
            ],
          }).assignments.find((a) => a.slot === 'lunch')!.recipeId === 'l-tagged',
      ).length;
    const chance = lunches('greek', []);

    expect(lunches('greek', ['mediterranean'])).toBeGreaterThan(SEEDS.length * 0.7);
    expect(lunches('greek', ['greek'])).toBeGreaterThan(SEEDS.length * 0.7);
    // Greek does not take the rest of Mediterranean in.
    expect(lunches('mediterranean', ['greek'])).toBe(chance);
  });
});

describe('a plan and the packs it opens', () => {
  /** Chicken comes in packs of 600 g, and what is left of an opened one does not keep. */
  const PACKS = new Map([['chicken', { size: 600, keepDays: 2 }]]);
  const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);
  /**
   * A day whose lunch takes `lunchGrams` of chicken, and two dinners alike in
   * everything, but that one takes `dinnerGrams` of chicken and the other none.
   * Both share as many ingredients with the day so far. Each meal is what its
   * part of the day comes to, so each is one serving.
   */
  const aDay = (
    lunchGrams: number,
    dinnerGrams: number,
    over: Partial<OptimizerInput>,
  ): OptimizerInput => ({
    ...baseInput,
    recipes: [
      recipe('b1', ['breakfast'], 500),
      {
        ...recipe('l1', ['lunch'], 800),
        ingredientIds: ['l1-a', 'chicken', 'shared'],
        amounts: new Map([['chicken', lunchGrams]]),
      },
      {
        ...recipe('d-chicken', ['dinner'], 700),
        ingredientIds: ['d1-a', 'chicken', 'shared'],
        amounts: new Map([['chicken', dinnerGrams]]),
      },
      {
        ...recipe('d-plain', ['dinner'], 700),
        ingredientIds: ['d2-a', 'l1-a', 'shared'],
        amounts: new Map([['lentils', 80]]),
      },
    ],
    days: uniformDays(1, ['breakfast', 'lunch', 'dinner'], 2000),
    ...over,
  });
  const chickenDinners = (
    lunchGrams: number,
    dinnerGrams: number,
    over: Partial<OptimizerInput> = {},
  ): number =>
    SEEDS.filter(
      (seed) =>
        optimisePlan(aDay(lunchGrams, dinnerGrams, { ...over, seed })).assignments.find(
          (a) => a.slot === 'dinner',
        )!.recipeId === 'd-chicken',
    ).length;

  it('is made of one serving a meal here, so that the grams above are the grams planned', () => {
    expect(optimisePlan(aDay(200, 200, { seed: 1 })).assignments.map((a) => a.servings)).toEqual([
      1, 1, 1,
    ]);
  });

  it('leans towards the meal that takes from a pack the plan has opened and mostly left', () => {
    // Lunch took 200 g of the 600: two thirds of the pack would be left.
    const without = chickenDinners(200, 200);
    const withPacks = chickenDinners(200, 200, { perishablePacks: PACKS });

    expect(withPacks).toBeGreaterThan(without);
    expect(withPacks).toBeGreaterThan(SEEDS.length * 0.7);
  });

  it('leans away from the meal that would open another pack for what a used one cannot give', () => {
    // Lunch took 550 g: the 150 g of the dinner would open a second pack and leave most of it.
    const without = chickenDinners(550, 150);
    const withPacks = chickenDinners(550, 150, { perishablePacks: PACKS });

    expect(withPacks).toBeLessThan(without);
    expect(withPacks).toBeLessThan(SEEDS.length * 0.3);
  });

  it('has nothing to say of what is left of a pack that is used well enough', () => {
    // 550 g of 600 are used, and a dinner could take the last 50 g: no reason to plan it, and none against.
    for (const seed of [1, 2, 3, 4, 5]) {
      expect(optimisePlan(aDay(550, 50, { seed, perishablePacks: PACKS })).assignments).toEqual(
        optimisePlan(aDay(550, 50, { seed })).assignments,
      );
    }
  });

  /** Days whose dinners are alike in everything, but that one opens a tub of yogurt and takes 150 g of its 500. */
  const withATub = (days: number, over: Partial<OptimizerInput>): OptimizerInput => ({
    ...baseInput,
    recipes: [
      recipe('b1', ['breakfast'], 500),
      recipe('l1', ['lunch'], 800),
      {
        ...recipe('d-yogurt', ['dinner'], 700),
        ingredientIds: ['d1-a', 'yogurt', 'shared'],
        amounts: new Map([['yogurt', 150]]),
      },
      {
        ...recipe('d-plain', ['dinner'], 700),
        ingredientIds: ['d2-a', 'lentils', 'shared'],
        amounts: new Map([['lentils', 80]]),
      },
    ],
    days: uniformDays(days, ['breakfast', 'lunch', 'dinner'], 2000),
    ...over,
  });
  // A tub that keeps two weeks once opened: a week of the plan to come is a week to eat from it.
  const TUB = new Map([['yogurt', { size: 500, keepDays: 14 }]]);
  const firstDinner = (days: number, over: Partial<OptimizerInput>): string =>
    optimisePlan(withATub(days, over)).assignments.find(
      (a) => a.dayIndex === 0 && a.slot === 'dinner',
    )!.recipeId;

  it('leans away from the meal that opens a pack on the last day of a plan and would leave most of it', () => {
    const without = SEEDS.filter((seed) => firstDinner(1, { seed }) === 'd-yogurt').length;
    const withPacks = SEEDS.filter(
      (seed) => firstDinner(1, { seed, perishablePacks: TUB }) === 'd-yogurt',
    ).length;

    expect(without).toBeGreaterThan(SEEDS.length * 0.3);
    expect(withPacks).toBeLessThan(without / 2);
  });

  it('holds a pack against no meal that opens it with a week of the plan still to come in which it keeps', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      expect(firstDinner(8, { seed, perishablePacks: TUB }), `seed ${seed}`).toBe(
        firstDinner(8, { seed }),
      );
    }
  });

  it('holds a pack that keeps two days against the meal that opens it, however much of the plan is to come', () => {
    // The same tub, eaten from on two days only: a week to come gives it one more day, not a week.
    const shortLived = new Map([['yogurt', { size: 500, keepDays: 2 }]]);
    const without = SEEDS.filter((seed) => firstDinner(8, { seed }) === 'd-yogurt').length;
    const withPacks = SEEDS.filter(
      (seed) => firstDinner(8, { seed, perishablePacks: shortLived }) === 'd-yogurt',
    ).length;

    expect(without).toBeGreaterThan(SEEDS.length * 0.3);
    expect(withPacks).toBeLessThan(without);
  });

  it('changes nothing where no ingredient of the plan comes in such a pack', () => {
    for (const seed of [1, 2, 3]) {
      const plain = optimisePlan(aDay(200, 200, { seed })).assignments;

      expect(
        optimisePlan(aDay(200, 200, { seed, perishablePacks: new Map() })).assignments,
      ).toEqual(plain);
      expect(
        optimisePlan(
          aDay(200, 200, {
            seed,
            perishablePacks: new Map([['yogurt', { size: 500, keepDays: 7 }]]),
          }),
        ).assignments,
      ).toEqual(plain);
    }
  });
});

describe('a plan made for cooking ahead', () => {
  const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
  /** Four days of one meal, with four lunches alike to choose from. */
  const fourLunches = (mealPrepFriendly: boolean, seed: number): string[] =>
    optimisePlan({
      ...baseInput,
      recipes: ['l1', 'l2', 'l3', 'l4'].map((id) => recipe(id, ['lunch'], 700)),
      days: uniformDays(4, ['lunch'], 700),
      mealPrepFriendly,
      maxConsecutiveDaysSameMeal: mealPrepFriendly ? 4 : 2,
      maxTimesPerWeekSameMeal: mealPrepFriendly ? 5 : 3,
      seed,
    }).assignments.map((a) => a.recipeId);

  it('puts one recipe on two meals of a day only where it is told it may, whatever cooking ahead says', () => {
    const input: OptimizerInput = {
      ...baseInput,
      recipes: [recipe('stew', ['lunch', 'dinner'], 800)],
      days: uniformDays(1, ['lunch', 'dinner'], 1600),
      allowRelaxations: new Set(),
    };
    // Twice a day is a limit that may not give way here.
    expect(() => optimisePlan(input)).toThrow(OptimizerError);
    expect(
      optimisePlan({ ...input, twiceADay: true }).assignments.map((meal) => meal.recipeId),
    ).toEqual(['stew', 'stew']);
  });

  it('has a recipe on two days running, and then another: cooked once, eaten twice', () => {
    for (const seed of SEEDS) {
      const [first, second, third, fourth] = fourLunches(true, seed);

      expect([second, fourth], `seed ${seed}`).toEqual([first, third]);
      expect(third, `seed ${seed}`).not.toBe(first);
    }
  });

  it('is what makes it so: a plan that was not asked for it has another recipe the day after', () => {
    const repeats = SEEDS.filter((seed) => {
      const [first, second] = fourLunches(false, seed);
      return first === second;
    });

    expect(repeats).toEqual([]);
  });
});

describe('a day that is to do without some recipes', () => {
  /** One day of three meals, with two recipes for each. */
  const twoEach: OptimizerInput = {
    ...baseInput,
    recipes: [
      recipe('b1', ['breakfast'], 500),
      recipe('b2', ['breakfast'], 500),
      recipe('l1', ['lunch'], 800),
      recipe('l2', ['lunch'], 800),
      recipe('d1', ['dinner'], 700),
      recipe('d2', ['dinner'], 700),
    ],
    days: uniformDays(1, ['breakfast', 'lunch', 'dinner'], 2000),
  };
  const filled = (avoid: string[], over: Partial<OptimizerInput> = {}, seed = 1): string[] =>
    optimisePlan({
      ...twoEach,
      ...over,
      days: [{ ...twoEach.days[0]!, avoid: new Set(avoid) }],
      seed,
    }).assignments.map((placed) => placed.recipeId);

  it('is filled with the others, whatever the draw', () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      expect(filled(['b1', 'l2', 'd1'], {}, seed), `seed ${seed}`).toEqual(['b2', 'l1', 'd2']);
    }
  });

  it('takes one of them where no other recipe is there for the meal: they order the choice and rule nothing out', () => {
    expect(filled(['b1', 'b2', 'l1'])).toEqual([
      expect.stringMatching(/^b[12]$/),
      'l2',
      expect.stringMatching(/^d[12]$/),
    ]);
  });

  it('takes one of them before it lets a limit give way for another', () => {
    // The other lunch was eaten on the two days before: a third day running is outside the limit.
    const kept = { calories: 800, servings: 1, fiber: 0 };
    const days = [
      { mealSlots: [], dailyCalorieTarget: 2000, kept: [{ ...kept, recipeId: 'l2' }] },
      { mealSlots: [], dailyCalorieTarget: 2000, kept: [{ ...kept, recipeId: 'l2' }] },
      { mealSlots: ['lunch' as const], dailyCalorieTarget: 800, avoid: new Set(['l1']) },
    ];

    const result = optimisePlan({ ...twoEach, days, maxConsecutiveDaysSameMeal: 2 });

    expect(result.assignments.map((placed) => placed.recipeId)).toEqual(['l1']);
    expect(result.report.relaxations).toEqual([]);
  });

  it('is filled as any day where it is to do without nothing', () => {
    expect(filled([], {}, 3)).toEqual(
      optimisePlan({ ...twoEach, seed: 3 }).assignments.map((placed) => placed.recipeId),
    );
  });
});

describe('recipeCoverage', () => {
  it('returns 1.0 when every required ingredient is fully stocked', () => {
    const reqs = [
      { ingredientId: 'a', canonicalQuantity: 200 },
      { ingredientId: 'b', canonicalQuantity: 100 },
    ];
    const pantry = new Map([
      ['a', 500],
      ['b', 300],
    ]);
    expect(recipeCoverage(reqs, pantry)).toBe(1);
  });

  it('caps each ingredient at the required mass — extra stock does not double-count', () => {
    const reqs = [
      { ingredientId: 'a', canonicalQuantity: 100 },
      { ingredientId: 'b', canonicalQuantity: 100 },
    ];
    // Pantry has 1000 g of 'a' (only 100 g counts) and 0 of 'b' → coverage 0.5.
    const pantry = new Map([['a', 1000]]);
    expect(recipeCoverage(reqs, pantry)).toBe(0.5);
  });

  it('returns 0 when the pantry is empty', () => {
    const reqs = [{ ingredientId: 'a', canonicalQuantity: 100 }];
    expect(recipeCoverage(reqs, new Map())).toBe(0);
  });

  it('returns 0 for an empty requirement list (defensive)', () => {
    expect(recipeCoverage([], new Map([['a', 100]]))).toBe(0);
  });

  it('partially covers when a row is short', () => {
    const reqs = [
      { ingredientId: 'a', canonicalQuantity: 200 },
      { ingredientId: 'b', canonicalQuantity: 100 },
    ];
    // 100 + 100 = 200 covered of 300 required → 0.6666…
    const pantry = new Map([
      ['a', 100],
      ['b', 100],
    ]);
    expect(recipeCoverage(reqs, pantry)).toBeCloseTo(2 / 3, 5);
  });
});

describe('what one serving of a recipe needs', () => {
  const chicken = { canonicalUnit: 'g' as const, gramsPerPiece: null, density: null };
  const egg = { canonicalUnit: 'g' as const, gramsPerPiece: 55, density: null };
  const milk = { canonicalUnit: 'ml' as const, gramsPerPiece: null, density: 1.03 };

  it('is the recipe divided by its servings, in canonical units', () => {
    const needs = requirementsPerServing({
      servings: 2,
      ingredients: [
        { ingredientId: 'chicken', quantity: 300, unit: 'g', ingredient: chicken },
        { ingredientId: 'egg', quantity: 4, unit: 'piece', ingredient: egg },
        { ingredientId: 'milk', quantity: 206, unit: 'g', ingredient: milk },
      ],
    });

    expect(needs).toEqual([
      { ingredientId: 'chicken', canonicalQuantity: 150 },
      { ingredientId: 'egg', canonicalQuantity: 110 },
      { ingredientId: 'milk', canonicalQuantity: 100 },
    ]);
  });

  it('makes a pantry that holds one serving cover a two-serving recipe in full', () => {
    const recipe = {
      servings: 2,
      ingredients: [
        { ingredientId: 'chicken', quantity: 300, unit: 'g' as const, ingredient: chicken },
      ],
    };

    expect(recipeCoverage(requirementsPerServing(recipe), new Map([['chicken', 150]]))).toBe(1);
  });

  it('leaves out a line that cannot be converted, and one of nothing', () => {
    const needs = requirementsPerServing({
      servings: 1,
      ingredients: [
        { ingredientId: 'chicken', quantity: 2, unit: 'piece', ingredient: chicken },
        { ingredientId: 'egg', quantity: 0, unit: 'g', ingredient: egg },
        { ingredientId: 'milk', quantity: 100, unit: 'ml', ingredient: milk },
      ],
    });

    expect(needs).toEqual([{ ingredientId: 'milk', canonicalQuantity: 100 }]);
  });

  it('takes a recipe that claims no servings as one serving', () => {
    const needs = requirementsPerServing({
      servings: 0,
      ingredients: [{ ingredientId: 'chicken', quantity: 300, unit: 'g', ingredient: chicken }],
    });

    expect(needs).toEqual([{ ingredientId: 'chicken', canonicalQuantity: 300 }]);
  });
});

describe('the kinds of protein a recipe counts as', () => {
  const food = (
    proteinPer100: number,
    proteinKind: ProteinKind | null,
    gramsPerPiece?: number,
  ) => ({
    canonicalUnit: 'g' as const,
    gramsPerPiece: gramsPerPiece ?? null,
    density: null,
    proteinPer100,
    proteinKind,
  });
  const chicken = food(22.5, 'chicken');
  const yogurt = food(10, 'dairy');
  const cheese = food(25, 'dairy');
  const egg = food(13, 'eggs', 50);
  const bread = food(13, null);
  const rice = food(7.1, null);

  it('are those that give at least a fifth of its protein', () => {
    // 33.75 g of protein from the chicken, 5 g from the yogurt and 7.1 g from the rice: the yogurt gives about a tenth.
    expect(
      proteinKindsOf({
        ingredients: [
          { quantity: 150, unit: 'g', ingredient: chicken },
          { quantity: 50, unit: 'g', ingredient: yogurt },
          { quantity: 100, unit: 'g', ingredient: rice },
        ],
      }),
    ).toEqual(['chicken']);
  });

  it('may be more than one', () => {
    // 13 g from two eggs, 7.5 g from the cheese and 7.8 g from the bread.
    expect(
      proteinKindsOf({
        ingredients: [
          { quantity: 2, unit: 'piece', ingredient: egg },
          { quantity: 30, unit: 'g', ingredient: cheese },
          { quantity: 60, unit: 'g', ingredient: bread },
        ],
      }),
    ).toEqual(['eggs', 'dairy']);
  });

  it('leave out a line that cannot be converted, and are none where there is no protein', () => {
    expect(
      proteinKindsOf({
        ingredients: [
          { quantity: 2, unit: 'piece', ingredient: chicken },
          { quantity: 100, unit: 'g', ingredient: rice },
        ],
      }),
    ).toEqual([]);
    expect(
      proteinKindsOf({ ingredients: [{ quantity: 10, unit: 'g', ingredient: food(0, 'dairy') }] }),
    ).toEqual([]);
  });
});

describe('the pace of a kind of protein limited in seven days', () => {
  /** A plan of `days` days, all of them filled by the run but those listed. */
  const filling = (days: number, ...notFilled: number[]): boolean[] =>
    Array.from({ length: days }, (_, day) => !notFilled.includes(day));

  it("holds a day's second meal of the kind to what the limit leaves for each day still to be filled", () => {
    // Ten in seven days: a meal and three sevenths for each of them. A first meal keeps to it, a second does in part.
    expect(kindPace([], 0, 10, filling(7))).toBe(1);
    expect(kindPace([0], 0, 10, filling(7))).toBeCloseTo(10 / 7 / 2);
    // Fourteen leave two for each day: a second meal keeps to it, a third does not.
    expect(kindPace([0], 0, 14, filling(7))).toBe(1);
    expect(kindPace([0, 0], 0, 14, filling(7))).toBeCloseTo(2 / 3);
  });

  it('lets every day have its first meal of the kind, though the limit leaves less than one for each', () => {
    expect(kindPace([], 0, 5, filling(7))).toBe(1);
    expect(kindPace([0], 0, 5, filling(7))).toBe(0.5);
  });

  it('shares what the meals of the days before left among the days still to come', () => {
    // Six of ten on the first three days: four for the last four, one for each.
    expect(kindPace([0, 0, 1, 1, 2, 2], 3, 10, filling(7))).toBe(1);
    expect(kindPace([0, 0, 1, 1, 2, 2, 3], 3, 10, filling(7))).toBe(0.5);
    // Two on the first day only: eight for six days.
    expect(kindPace([0, 0, 1], 1, 10, filling(7))).toBeCloseTo(8 / 6 / 2);
  });

  it('shares nothing with a day the run does not fill, and counts the meals that stay on one', () => {
    // Six for the three days filled: two for each.
    expect(kindPace([0], 0, 6, filling(7, 3, 4, 5, 6))).toBe(1);
    expect(kindPace([0], 0, 6, filling(7))).toBe(0.5);
    // Two meals that stay on the last two days, which the run does not fill: eight for the other five.
    expect(kindPace([5, 6, 0], 0, 10, filling(7, 5, 6))).toBeCloseTo(8 / 5 / 2);
  });

  it('is the tightest of the seven days that hold the day', () => {
    // A meal of the kind on each of the six days before the eighth: in the seven days that end on it four are left for
    // that day alone, in those that begin on it ten for seven days.
    expect(kindPace([1, 2, 3, 4, 5, 6, 7], 7, 10, filling(14))).toBeCloseTo(10 / 7 / 2);
  });
});

describe('a split whose carbohydrate is a ceiling', () => {
  /** A dish of these grams a serving, its energy worked out from them. */
  const dish = (
    id: string,
    slot: OptimizerRecipe['mealTypes'][number],
    protein: number,
    fat: number,
    carbs: number,
  ): OptimizerRecipe => ({
    ...recipe(id, [slot], protein * 4 + fat * 9 + carbs * 4),
    dietTags: ['low_carb'],
    proteinPerServing: protein,
    fatPerServing: fat,
    carbsPerServing: carbs,
    fiberPerServing: 0,
  });
  const recipes = [
    // One breakfast with a fifth of its energy from carbohydrate, three with almost none and the same protein.
    dish('starchy', 'breakfast', 30, 22, 25),
    dish('eggs-1', 'breakfast', 30, 32, 3),
    dish('eggs-2', 'breakfast', 30, 32, 3),
    dish('eggs-3', 'breakfast', 30, 32, 3),
    // With either breakfast the day stays inside low-carb's band: a tenth to a fifth from carbohydrate.
    dish('lunch-1', 'lunch', 40, 35, 22),
    dish('lunch-2', 'lunch', 40, 35, 22),
    dish('dinner-1', 'dinner', 40, 35, 22),
    dish('dinner-2', 'dinner', 40, 35, 22),
  ];
  const lowCarb = { protein: 0.3, fat: 0.5, carbs: 0.2 };
  const starchyDays = (dietType: OptimizerInput['dietType']): number =>
    optimisePlan({
      ...baseInput,
      recipes,
      days: uniformDays(7, ['breakfast', 'lunch', 'dinner'], 1500),
      dietType,
      macroSplit: lowCarb,
    }).assignments.filter((placed) => placed.recipeId === 'starchy').length;

  it('does not draw a low-carb day up to its carbohydrate: the breakfasts with almost none are taken as often', () => {
    // The same split as an aim (a custom diet) pulls the days to the starchy breakfast.
    const asAnAim = starchyDays('custom');
    const asACeiling = starchyDays('low_carb');
    expect(asAnAim).toBeGreaterThanOrEqual(4);
    expect(asACeiling).toBeLessThan(asAnAim);
    expect(asACeiling).toBeLessThanOrEqual(3);
  });
});

describe('a plan that weighs the nutrients besides the macros', () => {
  /** The weights with only `nutrient`'s row weighed, at `weight`. */
  const weighing = (nutrient: LabelNutrient, weight = 1): ScoreWeights => ({
    ...SCORE_WEIGHTS,
    nutrients: NUTRIENT_ROWS.map((row) => ({
      ...row,
      weight: row.nutrient === nutrient ? weight : 0,
    })),
  });
  const NONE: ScoreWeights = {
    ...SCORE_WEIGHTS,
    nutrients: NUTRIENT_ROWS.map((row) => ({ ...row, weight: 0 })),
  };
  /** Figures of a serving: `nutrient` as given (null: not known), every other one known and none. */
  const holding = (nutrient: LabelNutrient, grams: number | null): NutrientFigures => {
    const none = { grams: 0, unknown: 0 };
    return {
      fiber: none,
      sugars: none,
      salt: none,
      saturatedFat: none,
      [nutrient]: grams === null ? { grams: 0, unknown: 1 } : { grams, unknown: 0 },
    };
  };
  /** Two breakfasts alike in all but what they hold of `nutrient`, and a lunch and a dinner that keep to its limit. */
  const day =
    (
      nutrient: LabelNutrient,
      first: number | null,
      second: number | null,
      over: Partial<OptimizerInput> = {},
    ) =>
    (seed: number): OptimizerInput => ({
      ...baseInput,
      recipes: [
        { ...recipe('b-first', ['breakfast'], 500), nutrients: holding(nutrient, first) },
        { ...recipe('b-second', ['breakfast'], 500), nutrients: holding(nutrient, second) },
        {
          ...recipe('l1', ['lunch'], 700),
          nutrients: holding(nutrient, nutrient === 'fiber' ? 9 : 0.5),
        },
        {
          ...recipe('d1', ['dinner'], 600),
          nutrients: holding(nutrient, nutrient === 'fiber' ? 8 : 0.5),
        },
      ],
      days: uniformDays(1, ['breakfast', 'lunch', 'dinner'], 2000),
      seed,
      ...over,
    });
  const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
  /** On how many draws the first breakfast is the one taken. */
  const firstTaken = (input: (seed: number) => OptimizerInput, weights: ScoreWeights): number =>
    SEEDS.filter(
      (seed) =>
        optimisePlan(input(seed), weights).assignments.find((a) => a.slot === 'breakfast')!
          .recipeId === 'b-first',
    ).length;
  /** A meal of 300 kcal kept on the day, with 4 g of salt or with nothing of it known. */
  const saltyKept = (label: boolean): Partial<OptimizerInput> => {
    const known = (grams: number) => ({ grams, atLeast: false });
    const kept: KeptMeal = {
      calories: 300,
      fiber: 0,
      ...(label
        ? {
            label: {
              fiber: known(0),
              sugars: known(0),
              salt: known(4),
              saturatedFat: known(0),
            } satisfies LabelTotals,
          }
        : {}),
    };
    return {
      days: [
        { mealSlots: ['breakfast', 'lunch', 'dinner'], dailyCalorieTarget: 2000, kept: [kept] },
      ],
    };
  };

  it("holds the first meal of a day to its share of a limit: 3 g of salt at breakfast are under the day's 5 g, and lose", () => {
    expect(firstTaken(day('salt', 3, 0.5), weighing('salt'))).toBe(0);
    // Without the row the draw decides between them.
    expect(firstTaken(day('salt', 3, 0.5), NONE)).toBeGreaterThan(0);
  });

  it('leans towards the breakfast that brings a day nearer its least of fibre', () => {
    expect(firstTaken(day('fiber', 1, 8), weighing('fiber'))).toBe(0);
    expect(firstTaken(day('fiber', 1, 8), NONE)).toBeGreaterThan(0);
  });

  it('never lets a recipe whose figure is not known lead one alike whose figure is known and keeps to the limit', () => {
    // The day is over its salt with the meal it keeps: the known breakfast takes it nearer, and is taken.
    expect(firstTaken(day('salt', null, 0.5, saltyKept(true)), weighing('salt', 4))).toBe(0);
  });

  it('counts what a meal kept on the day holds with the meals it fills', () => {
    // Alone, both breakfasts keep to their share of the limit; beside 4 g of salt kept, the one with less is taken.
    expect(firstTaken(day('salt', 1.25, 0.2, saltyKept(true)), weighing('salt', 4))).toBe(0);
    expect(
      firstTaken(day('salt', 1.25, 0.2, saltyKept(false)), weighing('salt', 4)),
    ).toBeGreaterThan(0);
  });

  it('counts a part of the diary whose figure is not known as the limit allows, never as none', () => {
    /** The diary of the day: 300 kcal with 1.5 g of salt, and 400 kcal whose salt is none or not known. */
    const diary = (none: boolean): Partial<OptimizerInput> => {
      const known = (grams: number) => ({ grams, atLeast: false });
      const label = (salt: number | null): LabelTotals => ({
        fiber: known(0),
        sugars: known(0),
        salt: salt === null ? null : known(salt),
        saturatedFat: known(0),
      });
      return {
        days: [
          {
            mealSlots: ['breakfast', 'lunch', 'dinner'],
            dailyCalorieTarget: 2000,
            kept: [
              {
                calories: 700,
                fiber: 0,
                apart: heldApart([
                  { calories: 300, label: label(1.5) },
                  { calories: 400, label: label(none ? 0 : null) },
                ]),
              },
            ],
          },
        ],
      };
    };
    // Taken at the limit, the 400 kcal hold 1 g: with the saltier breakfast the day holds 3.75 g in 1200 kcal, over
    // its 3 g.
    expect(firstTaken(day('salt', 1.25, 0.2, diary(false)), weighing('salt', 4))).toBe(0);
    // Were they none, both breakfasts would keep to it, and the draw decides.
    expect(firstTaken(day('salt', 1.25, 0.2, diary(true)), weighing('salt', 4))).toBeGreaterThan(0);
  });

  it("counts a meal's topping by itself, and what its label does not know only of the rest of the meal", () => {
    /** A meal of 700 kcal kept on the day whose salt is not known, with a topping of 400 kcal of it holding `salt`. */
    const topped = (salt: number): Partial<OptimizerInput> => {
      const known = (grams: number) => ({ grams, atLeast: false });
      const label = (of: number | null): LabelTotals => ({
        fiber: known(0),
        sugars: known(0),
        salt: of === null ? null : known(of),
        saturatedFat: known(0),
      });
      return {
        days: [
          {
            mealSlots: ['breakfast', 'lunch', 'dinner'],
            dailyCalorieTarget: 2000,
            kept: [
              {
                calories: 700,
                fiber: 0,
                label: label(null),
                apart: heldApart([{ calories: 400, label: label(salt) }]),
              },
            ],
          },
        ],
      };
    };
    // The 300 kcal the label holds are taken at the limit, 0.75 g: beside 1.5 g of the topping the saltier breakfast
    // takes the day over its 3 g in 1200 kcal, and beside 0.75 g it does not.
    expect(firstTaken(day('salt', 1.25, 0.2, topped(1.5)), weighing('salt', 4))).toBe(0);
    expect(firstTaken(day('salt', 1.25, 0.2, topped(0.75)), weighing('salt', 4))).toBeGreaterThan(
      0,
    );
  });

  it("keeps a day to the profile's own limit where it sets one", () => {
    expect(firstTaken(day('salt', 1, 0.2), weighing('salt'))).toBeGreaterThan(0);
    expect(
      firstTaken(
        day('salt', 1, 0.2, {
          labelLimits: {
            saltAtMost: 1,
            fiberAtLeast: null,
            saturatedFatAtMost: null,
            sugarsAtMost: null,
          },
        }),
        weighing('salt'),
      ),
    ).toBe(0);
  });
});

describe('a plan that holds a day to its protein', () => {
  /** The weights with only the protein hold, at `hold`: neither the split nor a nutrient row has a say. */
  const holding = (hold: number): ScoreWeights => ({
    ...SCORE_WEIGHTS,
    macroFit: 0,
    nutrients: NUTRIENT_ROWS.map((row) => ({ ...row, weight: 0 })),
    proteinHold: hold,
  });
  /** Two breakfasts of 500 kcal alike in all but their protein; a day of 2000 kcal aiming at 30 % of it, 150 g. */
  const day =
    (first: number, second: number, over: Partial<OptimizerInput> = {}) =>
    (seed: number): OptimizerInput => ({
      ...baseInput,
      recipes: [
        { ...recipe('b-first', ['breakfast'], 500), proteinPerServing: first },
        { ...recipe('b-second', ['breakfast'], 500), proteinPerServing: second },
        recipe('l1', ['lunch'], 700),
        recipe('d1', ['dinner'], 600),
      ],
      days: uniformDays(1, ['breakfast', 'lunch', 'dinner'], 2000),
      macroSplit: { protein: 0.3, fat: 0.35, carbs: 0.35 },
      seed,
      ...over,
    });
  const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
  const firstTaken = (input: (seed: number) => OptimizerInput, weights: ScoreWeights): number =>
    SEEDS.filter(
      (seed) =>
        optimisePlan(input(seed), weights).assignments.find((a) => a.slot === 'breakfast')!
          .recipeId === 'b-first',
    ).length;

  it('takes, of two breakfasts alike, the one that holds its share of the protein', () => {
    // A quarter of the day is 37.5 g: 20 g falls short of it, 40 g holds it.
    expect(firstTaken(day(20, 40), holding(1))).toBe(0);
    expect(firstTaken(day(20, 40), holding(0))).toBeGreaterThan(0);
  });

  it('asks of the first meal of a day only its share of the protein', () => {
    // 37.5 g holds a quarter of the day as well as 60 g does: the draw decides between them.
    expect(firstTaken(day(37.5, 60), holding(2))).toBeGreaterThan(0);
  });

  it('counts a meal of the day whose protein is not known as holding what the day aims at', () => {
    // 600 kcal of one's own with no macros: the breakfast is three quarters of a serving, 375 kcal, and its share of
    // the protein is that of its own energy, 28.1 g, which three quarters of 37.5 g hold.
    const kept: Partial<OptimizerInput> = {
      days: [
        {
          mealSlots: ['breakfast', 'lunch', 'dinner'],
          dailyCalorieTarget: 2000,
          kept: [{ calories: 600, fiber: 0 }],
        },
      ],
    };
    expect(firstTaken(day(37.5, 60, kept), holding(2))).toBeGreaterThan(0);
  });
});

describe('a plan that holds a keto day under its carbohydrate', () => {
  /** The weights with only the hold of carbohydrate, at `hold`: neither the split nor a nutrient row has a say. */
  const holding = (hold: number): ScoreWeights => ({
    ...SCORE_WEIGHTS,
    macroFit: 0,
    nutrients: NUTRIENT_ROWS.map((row) => ({ ...row, weight: 0 })),
    proteinHold: 0,
    carbHold: hold,
  });
  const KETO = { protein: 0.25, fat: 0.7, carbs: 0.05 };
  /**
   * Two keto breakfasts of 31 g protein and 39 g fat alike in all but their carbohydrate: 5 g is 4 % of their energy,
   * 10.3 g is 8 %, over the ceiling of 5 %.
   */
  const dish = (
    id: string,
    slots: OptimizerRecipe['mealTypes'],
    carbs: number,
    fibre = 0,
    tag = 'keto',
  ) => ({
    ...recipe(id, slots, 475 + carbs * 4),
    dietTags: [tag],
    proteinPerServing: 31,
    fatPerServing: 39,
    carbsPerServing: carbs,
    fiberPerServing: fibre,
  });
  const day =
    (over: { carbs: number; fibre?: number }, under: number, input: Partial<OptimizerInput> = {}) =>
    (seed: number): OptimizerInput => ({
      ...baseInput,
      recipes: [
        dish('b-over', ['breakfast'], over.carbs, over.fibre),
        dish('b-under', ['breakfast'], under),
        dish('l1', ['lunch'], 5),
        dish('d1', ['dinner'], 5),
      ],
      days: uniformDays(1, ['breakfast', 'lunch', 'dinner'], 2000),
      macroSplit: KETO,
      dietType: 'keto',
      seed,
      ...input,
    });
  const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
  const overTaken = (input: (seed: number) => OptimizerInput, weights: ScoreWeights): number =>
    SEEDS.filter(
      (seed) =>
        optimisePlan(input(seed), weights).assignments.find((a) => a.slot === 'breakfast')!
          .recipeId === 'b-over',
    ).length;

  it('takes, of two keto breakfasts alike, the one that keeps the day under the ceiling', () => {
    expect(overTaken(day({ carbs: 10.3 }, 5), holding(1))).toBe(0);
    expect(overTaken(day({ carbs: 10.3 }, 5), holding(0))).toBeGreaterThan(0);
  });

  it('counts carbohydrate less its fibre, as keto does', () => {
    // 10.3 g of which 5.3 g is fibre count as 5 g: both breakfasts keep under the ceiling, and the draw decides.
    expect(overTaken(day({ carbs: 10.3, fibre: 5.3 }, 5), holding(2))).toBeGreaterThan(0);
  });

  it('asks nothing of a diet whose carbohydrate has a floor', () => {
    const lowCarb = (seed: number): OptimizerInput => ({
      ...day({ carbs: 10.3 }, 5)(seed),
      recipes: [
        // 37.5 g is 24 % of the energy: over the low-carb ceiling of 20 %, still a low-carb dish.
        dish('b-over', ['breakfast'], 37.5, 0, 'low_carb'),
        dish('b-under', ['breakfast'], 5, 0, 'low_carb'),
        dish('l1', ['lunch'], 5, 0, 'low_carb'),
        dish('d1', ['dinner'], 5, 0, 'low_carb'),
      ],
      macroSplit: { protein: 0.3, fat: 0.5, carbs: 0.2 },
      dietType: 'low_carb',
    });
    expect(overTaken(lowCarb, holding(2))).toBeGreaterThan(0);
  });
});

describe('a plan made for grams that stand on keto', () => {
  /** The weights with one term alone: the split's fit, or the hold of carbohydrate. */
  const only = (term: 'macroFit' | 'carbHold'): ScoreWeights => ({
    ...SCORE_WEIGHTS,
    macroFit: term === 'macroFit' ? 1 : 0,
    nutrients: NUTRIENT_ROWS.map((row) => ({ ...row, weight: 0 })),
    proteinHold: 0,
    carbHold: term === 'carbHold' ? 1 : 0,
  });
  /** Grams of 25 %, 55 % and 20 % of the day: more carbohydrate than keto's band, which the grams win over. */
  const GRAMS_SPLIT = { protein: 0.25, fat: 0.55, carbs: 0.2 };
  /** Two keto breakfasts of 31 g protein and 39 g fat alike in all but their carbohydrate: `carbs`, or 5 g. */
  const dish = (id: string, slots: OptimizerRecipe['mealTypes'], carbs: number) => ({
    ...recipe(id, slots, 475 + carbs * 4),
    dietTags: ['keto'],
    proteinPerServing: 31,
    fatPerServing: 39,
    carbsPerServing: carbs,
    fiberPerServing: 0,
  });
  const day =
    (banded: boolean, carbs = 30) =>
    (seed: number): OptimizerInput => ({
      ...baseInput,
      recipes: [
        dish('b-carbs', ['breakfast'], carbs),
        dish('b-lean', ['breakfast'], 5),
        dish('l1', ['lunch'], 30),
        dish('d1', ['dinner'], 30),
      ],
      days: uniformDays(1, ['breakfast', 'lunch', 'dinner'], 2000),
      macroSplit: GRAMS_SPLIT,
      dietType: 'keto',
      banded,
      seed,
    });
  const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
  const carbsTaken = (input: (seed: number) => OptimizerInput, weights: ScoreWeights): number =>
    SEEDS.filter(
      (seed) =>
        optimisePlan(input(seed), weights).assignments.find((a) => a.slot === 'breakfast')!
          .recipeId === 'b-carbs',
    ).length;

  it('aims at their carbohydrate from below too, which the band of keto lets be', () => {
    expect(carbsTaken(day(false), only('macroFit'))).toBe(SEEDS.length);
    expect(carbsTaken(day(true), only('macroFit'))).toBeLessThan(SEEDS.length);
  });

  it("holds the day under no ceiling of keto's", () => {
    // 60 g at breakfast take the day to 25 % of its energy, over the grams' 20 %, which the hold of keto would refuse.
    expect(carbsTaken(day(true, 60), only('carbHold'))).toBe(0);
    expect(carbsTaken(day(false, 60), only('carbHold'))).toBeGreaterThan(0);
  });
});

describe('a plan whose macros have kinds', () => {
  /** The weights with one term alone: the split's fit, or the hold of the kinds. */
  const only = (term: 'macroFit' | 'kindsHold'): ScoreWeights => ({
    ...SCORE_WEIGHTS,
    macroFit: term === 'macroFit' ? 1 : 0,
    nutrients: NUTRIENT_ROWS.map((row) => ({ ...row, weight: 0 })),
    proteinHold: 0,
    carbHold: 0,
    kindsHold: term === 'kindsHold' ? 1 : 0,
  });
  /** Two breakfasts alike in all but their fat: `fat` grams, or 12. */
  const dish = (id: string, slots: OptimizerRecipe['mealTypes'], fat: number) => ({
    ...recipe(id, slots, 20 * 4 + fat * 9 + 60 * 4),
    proteinPerServing: 20,
    fatPerServing: fat,
    carbsPerServing: 60,
    fiberPerServing: 0,
  });
  const day =
    (kinds: OptimizerInput['kinds'], fat = 40) =>
    (seed: number): OptimizerInput => ({
      ...baseInput,
      recipes: [
        dish('b-fat', ['breakfast'], fat),
        dish('b-lean', ['breakfast'], 12),
        dish('l1', ['lunch'], 22),
        dish('d1', ['dinner'], 22),
      ],
      days: uniformDays(1, ['breakfast', 'lunch', 'dinner'], 2000),
      macroSplit: { protein: 0.15, fat: 0.3, carbs: 0.55 },
      dietType: 'balanced',
      kinds,
      seed,
    });
  const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
  const fatTaken = (input: (seed: number) => OptimizerInput, weights: ScoreWeights): number =>
    SEEDS.filter(
      (seed) =>
        optimisePlan(input(seed), weights).assignments.find((a) => a.slot === 'breakfast')!
          .recipeId === 'b-fat',
    ).length;

  it('holds fat under its most, where a day of aims alone leaves the choice to the draw', () => {
    // 40 g at breakfast take the day over the 30 % of fat its split aims at; 12 g keep it under.
    const most = { protein: 'aim', fat: 'most', carbs: 'aim' } as const;
    expect(fatTaken(day(most), only('kindsHold'))).toBe(0);
    // Without kinds the hold weighs both alike: the draw of each seed decides.
    expect(fatTaken(day(null), only('kindsHold'))).toBeGreaterThan(0);
  });

  it('holds the grams its day comes to once sized to its target, not its shares alone', () => {
    // Alike by their shares (29.5 % of their energy fat, under the 30 % aimed at), not by their labels: the dense one's
    // says 400 kcal of the 440 its macros hold, so at the day's 500 kcal it holds 18 g of fat, over the 16.7 g aimed at.
    const breakfast = (id: string, calories: number, scale: number): OptimizerRecipe => ({
      ...recipe(id, ['breakfast'], calories),
      proteinPerServing: 25.6 * scale,
      fatPerServing: 16.4 * scale,
      carbsPerServing: 62.4 * scale,
      fiberPerServing: 0,
    });
    const morning =
      (kinds: OptimizerInput['kinds']) =>
      (seed: number): OptimizerInput => ({
        ...baseInput,
        recipes: [breakfast('b-plain', 500, 1), breakfast('b-dense', 400, 0.88)],
        days: uniformDays(1, ['breakfast'], 500),
        macroSplit: { protein: 0.2, fat: 0.3, carbs: 0.5 },
        dietType: 'balanced',
        kinds,
        seed,
      });
    const denseTaken = (kinds: OptimizerInput['kinds']): number =>
      SEEDS.filter(
        (seed) =>
          optimisePlan(morning(kinds)(seed), only('kindsHold')).assignments[0]!.recipeId ===
          'b-dense',
      ).length;
    expect(denseTaken({ protein: 'aim', fat: 'most', carbs: 'aim' })).toBe(0);
    expect(denseTaken(null)).toBeGreaterThan(0);
  });

  it('counts the day as sizing brings it to its target, a breakfast over its energy holding less once sized down', () => {
    // 440 kcal a serving come to 550 kcal in the quarters a serving is taken in, 18 g of fat; sized down to the day's
    // 500 they hold 16.4 g, under the 16.7 g aimed at. The other's 17.2 g at 500 kcal are over it either way.
    const breakfast = (id: string, calories: number, fat: number): OptimizerRecipe => ({
      ...recipe(id, ['breakfast'], calories),
      fatPerServing: fat,
      proteinPerServing: (calories * 0.2) / 4,
      carbsPerServing: (calories - fat * 9 - calories * 0.2) / 4,
      fiberPerServing: 0,
    });
    const input = (seed: number): OptimizerInput => ({
      ...baseInput,
      recipes: [breakfast('b-sized', 440, 14.4), breakfast('b-over', 500, 17.2)],
      days: uniformDays(1, ['breakfast'], 500),
      macroSplit: { protein: 0.2, fat: 0.3, carbs: 0.5 },
      dietType: 'balanced',
      kinds: { protein: 'aim', fat: 'most', carbs: 'aim' },
      seed,
    });
    // The energy each comes to is left out: the hold alone decides.
    const weights = { ...only('kindsHold'), calorieFit: 0 };
    const sizedTaken = SEEDS.filter(
      (seed) => optimisePlan(input(seed), weights).assignments[0]!.recipeId === 'b-sized',
    ).length;
    expect(sizedTaken).toBe(SEEDS.length);
  });

  it('keeps a day a little inside its most, as the rounding of portions moves it a few grams', () => {
    // At 500 kcal fat may come to 16.7 g: 16.5 g are under it by a gram's part, 15.3 g by more than the margin.
    const breakfast = (id: string, fat: number): OptimizerRecipe => ({
      ...recipe(id, ['breakfast'], 500),
      fatPerServing: fat,
      proteinPerServing: 25,
      carbsPerServing: (500 - fat * 9 - 100) / 4,
      fiberPerServing: 0,
    });
    const input = (seed: number): OptimizerInput => ({
      ...baseInput,
      recipes: [breakfast('b-edge', 16.5), breakfast('b-room', 15.3)],
      days: uniformDays(1, ['breakfast'], 500),
      macroSplit: { protein: 0.2, fat: 0.3, carbs: 0.5 },
      dietType: 'balanced',
      kinds: { protein: 'aim', fat: 'most', carbs: 'aim' },
      seed,
    });
    const roomTaken = SEEDS.filter(
      (seed) => optimisePlan(input(seed), only('kindsHold')).assignments[0]!.recipeId === 'b-room',
    ).length;
    expect(roomTaken).toBe(SEEDS.length);
  });
});

describe('a plan whose breakfasts are without meat or fish', () => {
  const veg = (r: OptimizerRecipe): OptimizerRecipe => ({ ...r, dietTags: ['vegetarian'] });
  /** Two breakfasts with meat, one without, a second breakfast with meat alone, over four weeks. */
  const input = (over: Partial<OptimizerInput> = {}): OptimizerInput => ({
    ...baseInput,
    recipes: [
      recipe('b-ham', ['breakfast'], 450),
      recipe('b-salmon', ['breakfast'], 480),
      veg(recipe('b-eggs', ['breakfast'], 470)),
      recipe('sb-ham', ['second_breakfast'], 250),
      ...baseInput.recipes.filter((r) => !r.mealTypes.includes('breakfast')),
    ],
    days: uniformDays(28, ['breakfast', 'second_breakfast', 'lunch', 'dinner'], 2200),
    maxConsecutiveDaysSameMeal: 28,
    maxTimesPerWeekSameMeal: 7,
    ...over,
  });
  const breakfasts = (result: ReturnType<typeof optimisePlan>) =>
    new Set(result.assignments.filter((a) => a.slot === 'breakfast').map((a) => a.recipeId));

  it('takes every breakfast from the recipes with the vegetarian tag, and the second breakfast as ever', () => {
    const result = optimisePlan(input({ breakfasts: 'meatless' }));
    expect(breakfasts(result)).toEqual(new Set(['b-eggs']));
    expect(result.assignments.filter((a) => a.slot === 'second_breakfast')).toHaveLength(28);
  });

  it('takes breakfasts with meat where the plan does not ask', () => {
    expect([...breakfasts(optimisePlan(input()))].some((id) => id !== 'b-eggs')).toBe(true);
  });

  it('keeps a breakfast with meat pinned by hand', () => {
    const days = uniformDays(28, ['breakfast', 'second_breakfast', 'lunch', 'dinner'], 2200);
    days[3] = { ...days[3]!, lockedSlots: [{ slot: 'breakfast', recipeId: 'b-ham' }] };
    const result = optimisePlan(input({ breakfasts: 'meatless', days }));
    expect(
      result.assignments.find((a) => a.dayIndex === 3 && a.slot === 'breakfast')?.recipeId,
    ).toBe('b-ham');
    expect(
      result.assignments
        .filter((a) => a.slot === 'breakfast' && a.dayIndex !== 3)
        .map((a) => a.recipeId),
    ).toEqual(Array.from({ length: 27 }, () => 'b-eggs'));
  });

  it('names a breakfast it cannot fill without meat or fish as such', () => {
    const run = () =>
      optimisePlan(
        input({
          breakfasts: 'meatless',
          recipes: input().recipes.filter((r) => r.id !== 'b-eggs'),
        }),
      );
    expect(run).toThrow(OptimizerError);
    try {
      run();
    } catch (err) {
      expect((err as OptimizerError).gap).toEqual({
        slot: 'breakfast',
        dietType: 'balanced',
        breakfasts: 'meatless',
      });
    }
  });
});

describe('a plan whose breakfasts are sweet', () => {
  const as = (taste: string, dietTags: string[], r: OptimizerRecipe): OptimizerRecipe => ({
    ...r,
    taste,
    dietTags,
  });
  /** Two sweet breakfasts, a savoury one without meat, one marked sweet that holds bacon, one of no taste, over four weeks. */
  const input = (over: Partial<OptimizerInput> = {}): OptimizerInput => ({
    ...baseInput,
    recipes: [
      as('sweet', ['vegetarian'], recipe('b-oats', ['breakfast'], 450)),
      as('sweet', ['vegetarian'], recipe('b-pancakes', ['breakfast'], 480)),
      as('savoury', ['vegetarian'], recipe('b-eggs', ['breakfast'], 470)),
      as('sweet', [], recipe('b-bacon-pancakes', ['breakfast'], 460)),
      { ...recipe('b-unread', ['breakfast'], 455), dietTags: ['vegetarian'] },
      as('savoury', [], recipe('sb-ham', ['second_breakfast'], 250)),
      ...baseInput.recipes.filter((r) => !r.mealTypes.includes('breakfast')),
    ],
    days: uniformDays(28, ['breakfast', 'second_breakfast', 'lunch', 'dinner'], 2200),
    maxConsecutiveDaysSameMeal: 28,
    maxTimesPerWeekSameMeal: 7,
    breakfasts: 'sweet',
    ...over,
  });
  const at = (result: ReturnType<typeof optimisePlan>, slot: string) =>
    new Set(result.assignments.filter((a) => a.slot === slot).map((a) => a.recipeId));

  it('takes every breakfast from the sweet dishes without meat or fish, and the second breakfast as ever', () => {
    const result = optimisePlan(input());
    expect(at(result, 'breakfast')).toEqual(new Set(['b-oats', 'b-pancakes']));
    expect(at(result, 'second_breakfast')).toEqual(new Set(['sb-ham']));
  });

  it('takes savoury ones as well where the plan does not ask', () => {
    const taken = at(optimisePlan(input({ breakfasts: null })), 'breakfast');
    expect([...taken].some((id) => id !== 'b-oats' && id !== 'b-pancakes')).toBe(true);
  });

  it('names a breakfast it cannot fill with a sweet dish as such', () => {
    const none = input({ recipes: input().recipes.filter((r) => r.taste !== 'sweet') });
    let gap: unknown;
    try {
      optimisePlan(none);
    } catch (err) {
      gap = (err as OptimizerError).gap;
    }
    expect(gap).toEqual({ slot: 'breakfast', dietType: 'balanced', breakfasts: 'sweet' });
  });
});
