// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  GeneratePlanRequest,
  ProfileInput,
  type MealPlan,
  type PlannedMeal,
  type Profile,
} from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ProfilesService } from '../profiles/profiles.service.js';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { MealPlansService } from './meal-plans.service.js';
import { PlanGenerationService } from './plan-generation.service.js';

/** The plan says below its days which times of day are planned apart "as no dish suits both" (`GenerationReport.apart`). */
describe('what two plans made again together say of the meals planned apart', () => {
  let t: TestApp;
  let user: TestUser;
  let adam: Profile;
  let ewa: Profile;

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
    adam = await aProfile(t, user, { name: 'Adam' });
    ewa = await aProfile(t, user, { name: 'Ewa', sex: 'female', heightCm: 165, weightKg: 60 });
  });

  const prefer = async (profile: Profile, change: Partial<Profile['preferences']>) =>
    t.app.get(ProfilesService).update(
      user.id,
      profile.id,
      ProfileInput.parse({
        ...ProfileInput.parse(profile),
        preferences: { ...profile.preferences, ...change },
      }),
    );
  /** He has no oats and no soy, she no eggs and no peanuts: no breakfast of the catalogue suits both. */
  const noBreakfastForBoth = async () => {
    const oats = await t.prisma.ingredient.findFirstOrThrow({ where: { slug: 'rolled-oats' } });
    adam = await prefer(adam, { allergens: ['soy'], excludedIngredientIds: [oats.id] });
    ewa = await prefer(ewa, { allergens: ['eggs', 'peanuts'] });
  };
  const everythingForBoth = async () => {
    adam = await prefer(adam, { allergens: [], excludedIngredientIds: [] });
    ewa = await prefer(ewa, { allergens: [] });
  };
  const together = (): Promise<MealPlan> =>
    t.app.get(PlanGenerationService).generate(
      user.id,
      'en',
      GeneratePlanRequest.parse({
        profileId: adam.id,
        withProfileId: ewa.id,
        startDate: '2026-01-05',
        durationDays: 2,
      }),
    );
  /** Both plans, the whole of each, made again together. */
  const madeAgain = async (plan: MealPlan): Promise<MealPlan[]> => {
    await t
      .http()
      .post(`/api/meal-plans/${plan.id}/regenerate`)
      .set(as(user))
      .send({ forAll: true })
      .expect(201);
    const read = (planId: string) => t.app.get(MealPlansService).get(user.id, 'en', planId);
    return Promise.all([read(plan.id), read(plan.joint!.planId)]);
  };
  const breakfastsShared = (plan: MealPlan): boolean[] =>
    plan.days.map(
      (day) =>
        day.meals.find((meal: PlannedMeal) => meal.mealType === 'breakfast')!.shared !== null,
    );

  it('names no meal both now eat together', async () => {
    await noBreakfastForBoth();
    const plan = await together();
    expect(plan.report!.apart).toEqual(['breakfast']);
    await everythingForBoth();

    for (const again of await madeAgain(plan)) {
      expect(breakfastsShared(again)).toEqual([true, true]);
      expect(again.report!.apart).toEqual([]);
    }
  });

  it('names the meal no dish suits both at any more', async () => {
    const plan = await together();
    expect(plan.report!.apart).toEqual([]);
    await noBreakfastForBoth();

    for (const again of await madeAgain(plan)) {
      expect(breakfastsShared(again)).toEqual([false, false]);
      expect(again.report!.apart).toEqual(['breakfast']);
    }
  });
});
