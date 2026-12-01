// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { DiaryEntry, MealPlan, Profile } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { rankForDay } from '../engine/swap-rank.js';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, as, aUser, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

// The order as it is, with what it is handed kept for the test to read.
vi.mock('../engine/swap-rank.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../engine/swap-rank.js')>();
  return { ...real, rankForDay: vi.fn(real.rankForDay) };
});

const DAY_MS = 86_400_000;
const day = (offset: number): string =>
  new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);

describe('what the order of a swap is handed of the day', () => {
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
  });

  afterAll(async () => {
    await t.close();
  });

  const write = (entry: Record<string, unknown>) =>
    t
      .http()
      .post('/api/diary/entries')
      .set(as(user))
      .set('X-Client-Date', day(0))
      .send({ profileId: profile.id, date: day(0), mealType: 'snack', ...entry })
      .expect(201);

  it("is the profile's limits, and what the rest of the day holds of the label, the diary's entries each by itself", async () => {
    await t
      .http()
      .patch(`/api/profiles/${profile.id}/preferences`)
      .set(as(user))
      .send({ labelLimits: { saltAtMost: 2 } })
      .expect(200);
    const plan = await aPlan(t, user, profile, { startDate: day(0), durationDays: 2 });
    const milkPorridge = await t.prisma.recipe.findFirstOrThrow({
      where: { slug: 'milk-porridge' },
    });
    const porridge = (await write({ kind: 'recipe', recipeId: milkPorridge.id, servings: 2 }))
      .body as DiaryEntry;
    await write({ kind: 'meal', name: 'Out', nutrition: { calories: 400 } });
    const shown = (await t.http().get(`/api/meal-plans/${plan.id}`).set(as(user)).expect(200))
      .body as MealPlan;
    const today = shown.days.find((d) => d.date.slice(0, 10) === day(0))!;
    const lunch = today.meals.find((meal) => meal.mealType === 'lunch')!;
    vi.mocked(rankForDay).mockClear();

    await t
      .http()
      .post('/api/meal-plans/swap-meal/preview')
      .set(as(user))
      .set('X-Client-Date', day(0))
      .send({ planId: plan.id, plannedMealId: lunch.id, strategy: 'random' })
      .expect(201);

    const [handed] = vi.mocked(rankForDay).mock.calls[0]!;
    expect(handed.limits?.saltAtMost).toBe(2);
    // The day's other meals by their labels, the porridge's known salt, and the meal out's energy as not known.
    const others = today.meals
      .filter((meal) => meal.id !== lunch.id)
      .reduce((sum, meal) => sum + (meal.label.salt?.grams ?? 0), 0);
    // An entry keeps its label as the grams of each figure (`DiaryEntry.label`).
    expect(handed.nutrients.salt.grams).toBeCloseTo(others + porridge.label!.salt!, 0);
    // Not known: the meal out's 400 kcal, and the energy of any other meal of the day whose salt is not known.
    const unknown = today.meals
      .filter((meal) => meal.id !== lunch.id && meal.label.salt === null)
      .reduce((sum, meal) => sum + meal.nutrition.calories, 0);
    expect(handed.nutrients.salt.unknownKcal).toBeCloseTo(400 + unknown, 0);
  });
});
