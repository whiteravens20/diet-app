// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import {
  dislikedIn,
  pantryLeaders,
  pickIndex,
  poolWhere,
  violations,
  welcome,
  type Candidate,
  type Restrictions,
} from './eligibility.js';

const restrictions = (overrides: Partial<Restrictions> = {}): Restrictions => ({
  userId: 'me',
  diet: 'balanced',
  allergens: [],
  excludedIngredientIds: [],
  avoidedRecipeIds: [],
  dislikedIngredientIds: [],
  breakfasts: null,
  ...overrides,
});

const recipe = (overrides: Partial<Candidate> = {}): Candidate => ({
  id: 'recipe',
  mealTypes: ['lunch', 'dinner'],
  dietTags: ['vegetarian'],
  taste: 'savoury',
  allergens: ['dairy'],
  createdByUserId: null,
  deletedAt: null,
  retiredAt: null,
  ingredients: [{ ingredientId: 'cheese' }, { ingredientId: 'rice' }],
  ...overrides,
});

describe('violations', () => {
  it('finds none for a shared recipe that suits the meal and the profile', () => {
    expect(violations(recipe(), restrictions(), 'lunch')).toEqual([]);
  });

  it.each<[string, Partial<Candidate>, Partial<Restrictions>, string[]]>([
    ['another meal', {}, {}, ['wrong_meal']],
    ['a diet it does not qualify for', {}, { diet: 'vegan' }, ['off_diet']],
    ['an allergen of the profile', {}, { allergens: ['dairy', 'soy'] }, ['allergen']],
    [
      'an ingredient the profile skips',
      {},
      { excludedIngredientIds: ['rice'] },
      ['excluded_ingredient'],
    ],
    ['a mark to avoid it', {}, { avoidedRecipeIds: ['recipe'] }, ['avoided']],
    ["another user's ownership", { createdByUserId: 'someone-else' }, {}, ['not_available']],
    [
      'having been deleted',
      { createdByUserId: 'me', deletedAt: new Date() },
      {},
      ['not_available'],
    ],
    ['having been retired', { retiredAt: new Date() }, {}, ['not_available']],
  ])('names %s', (name, recipeChange, restrictionChange, expected) => {
    const meal = name === 'another meal' ? 'breakfast' : 'lunch';
    expect(violations(recipe(recipeChange), restrictions(restrictionChange), meal)).toEqual(
      expected,
    );
  });

  it('names every reason at once', () => {
    const found = violations(
      recipe({ createdByUserId: 'someone-else' }),
      restrictions({
        diet: 'keto',
        allergens: ['dairy'],
        excludedIngredientIds: ['cheese'],
        avoidedRecipeIds: ['recipe'],
      }),
      'snack',
    );
    expect(found).toEqual([
      'not_available',
      'wrong_meal',
      'off_diet',
      'allergen',
      'excluded_ingredient',
      'avoided',
    ]);
  });

  it("admits the user's own recipe", () => {
    expect(violations(recipe({ createdByUserId: 'me' }), restrictions(), 'lunch')).toEqual([]);
  });

  it.each(['balanced', 'high_protein', 'custom'] as const)(
    'holds no recipe to a tag on a %s plan',
    (diet) => {
      expect(violations(recipe({ dietTags: [] }), restrictions({ diet }), 'lunch')).toEqual([]);
    },
  );

  describe('when the user asked for this very recipe', () => {
    const waived = { diet: true, meal: true };

    it('lets the diet and the meal go', () => {
      expect(violations(recipe(), restrictions({ diet: 'vegan' }), 'breakfast', waived)).toEqual(
        [],
      );
    });

    it('lets the diet go alone when only the diet was waived', () => {
      expect(
        violations(recipe(), restrictions({ diet: 'vegan' }), 'breakfast', { diet: true }),
      ).toEqual(['wrong_meal']);
      expect(
        violations(recipe(), restrictions({ diet: 'vegan' }), 'lunch', { diet: true }),
      ).toEqual([]);
    });

    it('still holds to allergens, skipped ingredients, the avoid mark and availability', () => {
      const found = violations(
        recipe({ retiredAt: new Date() }),
        restrictions({
          allergens: ['dairy'],
          excludedIngredientIds: ['rice'],
          avoidedRecipeIds: ['recipe'],
        }),
        'breakfast',
        waived,
      );
      expect(found).toEqual(['not_available', 'allergen', 'excluded_ingredient', 'avoided']);
    });
  });

  describe('of a plan whose breakfasts are without meat or fish', () => {
    const meatless = restrictions({ breakfasts: 'meatless' });
    const withMeat = recipe({ mealTypes: ['breakfast', 'second_breakfast'], dietTags: [] });

    it('refuses a breakfast without the vegetarian tag', () => {
      expect(violations(withMeat, meatless, 'breakfast')).toEqual(['meat_at_breakfast']);
      expect(violations(recipe({ mealTypes: ['breakfast'] }), meatless, 'breakfast')).toEqual([]);
    });

    it('holds the second breakfast and every other meal as they are, and a plan that does not ask', () => {
      expect(violations(withMeat, meatless, 'second_breakfast')).toEqual([]);
      expect(violations(withMeat, restrictions(), 'breakfast')).toEqual([]);
    });

    it('lets a breakfast with meat stay where it was chosen by hand, and nothing else go', () => {
      expect(violations(withMeat, meatless, 'breakfast', { breakfast: true })).toEqual([]);
      expect(violations(withMeat, meatless, 'breakfast', { diet: true, meal: true })).toEqual([
        'meat_at_breakfast',
      ]);
    });

    it('asks the database for breakfasts with the vegetarian tag alone, where it is not waived', () => {
      expect(poolWhere(meatless, 'breakfast').AND).toEqual([{ dietTags: { has: 'vegetarian' } }]);
      expect(poolWhere(meatless, 'second_breakfast').AND).toBeUndefined();
      expect(poolWhere(restrictions(), 'breakfast').AND).toBeUndefined();
      expect(poolWhere(meatless, 'breakfast', { breakfast: true }).AND).toBeUndefined();
    });
  });

  describe('of a plan whose breakfasts are sweet', () => {
    const sweet = restrictions({ breakfasts: 'sweet' });
    const breakfast = (over: Partial<Candidate>) =>
      recipe({ mealTypes: ['breakfast', 'second_breakfast'], ...over });
    const porridge = breakfast({ taste: 'sweet' });
    const eggs = breakfast({ taste: 'savoury' });
    const baconPancakes = breakfast({ taste: 'sweet', dietTags: [] });

    it('lets a sweet dish in and refuses a savoury one', () => {
      expect(violations(porridge, sweet, 'breakfast')).toEqual([]);
      expect(violations(eggs, sweet, 'breakfast')).toEqual(['savoury_breakfast']);
      expect(violations(breakfast({ taste: null }), sweet, 'breakfast')).toEqual([
        'savoury_breakfast',
      ]);
    });

    it('refuses one with meat or fish for that, marked sweet or not', () => {
      expect(violations(baconPancakes, sweet, 'breakfast')).toEqual(['meat_at_breakfast']);
      expect(violations(breakfast({ dietTags: [] }), sweet, 'breakfast')).toEqual([
        'meat_at_breakfast',
      ]);
    });

    it('holds the second breakfast and every other meal as they are', () => {
      expect(violations(eggs, sweet, 'second_breakfast')).toEqual([]);
      expect(violations(recipe(), sweet, 'lunch')).toEqual([]);
    });

    it('lets what was chosen by hand stay, whole or as far as its taste goes', () => {
      for (const one of [eggs, baconPancakes])
        expect(violations(one, sweet, 'breakfast', { breakfast: true })).toEqual([]);
      expect(violations(eggs, sweet, 'breakfast', { savoury: true })).toEqual([]);
      expect(violations(baconPancakes, sweet, 'breakfast', { savoury: true })).toEqual([
        'meat_at_breakfast',
      ]);
      // On a plan without meat or fish at breakfast the taste is nobody's business.
      expect(violations(eggs, restrictions({ breakfasts: 'meatless' }), 'breakfast')).toEqual([]);
    });

    it('asks the database for sweet breakfasts with the vegetarian tag, where it is not waived', () => {
      expect(poolWhere(sweet, 'breakfast').AND).toEqual([
        { dietTags: { has: 'vegetarian' } },
        { taste: 'sweet' },
      ]);
      expect(poolWhere(sweet, 'lunch').AND).toBeUndefined();
      expect(poolWhere(sweet, 'breakfast', { breakfast: true }).AND).toBeUndefined();
    });
  });
});

