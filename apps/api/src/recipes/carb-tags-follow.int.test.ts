// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CARB_TAGS_RULE } from '../engine/recipe-facts.js';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aUser, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { CarbTagsFollow } from './carb-tags-follow.js';

describe('the keto and low-carb tags of stored recipes and drafts', () => {
  let t: TestApp;
  let user: TestUser;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    await t.prisma.recipeDraft.deleteMany();
    user = await aUser(t);
    // The tags as an older rule left them.
    await t.prisma.engineRule.upsert({
      where: { name: 'carbohydrate tags' },
      create: { name: 'carbohydrate tags', version: CARB_TAGS_RULE - 1 },
      update: { version: CARB_TAGS_RULE - 1 },
    });
  });

  // 14 g of oats and 35 ml of oil: 11.3 % of the energy from carbohydrate, 9.6 % less the oats' known fibre.
  const lines = async () => {
    const oats = await t.prisma.ingredient.findFirstOrThrow({ where: { slug: 'rolled-oats' } });
    const oil = await t.prisma.ingredient.findFirstOrThrow({ where: { slug: 'olive-oil' } });
    return { oats, oil };
  };
  const aRecipe = async (dietTags: string[], unit: 'ml' | 'g' = 'ml') => {
    const { oats, oil } = await lines();
    return t.prisma.recipe.create({
      data: {
        title: 'Oats in oil',
        description: 'A dish of the tests.',
        servings: 1,
        mealTypes: ['breakfast'],
        dietTags,
        steps: ['Mix.'],
        prepMinutes: 5,
        cookMinutes: 0,
        allergens: ['gluten'],
        origin: 'ai',
        caloriesPerServing: 338,
        proteinPerServing: 2,
        fatPerServing: 33,
        carbsPerServing: 10,
        createdByUserId: user.id,
        ingredients: {
          create: [
            { ingredientId: oats.id, quantity: 14, unit: 'g', position: 0 },
            { ingredientId: oil.id, quantity: 35, unit, position: 1 },
          ],
        },
      },
    });
  };
  const aDraft = (dietTags: string[]) =>
    t.prisma.recipeDraft.create({
      data: {
        slug: 'oats-in-oil',
        titles: { en: 'Oats in oil' },
        descriptions: { en: 'A dish of the tests.' },
        steps: { en: ['Mix.'] },
        locales: ['en'],
        servings: 1,
        mealTypes: ['breakfast'],
        dietTags: dietTags as never,
        prepMinutes: 5,
        cookMinutes: 0,
        difficulty: 'easy',
        complexity: 'simple',
        caloriesPerServing: 338,
        proteinPerServing: 2,
        fatPerServing: 33,
        carbsPerServing: 10,
        allergens: ['gluten'],
        ingredientsJson: [
          { slug: 'rolled-oats', quantity: 14, unit: 'g', note: null },
          { slug: 'olive-oil', quantity: 35, unit: 'ml', note: null },
        ],
        status: 'APPROVED',
        source: 'AI',
        batchId: 'a-batch',
      },
    });

  it('are worked out again at a start that finds an older rule, and only those two of the tags', async () => {
    const recipe = await aRecipe(['vegetarian', 'low_carb']);
    const draft = await aDraft(['vegetarian', 'low_carb']);

    const moved = await t.app.get(CarbTagsFollow).follow();

    expect(moved).toMatchObject({ recipes: expect.any(Number), drafts: 1 });
    expect(moved!.recipes).toBeGreaterThanOrEqual(1);
    const after = await t.prisma.recipe.findUniqueOrThrow({ where: { id: recipe.id } });
    expect([...after.dietTags].sort()).toEqual(['keto', 'low_carb', 'vegetarian']);
    const draftAfter = await t.prisma.recipeDraft.findUniqueOrThrow({ where: { id: draft.id } });
    expect([...draftAfter.dietTags].sort()).toEqual(['keto', 'low_carb', 'vegetarian']);
    // A draft keeps its status: what a reviewer approved stays approved.
    expect(draftAfter.status).toBe('APPROVED');
    expect(await t.prisma.engineRule.findUnique({ where: { name: 'carbohydrate tags' } })).toEqual({
      name: 'carbohydrate tags',
      version: CARB_TAGS_RULE,
    });
  });

  it('reads one row and writes nothing at a start that finds the rule followed', async () => {
    const recipe = await aRecipe(['vegetarian', 'low_carb']);
    await t.app.get(CarbTagsFollow).follow();
    // Set back by hand: a start that finds the rule followed does not look at the tags.
    await t.prisma.recipe.update({ where: { id: recipe.id }, data: { dietTags: ['vegetarian'] } });

    expect(await t.app.get(CarbTagsFollow).follow()).toBeNull();
    expect(
      (await t.prisma.recipe.findUniqueOrThrow({ where: { id: recipe.id } })).dietTags,
    ).toEqual(['vegetarian']);
  });

  it('keeps the tags of a recipe whose figures cannot be worked out any more', async () => {
    // Oil written in pieces, which it cannot be converted from.
    const recipe = await aRecipe(['vegetarian'], 'piece' as never);

    await t.app.get(CarbTagsFollow).follow();

    expect(
      (await t.prisma.recipe.findUniqueOrThrow({ where: { id: recipe.id } })).dietTags,
    ).toEqual(['vegetarian']);
  });
});
