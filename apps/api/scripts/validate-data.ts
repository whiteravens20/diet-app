// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Lint for the curated data in `data/`. It loads the data exactly the way the
 * seeder does (`readCatalogue`): every seed file, the shipped recipe batches
 * and the name overrides are parsed, validated and cross-referenced. What
 * passes here can be seeded; what fails is reported with its file and path, and
 * the script exits non-zero.
 */
import { join } from 'node:path';
import { ALLERGENS, DietType, MealType } from '@diet-app/shared';
import {
  IMPORT_ALIASES_FILE,
  readImportAliases,
} from '../src/admin/drafts/external/import-aliases.js';
import { en, readCatalogue } from '../src/admin/seed/catalogue.js';
import { givenAsCooked, LEAST_ENERGY_OF_A_DRY_STAPLE } from '../src/admin/seed/dry-staples.js';
import { givenAsCookedMeat, MOST_PROTEIN_OF_RAW_MEAT } from '../src/admin/seed/raw-meat.js';
import {
  breakfastsPerDiet,
  COMMON_EXCLUSIONS,
  COVERAGE_FLOOR,
  MACRO_OUT_OF_REACH,
  macroReachByDiet,
  recipesPerDietAndMeal,
  recipesPerScenario,
  SCENARIO_FLOOR,
  type CommonExclusion,
  type ScenarioCell,
} from '../src/engine/coverage.js';
import { macroSplitOf } from '../src/engine/nutrition.js';
import {
  listedButNotUsed,
  namedButNotListed,
  namedByOneWord,
} from '../src/recipes/model-recipe-rules.js';
import { plannable } from './catalogue-plans.js';

const dataDir = join(__dirname, '../../../data');

console.log('Validating curated seed data…');
const { catalogue, problems } = readCatalogue(dataDir);

if (!catalogue) {
  console.error(`\n✗ ${problems.length} validation issue(s):`);
  for (const p of problems) console.error(`  ${p.file} ${p.path}: ${p.message}`);
  process.exit(1);
}

// The other names an import knows ingredients by: each has to name an ingredient there is.
const { aliases, problems: aliasProblems } = readImportAliases(
  dataDir,
  new Set(catalogue.ingredients.map((ingredient) => ingredient.slug)),
);
if (aliasProblems.length > 0) {
  console.error(`\n✗ ${aliasProblems.length} issue(s) in ${IMPORT_ALIASES_FILE}:`);
  for (const problem of aliasProblems) console.error(`  ${problem}`);
  process.exit(1);
}

// A grain or a pulse that keeps in its pack is weighed and bought dry: figures of the cooked food would give its dishes a third of their energy.
const cooked = givenAsCooked(catalogue.ingredients);
if (cooked.length > 0) {
  console.error(
    `\n✗ ${cooked.length} dry food(s) with the figures of the cooked food (under ${LEAST_ENERGY_OF_A_DRY_STAPLE} kcal in 100 g):`,
  );
  for (const slug of cooked)
    console.error(
      `  ${slug}: give it per 100 g as it is bought, or name it in KEEPS_BUT_IS_NOT_DRY with what it is`,
    );
  process.exit(1);
}

// Meat and fish are weighed and bought raw: figures of the cooked food would give their dishes a third more protein and energy than they have.
const cookedMeat = givenAsCookedMeat(catalogue.ingredients);
if (cookedMeat.length > 0) {
  console.error(
    `\n✗ ${cookedMeat.length} meat or fish with the figures of the cooked food (over ${MOST_PROTEIN_OF_RAW_MEAT} g of protein in 100 g):`,
  );
  for (const slug of cookedMeat) console.error(`  ${slug}: give it per 100 g as it is bought`);
  process.exit(1);
}

// A recipe tells the dish its list holds: the figures, the allergens and the shopping list come from the list. A title, a
// description or a step that names an ingredient the list lacks, or a list with an ingredient no step uses, tells another dish.
const englishNames = catalogue.ingredients.map((ingredient) => ({
  slug: ingredient.slug,
  name: en(ingredient.name),
}));
const named = namedByOneWord(englishNames);
const nameOf = new Map(englishNames.map(({ slug, name }) => [slug, name]));
const untold = catalogue.recipes.flatMap(({ slug, lines, seed }) => {
  const listed = lines.map((line) => line.slug);
  const lacking = namedButNotListed(
    [en(seed.title), en(seed.description), ...en(seed.steps)].join(' '),
    listed,
    named,
    nameOf,
  );
  const unused = listedButNotUsed(en(seed.steps).join(' '), listed, nameOf);
  return [
    ...(lacking ? [`${slug}: names ${lacking}, which its list does not hold`] : []),
    ...(unused ? [`${slug}: lists ${unused}, which no step uses`] : []),
  ];
});
if (untold.length > 0) {
  console.error(`\n✗ ${untold.length} recipe(s) whose text does not tell the dish of their list:`);
  for (const line of untold) console.error(`  ${line}`);
  process.exit(1);
}