describe('what a profile would rather not eat', () => {
  const withCheese = recipe({ id: 'with-cheese' });
  const withoutIt = recipe({
    id: 'without',
    ingredients: [{ ingredientId: 'rice' }, { ingredientId: 'beans' }],
  });

  it('is no reason to refuse a recipe', () => {
    expect(
      violations(withCheese, restrictions({ dislikedIngredientIds: ['cheese'] }), 'lunch'),
    ).toEqual([]);
  });

  it('is named for a recipe that holds it, each ingredient once', () => {
    const twice = recipe({
      ingredients: [
        { ingredientId: 'cheese' },
        { ingredientId: 'rice' },
        { ingredientId: 'cheese' },
      ],
    });

    expect(dislikedIn(twice, restrictions({ dislikedIngredientIds: ['cheese', 'liver'] }))).toEqual(
      ['cheese'],
    );
    expect(dislikedIn(withoutIt, restrictions({ dislikedIngredientIds: ['cheese'] }))).toEqual([]);
  });

  it('puts the recipes without it before those with it, and leaves those with it when there is nothing else', () => {
    const dislikes = restrictions({ dislikedIngredientIds: ['cheese'] });

    expect(welcome([withCheese, withoutIt], dislikes)).toEqual([withoutIt]);
    expect(welcome([withCheese], dislikes)).toEqual([withCheese]);
    expect(welcome([withCheese, withoutIt], restrictions())).toEqual([withCheese, withoutIt]);
    expect(welcome([], dislikes)).toEqual([]);
  });
});

