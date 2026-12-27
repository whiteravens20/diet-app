// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { catalogueDirectory } from '../../testing/catalogue.js';
import { readCatalogue } from './catalogue.js';

interface RecipeRow {
  slug: string;
  title: Record<string, string>;
  servings: number;
  mealTypes: string[];
  cuisine?: string;
  source?: unknown;
  ingredients: { slug: string; quantity: number; unit: string }[];
}

/** A copy of the test catalogue whose recipes `change` may rewrite before it is read. */
function catalogueWith(change: (recipes: RecipeRow[]) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'diet-app-catalogue-check-'));
  cpSync(catalogueDirectory(), dir, { recursive: true });
  const file = join(dir, 'recipes.json');
  const recipes = JSON.parse(readFileSync(file, 'utf8')) as RecipeRow[];
  change(recipes);
  writeFileSync(file, JSON.stringify(recipes));
  return readCatalogue(dir);
}

/** A copy of the test catalogue whose ingredients `change` may rewrite before it is read. */
function ingredientsWith(change: (ingredients: Record<string, unknown>[]) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'diet-app-catalogue-check-'));
  cpSync(catalogueDirectory(), dir, { recursive: true });
  const file = join(dir, 'ingredients.json');
  const ingredients = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>[];
  change(ingredients);
  writeFileSync(file, JSON.stringify(ingredients));
  return readCatalogue(dir);
}

/** An imported row, as the importer writes one. */
const imported = (slug: string, name: string, kcal = 36) => ({
  slug,
  name: { en: name },
  category: 'fruits',
  canonicalUnit: 'g',
  caloriesPer100: kcal,
  proteinPer100: 0.6,
  fatPer100: 0.2,
  carbsPer100: 8,
  allergens: [],
  dietCompatibility: ['balanced'],
  tags: ['usda-imported'],
});
/** The test catalogue with an import beside it, after `change` has been at the curated ingredients and the recipes. */
function withImport(
  rows: unknown[],
  change: (ingredients: Record<string, unknown>[], recipes: RecipeRow[]) => void,
) {
  const dir = mkdtempSync(join(tmpdir(), 'diet-app-catalogue-check-'));
  cpSync(catalogueDirectory(), dir, { recursive: true });
  const ingredients = JSON.parse(readFileSync(join(dir, 'ingredients.json'), 'utf8')) as Record<
    string,
    unknown
  >[];
  const recipes = JSON.parse(readFileSync(join(dir, 'recipes.json'), 'utf8')) as RecipeRow[];
  change(ingredients, recipes);
  writeFileSync(join(dir, 'ingredients.json'), JSON.stringify(ingredients));
  writeFileSync(join(dir, 'recipes.json'), JSON.stringify(recipes));
  writeFileSync(join(dir, 'ingredients.generated.json'), JSON.stringify(rows));
  return readCatalogue(dir);
}
const named = (ingredients: Record<string, unknown>[], slug: string, importedAs: string[]) => {
  ingredients.find((ingredient) => ingredient.slug === slug)!.importedAs = importedAs;
};

/** `recipe` under another name: what a second author of the same dish would hand in. */
const renamed = (recipe: RecipeRow, slug: string): RecipeRow => ({
  ...recipe,
  slug,
  title: { en: `Another ${slug}`, pl: `Inne ${slug}` },
});

describe('two recipes of the same making in the curated data', () => {
  it('are refused, and both are named', () => {
    const { catalogue, problems } = catalogueWith((recipes) => {
      recipes.push(renamed(recipes[0]!, 'the-same-again'));
    });

    expect(catalogue).toBeNull();
    expect(problems).toEqual([
      {
        file: 'recipes.json',
        path: `[21]`,
        message:
          'recipe "the-same-again" is made of the same as "oat-porridge-with-banana" in recipes.json: same ingredients and amounts, meals and servings',
      },
    ]);
  });

  it('are the same whatever the order of their lines, and when one writes an ingredient in two lines', () => {
    const { problems } = catalogueWith((recipes) => {
      const [oats, ...rest] = recipes[0]!.ingredients;
      recipes.push({
        ...renamed(recipes[0]!, 'shuffled'),
        ingredients: [
          ...rest.reverse(),
          { ...oats!, quantity: oats!.quantity - 20 },
          { ...oats!, quantity: 20 },
        ],
      });
    });

    expect(problems.map((problem) => problem.message)).toEqual([
      expect.stringContaining(
        'recipe "shuffled" is made of the same as "oat-porridge-with-banana"',
      ),
    ]);
  });

  it('are two recipes once an amount, a meal or the servings differ', () => {
    const { catalogue, problems } = catalogueWith((recipes) => {
      const first = recipes[0]!;
      recipes.push({
        ...renamed(first, 'a-bigger-bowl'),
        ingredients: first.ingredients.map((line, i) =>
          i === 0 ? { ...line, quantity: line.quantity + 10 } : line,
        ),
      });
      recipes.push({ ...renamed(first, 'for-lunch'), mealTypes: ['lunch'] });
      recipes.push({ ...renamed(first, 'for-two'), servings: 2 });
    });

    expect(problems).toEqual([]);
    expect(catalogue!.recipes).toHaveLength(24);
  });
});

