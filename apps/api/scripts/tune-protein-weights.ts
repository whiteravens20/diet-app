// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What the hold of a day's protein (`proteinHold`) does to plans that waste nothing, and what the pace of the kinds of
 * protein limited in seven days (`kindsPace`) does to plans with limits on them, on a catalogue: for each diet and
 * each weight, how many days are off the diet's split, how many short of their protein as a plan's day says it (more
 * than a fifth under what they aim at, where the split is not off), how many hold less than four fifths of it
 * whatever the split, how much of what the plans buy in packs that do not keep they use, and how many different
 * recipes a week holds. A plan that wastes nothing (`NO_WASTE`) plans with its weights, its days to eat an opened pack
 * within and its repeats, has its packs closed after the planner and the rests of packs put into the meals that
 * finish them, as the application does (`closePacks`, `packRests`), and puts what it does not eat fresh of meat and
 * fish in the freezer; any other plan is made with the limits of a new profile and every kind of protein held to two
 * meals a day and ten in seven days, or to one and five. Every row counts the meals as sized. Weeks of 1400 and 2000
 * kcal, three to five meals a day. The weight of the hold in `NO_WASTE_WEIGHTS` and of the pace in `SCORE_WEIGHTS`
 * were chosen from this table; run it again when the catalogue has grown.
 *
 *   npx tsx scripts/tune-protein-weights.ts [data directory]
 */
import { join } from 'node:path';
import { DietType, MEAL_SLOTS_BY_COUNT, PROTEIN_SHORT, ProteinKind } from '@diet-app/shared';
import { readCatalogue } from '../src/admin/seed/catalogue.js';
import { closePacks } from '../src/engine/close-packs.js';
import {
  countedMacros,
  countedShares,
  distanceOnDiet,
  MACROS_OFF,
  macroSplitOf,
  macrosForCalories,
} from '../src/engine/nutrition.js';
import {
  optimisePlan,
  SCORE_WEIGHTS,
  uniformDays,
  type ScoreWeights,
} from '../src/engine/optimizer.js';
import { packRests } from '../src/engine/pack-rests.js';
import { packUse, type Pack } from '../src/engine/packs.js';
import { sizeAssignments } from '../src/engine/rebalance.js';
import { NO_WASTE, type WasteLevel } from '../src/engine/waste-levels.js';
import { dailyNeeds, plannable } from './catalogue-plans.js';

const SEEDS = 20;
const DAYS = 7;
const TARGETS = [1400, 2000];
const HOLDS = [0.5, 1, 2, 3, 4];
const PACES = [0, 0.5, 1, 2];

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
const ingredientOf = new Map(
  catalogue.ingredients.map((ingredient) => [ingredient.slug, ingredient]),
);
const energyPer100 = new Map(
  catalogue.ingredients.map((ingredient) => [ingredient.slug, ingredient.caloriesPer100]),
);
/** A pack as a kitchen keeps it at a level: what the level freezes of it goes in the freezer. */
const frozenAt = (level: WasteLevel | null, id: string, pack: Pack): Pack =>
  level?.freezes?.(ingredientOf.get(id) ?? {}) ? { ...pack, freezes: true } : pack;
/** The packs as a level plans with them: each eaten within its level's days, and frozen where the level freezes it. */
const packsAt = (level: WasteLevel): Map<string, Pack> =>
  new Map(
    [...perishablePacks].map(([id, pack]) => [
      id,
      { ...frozenAt(level, id, pack), keepDays: level.keepDays(ingredientOf.get(id) ?? {}) },
    ]),
  );
/** Every kind of protein held to these meals of a day and of seven days. */
const kindsAt = (perDay: number, perWeek: number) =>
  new Map(ProteinKind.options.map((kind) => [kind, { perDay, perWeek }] as const));

interface Row {
  label: string;
  level: WasteLevel | null;
  kinds: ReturnType<typeof kindsAt> | null;
  weights: ScoreWeights;
}
const ROWS: Row[] = [
  ...HOLDS.map((hold) => ({
    label: `wastes nothing, hold ${hold.toFixed(2)}`,
    level: NO_WASTE,
    kinds: null,
    weights: { ...NO_WASTE.weights, proteinHold: hold },
  })),
  ...PACES.map((pace) => ({
    label: `kinds 2 and 10, pace ${pace.toFixed(1)}`,
    level: null,
    kinds: kindsAt(2, 10),
    weights: { ...SCORE_WEIGHTS, kindsPace: pace },
  })),
  ...[0, SCORE_WEIGHTS.kindsPace].map((pace) => ({
    label: `kinds 1 and 5, pace ${pace.toFixed(1)}`,
    level: null,
    kinds: kindsAt(1, 5),
    weights: { ...SCORE_WEIGHTS, kindsPace: pace },
  })),
  ...[
    [0.5, 0],
    [NO_WASTE.weights.proteinHold, SCORE_WEIGHTS.kindsPace],
  ].map(([hold, pace]) => ({
    label: `both, hold ${hold!.toFixed(2)}, pace ${pace!.toFixed(1)}`,
    level: NO_WASTE,
    kinds: kindsAt(2, 10),
    weights: { ...NO_WASTE.weights, proteinHold: hold!, kindsPace: pace! },
  })),
];