describe('pickIndex', () => {
  it('gives the same position for the same key and stays inside the list', () => {
    for (const size of [1, 2, 7, 25]) {
      const position = pickIndex('meal-123:4', size);
      expect(position).toBe(pickIndex('meal-123:4', size));
      expect(position).toBeGreaterThanOrEqual(0);
      expect(position).toBeLessThan(size);
    }
  });

  it('spreads keys evenly over the positions, odd ones included', () => {
    const size = 8;
    const hits = new Array<number>(size).fill(0);
    const keys = 8_000;
    for (let i = 0; i < keys; i += 1) {
      hits[pickIndex(`3f2c9a1e-0b7d-4c55-9e21-7a6f0d4c8b1${i % 10}:${i}`, size)]! += 1;
    }
    // Each position expects a thousand. The rounding fault this replaces put
    // nearly all of them on even positions.
    for (const count of hits) {
      expect(count).toBeGreaterThan(850);
      expect(count).toBeLessThan(1_150);
    }
  });
});

describe('pantryLeaders', () => {
  const ids = (list: { id: string }[]) => list.map((one) => one.id);
  const candidates = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

  it('keeps, in their order, those that take at least half as much of the pantry as the one that takes the most', () => {
    const coverage = new Map([
      ['a', 0.1],
      ['b', 0.6],
      ['c', 0.3],
      ['d', 0.29],
    ]);

    expect(ids(pantryLeaders(candidates, coverage))).toEqual(['b', 'c']);
  });

  it('keeps every one where none takes anything of the pantry, or the pantry does not count', () => {
    expect(ids(pantryLeaders(candidates, new Map()))).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(pantryLeaders(candidates, null))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('lets the pick rotate among the leaders alone', () => {
    const coverage = new Map([['c', 0.5]]);
    const leaders = pantryLeaders(candidates, coverage);

    // Asked again and again, the pick lands on the one recipe that takes of the pantry, never on the others.
    const picked = new Set(
      Array.from({ length: 20 }, (_, n) => leaders[pickIndex(`meal:${n}`, leaders.length)]!.id),
    );
    expect([...picked]).toEqual(['c']);
  });
});
