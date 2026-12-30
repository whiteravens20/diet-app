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

const MONDAY = '2026-01-05';
const TUESDAY = '2026-01-06';

/**
 * Two people of one kitchen who may both be given one breakfast alone, the scrambled tofu, each with two more of their
 * own: he skips oats, she has no eggs and no peanuts. Each wants another breakfast every day.
 */
describe('a plan for two whose shared dish would come more often than either allows', () => {
  let t: TestApp;
  let user: TestUser;
  let adam: Profile;
  let ewa: Profile;
  let oats: string;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
    oats = (await t.prisma.ingredient.findFirstOrThrow({ where: { slug: 'rolled-oats' } })).id;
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
  /** One breakfast suits both, and neither takes a dish twice in the week. */
  const oneBreakfastForBoth = async () => {
    const once = { maxConsecutiveDaysSameMeal: 1, maxTimesPerWeekSameMeal: 1 };
    adam = await prefer(adam, { ...once, excludedIngredientIds: [oats] });
    ewa = await prefer(ewa, { ...once, allergens: ['eggs', 'peanuts'] });
  };
  const together = (overrides: Partial<GeneratePlanRequest> = {}): Promise<MealPlan> =>
    t.app.get(PlanGenerationService).generate(
      user.id,
      'en',
      GeneratePlanRequest.parse({
        profileId: adam.id,
        withProfileId: ewa.id,
        startDate: MONDAY,
        durationDays: 2,
        ...overrides,
      }),
    );
  const read = (planId: string): Promise<MealPlan> =>
    t.app.get(MealPlansService).get(user.id, 'en', planId);
  const at = (plan: MealPlan, mealType: string): PlannedMeal[] =>
    plan.days.map((day) => day.meals.find((meal) => meal.mealType === mealType)!);
  const shared = (meals: PlannedMeal[]) => meals.map((meal) => meal.shared !== null);
  const dishes = (meals: PlannedMeal[]) => meals.map((meal) => meal.recipe!.id);

  /** Breakfasts of each their own, inside the limits of each, and everything else eaten together. */
  const expectBreakfastsApart = (adams: MealPlan, ewas: MealPlan) => {
    for (const plan of [adams, ewas]) {
      expect(shared(at(plan, 'breakfast'))).toEqual([false, false]);
      expect(new Set(dishes(at(plan, 'breakfast'))).size).toBe(2);
    }
    for (const mealType of ['lunch', 'dinner']) {
      expect(shared(at(adams, mealType))).toEqual([true, true]);
      expect(dishes(at(ewas, mealType))).toEqual(dishes(at(adams, mealType)));
    }
    const all = [...adams.days, ...ewas.days].flatMap((day) => day.meals);
    expect(all.every((meal) => meal.restrictionConflicts.length === 0)).toBe(true);
  };

  it('has each their own dish at that time of day, and one dish at the others', async () => {
    await oneBreakfastForBoth();

    const adams = await together();
    const ewas = await read(adams.joint!.planId);

    expectBreakfastsApart(adams, ewas);
    expect(adams.report!.apart).toEqual(['breakfast']);
    expect(ewas.report!.apart).toEqual(['breakfast']);
  });

  it('has one dish at every time of day for a single day, which the breakfast both may be given fills', async () => {
    await oneBreakfastForBoth();

    const adams = await together({ durationDays: 1 });

    expect(adams.report!.apart).toEqual([]);
    expect(shared(at(adams, 'breakfast'))).toEqual([true]);
  });

  it('has it so when its days are made again after the two began to want different things', async () => {
    const adams = await together();
    expect(shared(at(adams, 'breakfast'))).toEqual([true, true]);
    await oneBreakfastForBoth();

    await t
      .http()
      .post(`/api/meal-plans/${adams.id}/regenerate`)
      .set(as(user))
      .send({ from: MONDAY, to: TUESDAY, includePast: true, forAll: true })
      .expect(201);

    expectBreakfastsApart(await read(adams.id), await read(adams.joint!.planId));
  });

  it('is refused when one of the two cannot be fed at that time of day even alone, and leaves no half of itself', async () => {
    // No breakfast of the catalogue is without gluten.
    adam = await prefer(adam, { allergens: ['gluten'] });

    const refused = await t
      .http()
      .post('/api/meal-plans/generate')
      .set(as(user))
      .send({ profileId: adam.id, withProfileId: ewa.id, startDate: MONDAY, durationDays: 2 });

    expect([refused.status, refused.body.error]).toEqual([400, 'NO_ELIGIBLE_RECIPE']);
    expect(refused.body.details).toMatchObject({ slot: 'breakfast', dietType: 'balanced' });
    expect(await t.prisma.mealPlan.count()).toBe(0);
    expect(await t.prisma.jointPlan.count()).toBe(0);
  });
});
