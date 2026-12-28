// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { randomUUID } from 'node:crypto';
import { DayHistory, type MealPlan } from '@diet-app/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PersonalRecipesService } from '../recipes/personal-recipes.service.js';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import {
  aPlan,
  aPrivateRecipe,
  aProfile,
  aSwap,
  as,
  aUser,
  type TestUser,
} from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { MealPlansService } from './meal-plans.service.js';

/** The plan's first day, which is today for whoever asks. */
const TODAY = '2026-01-05';

describe('a change of a day taken back whole', () => {
  let t: TestApp;
  let plans: MealPlansService;
  let serverToday: () => string;
  let user: TestUser;
  let plan: MealPlan;

  beforeAll(async () => {
    t = await createTestApp();
    plans = t.app.get(MealPlansService);
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    serverToday = plans.today;
    plans.today = () => TODAY;
    user = await aUser(t);
    plan = await aPlan(t, user, await aProfile(t, user, { mealCount: 4 }), { startDate: TODAY });
  });

  afterEach(() => {
    plans.today = serverToday;
  });

  afterAll(async () => {
    await t.close();
  });

  const day = (index: number) => plan.days[index]!;
  const meal = (index: number, type: string) =>
    day(index).meals.find((one) => one.mealType === type)!;
  const history = async (index = 0): Promise<DayHistory> =>
    DayHistory.parse(
      (
        await t
          .http()
          .get(`/api/meal-plans/${plan.id}/days/${day(index).id}/history`)
          .set(as(user))
          .expect(200)
      ).body,
    );
  const undo = (eventId: string, index = 0) =>
    t
      .http()
      .post(`/api/meal-plans/${plan.id}/days/${day(index).id}/undo`)
      .set(as(user))
      .send({ eventId });
  /** The rows of the plan's meals and days, but for what a change and its undo write of their own. */
  const rows = async () => ({
    meals: (
      await t.prisma.plannedMeal.findMany({
        where: { day: { planId: plan.id } },
        orderBy: { id: 'asc' },
      })
    ).map((row) =>
      Object.fromEntries(Object.entries(row).filter(([column]) => column !== 'lastRebalanceAt')),
    ),
    days: await t.prisma.mealPlanDay.findMany({
      where: { planId: plan.id },
      orderBy: { id: 'asc' },
    }),
  });
  const removeSnack = (index = 0) =>
    plans.removeMeal(user.id, 'en', plan.id, meal(index, 'snack').id, TODAY);

  it('puts a meal taken off back under its own id, and the portions the removal moved, as the day was', async () => {
    // Off its target, so that the removal sizes the other meals.
    await t.prisma.plannedMeal.update({
      where: { id: meal(0, 'breakfast').id },
      data: { quantityScale: 1.3 },
    });
    const before = await rows();
    await removeSnack();
    const offered = (await history()).undo;
    expect(offered).toMatchObject({ kind: 'change', alsoDays: [] });

    await undo(offered!.eventId).expect(200);

    expect(await rows()).toEqual(before);
    const after = await history();
    expect(after.events[0]).toMatchObject({ cause: 'change-undo', own: true });
    expect(after.undo).toBeNull();
  });

  it('takes a meal of its own put in out again, and brings back the dish it replaced', async () => {
    const before = await rows();
    await t
      .http()
      .post(`/api/meal-plans/${plan.id}/days/${TODAY}/custom-meal`)
      .set(as(user))
      .send({
        name: 'Soup from the shop',
        mealType: 'snack',
        nutrition: { calories: 450, protein: 20, fat: 15, carbs: 55 },
        replaces: meal(0, 'snack').id,
      })
      .expect(201);
    const offered = (await history()).undo;
    expect(offered).toMatchObject({ kind: 'change' });

    await undo(offered!.eventId).expect(200);

    expect(await rows()).toEqual(before);
  });

  it('lasts through a change of another day, and goes with the next change of its own day', async () => {
    await removeSnack(0);
    const offered = (await history(0)).undo!;

    await removeSnack(1);
    expect((await history(0)).undo).toEqual(offered);

    // The next change of the day is the one its history offers to take back now.
    await plans.removeMeal(user.id, 'en', plan.id, meal(0, 'lunch').id, TODAY);
    expect((await history(0)).undo?.eventId).not.toBe(offered.eventId);
    const refused = await undo(offered.eventId).expect(409);
    expect(refused.body.error).toBe('CHANGE_NOT_UNDOABLE');
  });

  it('goes with a write that moved one of its meals with no change of its own in the history', async () => {
    await removeSnack();
    const offered = (await history()).undo!;
    await t.prisma.plannedMeal.update({
      where: { id: meal(0, 'lunch').id },
      data: { quantityScale: 0.9 },
    });

    expect((await history()).undo).toBeNull();
    expect((await undo(offered.eventId).expect(409)).body.error).toBe('CHANGE_NOT_UNDOABLE');
  });

  it('goes with an eaten mark of its day, though the mark moves none of its meals', async () => {
    await removeSnack();
    const offered = (await history()).undo!;
    // Every portion held, which leaves the change as it was: the mark that follows can move none.
    const { revision } = await history();
    await t
      .http()
      .post(`/api/meal-plans/${plan.id}/days/${day(0).id}/keep`)
      .set(as(user))
      .send({ revision })
      .expect(200);
    expect((await history()).undo).toEqual(offered);
    const portions = (await rows()).meals.map((one) => one.quantityScale);

    await plans.setEaten(user.id, 'en', plan.id, meal(0, 'breakfast').id, true, TODAY);

    expect((await rows()).meals.map((one) => one.quantityScale)).toEqual(portions);
    expect((await history()).undo?.eventId).not.toBe(offered.eventId);
    expect((await undo(offered.eventId).expect(409)).body.error).toBe('CHANGE_NOT_UNDOABLE');
  });

  it('goes once its day holds a newer change, whatever that change moved', async () => {
    await removeSnack();
    const offered = (await history()).undo!;
    const { revision } = await t.prisma.mealPlan.findUniqueOrThrow({ where: { id: plan.id } });
    // A change after it of nothing but what is no dish and no portion (a mark of a meal eaten, say).
    await t.prisma.planDayEvent.create({
      data: {
        dayId: day(0).id,
        change: randomUUID(),
        cause: 'eaten',
        own: true,
        changes: { meals: [], target: null, choice: null },
        revision: revision + 1,
      },
    });

    expect((await history()).undo).toBeNull();
    expect((await undo(offered.eventId).expect(409)).body.error).toBe('CHANGE_NOT_UNDOABLE');
  });

  it("brings back the spread its day's portions held, which the change ended", async () => {
    await t.prisma.mealPlanDay.update({
      where: { id: day(0).id },
      data: { keptChoice: 'spread', keptAt: new Date() },
    });
    await removeSnack();
    expect(
      (await t.prisma.mealPlanDay.findUniqueOrThrow({ where: { id: day(0).id } })).keptChoice,
    ).toBeNull();

    await undo((await history()).undo!.eventId).expect(200);

    expect(
      (await t.prisma.mealPlanDay.findUniqueOrThrow({ where: { id: day(0).id } })).keptChoice,
    ).toBe('spread');
  });

  it("is named in the change's answer, as its card offers it, and not in a sizing's", async () => {
    const removed = await removeSnack();
    expect(removed.undo).toEqual({ dayId: day(0).id, eventId: (await history()).undo!.eventId });

    const sized = await plans.rebalance(
      user.id,
      'en',
      plan.id,
      { scope: 'day', date: TODAY },
      TODAY,
    );

    expect(sized.undo).toBeNull();
  });

  it('keeps a hold put on after the change', async () => {
    await removeSnack();
    const offered = (await history()).undo!;
    await t
      .http()
      .patch(`/api/meal-plans/${plan.id}/meals/${meal(0, 'lunch').id}/hold`)
      .set(as(user))
      .send({ held: true })
      .expect(200);

    await undo(offered.eventId).expect(200);

    const lunch = await t.prisma.plannedMeal.findUniqueOrThrow({
      where: { id: meal(0, 'lunch').id },
    });
    expect(lunch.portionHeld).toBe(true);
    expect(await t.prisma.plannedMeal.count({ where: { id: meal(0, 'snack').id } })).toBe(1);
  });

  describe('with a recipe of its owner in it that they delete', () => {
    /** Put a recipe of the account's own in a meal of the plan's first day, by its id. */
    const own = async (type: string): Promise<string> => {
      const { id } = await aPrivateRecipe(t, user);
      await t.prisma.plannedMeal.update({
        where: { id: meal(0, type).id },
        data: { recipeId: id },
      });
      return id;
    };
    /** Delete the recipe, as many days ago as named, and let the night's work remove what nothing uses: how many went. */
    const deleted = async (id: string, days: number): Promise<number> => {
      await t.http().delete(`/api/recipes/${id}`).set(as(user)).expect(204);
      await t.prisma.recipe.update({
        where: { id },
        data: { deletedAt: new Date(Date.now() - days * 86_400_000) },
      });
      return t.app.get(PersonalRecipesService).collectDeleted();
    };

    it('brings the dish back while the recipe is kept', async () => {
      const id = await own('snack');
      await removeSnack();
      expect(await deleted(id, 6)).toBe(0);

      await undo((await history()).undo!.eventId).expect(200);

      expect(
        await t.prisma.plannedMeal.findUniqueOrThrow({ where: { id: meal(0, 'snack').id } }),
      ).toMatchObject({ recipeId: id });
    });

    it('is offered no more once the recipe is removed for good', async () => {
      const id = await own('snack');
      await removeSnack();
      const offered = (await history()).undo!;

      expect(await deleted(id, 8)).toBe(1);

      expect((await history()).undo).toBeNull();
      expect((await undo(offered.eventId).expect(409)).body.error).toBe('CHANGE_NOT_UNDOABLE');
    });

    it('nor is the swap that put the dish off the plan', async () => {
      const id = await own('dinner');
      const swapped = await aSwap(t, user, {
        planId: plan.id,
        plannedMealId: meal(0, 'dinner').id,
        strategy: 'random',
      });
      expect((await history()).undo).toMatchObject({ kind: 'swap' });

      expect(await deleted(id, 8)).toBe(1);

      expect((await history()).undo).toBeNull();
      await expect(
        plans.undoSwap(user.id, 'en', { planId: plan.id, revision: swapped.plan.revision }, TODAY),
      ).rejects.toMatchObject({ response: { error: 'NOTHING_TO_UNDO' } });
    });
  });

  it('is not offered for a meal taken off that was eaten: what was eaten of it is not made again', async () => {
    await plans.setEaten(user.id, 'en', plan.id, meal(0, 'snack').id, true, TODAY);
    await removeSnack();

    expect((await history()).undo).toBeNull();
  });
});