describe('the pack of an ingredient in the curated data', () => {
  it('is read with whether an opened one keeps and for how many days, and is none for what is sold loose', () => {
    const { catalogue, problems } = ingredientsWith(() => undefined);
    const packOf = (slug: string) => {
      const { packSize, perishable, keepDays } = catalogue!.ingredients.find(
        (ingredient) => ingredient.slug === slug,
      )!;
      return { packSize, perishable, keepDays };
    };

    expect(problems).toEqual([]);
    expect(packOf('chicken-breast')).toEqual({ packSize: 500, perishable: true, keepDays: 2 });
    // Rice comes in a pack that keeps; a tomato comes in none.
    expect(packOf('white-rice')).toEqual({
      packSize: 1000,
      perishable: undefined,
      keepDays: undefined,
    });
    expect(packOf('tomato')).toEqual({
      packSize: undefined,
      perishable: undefined,
      keepDays: undefined,
    });
  });

  it('cannot be one that does not keep where there is no pack: the ingredient and the field are named', () => {
    const { catalogue, problems } = ingredientsWith((ingredients) => {
      const tomato = ingredients.findIndex((ingredient) => ingredient.slug === 'tomato');
      ingredients[tomato]!.perishable = true;
    });

    expect(catalogue).toBeNull();
    expect(problems).toEqual([
      {
        file: 'ingredients.json',
        path: '[14].perishable',
        message: '"tomato" is marked as a pack that does not keep but has no packSize',
      },
      {
        file: 'ingredients.json',
        path: '[14].keepDays',
        message: '"tomato" is marked as a pack that does not keep but has no keepDays',
      },
    ]);
  });

  it('that does not keep says for how many days it does: the ingredient and the field are named', () => {
    const { catalogue, problems } = ingredientsWith((ingredients) => {
      const chicken = ingredients.findIndex((ingredient) => ingredient.slug === 'chicken-breast');
      delete ingredients[chicken]!.keepDays;
    });

    expect(catalogue).toBeNull();
    expect(problems).toEqual([
      {
        file: 'ingredients.json',
        path: expect.stringMatching(/^\[\d+\]\.keepDays$/),
        message: '"chicken-breast" is marked as a pack that does not keep but has no keepDays',
      },
    ]);
  });

  it('that keeps has no days to keep: days given to one are refused', () => {
    const { catalogue, problems } = ingredientsWith((ingredients) => {
      const rice = ingredients.findIndex((ingredient) => ingredient.slug === 'white-rice');
      ingredients[rice]!.keepDays = 30;
    });

    expect(catalogue).toBeNull();
    expect(problems).toEqual([
      {
        file: 'ingredients.json',
        path: expect.stringMatching(/^\[\d+\]\.keepDays$/),
        message: '"white-rice" has keepDays but is not marked as a pack that does not keep',
      },
    ]);
  });

  it('keeps for a whole day at least: none or part of one is refused', () => {
    for (const days of [0, 1.5]) {
      const { catalogue, problems } = ingredientsWith((ingredients) => {
        ingredients[0]!.keepDays = days;
      });

      expect(catalogue).toBeNull();
      expect(problems[0]).toMatchObject({ file: 'ingredients.json', path: '[0].keepDays' });
    }
  });

  it('has to hold something: a pack of nothing is refused', () => {
    const { catalogue, problems } = ingredientsWith((ingredients) => {
      ingredients[0]!.packSize = 0;
    });

    expect(catalogue).toBeNull();
    // The ingredient is refused first; the recipes that use it then have a line nobody knows.
    expect(problems[0]).toMatchObject({ file: 'ingredients.json', path: '[0].packSize' });
  });
});

