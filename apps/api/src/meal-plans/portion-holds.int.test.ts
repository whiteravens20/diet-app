// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  DayHistory,
  type DayVariations,
  type FavoriteSet,
  type LeftoverOffer,
  type MealPlan,
  type RebalanceResult,
} from '@diet-app/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, as, aSwap, aUser, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { MealPlansService } from './meal-plans.service.js';

/** The plans' first day: today, as the server has it, which the diary takes a client's day near. */
const TODAY = new Date().toISOString().slice(0, 10);

describe('a hold on the portion of a meal', () => {
  let t: TestApp;
  let plans: MealPlansService;
  let serverToday: () => string;
  let user: TestUser;
  /** A plan whose first day's lunch is held, and one beside it whose lunch is not. */
  let held: MealPlan;
  let free: MealPlan;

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
    // Four meals a day: one to take off or put a meal of one's own in the place of, besides lunch.
    held = await aPlan(t, user, await aProfile(t, user, { name: 'Held', mealCount: 4 }), {
      startDate: TODAY,
    });
    free = await aPlan(t, user, await aProfile(t, user, { name: 'Free', mealCount: 4 }), {
      startDate: TODAY,
    });
  });

  afterEach(() => {
    plans.today = serverToday;
  });

  afterAll(async () => {
    await t.close();
  });

  const dayOne = (plan: MealPlan) => plan.days[0]!;
  const meal = (plan: MealPlan, type: string) =>
    dayOne(plan).meals.find((one) => one.mealType === type)!;
  const scaleOf = async (mealId: string) =>
    (await t.prisma.plannedMeal.findUniqueOrThrow({ where: { id: mealId } })).quantityScale;
  const hold = (plan: MealPlan, mealId: string, on = true) =>
    t
      .http()
      .patch(`/api/meal-plans/${plan.id}/meals/${mealId}/hold`)
      .set(as(user))
      .send({ held: on });
  const history = async (plan: MealPlan): Promise<DayHistory> =>
    DayHistory.parse(
      (
        await t
          .http()
          .get(`/api/meal-plans/${plan.id}/days/${dayOne(plan).id}/history`)
          .set(as(user))
          .expect(200)
      ).body,
    );
  /** The first day's breakfast at `scale` of its plate, away from what the day aims at: a sizing has portions to move. */
  const offTarget = (plan: MealPlan, scale = 1.7) =>
    t.prisma.plannedMeal.update({
      where: { id: meal(plan, 'breakfast').id },
      data: { quantityScale: scale },
    });

  /**
   * The changes of a day that size it, each made the same way on both plans, with the breakfast it starts from: a
   * smaller one where the change takes energy off, so that it leaves the day further from its target, not on it.
   */
  const changes: [string, number, (plan: MealPlan) => Promise<unknown>][] = [
    [
      'a meal taken off',
      0.6,
      (plan) => plans.removeMeal(user.id, 'en', plan.id, meal(plan, 'snack').id, TODAY),
    ],
    [
      'a meal of its own put in',
      1.7,
      (plan) =>
        t
          .http()
          .post(`/api/meal-plans/${plan.id}/days/${TODAY}/custom-meal`)
          .set(as(user))
          .send({
            name: 'Soup from the shop',
            mealType: 'snack',
            nutrition: { calories: 450, protein: 20, fat: 15, carbs: 55 },
            replaces: meal(plan, 'snack').id,
          })
          .expect(201),
    ],
    [
      'a diary entry of the day',
      1.7,
      (plan) =>
        t
          .http()
          .post('/api/diary/entries')
          .set(as(user))
          .set('X-Client-Date', TODAY)
          .send({
            profileId: plan.profileId,
            date: TODAY,
            mealType: 'snack',
            kind: 'recipe',
            recipeId: meal(plan, 'dinner').recipe!.id,
            servings: 1,
          })
          .expect(201),
    ],
    [
      '"Dopasuj porcje dnia"',
      1.7,
      (plan) => plans.rebalance(user.id, 'en', plan.id, { scope: 'day', date: TODAY }, TODAY),
    ],
  ];

  it.each(changes)(
    'stays through %s, which moves the same portion on a day without the hold',
    async (_, breakfast, change) => {
      await hold(held, meal(held, 'lunch').id).expect(200);
      await offTarget(held, breakfast);
      await offTarget(free, breakfast);
      const heldBefore = await scaleOf(meal(held, 'lunch').id);
      const freeBefore = await scaleOf(meal(free, 'lunch').id);

      await change(held);
      await change(free);

      expect(await scaleOf(meal(held, 'lunch').id)).toBe(heldBefore);
      expect(await scaleOf(meal(free, 'lunch').id)).not.toBe(freeBefore);
    },
  );

  it('is said with the meal, and in the history of its day', async () => {
    await hold(held, meal(held, 'lunch').id).expect(200);

    const plan = (await t.http().get(`/api/meal-plans/${held.id}`).set(as(user)).expect(200))
      .body as MealPlan;
    expect(meal(plan, 'lunch').portionHeld).toBe(true);
    expect(meal(plan, 'dinner').portionHeld).toBe(false);
    expect((await history(held)).holds.heldMeals).toEqual([meal(held, 'lunch').recipe!.title]);
  });

  it('comes off, and the day is sized as it would have been', async () => {
    await hold(held, meal(held, 'lunch').id).expect(200);
    await offTarget(held);
    await plans.removeMeal(user.id, 'en', held.id, meal(held, 'snack').id, TODAY);
    const kept = await scaleOf(meal(held, 'lunch').id);

    const off = await hold(held, meal(held, 'lunch').id, false).expect(200);

    expect(await scaleOf(meal(held, 'lunch').id)).not.toBe(kept);
    expect((off.body.rebalance.changes as { mealId: string }[]).map((c) => c.mealId)).toContain(
      meal(held, 'lunch').id,
    );
    expect((await history(held)).holds.heldMeals).toEqual([]);
  });

  it('comes off a whole day at once ("Odblokuj porcje dnia"), which sizes the day', async () => {
    const { revision } = await history(held);
    await t
      .http()
      .post(`/api/meal-plans/${held.id}/days/${dayOne(held).id}/keep`)
      .set(as(user))
      .send({ revision })
      .expect(200);
    await offTarget(held);
    expect((await history(held)).holds.heldMeals).toHaveLength(dayOne(held).meals.length);

    const released = await t
      .http()
      .post(`/api/meal-plans/${held.id}/days/${dayOne(held).id}/release`)
      .set(as(user))
      .expect(200);

    expect(released.body.rebalance.changes.length).toBeGreaterThan(0);
    expect((await history(held)).holds.heldMeals).toEqual([]);
  });

  it('holds a whole day by "Zostaw porcje jak są", where a meal taken off moves no other portion, and "Dopasuj porcje dnia" asks a hold off first', async () => {
    const { revision } = await history(held);
    await t
      .http()
      .post(`/api/meal-plans/${held.id}/days/${dayOne(held).id}/keep`)
      .set(as(user))
      .send({ revision })
      .expect(200);
    const others = dayOne(held).meals.filter((one) => one.mealType !== 'snack');
    const before = await Promise.all(others.map((one) => scaleOf(one.id)));

    await plans.removeMeal(user.id, 'en', held.id, meal(held, 'snack').id, TODAY);

    expect(await Promise.all(others.map((one) => scaleOf(one.id)))).toEqual(before);
    const refused = await t
      .http()
      .post(`/api/meal-plans/${held.id}/rebalance`)
      .set(as(user))
      .send({ scope: 'day', date: TODAY })
      .expect(409);
    expect(refused.body.error).toBe('DAY_PORTIONS_HELD');
  });

  it('is taken by no meal that no sizing moves anyway: one of its own, eaten, or a leftover', async () => {
    await plans.setEaten(user.id, 'en', held.id, meal(held, 'breakfast').id, true, TODAY);

    const refused = await hold(held, meal(held, 'breakfast').id).expect(400);

    expect(refused.body.error).toBe('MEAL_NOT_REBALANCEABLE');
  });

  it('goes with the dish a swap replaces, and comes back with its undo', async () => {
    await hold(held, meal(held, 'lunch').id).expect(200);
    const lunch = meal(held, 'lunch');
    const swapped = await aSwap(t, user, {
      planId: held.id,
      plannedMealId: lunch.id,
      strategy: 'random',
    });
    expect(
      (await t.prisma.plannedMeal.findUniqueOrThrow({ where: { id: lunch.id } })).portionHeld,
    ).toBe(false);

    await plans.undoSwap(
      user.id,
      'en',
      { planId: held.id, revision: swapped.plan.revision },
      TODAY,
    );

    expect(
      (await t.prisma.plannedMeal.findUniqueOrThrow({ where: { id: lunch.id } })).portionHeld,
    ).toBe(true);
  });

  /** The meals of the first day whose portions are held, by the time of day. */
  const heldMeals = async (plan: MealPlan): Promise<string[]> =>
    dayOne(await plans.get(user.id, 'en', plan.id))
      .meals.filter((one) => one.portionHeld)
      .map((one) => one.mealType);
  const undo = (plan: MealPlan, { undo: back }: Pick<RebalanceResult, 'undo'>) =>
    t
      .http()
      .post(`/api/meal-plans/${plan.id}/days/${back!.dayId}/undo`)
      .set(as(user))
      .send({ eventId: back!.eventId })
      .expect(200);

  it('goes with the dishes another way to fill the day replaces, and comes back with them as it is taken back', async () => {
    for (const type of ['lunch', 'dinner']) await hold(held, meal(held, type).id).expect(200);
    const day = `/api/meal-plans/${held.id}/days/${dayOne(held).id}/variations`;
    const ways = (await t.http().post(day).set(as(user)).send({}).expect(200))
      .body as DayVariations;
    const taken = await t
      .http()
      .post(`${day}/take`)
      .set(as(user))
      .send({ offer: ways.variations[0]!.offer })
      .expect(200);
    expect(await heldMeals(held)).toEqual([]);

    await undo(held, taken.body as RebalanceResult);

    expect(await heldMeals(held)).toEqual(['lunch', 'dinner']);
  });

  it('goes with the dish a favourite set replaces, and comes back with it as the set is taken back', async () => {
    await hold(held, meal(held, 'lunch').id).expect(200);
    const set = (
      await t
        .http()
        .post('/api/favorite-sets')
        .set(as(user))
        .send({
          profileId: held.profileId,
          label: 'Mondays',
          slots: { lunch: held.days[1]!.meals.find((one) => one.mealType === 'lunch')!.recipe!.id },
        })
        .expect(201)
    ).body as FavoriteSet;
    const applied = await t
      .http()
      .post(`/api/favorite-sets/${set.id}/apply`)
      .set(as(user))
      .send({ planId: held.id, dayDates: [dayOne(held).date] })
      .expect(201);
    expect(await heldMeals(held)).toEqual([]);

    await undo(held, applied.body as RebalanceResult);

    expect(await heldMeals(held)).toEqual(['lunch']);
  });

  it('stays as the user has it where the change taken back had left it alone', async () => {
    const removed = await plans.removeMeal(user.id, 'en', held.id, meal(held, 'snack').id, TODAY);
    // A hold moves no portion: the change before it can still be taken back.
    await hold(held, meal(held, 'dinner').id).expect(200);

    await undo(held, removed);

    expect(await heldMeals(held)).toEqual(['dinner']);
    expect(meal(await plans.get(user.id, 'en', held.id), 'snack')).toBeDefined();
  });

  it('goes with the dish a leftover takes the place of, and comes back with it and with the meal it was left of', async () => {
    const dinner = meal(held, 'dinner');
    const next = held.days[1]!.meals.find((one) => one.mealType === 'lunch')!;
    for (const id of [dinner.id, next.id]) await hold(held, id).expect(200);
    const path = `/api/meal-plans/${held.id}/meals/${dinner.id}/leftover`;
    const offer = (await t.http().get(path).set(as(user)).expect(200)).body as LeftoverOffer;
    expect(offer.places.map((place) => place.mealType)).toContain('lunch');
    await t.http().post(path).set(as(user)).send({ mealType: 'lunch', left: 1 }).expect(200);
    const holdsOf = async (): Promise<string[]> =>
      (await plans.get(user.id, 'en', held.id)).days.flatMap((day) =>
        day.meals.filter((one) => one.portionHeld).map((one) => `${day.date} ${one.mealType}`),
      );
    expect(await holdsOf()).toEqual([]);

    await t
      .http()
      .delete(`/api/meal-plans/${held.id}/meals/${next.id}/leftover`)
      .set(as(user))
      .expect(200);

    expect(await holdsOf()).toEqual([`${dayOne(held).date} dinner`, `${held.days[1]!.date} lunch`]);
  });
});
