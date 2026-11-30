// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  ProfileInput,
  type DaySettings,
  type MealPlan,
  type MealPlanDay,
  type Profile,
} from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { optimisePlan, type OptimizerInput } from '../engine/optimizer.js';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, as, aUser, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

// The planner as it is, with what it is handed kept for the test to read.
vi.mock('../engine/optimizer.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../engine/optimizer.js')>();
  return { ...real, optimisePlan: vi.fn(real.optimisePlan) };
});

const DAY_MS = 86_400_000;
const day = (offset: number): string =>
  new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);
/** The day whose meals are drawn again: tomorrow, in a plan that began the day before yesterday. */
const DATE = day(1);

describe('what the planner is handed of fibre, sugars, salt and saturated fat', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    user = await aUser(t);
    profile = await aProfile(t, user);
    vi.mocked(optimisePlan).mockClear();
  });

  afterAll(async () => {
    await t.close();
  });

  const handed = (): OptimizerInput[] => vi.mocked(optimisePlan).mock.calls.map((call) => call[0]);
  const dayOf = (of: MealPlan): MealPlanDay => of.days.find((d) => d.date === DATE)!;

  it("is the profile's own limits, where it sets them", async () => {
    await t
      .http()
      .patch(`/api/profiles/${profile.id}/preferences`)
      .set(as(user))
      .send({ labelLimits: { saltAtMost: 1, fiberAtLeast: 30 } })
      .expect(200);

    await aPlan(t, user, profile);

    expect(handed().length).toBeGreaterThan(0);
    for (const input of handed())
      expect(input.labelLimits).toEqual({
        saltAtMost: 1,
        fiberAtLeast: 30,
        saturatedFatAtMost: null,
        sugarsAtMost: null,
      });
  });

  it('is what the meals that stay on a day hold, when the day gets another meal: one eaten, the dishes, the diary', async () => {
    const plan = await aPlan(t, user, profile, { startDate: day(-2) });
    const [breakfast, ...dishes] = dayOf(plan).meals;
    await t
      .http()
      .patch(`/api/meal-plans/${plan.id}/meals/${breakfast!.id}/eaten`)
      .set(as(user))
      .set('X-Client-Date', DATE)
      .send({ eaten: true })
      .expect(200);
    const milkPorridge = (
      await t.prisma.recipe.findFirstOrThrow({ where: { slug: 'milk-porridge' } })
    ).id;
    await t
      .http()
      .post('/api/diary/entries')
      .set(as(user))
      .set('X-Client-Date', DATE)
      .send({
        profileId: profile.id,
        date: DATE,
        mealType: 'snack',
        kind: 'recipe',
        recipeId: milkPorridge,
        servings: 2,
      })
      .expect(201);
    const eaten = (await t.http().get(`/api/meal-plans/${plan.id}`).set(as(user)).expect(200))
      .body as MealPlan;
    const settings: DaySettings = {
      dayType: 'normal',
      skip: false,
      mealCount: dayOf(eaten).mealCount + 1,
      calorieTarget: null,
      cookTimeBudgetMinutes: null,
      useUpBy: false,
    };
    vi.mocked(optimisePlan).mockClear();

    await t
      .http()
      .put(`/api/meal-plans/${plan.id}/days/${dayOf(eaten).id}/settings`)
      .set(as(user))
      .set('X-Client-Date', day(0))
      .send({ ...settings, revision: eaten.revision })
      .expect(200);

    const kept = handed().flatMap((input) => input.days.flatMap((d) => d.kept ?? []));
    expect(kept.length).toBeGreaterThan(0);
    // The breakfast eaten and the dishes that stay at their times, each with its label.
    for (const meal of [breakfast!, ...dishes])
      expect(
        kept.find((one) => one.recipeId === meal.recipe!.id)?.label,
        meal.mealType,
      ).toBeDefined();
    // The diary's two servings of porridge, whose oats and milk give all four.
    expect(kept.find((one) => one.recipeId === undefined)?.label).toEqual({
      fiber: { grams: 12, atLeast: false },
      sugars: { grams: 26.2, atLeast: false },
      salt: { grams: 0.5, atLeast: false },
      saturatedFat: { grams: 10.9, atLeast: false },
    });
  });

  it("is what the dishes that stay hold, when the days from today take the profile's new number of meals", async () => {
    const plan = await aPlan(t, user, profile, { startDate: day(0) });
    await t
      .http()
      .put(`/api/profiles/${profile.id}`)
      .set(as(user))
      .send({ ...ProfileInput.parse(profile), mealCount: profile.mealCount + 1 })
      .expect(200);
    const told = (await t.http().get(`/api/meal-plans/${plan.id}`).set(as(user)).expect(200))
      .body as MealPlan;
    vi.mocked(optimisePlan).mockClear();

    await t
      .http()
      .post(`/api/meal-plans/${plan.id}/meal-count`)
      .set(as(user))
      .set('X-Client-Date', day(0))
      .send({ revision: told.revision })
      .expect(200);

    const dishes = handed().flatMap((input) =>
      input.days.flatMap((d) => (d.kept ?? []).filter((one) => one.recipeId !== undefined)),
    );
    expect(dishes.length).toBeGreaterThan(0);
    for (const dish of dishes) expect(dish.label, dish.recipeId).toBeDefined();
  });
});