describe('a food of an import that a curated ingredient is', () => {
  it('is flagged with an allergen its name gives away, though the import that wrote it knew of none', () => {
    const { catalogue, problems } = withImport(
      [imported('celery-raw', 'Celery, raw', 14), imported('plantains-raw', 'Plantains, raw', 136)],
      () => undefined,
    );
    const allergens = (slug: string) =>
      catalogue!.ingredients.find((ingredient) => ingredient.slug === slug)!.allergens;

    expect(problems).toEqual([]);
    expect(allergens('celery-raw')).toEqual(['celery']);
    expect(allergens('plantains-raw')).toEqual([]);
  });

  it('is no plant alone where its name says so, though the import that wrote it took it for one', () => {
    const plant = { dietCompatibility: ['balanced', 'vegetarian', 'vegan', 'mediterranean'] };
    const { catalogue } = withImport(
      [
        { ...imported('chili-with-beans-canned', 'Chili with beans, canned', 112), ...plant },
        { ...imported('plantains-raw', 'Plantains, raw', 136), ...plant },
      ],
      () => undefined,
    );
    const diets = (slug: string) =>
      catalogue!.ingredients.find((ingredient) => ingredient.slug === slug)!.dietCompatibility;

    expect(diets('chili-with-beans-canned')).toEqual(['balanced']);
    expect(diets('plantains-raw')).toEqual(plant.dietCompatibility);
  });

  it('is left out, and the other foods of the import are taken', () => {
    const rows = [
      imported('bananas-ripe-raw', 'Bananas, ripe, raw', 97),
      imported('plantains-ripe-raw', 'Plantains, ripe, raw', 136),
    ];
    const alone = withImport(rows, () => undefined);
    const { catalogue, problems } = withImport(rows, (ingredients) =>
      named(ingredients, 'banana', ['bananas-ripe-raw']),
    );
    const slugs = (of: typeof catalogue) => of!.ingredients.map((ingredient) => ingredient.slug);

    expect(problems).toEqual([]);
    // Without the word of the curated row the import brings a second banana, with figures of its own.
    expect(slugs(alone.catalogue)).toEqual(
      expect.arrayContaining(['banana', 'bananas-ripe-raw', 'plantains-ripe-raw']),
    );
    expect(alone.catalogue!.importedLeftOut).toBe(0);
    expect(slugs(catalogue)).toContain('plantains-ripe-raw');
    expect(slugs(catalogue)).not.toContain('bananas-ripe-raw');
    expect(catalogue!.importedLeftOut).toBe(1);
    expect(
      catalogue!.ingredients.find((ingredient) => ingredient.slug === 'banana')!.caloriesPer100,
    ).toBe(89);
  });

  it("means the curated ingredient to a recipe that names it by the import's slug or by the import's name", () => {
    const { catalogue, problems } = withImport(
      [imported('bananas-ripe-raw', 'Bananas, ripe, raw', 97)],
      (ingredients, recipes) => {
        named(ingredients, 'banana', ['bananas-ripe-raw']);
        recipes.push(
          {
            slug: 'banana-by-its-other-slug',
            title: { en: 'Banana by its other slug' },
            description: { en: 'A banana.' },
            servings: 1,
            mealTypes: ['snack'],
            prepMinutes: 1,
            cookMinutes: 0,
            difficulty: 'easy',
            ingredients: [{ slug: 'bananas-ripe-raw', quantity: 100, unit: 'g' }],
            steps: { en: ['Peel it.'] },
          } as RecipeRow,
          {
            slug: 'banana-by-its-other-name',
            title: { en: 'Banana by its other name' },
            description: { en: 'A banana.' },
            servings: 1,
            mealTypes: ['snack'],
            prepMinutes: 1,
            cookMinutes: 0,
            difficulty: 'easy',
            ingredients: [{ name: 'Bananas, ripe, raw', quantity: 150, unit: 'g' }],
            steps: { en: ['Peel it.'] },
          } as unknown as RecipeRow,
        );
      },
    );
    const made = (slug: string) => catalogue!.recipes.find((recipe) => recipe.slug === slug)!;

    expect(problems).toEqual([]);
    expect(made('banana-by-its-other-slug').lines).toEqual([
      { slug: 'banana', quantity: 100, unit: 'g' },
    ]);
    // The curated figures, not the import's: 89 kcal in 100 g.
    expect(made('banana-by-its-other-slug').nutrition.calories).toBe(89);
    expect(made('banana-by-its-other-name').lines).toEqual([
      { slug: 'banana', quantity: 150, unit: 'g' },
    ]);
  });

  it('may be named where no import has brought it', () => {
    const { catalogue, problems } = ingredientsWith((ingredients) =>
      named(ingredients, 'banana', ['bananas-ripe-raw']),
    );

    expect(problems).toEqual([]);
    expect(catalogue!.importedLeftOut).toBe(0);
  });

  it('cannot be an ingredient of the curated file, or the food of two of them', () => {
    const own = ingredientsWith((ingredients) => named(ingredients, 'banana', ['tomato']));
    const twice = ingredientsWith((ingredients) => {
      named(ingredients, 'banana', ['bananas-ripe-raw']);
      named(ingredients, 'tomato', ['bananas-ripe-raw']);
    });

    expect(own.catalogue).toBeNull();
    expect(own.problems).toEqual([
      {
        file: 'ingredients.json',
        path: '[12].importedAs',
        message: '"tomato" is an ingredient of this file, not a food of an import',
      },
    ]);
    expect(twice.catalogue).toBeNull();
    expect(twice.problems).toEqual([
      {
        file: 'ingredients.json',
        path: '[14].importedAs',
        message: '"bananas-ripe-raw" is named by "banana" as well',
      },
    ]);
  });
});

