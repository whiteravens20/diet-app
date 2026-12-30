// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { MealPlan, PlannedMeal, Profile } from '@diet-app/shared';
import { MAX_QUANTITY } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { plansTodayIs } from '../testing/plans-today.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

/** 200 g of Greek yogurt a serving, from a pack of 400 g that keeps a week once opened. */
const YOGURT = 'yogurt-with-banana';
/** Takes from no pack that does not keep. */
const STEW = 'chickpea-tomato-stew';
const DAY = '2026-02-02';

describe('a change of a plan asked for again, or beside what is there', () => {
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
    plansTodayIs(DAY);
  });

  const read = async (planId: string): Promise<MealPlan> =>
    (await t.http().get(`/api/meal-plans/${planId}`).set(as(user)).expect(200)).body as MealPlan;
  const at = (plan: MealPlan, mealType: string): PlannedMeal =>
    plan.days[0]!.meals.find((meal) => meal.mealType === mealType)!;

  describe('what is left of a pack, put into a pantry that has some of the food', () => {
    let plan: MealPlan;
    let yogurtId: string;

    beforeEach(async () => {
      const [stew, yogurt] = await Promise.all(
        [STEW, YOGURT].map((slug) => t.prisma.recipe.findUniqueOrThrow({ where: { slug } })),
      );
      yogurtId = (await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'greek-yogurt' } }))
        .id;
      plan = await aPlan(t, user, profile, { startDate: DAY, durationDays: 1 });
      // A serving and a half take 300 g of a pack of 400 g: 100 g are left, until the 8th.
      for (const [index, meal] of plan.days[0]!.meals.entries())
        await t.prisma.plannedMeal.update({
          where: { id: meal.id },
          data: {
            recipeId: index === 1 ? yogurt!.id : stew!.id,
            servings: index === 1 ? 1.5 : 1,
            quantityScale: 1,
            rests: [],
          },
        });
    });

    const fresh = (quantity: number, bestBefore: string | null) =>
      t.prisma.inventoryItem.create({
        data: {
          profileId: profile.id,
          ingredientId: yogurtId,
          quantity,
          unit: 'g',
          bestBefore: bestBefore ? new Date(bestBefore) : null,
        },
      });
    const give = () =>
      t
        .http()
        .post(`/api/meal-plans/${plan.id}/left`)
        .set(as(user))
        .send({ ingredientId: yogurtId, date: DAY });
    const pantry = async () =>
      (
        await t.prisma.inventoryItem.findMany({
          where: { profileId: profile.id, ingredientId: yogurtId },
        })
      ).map((row) => [row.quantity, row.bestBefore?.toISOString().slice(0, 10) ?? null]);

    it.each([
      ['keeps the day of what goes off sooner', '2026-02-05', '2026-02-05'],
      ['takes the last day of the pack where that is sooner', '2026-02-20', '2026-02-08'],
      ['takes the last day of the pack where the food there has none', null, '2026-02-08'],
    ])('is added to it, and %s', async (_what, there, then) => {
      await fresh(200, there);

      await give().expect(200);

      expect(await pantry()).toEqual([[300, then]]);
    });

    it('is added once when it is given twice at the same moment', async () => {
      await fresh(200, null);

      const answers = await Promise.all([give(), give()]);

      expect(answers.map(({ status }) => status)).toEqual([200, 200]);
      expect(await pantry()).toEqual([[300, '2026-02-08']]);
    });

    it('is refused where the pantry would hold more of it than a pantry can, and can be given later', async () => {
      const row = await fresh(MAX_QUANTITY.g - 50, null);

      const refused = await give();

      expect([refused.status, refused.body.error]).toEqual([400, 'QUANTITY_TOO_LARGE']);
      expect((await pantry())[0]![0]).toBe(MAX_QUANTITY.g - 50);
      await t.prisma.inventoryItem.delete({ where: { id: row.id } });
      await give().expect(200);
      expect(await pantry()).toEqual([[100, '2026-02-08']]);
    });
  });

  describe('a portion held', () => {
    const hold = (planId: string, mealId: string, held: boolean) =>
      t.http().patch(`/api/meal-plans/${planId}/meals/${mealId}/hold`).set(as(user)).send({ held });

    it('is held once: asked again, nothing of the plan is written', async () => {
      const plan = await aPlan(t, user, profile, { startDate: DAY, durationDays: 1 });
      const lunch = at(plan, 'lunch');
      await hold(plan.id, lunch.id, true).expect(200);
      const { revision } = await read(plan.id);

      await hold(plan.id, lunch.id, true).expect(200);

      const now = await read(plan.id);
      expect(now.revision).toBe(revision);
      expect(at(now, 'lunch').portionHeld).toBe(true);
    });
  });

  describe('a meal two people share', () => {
    it('marked eaten by one and then for both is eaten once by each, at the time each said so', async () => {
      const ewa = await aProfile(t, user, {
        name: 'Ewa',
        sex: 'female',
        heightCm: 165,
        weightKg: 60,
      });
      const mine = await aPlan(t, user, profile, {
        startDate: DAY,
        durationDays: 1,
        withProfileId: ewa.id,
      });
      const lunch = at(mine, 'lunch');
      const eat = (forAll: boolean) =>
        t
          .http()
          .patch(`/api/meal-plans/${mine.id}/meals/${lunch.id}/eaten`)
          .set(as(user))
          .send({ eaten: true, forAll })
          .expect(200);

      await eat(false);
      const first = at(await read(mine.id), 'lunch').eatenAt;
      expect(first).not.toBeNull();
      expect(at(await read(mine.joint!.planId), 'lunch').eatenAt).toBeNull();
      await eat(true);

      expect(at(await read(mine.id), 'lunch').eatenAt).toBe(first);
      expect(at(await read(mine.joint!.planId), 'lunch').eatenAt).not.toBeNull();
    });
  });
});