console.log(
  `${recipes.length} recipes and ${perishablePacks.size} packs that do not keep, from ${dataDir}; weeks of ${TARGETS.join(' and ')} kcal, ${SEEDS} draws for each of three, four and five meals a day\n`,
);
for (const diet of DietType.options.filter((option) => option !== 'custom')) {
  const split = macroSplitOf(diet);
  console.log(diet);
  console.log(
    '  setting                         off the split %   short of protein %   under four fifths %   packs used %   recipes in a week',
  );
  for (const { label, level, kinds, weights } of ROWS) {
    const planned = level ? packsAt(level) : perishablePacks;
    const consecutive = Math.max(2, level?.repeats?.daysInARow ?? 0);
    const perWeek = Math.max(3, level?.repeats?.timesAWeek ?? 0);
    const twiceADay = level?.repeats?.twiceADay ?? false;
    let days = 0;
    let off = 0;
    let short = 0;
    let under = 0;
    let bought = 0;
    let used = 0;
    let distinct = 0;
    let plans = 0;
    for (const meals of [3, 4, 5]) {
      for (const target of TARGETS) {
        const aim = macrosForCalories(target, diet).protein;
        for (let seed = 1; seed <= SEEDS; seed += 1) {
          const week = uniformDays(DAYS, MEAL_SLOTS_BY_COUNT[meals]!, target);
          let result;
          try {
            result = optimisePlan(
              {
                recipes,
                days: week,
                macroSplit: split,
                dietType: diet,
                mealPrepFriendly: false,
                maxConsecutiveDaysSameMeal: consecutive,
                maxTimesPerWeekSameMeal: perWeek,
                twiceADay,
                ...(kinds ? { maxMealsPerKind: kinds } : {}),
                perishablePacks: planned,
                seed,
              },
              weights,
            );
          } catch {
            continue; // No recipe for one of the meals on this diet.
          }
          plans += 1;
          const sized = sizeAssignments(week, recipes, result.assignments, split, diet);
          const [closed] = !level
            ? [sized]
            : closePacks({
                plans: [
                  {
                    recipes,
                    days: week,
                    assignments: sized,
                    split,
                    dietType: diet,
                    judge: { kinds: null, banded: true },
                    mealPrepFriendly: false,
                    limits: { consecutive, perWeek, twiceADay },
                  },
                ],
                packs: planned,
                splitSlack: level.splitSlack,
              });
          // The rests of packs, into the meals that finish them.
          const rests = level
            ? packRests({
                plans: [{ recipes, days: week, assignments: closed!, mealPrepFriendly: false }],
                packs: planned,
                energyPer100,
                caps: level.rests,
              })[0]!
            : new Map();
          // What each meal is as it is eaten: its servings at the portion its day is sized to.
          const eaten = closed!.map((placed) => ({
            ...placed,
            servings: placed.servings * placed.quantityScale,
          }));
          distinct += new Set(eaten.map((placed) => placed.recipeId)).size;
          const needs = dailyNeeds(eaten, byId, DAYS);
          for (const [index, given] of rests)
            for (const rest of given) {
              const row = needs.get(rest.ingredientId);
              if (row) row[closed![index]!.dayIndex]! += rest.amount;
            }
          const counted = packUse(
            needs,
            new Map([...perishablePacks].map(([id, pack]) => [id, frozenAt(level, id, pack)])),
          );
          bought += counted.bought;
          used += counted.used;
          for (let day = 0; day < DAYS; day += 1) {
            const held = { protein: 0, fat: 0, carbs: 0 };
            let fiber = 0;
            for (const placed of eaten.filter((a) => a.dayIndex === day)) {
              const recipe = byId.get(placed.recipeId)!;
              held.protein += recipe.proteinPerServing * placed.servings;
              held.fat += recipe.fatPerServing * placed.servings;
              held.carbs += recipe.carbsPerServing * placed.servings;
              fiber += recipe.fiberPerServing * placed.servings;
            }
            const shares = countedShares(countedMacros(diet, held, fiber));
            if (!shares) continue;
            days += 1;
            const isOff = distanceOnDiet(shares, split, diet) > MACROS_OFF;
            const isUnder = held.protein < (1 - PROTEIN_SHORT) * aim;
            if (isOff) off += 1;
            if (isUnder) under += 1;
            if (isUnder && !isOff) short += 1;
          }
        }
      }
    }
    if (plans === 0) {
      console.log(`  ${label.padEnd(30)}  no plan can be made`);
      continue;
    }
    const share = (part: number, whole: number): string =>
      whole > 0 ? ((100 * part) / whole).toFixed(1) : '-';
    console.log(
      `  ${label.padEnd(30)}  ${share(off, days).padStart(15)}   ${share(short, days).padStart(18)}   ${share(under, days).padStart(19)}   ${share(used, bought).padStart(12)}   ${(distinct / plans).toFixed(1).padStart(17)}`,
    );
  }
  console.log('');
}