const shipped = catalogue.recipes.length - catalogue.anchorRecipes;
console.log(
  `  ingredients:    ${catalogue.ingredients.length}\n` +
    `  recipes:        ${catalogue.recipes.length} (${catalogue.anchorRecipes} anchor + ${shipped} shipped)\n` +
    `  substitutions:  ${catalogue.substitutions.length}\n` +
    `  name overrides: ${Object.keys(catalogue.overrides).length}\n` +
    `  imported foods left out as curated ones: ${catalogue.importedLeftOut}\n` +
    `  imported products left out for their brand: ${catalogue.brandedLeftOut}\n` +
    `  import aliases: ${Object.keys(aliases).length}`,
);
// How many recipes each diet can draw on for each meal. The diets are worked
// out from the ingredients, so this is what a plan really has to choose from.
const slots = MealType.options;
const coverage = recipesPerDietAndMeal(
  catalogue.recipes.map((r) => ({ dietTags: r.dietTags, mealTypes: r.seed.mealTypes })),
);
const diets = DietType.options.filter((diet) => diet !== 'custom');
console.log(
  `\n  recipes per diet and meal\n  ${''.padEnd(14)}${slots.map((slot) => slot.padStart(17)).join('')}`,
);
for (const diet of diets) {
  console.log(
    `  ${diet.padEnd(14)}${slots.map((slot) => String(coverage[diet][slot]).padStart(17)).join('')}`,
  );
}

// A cell under what a week needs is a diet that is served the same dish day
// after day, or one no plan can be made for.
const thin = diets.flatMap((diet) =>
  slots
    .filter((slot) => coverage[diet][slot] < COVERAGE_FLOOR)
    .map((slot) => `${diet} ${slot}: ${coverage[diet][slot]}`),
);
if (thin.length > 0) {
  console.error(
    `\n✗ ${thin.length} diet and meal pair(s) have fewer than the ${COVERAGE_FLOOR} recipes a week needs:`,
  );
  for (const cell of thin) console.error(`  ${cell}`);
  process.exit(1);
}
console.log(`\n  every pair has the ${COVERAGE_FLOOR} recipes a week needs, or more`);

// Breakfasts without meat or fish, and sweet ones: every diet is offered both, so every diet has a week's worth of each.
const breakfasts = catalogue.recipes.map((r) => ({
  dietTags: r.dietTags,
  mealTypes: r.seed.mealTypes,
  taste: r.traits.taste,
}));
for (const [rule, called] of [
  ['meatless', 'breakfasts without meat or fish'],
  ['sweet', 'sweet breakfasts'],
] as const) {
  const kept = breakfastsPerDiet(breakfasts, rule);
  console.log(`\n  ${called}: ${diets.map((diet) => `${diet} ${kept[diet]}`).join(', ')}`);
  const few = diets.filter((diet) => kept[diet] < COVERAGE_FLOOR);
  if (few.length > 0) {
    console.error(
      `\n✗ ${few.length} diet(s) have fewer than the ${COVERAGE_FLOOR} ${called} a week needs: ${few.map((diet) => `${diet} ${kept[diet]}`).join(', ')}`,
    );
    process.exit(1);
  }
}
// A sweet dish holds neither meat nor fish: the switch of sweet breakfasts says so.
const sweetWithMeat = catalogue.recipes.filter(
  (r) => r.traits.taste === 'sweet' && !r.dietTags.includes('vegetarian'),
);
if (sweetWithMeat.length > 0) {
  console.error(
    `\n✗ ${sweetWithMeat.length} sweet recipe(s) hold meat or fish: ${sweetWithMeat.map((r) => r.slug).join(', ')}`,
  );
  process.exit(1);
}

