// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { catalogueDirectory } from '../../testing/catalogue.js';
import { asLocaleMap, CatalogueError, en, loadCatalogue, readCatalogue } from './catalogue.js';

type Row = Record<string, unknown>;

/** What is wrong with the test catalogue once `change` has been at its files: the file, the place and the words. */
function problemsAfter(change: (dir: string) => void): [string, string, string][] {
  const dir = mkdtempSync(join(tmpdir(), 'diet-app-catalogue-problems-'));
  cpSync(catalogueDirectory(), dir, { recursive: true });
  change(dir);
  const { catalogue, problems } = readCatalogue(dir);
  // Nothing of a catalogue with a problem is used.
  expect(catalogue === null).toBe(problems.length > 0);
  return problems.map(({ file, path, message }) => [file, path, message]);
}
const write = (dir: string, file: string, content: unknown) =>
  writeFileSync(join(dir, file), typeof content === 'string' ? content : JSON.stringify(content));
/** The rows of a file of the test catalogue, changed by `change`. */
const changed = (dir: string, file: string, change: (rows: Row[]) => void) => {
  const rows = JSON.parse(readFileSync(join(dir, file), 'utf8')) as Row[];
  change(rows);
  write(dir, file, rows);
};
/** The first ingredient of the test catalogue, with some of its fields changed. */
const withFirst = (fields: Row) => (dir: string) =>
  changed(dir, 'ingredients.json', (rows) => Object.assign(rows[0]!, fields));
/** The same of the first recipe. */
const withRecipe = (change: (recipe: Row, all: Row[]) => void) => (dir: string) =>
  changed(dir, 'recipes.json', (rows) => change(rows[0]!, rows));
const lines = (recipe: Row) => recipe.ingredients as Row[];

describe('the curated data as its files are', () => {
  it('has nothing wrong with it as the tests keep it', () => {
    expect(problemsAfter(() => undefined)).toEqual([]);
  });

  it('is not read without a file it needs', () => {
    expect(problemsAfter((dir) => rmSync(join(dir, 'recipes.json')))).toEqual([
      ['recipes.json', '<missing>', 'file not found'],
    ]);
  });

  it.each([
    ['cut short', '[{"slug": "oats"', /^invalid JSON: /],
    ['of something else than rows', '{"slug": "oats"}', /^expected a top-level JSON array$/],
  ])('says of a file %s that it is', (_how, content, said) => {
    const problems = problemsAfter((dir) => write(dir, 'substitutions.json', content));

    expect(problems).toHaveLength(1);
    expect(problems[0]!.slice(0, 2)).toEqual(['substitutions.json', '<root>']);
    expect(problems[0]![2]).toMatch(said);
  });

  it('says of a row which field of it is wrong', () => {
    const [problem, ...more] = problemsAfter(withFirst({ caloriesPer100: -1 }));

    expect(problem!.slice(0, 2)).toEqual(['ingredients.json', '[0].caloriesPer100']);
    // The recipes made with it then name an ingredient there is none of, which is said as well.
    for (const [file, , message] of more)
      expect([file, message]).toEqual([
        'recipes.json',
        expect.stringMatching(/^unknown ingredient /),
      ]);
  });

  it('says all that is wrong at once, for whoever puts it right', () => {
    const problems = problemsAfter((dir) => {
      withFirst({ caloriesPer100: -1 })(dir);
      write(dir, 'substitutions.json', '{}');
    });

    expect(problems.map(([file]) => file)).toEqual(
      expect.arrayContaining(['ingredients.json', 'substitutions.json']),
    );
  });

  it('stops whoever needs it whole, with every problem named', () => {
    const dir = mkdtempSync(join(tmpdir(), 'diet-app-catalogue-problems-'));
    cpSync(catalogueDirectory(), dir, { recursive: true });
    write(dir, 'recipes.json', '{}');

    expect(() => loadCatalogue(dir)).toThrow(CatalogueError);
    expect(() => loadCatalogue(dir)).toThrow(
      /1 problem\(s\):\n {2}recipes\.json <root>: expected a top-level JSON array/,
    );
  });
});

