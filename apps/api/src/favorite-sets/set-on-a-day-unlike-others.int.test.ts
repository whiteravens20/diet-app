// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ChangedPlan, FavoriteSet, MealPlan, PlannedMeal, Profile } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

const MONDAY = '2026-01-05';
const TUESDAY = '2026-01-06';

describe('a favourite set put on a day unlike the others', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;
  let set: FavoriteSet;
  let slots: { breakfast: string; dinner: string };

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
    const idOf = async (slug: string) =>
      (await t.prisma.recipe.findUniqueOrThrow({ where: { slug } })).id;
    slots = { breakfast: await idOf('tofu-scramble'), dinner: await idOf('chickpea-tomato-stew') };
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    user = await aUser(t);
    profile = await aProfile(t, user);
    set = (
      await t
        .http()
        .post('/api/favorite-sets')
        .set(as(user))
        .send({ profileId: profile.id, label: 'Weekday', slots })
        .expect(201)
    ).body as FavoriteSet;
  });

  const apply = async (planId: string, dayDates: string[]): Promise<ChangedPlan> =>
    (
      await t
        .http()
        .post(`/api/favorite-sets/${set.id}/apply`)
        .set(as(user))
        .send({ planId, dayDates })
        .expect(201)
    ).body as ChangedPlan;
  const read = async (planId: string): Promise<MealPlan> =>
    (await t.http().get(`/api/meal-plans/${planId}`).set(as(user)).expect(200)).body as MealPlan;
  const dayOf = (plan: Pick<MealPlan, 'days'>, date: string) =>
    plan.days.find((day) => day.date.slice(0, 10) === date)!;
  const at = (plan: Pick<MealPlan, 'days'>, date: string, mealType: string): PlannedMeal =>
    dayOf(plan, date).meals.find((meal) => meal.mealType === mealType)!;

  describe('that the plan skips', () => {
    const skipping = (settings: Record<string, unknown> = {}) =>
      aPlan(t, user, profile, {
        durationDays: 3,
        dayOverrides: [{ date: TUESDAY, skip: true, ...settings }],
      });

    it('makes it a day of the plan again, with the meals of the set alone, sized to its target', async () => {
      const plan = await skipping();
      expect(dayOf(plan, TUESDAY).meals).toEqual([]);

      await apply(plan.id, [TUESDAY]);

      const day = dayOf(await read(plan.id), TUESDAY);
      expect(day.overrides?.skip ?? false).toBe(false);
      expect(day.meals.map((meal) => [meal.mealType, meal.recipe!.id])).toEqual([
        ['breakfast', slots.breakfast],
        ['dinner', slots.dinner],
      ]);
      // Two meals hold no whole day of three; they are as near as a portion may grow.
      expect(day.dayNutrition.calories).toBeGreaterThan(day.calorieTarget * 0.6);
      expect(day.dayNutrition.calories).toBeLessThanOrEqual(day.calorieTarget * 1.05);
    });

    it('keeps the other settings of the day', async () => {
      const plan = await skipping({ calorieTarget: 1700 });

      await apply(plan.id, [TUESDAY]);

      const day = dayOf(await read(plan.id), TUESDAY);
      expect(day.overrides).toEqual({ calorieTarget: 1700 });
      expect(day.calorieTarget).toBe(1700);
    });

    it('has its food asked for by a shopping list from then on', async () => {
      const plan = await skipping();
      const chickpeas = async () => {
        const { body } = await t
          .http()
          .post('/api/shopping-lists/generate')
          .set(as(user))
          .send({ planId: plan.id, fromDate: TUESDAY, toDate: TUESDAY })
          .expect(201);
        return (body as { groups: { items: { name: string }[] }[] }).groups
          .flatMap((group) => group.items)
          .some((item) => item.name === 'Chickpeas');
      };
      expect(await chickpeas()).toBe(false);

      await apply(plan.id, [TUESDAY]);

      expect(await chickpeas()).toBe(true);
    });
  });

  it('gives a day without a meal at that time of day that meal, beside those it has', async () => {
    const plan = await aPlan(t, user, profile, { durationDays: 2 });
    const dinner = at(plan, MONDAY, 'dinner');
    await t.prisma.plannedMeal.delete({ where: { id: dinner.id } });

    await apply(plan.id, [MONDAY]);

    const now = await read(plan.id);
    expect(dayOf(now, MONDAY).meals.map((meal) => meal.mealType)).toEqual([
      'breakfast',
      'lunch',
      'dinner',
    ]);
    expect(at(now, MONDAY, 'dinner').recipe!.id).toBe(slots.dinner);
    expect(at(now, MONDAY, 'lunch').recipe!.id).toBe(at(plan, MONDAY, 'lunch').recipe!.id);
  });

  it('is refused where the set holds nothing', async () => {
    const plan = await aPlan(t, user, profile, { durationDays: 2 });
    // As one whose every recipe was taken out of it by hand would be stored.
    await t.prisma.favoriteSet.update({ where: { id: set.id }, data: { slots: {} } });

    const refused = await t
      .http()
      .post(`/api/favorite-sets/${set.id}/apply`)
      .set(as(user))
      .send({ planId: plan.id, dayDates: [MONDAY] });

    expect([refused.status, refused.body.error]).toEqual([400, 'EMPTY_SET']);
    expect((await read(plan.id)).revision).toBe(plan.revision);
  });

  it("is refused on another account's plan as if there were none", async () => {
    const stranger = await aUser(t);
    const theirs = await aPlan(t, stranger, await aProfile(t, stranger), { durationDays: 2 });

    const refused = await t
      .http()
      .post(`/api/favorite-sets/${set.id}/apply`)
      .set(as(user))
      .send({ planId: theirs.id, dayDates: [MONDAY] });

    expect([refused.status, refused.body.error]).toEqual([404, 'PLAN_NOT_FOUND']);
  });

  it('ends the sharing of the meals two people ate together on that day, and of no others', async () => {
    const ewa = await aProfile(t, user, {
      name: 'Ewa',
      sex: 'female',
      heightCm: 165,
      weightKg: 60,
    });
    const mine = await aPlan(t, user, profile, { durationDays: 2, withProfileId: ewa.id });
    expect(at(mine, MONDAY, 'dinner').shared).not.toBeNull();

    await apply(mine.id, [MONDAY]);

    const [now, hers] = [await read(mine.id), await read(mine.joint!.planId)];
    for (const mealType of ['breakfast', 'dinner']) {
      expect(at(now, MONDAY, mealType).shared).toBeNull();
      expect(at(hers, MONDAY, mealType).shared).toBeNull();
      // Her own dish stays hers.
      expect(at(hers, MONDAY, mealType).recipe!.id).toBe(at(mine, MONDAY, mealType).recipe!.id);
    }
    expect(at(now, MONDAY, 'lunch').shared).not.toBeNull();
    expect(at(now, TUESDAY, 'dinner').shared).not.toBeNull();
  });
});
