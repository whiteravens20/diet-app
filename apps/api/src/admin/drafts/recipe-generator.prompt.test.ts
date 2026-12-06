// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The examples a prompt of the recipe generator shows a model are recipes the
 * generator itself would take: written in the shape an answer has, made of
 * ingredients every copy of the catalogue holds, and each in the complexity
 * band it is shown under. An example that breaks a rule teaches a model to
 * break it.
 */
import { CUISINES } from '@diet-app/shared/constants';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Complexity } from '@diet-app/shared';
import { describe, expect, it } from 'vitest';
import { carbFloor, macroSplitOf } from '../../engine/nutrition.js';
import { KETO_BELOW_CARB_ENERGY, LOW_CARB_BELOW_CARB_ENERGY } from '../../engine/recipe-facts.js';
import { buildRecipeGeneratorPrompt, type CatalogueRow } from './recipe-generator.prompt.js';
import { validateRecipeBatch } from './recipe-generator.validate.js';

/** An ingredient as the curated data writes one. */
interface DataIngredient extends Omit<CatalogueRow, 'names' | 'gramsPerPiece' | 'density'> {
  name: { en: string };
  gramsPerPiece?: number;
  density?: number;
}

/** The curated ingredients, which every copy of the repository has. */
const catalogue: CatalogueRow[] = (
  JSON.parse(
    readFileSync(join(__dirname, '../../../../../data/ingredients.json'), 'utf8'),
  ) as DataIngredient[]
).map(({ name, gramsPerPiece, density, ...row }) => ({
  ...row,
  names: { en: name.en },
  gramsPerPiece: gramsPerPiece ?? null,
  density: density ?? null,
}));
const bySlug = new Map(catalogue.map((row) => [row.slug, row]));

const prompt = buildRecipeGeneratorPrompt({
  targetLocales: ['en', 'pl'],
  targets: { simple: 1, medium: 1, complex: 1 },
  catalogue,
});

/** A recipe of an answer, as far as these tests read one. */
interface Shown {
  slug: string;
  titles: Record<string, string>;
  mealTypes: string[];
}

/** The examples of the prompt, each with the band it stands under. */
function examples(): { band: Complexity; recipe: Shown }[] {
  const shown = prompt.slice(
    prompt.indexOf('Exemplar recipes'),
    prompt.indexOf('Ingredient catalogue'),
  );
  // What stands before the first band is the sentence that introduces them; after it a band and its recipe take turns.
  const parts = shown.split(/^(simple|medium|complex):$/m).slice(1);
  return Array.from({ length: parts.length / 2 }, (_, index) => ({
    band: parts[index * 2] as Complexity,
    recipe: JSON.parse(parts[index * 2 + 1]!) as Shown,
  }));
}

describe('the examples the recipe generator shows a model', () => {
  it('are there for every band', () => {
    expect([...new Set(examples().map(({ band }) => band))]).toEqual([
      'simple',
      'medium',
      'complex',
    ]);
  });

  it('are recipes the generator takes, each in the band it is shown under', () => {
    const shown = examples();
    const judged = validateRecipeBatch({
      targetLocales: ['en', 'pl'],
      rawOutput: JSON.stringify({ recipes: shown.map(({ recipe }) => recipe) }),
      resolveSlug: (slug) => {
        const row = bySlug.get(slug);
        return row ? { ...row, name: row.names.en ?? row.slug } : null;
      },
      catalogueNames: catalogue.map((row) => ({ slug: row.slug, name: row.names.en ?? row.slug })),
    });

    expect(judged).toMatchObject({ ok: true, refused: [] });
    if (!judged.ok) return;
    expect(judged.candidates.map(({ slug, complexity }) => `${slug}: ${complexity}`)).toEqual(
      shown.map(({ band, recipe }) => `${recipe.slug}: ${band}`),
    );
  });

  it('keep the rules the prompt gives for a title and for the meals of a dish', () => {
    const shown = examples().map(({ recipe }) => recipe);

    // No diet, band or praise in a title or in the slug made of it.
    expect(
      shown
        .filter(({ slug, titles }) =>
          /\b(keto|low.carb|high.protein|vegan|vegetarian|simple|easy|quick|healthy)\b/i.test(
            `${slug} ${titles.en}`,
          ),
        )
        .map(({ slug }) => slug),
    ).toEqual([]);
    // A main dish is one at noon and in the evening.
    expect(
      shown
        .filter(({ mealTypes }) => mealTypes.includes('lunch') !== mealTypes.includes('dinner'))
        .map(({ slug }) => slug),
    ).toEqual([]);
  });
});

describe('the catalogue a prompt shows', () => {
  const shown = (targetLocales: ('en' | 'pl')[]): string => {
    const text = buildRecipeGeneratorPrompt({
      targetLocales,
      targets: { simple: 1, medium: 1, complex: 1 },
      catalogue: polish,
    });
    return text.slice(text.indexOf('slug\tname_en'));
  };
  /** Two rows as a run loads them: with the name each has in Polish. */
  const polish: CatalogueRow[] = catalogue
    .filter((row) => ['cottage-cheese', 'salt'].includes(row.slug))
    .map((row) => ({
      ...row,
      names: { ...row.names, pl: row.slug === 'salt' ? 'Sól' : 'Serek wiejski' },
    }));

  it('names each ingredient in every language the run writes in, so that a text calls it what the catalogue does', () => {
    expect(shown(['en', 'pl'])).toContain('slug\tname_en\tname_pl\tcategory');
    expect(shown(['en', 'pl'])).toContain('cottage-cheese\tCottage cheese\tSerek wiejski\tdairy');
  });

  it('shows no name of a language the run does not write in', () => {
    expect(shown(['en'])).toContain('slug\tname_en\tcategory');
    expect(shown(['en'])).not.toContain('Serek wiejski');
  });
});

