// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  DayHistory,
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
});
