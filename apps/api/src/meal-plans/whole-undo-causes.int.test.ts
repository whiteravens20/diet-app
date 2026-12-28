// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Prisma } from '@prisma/client';
import {
  DayHistory,
  GeneratePlanRequest,
  ProfileInput,
  type DayVariations,
  type MealPlan,
  type Profile,
} from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, as, aUser, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { PlanGenerationService } from './plan-generation.service.js';

/** Today, as the server has it: the plan starts on it, and the client's day is it. */
const TODAY = new Date().toISOString().slice(0, 10);

describe('each change of dishes or portions, taken back whole', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;
  let plan: MealPlan;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    user = await aUser(t);
    profile = await aProfile(t, user, { mealCount: 4 });
    plan = await aPlan(t, user, profile, { startDate: TODAY });
  });

  afterAll(async () => {
    await t.close();
  });

  const http = () => t.http();
  const dayOne = () => plan.days[0]!;
  const revision = async () =>
    (await t.prisma.mealPlan.findUniqueOrThrow({ where: { id: plan.id } })).revision;
  const save = (change: Record<string, unknown>) =>
    http()
      .put(`/api/profiles/${profile.id}`)
      .set(as(user))
      .send({ ...ProfileInput.parse(profile), ...change })
      .expect(200);
  /** A row without the columns named. */
  const without = (row: object, ...columns: string[]) =>
    Object.fromEntries(Object.entries(row).filter(([column]) => !columns.includes(column)));
  /** The plan's meals, days and columns, but for what a change and its undo write of their own. */
  const rows = async () => ({
    plan: without(
      await t.prisma.mealPlan.findUniqueOrThrow({ where: { id: plan.id } }),
      'revision',
      'lastSwap',
    ),
    meals: (
      await t.prisma.plannedMeal.findMany({
        where: { day: { planId: plan.id } },
        orderBy: { id: 'asc' },
      })
    ).map((meal) => without(meal, 'lastRebalanceAt')),
    days: (
      await t.prisma.mealPlanDay.findMany({ where: { planId: plan.id }, orderBy: { id: 'asc' } })
    ).map((day) => without(day, 'keptAt')),
  });

  const changes: [string, () => Promise<unknown>][] = [
    [
      'a day made again',
      () =>
        http()
          .post(`/api/meal-plans/${plan.id}/days/${dayOne().id}/regenerate`)
          .set(as(user))
          .set('X-Client-Date', TODAY)
          .send({})
          .expect(201),
    ],
    [
      'another way of the day taken',
      async () => {
        const offered = (
          await http()
            .post(`/api/meal-plans/${plan.id}/days/${dayOne().id}/variations`)
            .set(as(user))
            .set('X-Client-Date', TODAY)
            .send({})
            .expect(200)
        ).body as DayVariations;
        await http()
          .post(`/api/meal-plans/${plan.id}/days/${dayOne().id}/variations/take`)
          .set(as(user))
          .set('X-Client-Date', TODAY)
          .send({ offer: offered.variations[0]!.offer })
          .expect(200);
      },
    ],
    [
      'a set of favourites put on the day',
      async () => {
        const recipes = await t.prisma.recipe.findMany({
          where: { slug: { in: ['tofu-scramble', 'chickpea-tomato-stew'] } },
          select: { id: true, slug: true },
        });
        const id = (slug: string) => recipes.find((one) => one.slug === slug)!.id;
        const set = (
          await http()
            .post('/api/favorite-sets')
            .set(as(user))
            .send({
              profileId: profile.id,
              label: 'Weekday',
              slots: { breakfast: id('tofu-scramble'), dinner: id('chickpea-tomato-stew') },
            })
            .expect(201)
        ).body as { id: string };
        await http()
          .post(`/api/favorite-sets/${set.id}/apply`)
          .set(as(user))
          .set('X-Client-Date', TODAY)
          .send({ planId: plan.id, dayDates: [TODAY] })
          .expect(201);
      },
    ],
    [
      "the profile's new target taken",
      async () => {
        await save({ weightKg: profile.weightKg + 15 });
        await http()
          .post(`/api/meal-plans/${plan.id}/retarget`)
          .set(as(user))
          .set('X-Client-Date', TODAY)
          .send({ revision: await revision() })
          .expect(200);
      },
    ],
    [
      "the profile's number of meals taken",
      async () => {
        await save({ mealCount: 3 });
        await http()
          .post(`/api/meal-plans/${plan.id}/meal-count`)
          .set(as(user))
          .set('X-Client-Date', TODAY)
          .send({ revision: await revision() })
          .expect(200);
      },
    ],
  ];

  it.each(changes)('%s: puts the plan back row for row', async (_, change) => {
    const before = await rows();
    await change();
    const history = DayHistory.parse(
      (
        await http()
          .get(`/api/meal-plans/${plan.id}/days/${dayOne().id}/history`)
          .set(as(user))
          .expect(200)
      ).body,
    );
    expect(history.undo).toMatchObject({ kind: 'change' });
    expect(await rows()).not.toEqual(before);

    await http()
      .post(`/api/meal-plans/${plan.id}/days/${dayOne().id}/undo`)
      .set(as(user))
      .set('X-Client-Date', TODAY)
      .send({ eventId: history.undo!.eventId })
      .expect(200);

    expect(await rows()).toEqual(before);
  });

  describe("in one person's plan of two made together, which parts a dish both eat", () => {
    /** The dinner both eat on the first day: a row of the plan the change is made in, and of the other. */
    let mine: { id: string; recipeId: string | null; sharedMealId: string | null };
    let theirs: typeof mine;

    beforeEach(async () => {
      await t.prisma.mealPlan.deleteMany();
      const other = await aProfile(t, user, {
        name: 'Ewa',
        sex: 'female',
        heightCm: 165,
        weightKg: 60,
        mealCount: 4,
      });
      plan = await t.app.get(PlanGenerationService).generate(
        user.id,
        'en',
        GeneratePlanRequest.parse({
          profileId: profile.id,
          withProfileId: other.id,
          startDate: TODAY,
          durationDays: 3,
        }),
      );
      // Nothing on the other person's plates is theirs alone, so that the change moves nothing of their day.
      await t.prisma.plannedMeal.updateMany({
        where: { day: { planId: { not: plan.id } } },
        data: { toppingKey: null, toppingAmount: null, plate: Prisma.DbNull },
      });
      const dinners = await t.prisma.plannedMeal.findMany({
        where: { mealType: 'dinner', day: { date: new Date(TODAY) } },
        select: { id: true, recipeId: true, sharedMealId: true, day: { select: { planId: true } } },
      });
      mine = dinners.find((meal) => meal.day.planId === plan.id)!;
      theirs = dinners.find((meal) => meal.day.planId !== plan.id)!;
      expect(mine.sharedMealId).not.toBeNull();
      expect(theirs.sharedMealId).toBe(mine.sharedMealId);
    });

    /** The meals and days of both plans, and what they share. */
    const kitchen = async () => ({
      meals: (await t.prisma.plannedMeal.findMany({ orderBy: { id: 'asc' } })).map((meal) =>
        without(meal, 'lastRebalanceAt'),
      ),
      days: (await t.prisma.mealPlanDay.findMany({ orderBy: { id: 'asc' } })).map((day) =>
        without(day, 'keptAt'),
      ),
      shared: await t.prisma.sharedMeal.findMany({ orderBy: { id: 'asc' } }),
    });
    const theirRevision = async () =>
      (await t.prisma.mealPlan.findFirstOrThrow({ where: { id: { not: plan.id } } })).revision;
    /** Another recipe for dinner than the one both eat. */
    const anotherDinner = () =>
      t.prisma.recipe.findFirstOrThrow({
        where: {
          createdByUserId: null,
          mealTypes: { has: 'dinner' },
          id: { not: mine.recipeId! },
        },
        select: { id: true },
      });
    const history = async () =>
      DayHistory.parse(
        (
          await http()
            .get(`/api/meal-plans/${plan.id}/days/${dayOne().id}/history`)
            .set(as(user))
            .expect(200)
        ).body,
      );
    const undo = (eventId: string) =>
      http()
        .post(`/api/meal-plans/${plan.id}/days/${dayOne().id}/undo`)
        .set(as(user))
        .set('X-Client-Date', TODAY)
        .send({ eventId });

    /** Put a set of favourites with another dinner on the day. */
    const anotherDinnerSet = async () => {
      const set = (
        await http()
          .post('/api/favorite-sets')
          .set(as(user))
          .send({
            profileId: profile.id,
            label: 'Sunday',
            slots: { dinner: (await anotherDinner()).id },
          })
          .expect(201)
      ).body as { id: string };
      await http()
        .post(`/api/favorite-sets/${set.id}/apply`)
        .set(as(user))
        .set('X-Client-Date', TODAY)
        .send({ planId: plan.id, dayDates: [TODAY] })
        .expect(201);
    };

    it('puts both plans back row for row, the dish shared again, once a set of favourites is taken off the day', async () => {
      const before = await kitchen();
      await anotherDinnerSet();
      expect(await t.prisma.sharedMeal.count({ where: { id: mine.sharedMealId! } })).toBe(0);
      const offered = (await history()).undo;
      expect(offered).toMatchObject({ kind: 'change' });
      const read = await theirRevision();

      await undo(offered!.eventId).expect(200);

      expect(await kitchen()).toEqual(before);
      // The other plan says again that the dish is shared: a client that holds it reads it again.
      expect(await theirRevision()).toBeGreaterThan(read);
    });

    it('brings the dish back as their own where the other person eats another by now', async () => {
      await anotherDinnerSet();
      await t.prisma.plannedMeal.update({
        where: { id: theirs.id },
        data: { recipeId: (await anotherDinner()).id },
      });
      const read = await theirRevision();

      await undo((await history()).undo!.eventId).expect(200);

      expect(
        await t.prisma.plannedMeal.findUniqueOrThrow({ where: { id: mine.id } }),
      ).toMatchObject({
        recipeId: mine.recipeId,
        sharedMealId: null,
        toppingKey: null,
        plate: null,
      });
      expect(await t.prisma.sharedMeal.count({ where: { id: mine.sharedMealId! } })).toBe(0);
      expect(await theirRevision()).toBe(read);
    });

    it.each([
      ...changes.filter(([name]) => !name.startsWith('a set of favourites')).slice(0, 2),
      [
        "a meal of one's own in the place of the dish",
        () =>
          http()
            .post(`/api/meal-plans/${plan.id}/days/${TODAY}/custom-meal`)
            .set(as(user))
            .set('X-Client-Date', TODAY)
            .send({
              name: 'Pizza',
              mealType: 'dinner',
              nutrition: { calories: 700, protein: 30, fat: 25, carbs: 88 },
              replaces: mine.id,
            })
            .expect(201),
      ] as (typeof changes)[number],
    ])(
      '%s: offers no undo, which could not make the shared meal it took off again',
      async (_, change) => {
        await change();

        expect((await history()).undo).toBeNull();
      },
    );
  });
});