describe('a prompt for a diet', () => {
  const asked = (dietTags?: ('keto' | 'low_carb' | 'vegan' | 'custom')[]): string =>
    buildRecipeGeneratorPrompt({
      targetLocales: ['en', 'pl'],
      targets: { simple: 1, medium: 1, complex: 1 },
      catalogue,
      dietTags,
      mealTypes: ['dinner'],
    });

  it('says what a day on that diet aims at, as the planner has it', () => {
    expect(asked(['vegan'])).toContain(
      'A day on the vegan diet aims at about 20 % of its energy from protein, 28 % from fat and 52 % from carbohydrate.',
    );
  });

  it('says of keto and low-carb that their carbohydrate less its fibre is a ceiling, as the planner has it', () => {
    const percent = (share: number) => Math.round(share * 100);
    const keto = macroSplitOf('keto');
    const lowCarb = macroSplitOf('low_carb');
    expect(asked(['keto'])).toContain(
      `A day on the keto diet takes at most ${percent(keto.carbs)} % of its energy from carbohydrate less its fibre and about ${percent(keto.protein)} % from protein, fat carrying the rest; anywhere in that range is as good as its top. Write dishes that keep their own carbohydrate less fibre at or under ${percent(keto.carbs)} %`,
    );
    expect(asked(['low_carb'])).toContain(
      `A day on the low_carb diet takes ${percent(carbFloor('low_carb')!)} to ${percent(lowCarb.carbs)} % of its energy from carbohydrate less its fibre and about ${percent(lowCarb.protein)} % from protein, fat carrying the rest`,
    );
    expect(asked(['low_carb'])).not.toContain('aims at about');
  });

  it('gives a low-carb dish the band of its day, not the ceiling alone, so that the dishes do not pull the day under its floor', () => {
    const percent = (share: number) => Math.round(share * 100);
    const floor = percent(carbFloor('low_carb')!);
    const top = percent(macroSplitOf('low_carb').carbs);
    expect(asked(['low_carb'])).toContain(
      `Write dishes whose own carbohydrate less fibre takes ${floor} to ${top} % of their energy, with that protein: a dish under ${floor} % pulls its day under the floor`,
    );
    expect(asked(['low_carb'])).not.toContain('at or under');
    // Keto has no floor: its dishes keep the ceiling alone.
    expect(asked(['keto'])).not.toContain('pulls its day under the floor');
  });

  it("states the rule a recipe of keto and low-carb is judged by from the engine's own limits, and the fibre it is counted with", () => {
    const percent = (share: number) => Math.round(share * 100);
    expect(asked(['keto'])).toContain(
      `For low_carb under ${percent(LOW_CARB_BELOW_CARB_ENERGY)} % of the recipe's calories may come from carbohydrate less its fibre (C/100 less Fib/100, all of C where Fib/100 is -), for keto under ${percent(KETO_BELOW_CARB_ENERGY)} %`,
    );
    expect(
      asked(['keto'])
        .split('\n')
        .find((line) => line.startsWith('slug\t')),
    ).toContain('C/100\tFib/100');
  });

  it('gives the sugars, salt and saturated fat of every food beside its fibre, and says what the columns are for', () => {
    const lines = asked().split('\n');
    expect(lines.find((line) => line.startsWith('slug\t'))).toContain(
      'Fib/100\tSug/100\tSalt/100\tSatF/100\tallergens',
    );
    const rye = bySlug.get('rye-bread')!;
    expect(lines.find((line) => line.startsWith('rye-bread\t'))).toContain(
      `\t${rye.fiberPer100}\t${rye.sugarsPer100}\t${rye.saltPer100}\t${rye.saturatedFatPer100}\t`,
    );
    expect(asked()).toContain(
      'Fib, Sug, Salt and SatF are the fibre, sugars,\nsalt and saturated fat in 100 of the unit',
    );
  });

  it('says nothing of a split when no diet is asked for, or the one a profile sets for itself', () => {
    expect(asked()).not.toContain('aims at about');
    expect(asked(['custom'])).not.toContain('aims at about');
  });

  it('asks for a dish that suits the meal, and for every meal the dish suits', () => {
    expect(asked()).toContain('Every recipe MUST suit at least one of these meals: dinner.');
    expect(asked()).toContain('A dish is EITHER a main\n    dish OR a small one, never both');
  });
});

describe('a prompt for a way of cooking', () => {
  const asked = (cookingMethod?: 'pan_fried' | 'no_cook'): string =>
    buildRecipeGeneratorPrompt({
      targetLocales: ['en'],
      targets: { simple: 1, medium: 1, complex: 1 },
      catalogue,
      cookingMethod,
    });

  it('says how the recipes are to be cooked, in words, when the run names a way', () => {
    expect(asked('pan_fried')).toContain('- Cooking method: pan fried.');
    expect(asked('no_cook')).toContain('- Cooking method: no cook.');
  });

  it('says nothing of it when the run names none', () => {
    expect(asked()).not.toContain('Cooking method');
  });
});

describe('the cuisine a generated recipe is asked to name', () => {
  const text = buildRecipeGeneratorPrompt({
    targetLocales: ['en'],
    targets: { simple: 1, medium: 0, complex: 0 },
    catalogue: [],
  });

  it('is one of every kitchen the application knows, or none, and stands in the answer it asks for', () => {
    const rule = text.slice(text.indexOf('17. Name the kitchen'), text.indexOf('Return ONLY'));
    for (const cuisine of CUISINES) expect(rule).toContain(`\`"${cuisine}"\``);
    expect(rule).toContain('a dish of no kitchen in particular');
    expect(text).toContain('"cuisine": "<one of the kitchens of rule 17, or null>"');
  });
});
