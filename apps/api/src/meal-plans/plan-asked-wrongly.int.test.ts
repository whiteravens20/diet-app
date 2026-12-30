// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { randomUUID } from 'node:crypto';
import type { MealPlan, Profile } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

const MONDAY = '2026-01-05';

describe('a plan asked for in a way that cannot be', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;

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
    user = await aUser(t);
    profile = await aProfile(t, user);
  });

  const post = (path: string, body: Record<string, unknown> = {}) =>
    t.http().post(`/api/meal-plans/${path}`).set(as(user)).send(body);
  const recipe = async (slug: string): Promise<string> =>
    (await t.prisma.recipe.findUniqueOrThrow({ where: { slug } })).id;

  it.each<[string, string, () => Promise<Record<string, unknown>>]>([
    [
      'settings for a day it does not have',
      'VALIDATION_FAILED',
      async () => ({ date: '2026-01-07', mealCount: 4 }),
    ],
    [
      'a dish for a time of day the day does not have',
      'INVALID_LOCKED_SLOT',
      async () => ({
        date: MONDAY,
        mealCount: 3,
        lockedSlots: [{ mealType: 'snack', recipeId: await recipe('yogurt-with-banana') }],
      }),
    ],
    [
      'a dish the profile may not have',
      'LOCKED_RECIPE_INELIGIBLE',
      async () => ({
        date: MONDAY,
        lockedSlots: [{ mealType: 'breakfast', recipeId: await recipe('chickpea-tomato-stew') }],
      }),
    ],
  ])('is refused for %s, says why, and is not made', async (_what, error, day) => {
    const refused = await post('generate', {
      profileId: profile.id,
      startDate: MONDAY,
      durationDays: 2,
      dayOverrides: [await day()],
    });

    expect([refused.status, refused.body.error]).toEqual([400, error]);
    expect(await t.prisma.mealPlan.count()).toBe(0);
  });

  it('is not made again for a day that is not one of its own', async () => {
    const plan = await aPlan(t, user, profile, { durationDays: 1 });
    const other = await aPlan(t, user, profile, { startDate: '2026-02-02', durationDays: 1 });

    for (const dayId of [other.days[0]!.id, randomUUID()]) {
      const refused = await post(`${plan.id}/days/${dayId}/regenerate`);
      expect([refused.status, refused.body.error]).toEqual([404, 'DAY_NOT_FOUND']);
    }
  });

  it('takes the number of meals of its profile only as the reader saw it, and says that it changed', async () => {
    const plan = await aPlan(t, user, profile, { durationDays: 1 });

    const refused = await post(`${plan.id}/meal-count`, { revision: plan.revision + 1 });

    expect([refused.status, refused.body.error]).toEqual([409, 'PLAN_CHANGED']);
    const now = (await t.http().get(`/api/meal-plans/${plan.id}`).set(as(user)).expect(200))
      .body as MealPlan;
    expect(now.revision).toBe(plan.revision);
  });
});

describe('the round a plan leaves the pantry out', () => {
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
    user = await aUser(t);
  });

  /** What each of four plans in a row had to do with the pantry, for a profile that leaves it out every so often. */
  const rounds = async (inventoryBiasResetEvery: number) => {
    const profile = await aProfile(t, user, { preferences: { inventoryBiasResetEvery } });
    const rice = await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'white-rice' } });
    await t.prisma.inventoryItem.create({
      data: { profileId: profile.id, ingredientId: rice.id, quantity: 4000, unit: 'g' },
    });
    const said: (string | undefined)[] = [];
    for (let n = 0; n < 4; n += 1) {
      said.push((await aPlan(t, user, profile, { durationDays: 1 })).report?.pantry);
      await t.prisma.mealPlan.deleteMany();
    }
    return said;
  };

  it('comes after as many plans as the profile says', async () => {
    expect(await rounds(2)).toEqual(['counted', 'counted', 'left_out', 'counted']);
  });

  it('never comes where the profile wants none', async () => {
    expect(await rounds(0)).toEqual(['counted', 'counted', 'counted', 'counted']);
  });
});
