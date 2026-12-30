// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { FavoriteSet, Profile } from '@diet-app/shared';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { catalogueDirectory, seedCatalogue } from '../../testing/catalogue.js';
import { resetDatabase } from '../../testing/database.js';
import { aPlan, aProfile, as, aUser, type TestUser } from '../../testing/factories.js';
import { createTestApp, type TestApp } from '../../testing/test-app.js';
import { updateDatabase } from './seeder.js';

const BREAKFAST = 'tofu-scramble';
const DINNER = 'chickpea-tomato-stew';

describe('an update of the catalogue and the recipes of favourite sets', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
    user = await aUser(t);
    profile = await aProfile(t, user);
  });

  const idOf = async (slug: string): Promise<string> =>
    (await t.prisma.recipe.findUniqueOrThrow({ where: { slug } })).id;
  const aSet = async (slots: Record<string, string>): Promise<FavoriteSet> =>
    (
      await t
        .http()
        .post('/api/favorite-sets')
        .set(as(user))
        .send({ profileId: profile.id, label: 'Weekday', slots })
        .expect(201)
    ).body as FavoriteSet;
  const sets = async (): Promise<FavoriteSet[]> =>
    (
      await t
        .http()
        .get('/api/favorite-sets')
        .query({ profileId: profile.id })
        .set(as(user))
        .expect(200)
    ).body as FavoriteSet[];
  /** The data of the catalogue without one recipe, loaded. */
  const updateWithout = async (slug: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'diet-app-without-'));
    try {
      cpSync(catalogueDirectory(), dir, { recursive: true });
      const file = join(dir, 'recipes.json');
      const recipes = JSON.parse(readFileSync(file, 'utf8')) as { slug: string }[];
      expect(recipes.some((recipe) => recipe.slug === slug)).toBe(true);
      writeFileSync(file, JSON.stringify(recipes.filter((recipe) => recipe.slug !== slug)));
      return await updateDatabase(t.prisma, dir, () => undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it('keeps a recipe the data dropped while a set holds it, retired, and the set as it was', async () => {
    const breakfast = await idOf(BREAKFAST);
    const set = await aSet({ breakfast, dinner: await idOf(DINNER) });

    const done = await updateWithout(BREAKFAST);

    expect(done).toMatchObject({ retiredRecipes: 1, deletedRecipes: 0 });
    expect(
      (await t.prisma.recipe.findUniqueOrThrow({ where: { id: breakfast } })).retiredAt,
    ).toBeInstanceOf(Date);
    expect(await sets()).toMatchObject([{ id: set.id, slots: set.slots, titles: set.titles }]);
  });

  it('deletes one no set holds, and leaves the sets alone', async () => {
    const breakfast = await idOf(BREAKFAST);
    const set = await aSet({ dinner: await idOf(DINNER) });

    const done = await updateWithout(BREAKFAST);

    expect(done).toMatchObject({ retiredRecipes: 0, deletedRecipes: 1 });
    expect(await t.prisma.recipe.findUnique({ where: { id: breakfast } })).toBeNull();
    expect(await sets()).toMatchObject([{ slots: set.slots }]);
  });

  it('takes out of a set a recipe that is gone, keeps the rest of it, and tells the profile', async () => {
    const dinner = await idOf(DINNER);
    const set = await aSet({ breakfast: await idOf(BREAKFAST), dinner });
    // As one left behind by a version that deleted recipes whatever held them.
    await t.prisma.favoriteSet.update({
      where: { id: set.id },
      data: { slots: { breakfast: '00000000-0000-4000-8000-000000000000', dinner } },
    });

    const done = await updateDatabase(t.prisma, catalogueDirectory(), () => undefined);

    expect(done.repairedProfiles).toBe(1);
    expect(await sets()).toMatchObject([{ slots: { dinner } }]);
    expect(
      await t.prisma.notification.findMany({
        where: { profileId: profile.id },
        select: { type: true, payload: true },
      }),
    ).toEqual([{ type: 'preferences_review', payload: { ingredients: 0, recipes: 1 } }]);
  });

  it('lets a set be put on a day only while each of its recipes is in the catalogue, and then writes nothing', async () => {
    const plan = await aPlan(t, user, profile, { durationDays: 1 });
    const set = await aSet({ breakfast: await idOf(BREAKFAST), dinner: await idOf(DINNER) });
    await updateWithout(BREAKFAST);

    const refused = await t
      .http()
      .post(`/api/favorite-sets/${set.id}/apply`)
      .set(as(user))
      .send({ planId: plan.id, dayDates: [plan.days[0]!.date] });

    expect([refused.status, refused.body.error]).toEqual([404, 'RECIPE_NOT_FOUND']);
    expect((await t.prisma.mealPlan.findUniqueOrThrow({ where: { id: plan.id } })).revision).toBe(
      plan.revision,
    );
  });
});
