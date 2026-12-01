// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What the weights of the nutrient rows (`NUTRIENT_ROWS`) do to plans, on a catalogue: for each diet, at 1400,
 * 2000 and 2800 kcal, and for each set of weights, what the days of a week hold of fibre, saturated fat, salt and
 * sugars against the limits the rows keep to, as the planner counts them (a part of a day whose figure is not
 * known as `dayRows` takes it), and what that costs: how far the days are from the diet's split, how many keep to their
 * calories, how many keto and low-carb days keep to the band of carbohydrate, how much of what is bought in packs
 * that do not keep is used, how many different recipes a week holds, how many meals are outside a limit, and how
 * many days are off the split or short of their protein as a plan's day says it. The first row is a plan as it was
 * made before the rows ("today": no row, no hold of protein); then each row is tried alone, the last time at a weight
 * past any it would be given, to show what the catalogue can reach, then all of them together, each beside the hold
 * of protein of `SCORE_WEIGHTS`; then the rows of `NUTRIENT_ROWS` beside other weights of that hold, and beside weights
 * of the hold of a keto day's carbohydrate (`carbHold`). The weights in `NUTRIENT_ROWS`, of `proteinHold` and of
 * `carbHold` were chosen from this table; run it again when the catalogue has grown.
 *
 *   npx tsx scripts/tune-nutrient-weights.ts [data directory] [--tsv file]
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DietType,
  fitsDiet,
  MEAL_SLOTS_BY_COUNT,
  PROTEIN_SHORT,
  type LabelNutrient,
} from '@diet-app/shared';
import { readCatalogue } from '../src/admin/seed/catalogue.js';
import {
  countedMacros,
  countedShares,
  distanceOnDiet,
  MACROS_OFF,
  macroSplitOf,
  macrosForCalories,
  shownTarget,
} from '../src/engine/nutrition.js';
import {
  averageDensities,
  dayRows,
  heldOf,
  holdNutrients,
  noDayNutrients,
  NUTRIENT_ROWS,
  type NutrientRow,
} from '../src/engine/nutrient-rows.js';
import { optimisePlan, SCORE_WEIGHTS, uniformDays } from '../src/engine/optimizer.js';
import { packUse } from '../src/engine/packs.js';
import { dailyNeeds, plannable } from './catalogue-plans.js';

const ALONE = [0.1, 0.25, 0.5, 1, 4];
const TOGETHER = [0.1, 0.25, 0.5, 0.75, 1];
const TARGETS = [1400, 2000, 2800];
const SEEDS = 20;
const DAYS = 7;

const args = process.argv.slice(2);
const tsvAt = args.indexOf('--tsv');
const tsvFile = tsvAt >= 0 ? args[tsvAt + 1] : undefined;
const dataDir =
  args.find((arg, index) => !arg.startsWith('--') && index !== tsvAt + 1) ??
  join(__dirname, '../../../data');
const { catalogue, problems } = readCatalogue(dataDir);
if (!catalogue) {
  console.error(
    `The data in ${dataDir} does not load: ${problems.length} problem(s). Run the data lint.`,
  );
  process.exit(1);
}

const { recipes, perishablePacks } = plannable(catalogue);
const byId = new Map(recipes.map((recipe) => [recipe.id, recipe]));
const weighted = (weightOf: (row: NutrientRow) => number): NutrientRow[] =>
  NUTRIENT_ROWS.map((row) => ({ ...row, weight: weightOf(row) }));
const HOLDS = [0, 0.25, 0.5, 1, 2];
const CARB_HOLDS = [0, 0.25, 0.5, 1, 2];
const configs: { label: string; rows: NutrientRow[]; hold?: number; carbHold?: number }[] = [
  { label: 'today', rows: weighted(() => 0), hold: 0, carbHold: 0 },
  ...NUTRIENT_ROWS.flatMap((alone) =>
    ALONE.map((weight) => ({
      label: `${alone.nutrient} ${weight}`,
      rows: weighted((row) => (row.nutrient === alone.nutrient ? weight : 0)),
    })),
  ),
  ...TOGETHER.map((weight) => ({ label: `all ${weight}`, rows: weighted(() => weight) })),
  ...HOLDS.map((hold) => ({
    label: `rows, protein ${hold}`,
    rows: NUTRIENT_ROWS.map((row) => ({ ...row })),
    hold,
  })),
  ...CARB_HOLDS.map((carbHold) => ({
    label: `rows, protein, keto carbs ${carbHold}`,
    rows: NUTRIENT_ROWS.map((row) => ({ ...row })),
    carbHold,
  })),
];

