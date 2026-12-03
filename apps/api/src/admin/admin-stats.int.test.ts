// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase } from '../testing/database.js';
import { aPrivateRecipe, asAdmin, aUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

describe('the numbers on the admin page', () => {
  let t: TestApp;
  const basic = asAdmin;
  const counts = async (): Promise<{
    ingredients: number;
    recipes: number;
    recipesBase: number;
    recipesOwn: number;
  }> => (await t.http().get('/api/admin/stats').set(basic).expect(200)).body.counts;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  it('count the catalogue, not what users made for themselves', async () => {
    const before = await counts();
    await aPrivateRecipe(t, await aUser(t));

    expect(await counts()).toEqual(before);
  });

  it('leave out what a catalogue update retired', async () => {
    const before = await counts();
    const recipe = await t.prisma.recipe.findFirstOrThrow({
      where: { createdByUserId: null, retiredAt: null },
    });
    const ingredient = await t.prisma.ingredient.findFirstOrThrow({ where: { retiredAt: null } });
    await t.prisma.recipe.update({ where: { id: recipe.id }, data: { retiredAt: new Date() } });
    await t.prisma.ingredient.update({
      where: { id: ingredient.id },
      data: { retiredAt: new Date() },
    });

    expect(await counts()).toMatchObject({
      recipes: before.recipes - 1,
      ingredients: before.ingredients - 1,
    });
  });

  it("count the base catalogue's recipes and the instance's own apart, the two making the whole", async () => {
    const before = await counts();
    expect(before.recipesBase + before.recipesOwn).toBe(before.recipes);
    const recipe = await t.prisma.recipe.findFirstOrThrow({
      where: { createdByUserId: null, retiredAt: null, origin: 'seed' },
    });
    // As a recipe the instance's curation shipped.
    await t.prisma.recipe.update({ where: { id: recipe.id }, data: { origin: 'curated' } });

    expect(await counts()).toMatchObject({
      recipes: before.recipes,
      recipesBase: before.recipesBase - 1,
      recipesOwn: before.recipesOwn + 1,
    });
  });
});
