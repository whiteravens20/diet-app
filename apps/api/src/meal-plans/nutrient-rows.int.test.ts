// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  ProfileInput,
  type DaySettings,
  type DiaryEntry,
  type MealPlan,
  type MealPlanDay,
  type Profile,
} from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { optimisePlan, type OptimizerInput } from '../engine/optimizer.js';
import { toCanonical } from '../engine/units.js';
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
  const NUTRIENTS = ['fiber', 'sugars', 'salt', 'saturatedFat'] as const;
  /** Of each figure, the share of a recipe's energy whose foods give none of it, from its lines. */
  const unknownShares = async (
    recipeId: string,
  ): Promise<Record<(typeof NUTRIENTS)[number], number>> => {
    const lines = await t.prisma.recipeIngredient.findMany({
      where: { recipeId },
      select: { quantity: true, unit: true, ingredient: true },
    });
    let energy = 0;
    const unknown = { fiber: 0, sugars: 0, salt: 0, saturatedFat: 0 };
    for (const line of lines) {
      const kcal =
        (line.ingredient.caloriesPer100 * toCanonical(line.quantity, line.unit, line.ingredient)) /
        100;
      energy += kcal;
      if (line.ingredient.fiberPer100 === null) unknown.fiber += kcal;
      if (line.ingredient.sugarsPer100 === null) unknown.sugars += kcal;
      if (line.ingredient.saltPer100 === null) unknown.salt += kcal;
      if (line.ingredient.saturatedFatPer100 === null) unknown.saturatedFat += kcal;
    }
    return {
      fiber: unknown.fiber / energy,
      sugars: unknown.sugars / energy,
      salt: unknown.salt / energy,
      saturatedFat: unknown.saturatedFat / energy,
    };
  };
  /** Gives the plan's day one meal more, and returns the plan as it was before and the meals the planner kept. */
  const oneMealMore = async (planId: string) => {
    const before = (await t.http().get(`/api/meal-plans/${planId}`).set(as(user)).expect(200))
      .body as MealPlan;
    const settings: DaySettings = {
      dayType: 'normal',
      skip: false,
      mealCount: dayOf(before).mealCount + 1,
      calorieTarget: null,
      cookTimeBudgetMinutes: null,
      useUpBy: false,
    };
    vi.mocked(optimisePlan).mockClear();
    await t
      .http()
      .put(`/api/meal-plans/${planId}/days/${dayOf(before).id}/settings`)
      .set(as(user))
      .set('X-Client-Date', day(0))
      .send({ ...settings, revision: before.revision })
      .expect(200);
    return { before, kept: handed().flatMap((input) => input.days.flatMap((d) => d.kept ?? [])) };
  };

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
    // The breakfast was eaten with 110 g of egg on it.
    await t.prisma.plannedMeal.update({
      where: { id: breakfast!.id },
      data: { toppingKey: 'egg', toppingAmount: 110 },
    });
    const milkPorridge = (
      await t.prisma.recipe.findFirstOrThrow({ where: { slug: 'milk-porridge' } })
    ).id;
    const porridge = (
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
        .expect(201)
    ).body as DiaryEntry;
    // And a meal out, of which only its energy is written.
    await t
      .http()
      .post('/api/diary/entries')
      .set(as(user))
      .set('X-Client-Date', DATE)
      .send({
        profileId: profile.id,
        date: DATE,
        mealType: 'snack',
        kind: 'meal',
        name: 'Out',
        nutrition: { calories: 400 },
      })
      .expect(201);

    const { kept } = await oneMealMore(plan.id);

    expect(kept.length).toBeGreaterThan(0);
    // The breakfast eaten and the dishes that stay at their times, each with its label.
    for (const meal of [breakfast!, ...dishes])
      expect(
        kept.find((one) => one.recipeId === meal.recipe!.id)?.label,
        meal.mealType,
      ).toBeDefined();
    // Its egg by itself, with what the egg holds.
    const topped = kept.find((one) => one.recipeId === breakfast!.recipe!.id && one.apart);
    expect(topped?.apart?.calories).toBeCloseTo(157.3);
    expect(topped?.apart?.grams.sugars).toBeCloseTo(0.44);
    expect(topped?.apart?.grams.salt).toBeCloseTo(0.396);
    expect(topped?.apart?.grams.saturatedFat).toBeCloseTo(3.41);
    expect(topped?.apart?.unknownKcal).toEqual({ fiber: 0, sugars: 0, salt: 0, saturatedFat: 0 });
    // The diary's two servings of porridge, whose oats and milk give all four, and the meal out, which gives none of
    // them: its energy counts as not known of each, never as holding none.
    const diary = kept.find((one) => one.recipeId === undefined);
    expect(diary?.label).toBeUndefined();
    expect(diary?.apart).toEqual({
      calories: porridge.nutrition.calories + 400,
      grams: { fiber: 12, sugars: 26.2, salt: 0.52, saturatedFat: 10.94 },
      unknownKcal: { fiber: 400, sugars: 400, salt: 400, saturatedFat: 400 },
    });
    expect(diary?.calories).toBe(porridge.nutrition.calories + 400);
  });

  it('is what the meals eaten that day from another plan hold, as the diary of the day', async () => {
    const older = await aPlan(t, user, profile, { startDate: day(-2) });
    const breakfast = dayOf(older).meals.find((meal) => meal.mealType === 'breakfast')!;
    await t
      .http()
      .patch(`/api/meal-plans/${older.id}/meals/${breakfast.id}/eaten`)
      .set(as(user))
      .set('X-Client-Date', DATE)
      .send({ eaten: true })
      .expect(200);
    const newer = await aPlan(t, user, profile, { startDate: day(-2) });

    const { before, kept } = await oneMealMore(newer.id);

    const [eaten] = dayOf(before).diary!.otherPlans;
    expect(eaten?.id).toBe(breakfast.id);
    const diary = kept.find((one) => one.recipeId === undefined);
    expect(diary?.label).toBeUndefined();
    expect(diary?.apart?.calories).toBe(eaten!.nutrition.calories);
    expect(diary?.calories).toBe(eaten!.nutrition.calories);
    // A figure its recipe knows whole has nothing not known, one it does not know at all the whole meal, and one it knows
    // in part the share of the meal's energy its foods give none of.
    const share = await unknownShares(breakfast.recipe!.id);
    for (const nutrient of NUTRIENTS) {
      const figure = eaten!.label[nutrient];
      expect(diary?.apart?.grams[nutrient], nutrient).toBeCloseTo(figure?.grams ?? 0);
      expect(diary?.apart?.unknownKcal[nutrient], nutrient).toBeCloseTo(
        share[nutrient] * eaten!.nutrition.calories,
        6,
      );
    }
  });

  it('counts of an entry whose recipe knows a figure only in part the energy its foods give none of as not known', async () => {
    const plan = await aPlan(t, user, profile, { startDate: day(-2) });
    // Its oats give all four figures, its oat drink and banana none of them.
    const porridge = await t.prisma.recipe.findFirstOrThrow({
      where: { slug: 'oat-porridge-with-banana' },
    });
    const written = (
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
          recipeId: porridge.id,
          servings: 2,
        })
        .expect(201)
    ).body as DiaryEntry;
    const entry = await t.prisma.diaryEntry.findUniqueOrThrow({ where: { id: written.id } });
    expect(entry.labelAtLeast.length).toBeGreaterThan(0);

    const { kept } = await oneMealMore(plan.id);

    const diary = kept.find((one) => one.recipeId === undefined);
    const share = await unknownShares(porridge.id);
    expect(diary?.apart?.calories).toBeCloseTo(entry.calories, 6);
    for (const nutrient of NUTRIENTS) {
      expect(share[nutrient], nutrient).toBeLessThan(1);
      expect(diary?.apart?.unknownKcal[nutrient], nutrient).toBeCloseTo(
        share[nutrient] * entry.calories,
        6,
      );
    }
    expect(NUTRIENTS.some((nutrient) => share[nutrient] > 0)).toBe(true);
  });

  it('counts the energy of a meal eaten from another plan whose topping gives no figure as not known, beside its recipe', async () => {
    const older = await aPlan(t, user, profile, { startDate: day(-2) });
    const breakfast = dayOf(older).meals.find((meal) => meal.mealType === 'breakfast')!;
    await t
      .http()
      .patch(`/api/meal-plans/${older.id}/meals/${breakfast.id}/eaten`)
      .set(as(user))
      .set('X-Client-Date', DATE)
      .send({ eaten: true })
      .expect(200);
    const porridge = await t.prisma.recipe.findFirstOrThrow({
      where: { slug: 'oat-porridge-with-banana' },
    });
    // Eaten with 150 g of Greek yogurt, a food that gives none of the four.
    await t.prisma.plannedMeal.update({
      where: { id: breakfast.id },
      data: {
        toppingKey: 'greek_yogurt',
        toppingAmount: 150,
        // A recipe that knows the four figures only in part: its oats give them, its oat drink and banana do not.
        recipeId: porridge.id,
      },
    });
    const yogurt = await t.prisma.ingredient.findFirstOrThrow({ where: { slug: 'greek-yogurt' } });
    expect(yogurt.saltPer100).toBeNull();
    const toppingKcal = Math.round(yogurt.caloriesPer100 * 1.5);
    const newer = await aPlan(t, user, profile, { startDate: day(-2) });

    const { before, kept } = await oneMealMore(newer.id);

    const [eaten] = dayOf(before).diary!.otherPlans;
    expect(eaten?.id).toBe(breakfast.id);
    const diary = kept.find((one) => one.recipeId === undefined);
    const share = await unknownShares(porridge.id);
    expect(NUTRIENTS.some((nutrient) => share[nutrient] > 0 && share[nutrient] < 1)).toBe(true);
    const dishKcal = eaten!.nutrition.calories - toppingKcal;
    for (const nutrient of NUTRIENTS)
      expect(diary?.apart?.unknownKcal[nutrient], nutrient).toBeCloseTo(
        Math.min(eaten!.nutrition.calories, toppingKcal + share[nutrient] * dishKcal),
        6,
      );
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