const COLUMNS = [
  'weights',
  'diet',
  'kcal',
  'days',
  'fibre g',
  'days fibre under',
  'sat fat % kcal',
  'days sat fat over',
  'salt g',
  'days salt over',
  'sugars g',
  'days sugars over',
  'days keeping all four',
  'off the split',
  'days off the split',
  'days protein short',
  'days within 10 % kcal',
  'days in the carb band',
  'packs used %',
  'recipes a week',
  'meals outside a limit',
  'meals not known: fibre/sat fat/salt/sugars %',
];
const lines: string[] = [COLUMNS.join('\t')];
const pct = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((100 * part) / whole)}` : '-';

console.log(
  `${recipes.length} recipes from ${dataDir}; weeks at ${TARGETS.join(', ')} kcal, the limits of a new profile, ${SEEDS} draws for each of three, four and five meals a day`,
);
const started = Date.now();
for (const diet of DietType.options.filter((option) => option !== 'custom')) {
  const split = macroSplitOf(diet);
  const averages = averageDensities(
    NUTRIENT_ROWS,
    recipes.filter((recipe) => fitsDiet(recipe.dietTags, diet)),
  );
  for (const target of TARGETS) {
    const of = dayRows(NUTRIENT_ROWS, target, undefined, averages);
    const indexOf = (nutrient: LabelNutrient) =>
      NUTRIENT_ROWS.findIndex((row) => row.nutrient === nutrient);
    const limitOf = (nutrient: LabelNutrient) => of.limits[indexOf(nutrient)]!;
    const aimed = macrosForCalories(target, diet);
    const band = shownTarget(aimed, target, diet);
    for (const { label, rows, hold, carbHold } of configs) {
      const sum = { fiber: 0, satShare: 0, salt: 0, sugars: 0, off: 0 };
      const count = {
        under: 0,
        satOver: 0,
        saltOver: 0,
        sugarsOver: 0,
        all: 0,
        off: 0,
        proteinShort: 0,
        inside: 0,
        inBand: 0,
      };
      const unknownMeals: Record<LabelNutrient, number> = {
        fiber: 0,
        saturatedFat: 0,
        salt: 0,
        sugars: 0,
      };
      let meals = 0;
      let days = 0;
      let plans = 0;
      let distinct = 0;
      let outside = 0;
      let bought = 0;
      let used = 0;
      for (const mealCount of [3, 4, 5]) {
        for (let seed = 1; seed <= SEEDS; seed += 1) {
          let result;
          try {
            result = optimisePlan(
              {
                recipes,
                days: uniformDays(DAYS, MEAL_SLOTS_BY_COUNT[mealCount]!, target),
                macroSplit: split,
                dietType: diet,
                mealPrepFriendly: false,
                maxConsecutiveDaysSameMeal: 2,
                maxTimesPerWeekSameMeal: 3,
                perishablePacks,
                seed,
              },
              {
                ...SCORE_WEIGHTS,
                nutrients: rows,
                proteinHold: hold ?? SCORE_WEIGHTS.proteinHold,
                carbHold: carbHold ?? SCORE_WEIGHTS.carbHold,
              },
            );
          } catch {
            continue; // No recipe for one of the meals on this diet.
          }
          plans += 1;
          distinct += new Set(result.assignments.map((placed) => placed.recipeId)).size;
          outside += result.report.relaxations.length;
          const week = packUse(dailyNeeds(result.assignments, byId, DAYS), perishablePacks);
          bought += week.bought;
          used += week.used;
          for (let day = 0; day < DAYS; day += 1) {
            const held = { protein: 0, fat: 0, carbs: 0 };
            let kcal = 0;
            let fiber = 0;
            const nutrients = noDayNutrients();
            for (const placed of result.assignments.filter((a) => a.dayIndex === day)) {
              const recipe = byId.get(placed.recipeId)!;
              held.protein += recipe.proteinPerServing * placed.servings;
              held.fat += recipe.fatPerServing * placed.servings;
              held.carbs += recipe.carbsPerServing * placed.servings;
              kcal += recipe.caloriesPerServing * placed.servings;
              fiber += recipe.fiberPerServing * placed.servings;
              holdNutrients(
                nutrients,
                recipe.nutrients,
                recipe.caloriesPerServing * placed.servings,
                placed.servings,
              );
              meals += 1;
              for (const nutrient of Object.keys(unknownMeals) as LabelNutrient[])
                if ((recipe.nutrients?.[nutrient].unknown ?? 1) > 0) unknownMeals[nutrient] += 1;
            }
            const counted = countedMacros(diet, held, fiber);
            const shares = countedShares(counted);
            if (!shares || kcal <= 0) continue;
            days += 1;
            const distance = distanceOnDiet(shares, split, diet);
            sum.off += distance;
            // As a plan's day says it: off its split, or else a fifth short of the protein it aims at.
            if (distance > MACROS_OFF) count.off += 1;
            else if (held.protein < (1 - PROTEIN_SHORT) * aimed.protein) count.proteinShort += 1;
            if (Math.abs(kcal - target) <= target * 0.1) count.inside += 1;
            if (band.carbsFloor !== null) {
              const carbs = Math.round(counted.carbs);
              if (carbs >= band.carbsFloor && carbs <= band.carbs) count.inBand += 1;
            }
            // As the planner counts a day.
            const asCounted = (nutrient: LabelNutrient) =>
              heldOf(nutrients, indexOf(nutrient), NUTRIENT_ROWS[indexOf(nutrient)]!, of);
            const aim = (nutrient: LabelNutrient) => (limitOf(nutrient) * kcal) / target;
            sum.fiber += asCounted('fiber');
            sum.satShare += (asCounted('saturatedFat') * 9) / kcal;
            sum.salt += asCounted('salt');
            sum.sugars += asCounted('sugars');
            const under = asCounted('fiber') < aim('fiber') - 1e-9;
            const satOver = asCounted('saturatedFat') > aim('saturatedFat') + 1e-9;
            const saltOver = asCounted('salt') > aim('salt') + 1e-9;
            const sugarsOver = asCounted('sugars') > aim('sugars') + 1e-9;
            if (under) count.under += 1;
            if (satOver) count.satOver += 1;
            if (saltOver) count.saltOver += 1;
            if (sugarsOver) count.sugarsOver += 1;
            if (!under && !satOver && !saltOver && !sugarsOver) count.all += 1;
          }
        }
      }
      if (plans === 0 || days === 0) {
        lines.push([label, diet, target, 0].join('\t'));
        continue;
      }
      lines.push(
        [
          label,
          diet,
          target,
          days,
          (sum.fiber / days).toFixed(1),
          pct(count.under, days),
          (100 * (sum.satShare / days)).toFixed(1),
          pct(count.satOver, days),
          (sum.salt / days).toFixed(1),
          pct(count.saltOver, days),
          (sum.sugars / days).toFixed(0),
          pct(count.sugarsOver, days),
          pct(count.all, days),
          (sum.off / days).toFixed(3),
          pct(count.off, days),
          pct(count.proteinShort, days),
          pct(count.inside, days),
          band.carbsFloor !== null ? pct(count.inBand, days) : '-',
          bought > 0 ? pct(used, bought) : '-',
          (distinct / plans).toFixed(1),
          (outside / plans).toFixed(1),
          (['fiber', 'saturatedFat', 'salt', 'sugars'] as const)
            .map((nutrient) => pct(unknownMeals[nutrient], meals))
            .join('/'),
        ].join('\t'),
      );
    }
    console.error(`${diet} ${target}: ${Math.round((Date.now() - started) / 1000)} s`);
  }
}
if (tsvFile) writeFileSync(tsvFile, `${lines.join('\n')}\n`);
else console.log(lines.join('\n'));