describe('a product under a brand that an earlier import brought', () => {
  const bar = imported(
    'candies-mars-snackfood-us-snickers-bar',
    'Candies, MARS SNACKFOOD US, SNICKERS Bar',
    491,
  );
  const plantain = imported('plantains-raw', 'Plantains, raw', 136);
  const madeWithTheBar = (slug: string, line: { slug: string } | { name: string }) =>
    ({
      slug,
      title: { en: `Bar cut up, ${slug}` },
      description: { en: 'A bar on a plate.' },
      servings: 1,
      mealTypes: ['snack'],
      prepMinutes: 1,
      cookMinutes: 0,
      difficulty: 'easy',
      ingredients: [{ ...line, quantity: slug.length, unit: 'g' }],
      steps: { en: ['Cut it up.'] },
    }) as unknown as RecipeRow;
  const slugs = (of: ReturnType<typeof withImport>) =>
    of.catalogue!.ingredients.map((ingredient) => ingredient.slug);

  it('is left out, and is counted', () => {
    const read = withImport([bar, plantain], () => undefined);

    expect(read.problems).toEqual([]);
    expect(slugs(read)).toContain('plantains-raw');
    expect(slugs(read)).not.toContain(bar.slug);
    expect(read.catalogue).toMatchObject({ brandedLeftOut: 1, importedLeftOut: 0 });
  });

  it('stays where a recipe of the data is made with it, which would stop every update otherwise', () => {
    const read = withImport([bar, plantain], (_ingredients, recipes) => {
      recipes.push(
        madeWithTheBar('by-its-slug', { slug: bar.slug }),
        madeWithTheBar('by-its-other-name', { name: bar.name.en }),
      );
    });

    expect(read.problems).toEqual([]);
    expect(slugs(read).filter((slug) => slug === bar.slug)).toHaveLength(1);
    expect(read.catalogue!.brandedLeftOut).toBe(0);
    for (const slug of ['by-its-slug', 'by-its-other-name']) {
      const recipe = read.catalogue!.recipes.find((row) => row.slug === slug)!;
      expect(recipe.lines.map((line) => line.slug)).toEqual([bar.slug]);
      // Nothing tells what is in it, so it is taken to hold what it may.
      expect(recipe.allergens).toEqual(expect.arrayContaining(['dairy', 'nuts', 'peanuts']));
    }
  });

  it('means the curated ingredient where one says that it is that food', () => {
    const read = withImport([bar], (ingredients, recipes) => {
      named(ingredients, 'banana', [bar.slug]);
      recipes.push(madeWithTheBar('by-its-other-name', { name: bar.name.en }));
    });

    expect(read.problems).toEqual([]);
    expect(slugs(read)).not.toContain(bar.slug);
    expect(read.catalogue).toMatchObject({ brandedLeftOut: 0, importedLeftOut: 1 });
    expect(
      read.catalogue!.recipes.find((row) => row.slug === 'by-its-other-name')!.lines,
    ).toMatchObject([{ slug: 'banana' }]);
  });
});

