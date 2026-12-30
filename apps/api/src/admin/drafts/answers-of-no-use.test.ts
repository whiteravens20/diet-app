// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { validateIngredientNamer } from './ingredient-namer.validate.js';
import { validateRecipeBatch, type ResolvedIngredient } from './recipe-generator.validate.js';

describe('an answer that names ingredients', () => {
  const source = { pears: 'Pears, raw, bartlett', oats: 'Oats, whole grain, rolled' };
  /** What is made of an answer that gives the pears `row`, and the oats a name nothing is wrong with. */
  const judged = (row: unknown) =>
    validateIngredientNamer({
      source,
      targetLocales: ['pl'],
      rawOutput: JSON.stringify({ pears: row, oats: { name: { pl: 'Płatki owsiane' } } }),
    });

  it.each([
    ['is no object', 'Gruszki', 'name-not-object', 'pears'],
    ['is nothing', null, 'name-not-object', 'pears'],
    ['has no names', { storageHint: { pl: 'W lodówce' } }, 'name-not-object', 'pears'],
    ['has a name for no language', { name: 'Gruszki' }, 'name-not-object', 'pears'],
    ['has a name that is no text', { name: { pl: 7 } }, 'missing-locale', 'pears.name.pl'],
    [
      'has a storage hint for no language',
      { name: { pl: 'Gruszki' }, storageHint: 'W lodówce' },
      'name-not-object',
      'pears.storageHint',
    ],
    [
      'has a storage hint that is no text',
      { name: { pl: 'Gruszki' }, storageHint: { pl: ['W lodówce'] } },
      'missing-locale',
      'pears.storageHint.pl',
    ],
    [
      'has a storage hint with a number the source does not hold',
      { name: { pl: 'Gruszki' }, storageHint: { pl: 'W lodówce do 5 dni' } },
      'invented-digits',
      'pears.storageHint.pl',
    ],
    [
      'has a storage hint that is the model talking',
      { name: { pl: 'Gruszki' }, storageHint: { pl: 'Note: not known' } },
      'llm-yap',
      'pears.storageHint.pl',
    ],
  ])(
    'loses the ingredient whose row %s, says where, and keeps the other',
    (_what, row, reason, key) => {
      expect(judged(row)).toEqual({
        ok: true,
        suggestions: { oats: { name: { pl: 'Płatki owsiane' } } },
        refused: [{ reason, key }],
      });
    },
  );

  it.each([
    ['no hint', undefined],
    ['nothing for a hint', null],
    ['a hint for no language that was asked for', { de: 'Kühl lagern' }],
    ['an empty hint', { pl: '   ' }],
    ['nothing for the hint of the language', { pl: null }],
  ])('keeps a name with %s, and stores none', (_what, storageHint) => {
    const result = judged({ name: { pl: 'Gruszki' }, storageHint });

    expect(result).toMatchObject({ ok: true, refused: [] });
    expect(result.ok && result.suggestions.pears).toEqual({ name: { pl: 'Gruszki' } });
  });

  it('keeps the hint of the languages that have one', () => {
    const result = validateIngredientNamer({
      source: { pears: source.pears },
      targetLocales: ['pl', 'de'],
      rawOutput: JSON.stringify({
        pears: {
          name: { pl: 'Gruszki', de: 'Birnen' },
          storageHint: { pl: ' W lodówce. ', de: '' },
        },
      }),
    });

    expect(result.ok && result.suggestions.pears).toEqual({
      name: { pl: 'Gruszki', de: 'Birnen' },
      storageHint: { pl: 'W lodówce.' },
    });
  });
});