describe('an ingredient of the curated data that cannot be true', () => {
  it.each<[string, Row, string, RegExp]>([
    [
      'is counted in pieces of no weight',
      { displayUnit: 'handful', gramsPerPiece: undefined },
      '[0].displayUnit',
      /is counted in handfuls but has no gramsPerPiece$/,
    ],
    [
      'is measured with a teaspoon and counted in pieces',
      { displayUnit: 'handful', gramsPerPiece: 30, perTeaspoon: 4 },
      '[0].perTeaspoon',
      /is measured with a teaspoon but is counted in handfuls$/,
    ],
    [
      'is measured with a teaspoon and kept in pieces',
      { canonicalUnit: 'piece', gramsPerPiece: 30, perTeaspoon: 4 },
      '[0].perTeaspoon',
      /is measured with a teaspoon but is kept in pieces$/,
    ],
    [
      'has more sugars than carbohydrate',
      { carbsPer100: 10, sugarsPer100: 12 },
      '[0].sugarsPer100',
      /has more sugars than carbohydrate$/,
    ],
    [
      'has more saturated fat than fat',
      { fatPer100: 3, saturatedFatPer100: 5 },
      '[0].saturatedFatPer100',
      /has more saturated fat than fat$/,
    ],
  ])('is refused where it %s', (_what, fields, path, said) => {
    const problems = problemsAfter(withFirst(fields));

    expect(problems).toHaveLength(1);
    expect(problems[0]!.slice(0, 2)).toEqual(['ingredients.json', path]);
    expect(problems[0]![2]).toMatch(said);
  });

  it('is let be where the rounding of a label puts a part over its whole', () => {
    expect(problemsAfter(withFirst({ carbsPer100: 10, sugarsPer100: 10.4 }))).toEqual([]);
  });

  it('is refused the second time it is named', () => {
    let slug = '';
    const problems = problemsAfter((dir) =>
      changed(dir, 'ingredients.json', (rows) => {
        slug = String(rows[0]!.slug);
        rows.push({ ...rows[0]!, importedAs: undefined, kin: undefined });
      }),
    );

    expect(problems).toHaveLength(1);
    expect(problems[0]![2]).toBe(`duplicate ingredient "${slug}"`);
  });
});

describe('a recipe of the curated data that cannot be made', () => {
  it('is refused where it names an ingredient there is none of, by its line', () => {
    expect(problemsAfter(withRecipe((recipe) => (lines(recipe)[1]!.slug = 'unicorn')))).toEqual([
      ['recipes.json', '[0].ingredients[1]', 'unknown ingredient "unicorn"'],
    ]);
  });

  it('is refused where an amount cannot be turned into grams, by its line', () => {
    const problems = problemsAfter((dir) => {
      let used = '';
      withRecipe((recipe) => {
        used = String(lines(recipe)[0]!.slug);
        lines(recipe)[0]!.unit = 'piece';
      })(dir);
      changed(dir, 'ingredients.json', (rows) => {
        const row = rows.find((one) => one.slug === used)!;
        delete row.gramsPerPiece;
        delete row.displayUnit;
      });
    });

    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0]!.slice(0, 2)).toEqual(['recipes.json', '[0].ingredients[0]']);
    expect(problems[0]![2]).toMatch(/ in piece: /);
  });

  it('is refused under a slug or a title another recipe has', () => {
    const twice = (field: 'slug' | 'title') =>
      problemsAfter(
        withRecipe((first, all) => {
          all[1]![field] = first[field];
        }),
      ).filter(([, path]) => path === `[1].${field}`);

    expect(twice('slug')).toHaveLength(1);
    expect(twice('slug')[0]![2]).toMatch(/is also in recipes\.json$/);
    expect(twice('title')).toHaveLength(1);
    expect(twice('title')[0]![2]).toMatch(/is also in recipes\.json$/);
  });
});

describe('what the curated data says of its ingredients beside', () => {
  it('names a substitution by ingredients there are, both of them', () => {
    const problems = problemsAfter((dir) =>
      write(dir, 'substitutions.json', [{ from: 'unicorn', to: 'phoenix' }]),
    );

    expect(problems).toEqual([
      ['substitutions.json', '[0].from', 'unknown ingredient "unicorn"'],
      ['substitutions.json', '[0].to', 'unknown ingredient "phoenix"'],
    ]);
  });

  it('refuses names that are written another way than names are, by their place, and does without them where there are none', () => {
    const wrongAt = (names: unknown) => {
      const problems = problemsAfter((dir) => write(dir, 'ingredient-overrides.json', names));
      return problems.map(([file, path]) => [file, path]);
    };
    expect(wrongAt({ oats: { name: 7 } })).toEqual([['ingredient-overrides.json', 'oats.name']]);
    expect(wrongAt([])).toEqual([['ingredient-overrides.json', '<root>']]);

    expect(
      problemsAfter((dir) => rmSync(join(dir, 'ingredient-overrides.json'), { force: true })),
    ).toEqual([]);
  });

  it('takes a text written once for the English one', () => {
    expect(asLocaleMap('Oats')).toEqual({ en: 'Oats' });
    expect(asLocaleMap(['Mix.', 'Cook.'])).toEqual({ en: ['Mix.', 'Cook.'] });
    expect(asLocaleMap({ en: 'Oats', pl: 'Płatki' })).toEqual({ en: 'Oats', pl: 'Płatki' });

    expect(en('Oats')).toBe('Oats');
    expect(en(['Mix.', 'Cook.'])).toEqual(['Mix.', 'Cook.']);
    expect(en({ en: 'Oats', pl: 'Płatki' })).toBe('Oats');
  });

  it('is read from every batch of recipes that was shipped, by its own name', () => {
    const problems = problemsAfter((dir) => {
      mkdirSync(join(dir, 'recipes'), { recursive: true });
      write(dir, join('recipes', '2026-03-01.json'), '{}');
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]![0]).toContain('2026-03-01.json');
  });
});
