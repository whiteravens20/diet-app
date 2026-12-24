// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase } from '../testing/database.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { RecipeTraitsFill } from './recipe-traits-fill.js';

describe('the traits of recipes stored without them', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  const traits = async (slug: string) => {
    const { taste, form, starchBase } = await t.prisma.recipe.findUniqueOrThrow({
      where: { slug },
    });
    return { taste, form, starchBase };
  };

  it('leaves none of the catalogue without them', async () => {
    expect(await t.prisma.recipe.count()).toBeGreaterThan(0);
    expect(
      await t.prisma.recipe.count({
        where: { OR: [{ taste: null }, { form: null }, { starchBase: null }] },
      }),
    ).toBe(0);
  });

  it('gives each open one what the ingredients and titles suggest, once, and leaves what is set', async () => {
    await t.prisma.recipe.update({
      where: { slug: 'oat-porridge-with-banana' },
      data: { taste: null, form: null, starchBase: null },
    });
    // Its title says a sandwich; its owner called it a plate and left the rest open.
    await t.prisma.recipe.update({
      where: { slug: 'scrambled-eggs-on-toast' },
      data: { taste: null, form: 'plate', starchBase: null },
    });
    const untouched = await traits('chicken-rice-broccoli');
    const fill = t.app.get(RecipeTraitsFill);

    expect(await fill.fill()).toBe(2);

    expect(await traits('oat-porridge-with-banana')).toEqual({
      taste: 'sweet',
      form: 'porridge_dessert',
      starchBase: 'groats',
    });
    expect(await traits('scrambled-eggs-on-toast')).toEqual({
      taste: 'savoury',
      form: 'plate',
      starchBase: 'bread',
    });
    expect(await traits('chicken-rice-broccoli')).toEqual(untouched);
    expect(await fill.fill()).toBe(0);
  });

  it('gives them to every recipe, however few it reads at a time', async () => {
    const { count } = await t.prisma.recipe.updateMany({ data: { taste: null } });

    expect(await t.app.get(RecipeTraitsFill).fill(2)).toBe(count);

    expect(await t.prisma.recipe.count({ where: { taste: null } })).toBe(0);
  });
});