describe('an answer that writes recipes', () => {
  /** Foods counted in grams, but for the last, which is counted in pieces and has no weight for one. */
  const FOODS = Array.from({ length: 17 }, (_, at) => `food-${String.fromCharCode(97 + at)}`);
  const PIECES = 'food-in-pieces';
  const food = (slug: string, unit: 'g' | 'piece'): ResolvedIngredient => ({
    slug,
    name: slug,
    category: 'other',
    canonicalUnit: unit,
    gramsPerPiece: null,
    density: null,
    caloriesPer100: 100,
    proteinPer100: 5,
    fatPer100: 5,
    carbsPer100: 10,
    fiberPer100: null,
    allergens: [],
    dietCompatibility: ['balanced'],
  });
  const catalogue = new Map([
    ...FOODS.map((slug) => [slug, food(slug, 'g')] as const),
    [PIECES, food(PIECES, 'g')] as const,
  ]);
  const aRecipe = (overrides: Record<string, unknown> = {}, foods = FOODS.slice(0, 3)) => ({
    slug: 'a-bowl',
    titles: { en: 'A bowl' },
    descriptions: { en: 'A bowl of what there is.' },
    steps: { en: [`Prepare the ${foods.join(', ')}.`, 'Cook it until done.'] },
    servings: 2,
    mealTypes: ['lunch'],
    prepMinutes: 5,
    cookMinutes: 10,
    difficulty: 'easy',
    ingredients: foods.map((slug) => ({ slug, quantity: 100, unit: 'g' })),
    ...overrides,
  });
  const judged = (answer: unknown) =>
    validateRecipeBatch({
      targetLocales: ['en'],
      rawOutput: JSON.stringify(answer),
      resolveSlug: (slug) => catalogue.get(slug) ?? null,
    });

  it('is taken when there is nothing wrong with it', () => {
    expect(judged({ recipes: [aRecipe()] })).toMatchObject({ ok: true, refused: [] });
  });

  it.each([
    ['holds no recipes', { recipes: [] }, { reason: 'empty-batch' }],
    ['holds something else for them', { recipes: 'none' }, { reason: 'no-recipes-key' }],
    [
      'holds a recipe that is no object',
      { recipes: ['A bowl'] },
      { reason: 'missing-field', key: '#0.slug' },
    ],
    [
      'holds a recipe without a slug',
      { recipes: [aRecipe({ slug: '  ' })] },
      { reason: 'missing-field', key: '#0.slug' },
    ],
  ])('is of no use when it %s', (_what, answer, why) => {
    expect(judged(answer)).toEqual({ ok: false, ...why });
  });

  it('says which of its recipes has no slug, by its place', () => {
    const result = judged({ recipes: [aRecipe(), aRecipe({ slug: undefined })] });

    expect(result).toMatchObject({
      ok: true,
      refused: [{ reason: 'missing-field', key: '#1.slug' }],
    });
  });

  it('refuses a recipe whose steps are no text, and says of which language', () => {
    const steps = { en: [{ step: 1, text: 'Cook it.' }] };

    expect(judged({ recipes: [aRecipe({ steps })] })).toMatchObject({
      ok: false,
      reason: 'missing-locale',
      key: 'a-bowl.steps.en',
    });
  });

  it('refuses an amount in a unit the food cannot be weighed by, and names the food', () => {
    const foods = [...FOODS.slice(0, 3), PIECES];
    const ingredients = foods.map((slug) =>
      slug === PIECES ? { slug, quantity: 2, unit: 'piece' } : { slug, quantity: 100, unit: 'g' },
    );

    expect(judged({ recipes: [aRecipe({ ingredients }, foods)] })).toMatchObject({
      ok: false,
      reason: 'unit-conversion-failed',
      key: `a-bowl.${PIECES}`,
      details: expect.stringMatching(/^a positive gramsPerPiece is required/) as string,
    });
  });

  /** A list of `many` steps of which the first uses every food. */
  const steps = (many: number, foods: readonly string[]) => ({
    en: [
      `Prepare the ${foods.join(', ')}.`,
      ...Array.from({ length: many - 1 }, (_, at) => `Go on with part ${'x'.repeat(at + 1)}.`),
    ],
  });
  it.each([
    ['fewer than three ingredients', 'ingredient-count-out-of-bands', FOODS.slice(0, 2), {}],
    ['more than sixteen ingredients', 'ingredient-count-out-of-bands', FOODS, {}],
    [
      'more time than any recipe of the library takes',
      'total-time-too-high',
      FOODS.slice(0, 12),
      { prepMinutes: 61, cookMinutes: 60 },
    ],
    [
      'more steps than its few ingredients explain',
      'no-matching-complexity-band',
      FOODS.slice(0, 3),
      { steps: steps(9, FOODS.slice(0, 3)) },
    ],
    [
      'more time than its few ingredients explain',
      'no-matching-complexity-band',
      FOODS.slice(0, 3),
      { prepMinutes: 15, cookMinutes: 16 },
    ],
    [
      'as much time as any recipe may take, for its few ingredients',
      'no-matching-complexity-band',
      FOODS.slice(0, 3),
      { prepMinutes: 60, cookMinutes: 60 },
    ],
  ])('refuses a recipe with %s, and says what it counted', (_what, reason, foods, overrides) => {
    const recipe = aRecipe(overrides, [...foods]);

    expect(judged({ recipes: [recipe] })).toEqual({
      ok: false,
      reason,
      key: 'a-bowl',
      details: `i=${foods.length} s=${recipe.steps.en.length} t=${recipe.prepMinutes + recipe.cookMinutes}`,
    });
  });
});