// The narrower cases a profile's settings make of a diet and meal: limits of salt and saturated fat, a floor of fibre, a
// food people often leave out. Each keeps the few recipes a week of such meals needs.
const categoryOf = new Map(
  catalogue.ingredients.map((ingredient) => [ingredient.slug, ingredient.category]),
);
const scenarios = recipesPerScenario(
  catalogue.recipes.map((recipe) => {
    const holds = new Set<CommonExclusion>(
      ALLERGENS.filter((allergen) => recipe.allergens.includes(allergen)),
    );
    if (recipe.lines.some((line) => categoryOf.get(line.slug) === 'legumes')) holds.add('legumes');
    if (recipe.lines.some((line) => line.slug.includes('mushroom'))) holds.add('mushrooms');
    return {
      dietTags: recipe.dietTags,
      mealTypes: recipe.seed.mealTypes,
      calories: recipe.nutrition.calories,
      label: recipe.labelPerServing,
      holds,
      // Oils and spices go in nearly every dish: a case leaning on them leans on nothing anyone leaves out.
      foods: recipe.lines
        .map((line) => line.slug)
        .filter((slug) => !['fats_oils', 'spices'].includes(categoryOf.get(slug) ?? '')),
    };
  }),
);
console.log(
  `\n  recipes per diet and meal in the narrower cases: low in salt and saturated fat / rich in fibre / without the food left out most\n  ${''.padEnd(14)}${slots.map((slot) => slot.padStart(17)).join('')}`,
);
const scarce: string[] = [];
for (const diet of diets) {
  const cells = slots.map((slot) => {
    const cell = scenarios[diet][slot];
    const worst = COMMON_EXCLUSIONS.reduce((low, left) =>
      cell.without[left] < cell.without[low] ? left : low,
    );
    const dense: [string, ScenarioCell][] = [
      ['low in salt and saturated fat', cell.lowSaltAndSaturatedFat],
      ['rich in fibre', cell.fibre],
    ];
    for (const [name, one] of dense) {
      if (one.count < SCENARIO_FLOOR) scarce.push(`${diet} ${slot}: ${one.count} ${name}`);
      else if (one.withoutMost < SCENARIO_FLOOR)
        scarce.push(
          `${diet} ${slot}: ${one.withoutMost} ${name} without ${one.most}, its most frequent food`,
        );
    }
    for (const left of COMMON_EXCLUSIONS)
      if (cell.without[left] < SCENARIO_FLOOR)
        scarce.push(`${diet} ${slot}: ${cell.without[left]} without ${left}`);
    return `${cell.lowSaltAndSaturatedFat.count}/${cell.fibre.count}/${cell.without[worst]} ${worst}`.padStart(
      17,
    );
  });
  console.log(`  ${diet.padEnd(14)}${cells.join('')}`);
}
if (scarce.length > 0) {
  console.error(
    `\n✗ ${scarce.length} narrower case(s) of a diet and meal have fewer than the ${SCENARIO_FLOOR} recipes a week of them needs, or lean on one food:`,
  );
  for (const cell of scarce) console.error(`  ${cell}`);
  process.exit(1);
}
console.log(
  `\n  every narrower case has the ${SCENARIO_FLOOR} recipes a week of them needs, or more`,
);

// What a week's plan for each diet holds of protein, fat and carbohydrate,
// against what the diet aims at. Where the two are far apart no setting will
// bring a plan to its diet: the catalogue needs recipes that fit it. The weeks
// are made as a plan is, with what a serving takes of each ingredient and the
// packs that do not keep, and say how much of those packs they use.
const { recipes: planned, perishablePacks } = plannable(catalogue);
const reach = macroReachByDiet(planned, perishablePacks);
const shares = (of: { protein: number; fat: number; carbs: number }) =>
  [of.protein, of.fat, of.carbs]
    .map((share) => String(Math.round(share * 100)).padStart(3))
    .join(' /');
console.log(
  `\n  protein / fat / carbohydrate, % of a day's energy; packs that do not keep, % used\n  ${''.padEnd(14)}${'aims at'.padStart(15)}${'plans reach'.padStart(17)}${'packs'.padStart(8)}`,
);
for (const diet of diets) {
  const reached = reach[diet];
  const far =
    reached && reached.distance > MACRO_OUT_OF_REACH
      ? `   ${Math.round(reached.distance * 100)} points off`
      : '';
  const packsUsed = reached?.packsUsed != null ? `${Math.round(reached.packsUsed * 100)} %` : '';
  console.log(
    `  ${diet.padEnd(14)}${shares(macroSplitOf(diet)).padStart(15)}${(reached ? shares(reached) : 'no plan').padStart(17)}${packsUsed.padStart(8)}${far}`,
  );
}
const outOfReach = diets.filter((diet) => (reach[diet]?.distance ?? 0) > MACRO_OUT_OF_REACH);
if (outOfReach.length > 0) {
  console.warn(
    `\n! ${outOfReach.length} diet(s) are more than ${MACRO_OUT_OF_REACH * 100} points of energy from what they aim at: ${outOfReach.join(', ')}. They need recipes nearer their split.`,
  );
}

// What a label gives besides the macronutrients and the source does not say: a sum with such a part
// is shown as "at least". Listed so that a gap is seen, not refused.
const LABEL_FIGURES = [
  ['fiberPer100', 'fibre'],
  ['sugarsPer100', 'sugars'],
  ['saltPer100', 'salt'],
  ['saturatedFatPer100', 'saturated fat'],
] as const;
const withoutLabelFigures = catalogue.ingredients
  .map((ingredient) => ({
    slug: ingredient.slug,
    missing: LABEL_FIGURES.filter(([key]) => ingredient[key] === undefined).map(([, name]) => name),
  }))
  .filter(({ missing }) => missing.length > 0);
if (withoutLabelFigures.length > 0) {
  console.log(
    `\n  ${withoutLabelFigures.length} ingredient(s) without a figure of the label, shown as "at least" in a sum:`,
  );
  for (const { slug, missing } of withoutLabelFigures)
    console.log(`    ${slug}: ${missing.join(', ')}`);
}

console.log('\n✓ Curated data is valid.');