describe('the kin of an ingredient in the curated data', () => {
  const kinOf = (ingredients: Record<string, unknown>[], slug: string, kin: string[]) => {
    ingredients.find((ingredient) => ingredient.slug === slug)!.kin = kin;
  };

  it('are read where each names the other', () => {
    const { catalogue, problems } = ingredientsWith(() => undefined);
    const kin = (slug: string) =>
      catalogue!.ingredients.find((ingredient) => ingredient.slug === slug)!.kin;

    expect(problems).toEqual([]);
    expect(kin('whole-milk')).toEqual(['oat-drink']);
    expect(kin('oat-drink')).toEqual(['whole-milk']);
    expect(kin('tomato')).toBeUndefined();
  });

  it('are refused named one way only, not of the file, the ingredient itself or twice', () => {
    const cases: [(ingredients: Record<string, unknown>[]) => void, string][] = [
      [
        (rows) => kinOf(rows, 'tomato', ['broccoli']),
        '"broccoli" does not name "tomato" as its kin',
      ],
      [
        (rows) => kinOf(rows, 'tomato', ['cherry-tomatoes']),
        '"cherry-tomatoes" is not an ingredient of this file',
      ],
      [(rows) => kinOf(rows, 'tomato', ['tomato']), '"tomato" names itself as its kin'],
      [
        (rows) => kinOf(rows, 'whole-milk', ['oat-drink', 'oat-drink']),
        '"oat-drink" is named twice',
      ],
    ];
    for (const [change, message] of cases) {
      const { catalogue, problems } = ingredientsWith(change);
      expect(catalogue).toBeNull();
      expect(problems.map((problem) => problem.message)).toEqual([message]);
    }
  });
});

describe('the cuisine of a recipe in the curated data', () => {
  it('is read for a recipe that names one, and is none for a recipe that names none', () => {
    const { catalogue, problems } = catalogueWith(() => undefined);
    const cuisineOf = (slug: string): string | undefined =>
      catalogue!.recipes.find((recipe) => recipe.slug === slug)!.seed.cuisine;

    expect(problems).toEqual([]);
    expect(cuisineOf('tofu-rice-bowl')).toBe('asian');
    expect(cuisineOf('chickpea-tomato-stew')).toBe('mediterranean');
    expect(cuisineOf('milk-porridge')).toBeUndefined();
  });

  it('has to be one the application knows: another is refused, and the recipe and the field are named', () => {
    const { catalogue, problems } = catalogueWith((recipes) => {
      recipes[3]!.cuisine = 'martian';
    });

    expect(catalogue).toBeNull();
    expect(problems.map((problem) => [problem.file, problem.path])).toEqual([
      ['recipes.json', '[3].cuisine'],
    ]);
  });
});

describe('where a recipe of the data is from', () => {
  it('is read with the recipe: an address of the web and a licence, or a licence alone', () => {
    const { catalogue, problems } = catalogueWith((recipes) => {
      recipes[0]!.source = { url: 'https://recipes.example/porridge', license: 'CC BY 4.0' };
      recipes[1]!.source = { license: 'https://creativecommons.org/publicdomain/zero/1.0/' };
    });

    expect(problems).toEqual([]);
    expect(catalogue!.recipes[0]!.seed.source).toEqual({
      url: 'https://recipes.example/porridge',
      license: 'CC BY 4.0',
    });
    expect(catalogue!.recipes[1]!.seed.source).toEqual({
      license: 'https://creativecommons.org/publicdomain/zero/1.0/',
    });
    expect(catalogue!.recipes[2]!.seed.source).toBeUndefined();
  });

  it('is refused where the address is none of the web, or the licence is not said', () => {
    const { catalogue, problems } = catalogueWith((recipes) => {
      recipes[0]!.source = { url: 'javascript:alert(1)', license: 'CC BY 4.0' };
      recipes[1]!.source = { url: 'https://recipes.example/porridge' };
    });

    expect(catalogue).toBeNull();
    expect(problems.map((problem) => `${problem.file} ${problem.path}`)).toEqual([
      'recipes.json [0].source.url',
      'recipes.json [1].source.license',
    ]);
  });
});
