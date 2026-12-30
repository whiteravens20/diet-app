// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What the weight of a day set to use up what goes off by it (`ScoreWeights.useUp`) does to that day, on a
 * catalogue: for each level of waste and each diet, on how many of such days the food that goes off that day is
 * eaten, and on how many the day comes off the diet's split so far that it is said. The first row is the same
 * day not set so, with the whole pantry counted as in any other day. Each draw is a plan of three days whose last
 * is the one, with a pantry of one food that goes off on it and of others that keep.
 * The weights were chosen from this table; run it again when the catalogue has grown.
 *
 *   npx tsx scripts/tune-use-up-weight.ts [data directory]
 */
import { join } from 'node:path';
import { DietType, fitsDiet, MEAL_SLOTS_BY_COUNT } from '@diet-app/shared';
import { readCatalogue } from '../src/admin/seed/catalogue.js';
import {
  countedMacros,
  countedShares,
  distanceOnDiet,
  MACROS_OFF,
  macroSplitOf,
} from '../src/engine/nutrition.js';
import {
  optimisePlan,
  recipeCoverage,
  SCORE_WEIGHTS,
  uniformDays,
  type OptimizerRecipe,
  type ScoreWeights,
} from '../src/engine/optimizer.js';
import { LESS_WASTE, NO_WASTE } from '../src/engine/waste-levels.js';
import { plannable } from './catalogue-plans.js';

const LEVELS: readonly { name: string; weights: ScoreWeights }[] = [
  { name: 'an ordinary plan', weights: SCORE_WEIGHTS },
  { name: 'a plan that wastes less', weights: LESS_WASTE.weights },
  { name: 'a plan that wastes nothing', weights: NO_WASTE.weights },
];
const WEIGHTS = [0.1, 0.6, 0.8, 1.1, 1.5, 2, 3];
const SEEDS = 20;
const DAYS = 3;
const TARGET = 2000;
/** The day set so: the last. */
const THE_DAY = DAYS - 1;
/** Only a food some recipes of the diet hold can be used up. */
const LEAST_RECIPES = 4;
/** How many other foods the pantry holds, and how many servings' worth of each. */
const OTHERS = 7;
const SERVINGS = 3;

const dataDir = process.argv[2] ?? join(__dirname, '../../../data');
const { catalogue, problems } = readCatalogue(dataDir);
if (!catalogue) {
  console.error(
    `The data in ${dataDir} does not load: ${problems.length} problem(s). Run the data lint.`,
  );
  process.exit(1);
}
const { recipes, perishablePacks } = plannable(catalogue);
const byId = new Map(recipes.map((recipe) => [recipe.id, recipe]));

/** A draw that is the same every run: a linear congruential generator from the seed. */
function drawn(seed: number): () => number {
  let state = seed * 2654435761;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/** How much of each recipe the pantry covers. */
const coverageOf = (pantry: ReadonlyMap<string, number>): Map<string, number> =>
  new Map(
    recipes.map((recipe) => [
      recipe.id,
      recipeCoverage(
        [...(recipe.amounts ?? [])].map(([ingredientId, canonicalQuantity]) => ({
          ingredientId,
          canonicalQuantity,
        })),
        new Map(pantry),
      ),
    ]),
  );

/** Of each ingredient of a diet's recipes: how many hold it, and the most a serving takes. */
function takenBy(ofDiet: readonly OptimizerRecipe[]): Map<string, { in: number; most: number }> {
  const taken = new Map<string, { in: number; most: number }>();
  for (const recipe of ofDiet)
    for (const [id, quantity] of recipe.amounts ?? []) {
      const one = taken.get(id) ?? { in: 0, most: 0 };
      taken.set(id, { in: one.in + 1, most: Math.max(one.most, quantity) });
    }
  return taken;
}

console.log(
  `${recipes.length} recipes and ${perishablePacks.size} packs that do not keep, from ${dataDir}; plans of ${DAYS} days of ${TARGET} kcal, three meals a day, ${SEEDS} draws for each food\n`,
);
for (const level of LEVELS)
  for (const diet of DietType.options.filter((option) => option !== 'custom')) {
    const split = macroSplitOf(diet)!;
    const taken = takenBy(recipes.filter((recipe) => fitsDiet(recipe.dietTags, diet)));
    const every = [...taken.keys()].sort();
    const foods = every.filter(
      (id) => perishablePacks.has(id) && taken.get(id)!.in >= LEAST_RECIPES,
    );
    console.log(`${level.name}, ${diet}: ${foods.length} foods`);
    console.log('  weight of the day   eats it %   off its split %   points off');
    for (const useUp of [null, ...WEIGHTS]) {
      let days = 0;
      let eaten = 0;
      let off = 0;
      let points = 0;
      for (const food of foods)
        for (let seed = 1; seed <= SEEDS; seed += 1) {
          const random = drawn(seed * 13 + food.length);
          const pantry = new Map([[food, taken.get(food)!.most * 2]]);
          const going = coverageOf(pantry);
          while (pantry.size <= OTHERS) {
            const id = every[Math.floor(random() * every.length)]!;
            if (!pantry.has(id)) pantry.set(id, taken.get(id)!.most * SERVINGS);
          }
          const { assignments } = optimisePlan(
            {
              recipes,
              days: uniformDays(DAYS, MEAL_SLOTS_BY_COUNT[3]!, TARGET).map((day, index) =>
                index === THE_DAY && useUp !== null ? { ...day, inventoryCoverage: going } : day,
              ),
              macroSplit: split,
              dietType: diet,
              mealPrepFriendly: false,
              maxConsecutiveDaysSameMeal: 2,
              maxTimesPerWeekSameMeal: 3,
              perishablePacks,
              inventoryCoverage: coverageOf(pantry),
              seed,
            },
            useUp === null ? level.weights : { ...level.weights, useUp },
          );
          const held = { protein: 0, fat: 0, carbs: 0 };
          let fiber = 0;
          let ate = false;
          for (const { dayIndex, recipeId, servings } of assignments) {
            if (dayIndex !== THE_DAY) continue;
            const recipe = byId.get(recipeId)!;
            held.protein += recipe.proteinPerServing * servings;
            held.fat += recipe.fatPerServing * servings;
            held.carbs += recipe.carbsPerServing * servings;
            fiber += recipe.fiberPerServing * servings;
            ate ||= recipe.amounts?.has(food) ?? false;
          }
          const shares = countedShares(countedMacros(diet, held, fiber));
          if (!shares) continue;
          const distance = distanceOnDiet(shares, split, diet);
          days += 1;
          if (ate) eaten += 1;
          if (distance > MACROS_OFF) off += 1;
          points += distance;
        }
      const share = (count: number) => ((count / days) * 100).toFixed(1).padStart(9);
      console.log(
        `  ${(useUp === null ? 'not set so' : useUp.toFixed(1)).padEnd(17)} ${share(eaten)}   ${share(off)}        ${share(points)}`,
      );
    }
  }
