// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { MealPlan, Profile } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

/** 140 g of protein, 80 g of fat and 200 g of carbohydrate: 560 + 720 + 800 = 2080 kcal. */
const GRAMS = { protein: 140, fat: 80, carbs: 200 };

describe('a plan of a profile with grams that stand', () => {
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
    profile = await aProfile(t, user, { macroGrams: GRAMS, weeklyLossTarget: '1.0' });
  });

  const read = async (plan: MealPlan): Promise<MealPlan> =>
    (await t.http().get(`/api/meal-plans/${plan.id}`).set(as(user)).expect(200)).body;

  it('keeps the grams it was made for, and each usual day aims at them, whatever pace is left', async () => {
    const plan = await aPlan(t, user, profile);

    const row = await t.prisma.mealPlan.findUniqueOrThrow({ where: { id: plan.id } });
    expect(row.macroSplit).toEqual({ grams: GRAMS });
    expect(row.calorieTarget).toBe(2080);
    for (const day of plan.days) {
      expect(day.calorieTarget).toBe(2080);
      expect(day.targetMacros).toEqual({ ...GRAMS, carbsFloor: null });
    }
  });

  it("aims at them on keto too, with no least of the diet's band", async () => {
    const plan = await aPlan(t, user, profile);
    // The test's catalogue holds no keto breakfast: the plan is made and then set on keto, as it reads the band.
    await t.prisma.mealPlan.update({ where: { id: plan.id }, data: { dietType: 'keto' } });

    expect((await read(plan)).days[0]!.targetMacros).toEqual({ ...GRAMS, carbsFloor: null });
  });

  it("is the diary's aim for a day no plan holds, on keto too, with no band, and so it is written down", async () => {
    await t
      .http()
      .patch(`/api/profiles/${profile.id}`)
      .set(as(user))
      .send({ dietType: 'keto' })
      .expect(200);
    const today = new Date().toISOString().slice(0, 10);

    const day = (
      await t
        .http()
        .get(`/api/diary/day?profileId=${profile.id}&date=${today}`)
        .set(as(user))
        .expect(200)
    ).body;

    expect(day.target).toMatchObject({
      ...GRAMS,
      calories: 2080,
      carbsFloor: null,
      from: 'profile',
    });
    expect(day.target).not.toHaveProperty('standing');
    const written = await t.prisma.profileTarget.findFirstOrThrow({
      where: { profileId: profile.id },
      orderBy: { from: 'desc' },
    });
    expect(written.target).toMatchObject({ ...GRAMS, carbsFloor: null, standing: true });
  });

  it("says its split moved once the profile's grams are that many grams from its own, and not before", async () => {
    // A plan with days to come: the note is about the days the plan still has.
    const plan = await aPlan(t, user, profile, { startDate: '2099-01-05' });
    const regrams = (grams: typeof GRAMS) =>
      t
        .http()
        .patch(`/api/profiles/${profile.id}`)
        .set(as(user))
        .send({ macroGrams: grams })
        .expect(200);
    expect((await read(plan)).splitMoved).toBe(false);

    await regrams({ ...GRAMS, protein: 143 });
    expect((await read(plan)).splitMoved).toBe(false);

    await regrams({ ...GRAMS, carbs: 210 });
    expect((await read(plan)).splitMoved).toBe(true);
  });
});
