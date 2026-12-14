// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  dayAfter,
  ProfileInput,
  type CookingReminderPayload,
  type Profile,
  type WaterReminderPayload,
} from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { PlanGenerationService } from '../meal-plans/plan-generation.service.js';
import { CookingReminderService } from './cooking-reminder.service.js';
import { DiaryReminderService } from './diary-reminder.service.js';
import { WaterReminderService } from './water-reminder.service.js';
import { WeightReminderService } from './weight-reminder.service.js';

describe('the reminders that keep the hours of an account', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;
  let cooking: CookingReminderService;
  let water: WaterReminderService;
  let weight: WeightReminderService;
  let diary: DiaryReminderService;
  const at = (moment: string) => new Date(moment);

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
    cooking = t.app.get(CookingReminderService);
    water = t.app.get(WaterReminderService);
    weight = t.app.get(WeightReminderService);
    diary = t.app.get(DiaryReminderService);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    user = await aUser(t);
    profile = await aProfile(t, user);
  });

  const zone = (timeZone: string | null) =>
    t.prisma.user.update({ where: { id: user.id }, data: { timeZone } });
  const reminders = (
    type: 'water_reminder' | 'cooking_reminder' | 'weight_reminder' | 'diary_reminder',
  ) =>
    t.prisma.notification.findMany({
      where: { profileId: profile.id, type },
      orderBy: { createdAt: 'asc' },
    });

  describe('water', () => {
    const day = '2026-11-09';
    // Water added at `at`, the scan's clock: what a scan counts as drunk a moment ago is by the time it was added.
    const drink = (ml: number, at: string, of = day) =>
      t.prisma.waterEntry.create({
        data: { profileId: profile.id, day: new Date(of), ml, createdAt: new Date(at) },
      });

    beforeEach(async () => {
      await zone('UTC');
      // Switched on as a client switches it: the rest of the profile as it is.
      const saved = await t
        .http()
        .put(`/api/profiles/${profile.id}`)
        .set(as(user))
        .send({ ...ProfileInput.parse(profile), waterReminders: true })
        .expect(200);
      expect(saved.body).toMatchObject({ waterReminders: true, cookingReminders: true });
    });

    it('reminds a day behind its pace between 9 and 21, at most every three hours, one unread at a time', async () => {
      expect(await water.scan(at(`${day}T08:30:00Z`))).toBe(0);
      // At noon a third of the day's target is due: 667 ml, and nothing was drunk.
      expect(await water.scan(at(`${day}T12:00:00Z`))).toBe(1);
      expect((await reminders('water_reminder'))[0]!.payload).toEqual({
        day,
        ml: 0,
        target: 2000,
      } satisfies WaterReminderPayload);
      expect(await water.scan(at(`${day}T13:00:00Z`))).toBe(0);

      // Three hours on, 600 ml drunk at half past twelve are still more than 250 ml behind 1167.
      await drink(600, `${day}T12:30:00Z`);
      expect(await water.scan(at(`${day}T15:00:00Z`))).toBe(1);
      const kept = await reminders('water_reminder');
      expect(kept).toHaveLength(1);
      expect(kept[0]!.payload).toMatchObject({ ml: 600 });

      expect(await water.scan(at(`${day}T21:30:00Z`))).toBe(0);
    });

    it('says nothing to a day near its pace, nor once the target is reached', async () => {
      await drink(500, `${day}T07:30:00Z`);
      // At noon 667 ml are due: 500 ml are within 250 of it.
      expect(await water.scan(at(`${day}T12:00:00Z`))).toBe(0);
      await drink(1500, `${day}T15:00:00Z`);
      expect(await water.scan(at(`${day}T20:30:00Z`))).toBe(0);
    });

    it('keeps quiet for two hours after water is added to the day, whatever its pace, and not for water of another day', async () => {
      await drink(100, `${day}T11:50:00Z`);
      // At noon 667 ml are due and 100 were drunk: far behind, but ten minutes after a glass.
      expect(await water.scan(at(`${day}T12:00:00Z`))).toBe(0);
      expect(await water.scan(at(`${day}T13:00:00Z`))).toBe(0);
      // Water of the day before, written at half past one, says nothing of today.
      await drink(250, `${day}T13:30:00Z`, '2026-11-08');
      // Two hours and ten minutes after the glass, 1000 ml are due.
      expect(await water.scan(at(`${day}T14:00:00Z`))).toBe(1);
      expect((await reminders('water_reminder'))[0]!.payload).toMatchObject({ ml: 100 });
    });

    it('water added to the day reads its reminder still unread, which no phone then shows, and water of another day does not', async () => {
      // Days the API takes water for: within a year of the server's day, which the client's day has to be near.
      const today = new Date().toISOString().slice(0, 10);
      const recent = dayAfter(today, -1);
      expect(await water.scan(at(`${recent}T12:00:00Z`))).toBe(1);
      const add = (of: string) =>
        t
          .http()
          .post('/api/water')
          .set(as(user))
          .set('X-Client-Date', today)
          .send({ profileId: profile.id, day: of, ml: 250 })
          .expect(201);

      await add(dayAfter(recent, -1));
      expect((await reminders('water_reminder'))[0]!.readAt).toBeNull();
      await add(recent);
      expect((await reminders('water_reminder'))[0]!.readAt).not.toBeNull();
      const unread = await t.http().get('/api/notifications/unread').set(as(user)).expect(200);
      expect(JSON.stringify(unread.body)).not.toContain('water_reminder');
    });

    it('reminds nobody whose profile stopped tracking water, and again once it tracks it, the reminder kept on all along', async () => {
      const tracking = (on: boolean) =>
        t
          .http()
          .put(`/api/profiles/${profile.id}`)
          .set(as(user))
          .send({ ...ProfileInput.parse(profile), waterReminders: true, waterTracking: on })
          .expect(200);
      expect((await tracking(false)).body).toMatchObject({
        waterTracking: false,
        waterReminders: true,
        waterTargetMl: 2000,
      });
      expect(await water.scan(at(`${day}T14:00:00Z`))).toBe(0);

      await tracking(true);
      expect(await water.scan(at(`${day}T14:00:00Z`))).toBe(1);
    });

    it('reminds nobody who switched it off, names no target, or whose account sent no time zone', async () => {
      await zone(null);
      expect(await water.scan(at(`${day}T14:00:00Z`))).toBe(0);
      await zone('UTC');
      await t.prisma.profile.update({ where: { id: profile.id }, data: { waterTargetMl: null } });
      expect(await water.scan(at(`${day}T14:00:00Z`))).toBe(0);
      await t.prisma.profile.update({
        where: { id: profile.id },
        data: { waterTargetMl: 2000, waterReminders: false },
      });
      expect(await water.scan(at(`${day}T14:00:00Z`))).toBe(0);
    });
  });

  describe('weighing', () => {
    beforeEach(async () => {
      await t.prisma.profile.update({
        where: { id: profile.id },
        data: { weightReminderCadence: 'daily' },
      });
    });

    it("reminds a profile that is due only in the account's daytime, from 7 to before 21", async () => {
      await zone('Europe/Warsaw');
      // 02:00 and 21:30 in Warsaw: nothing; 08:00: the reminder.
      expect(await weight.scan(at('2026-11-09T01:00:00Z'))).toBe(0);
      expect(await weight.scan(at('2026-11-09T20:30:00Z'))).toBe(0);
      expect(await reminders('weight_reminder')).toHaveLength(0);
      expect(await weight.scan(at('2026-11-10T07:00:00Z'))).toBe(1);
      expect(await reminders('weight_reminder')).toHaveLength(1);
    });

    it('reminds at any hour an account whose clients never sent its time zone', async () => {
      await zone(null);
      expect(await weight.scan(at('2026-11-09T01:00:00Z'))).toBe(1);
    });
  });

  describe('cooking ahead', () => {
    beforeEach(async () => {
      await zone('UTC');
    });

    it('reminds once, from 18 the evening before, of every dish cooked ahead tomorrow', async () => {
      const plan = await aPlan(t, user, profile, {
        startDate: '2026-11-10',
        durationDays: 4,
        mealPrepFriendly: true,
      });
      const cookedThere = plan.days[0]!.meals.filter((meal) => meal.cookAhead === 'cook');
      expect(cookedThere.length).toBeGreaterThan(0);

      expect(await cooking.scan(at('2026-11-09T17:59:00Z'))).toBe(0);
      expect(await cooking.scan(at('2026-11-09T18:05:00Z'))).toBe(1);
      expect(await cooking.scan(at('2026-11-09T21:00:00Z'))).toBe(0);

      const [made] = await reminders('cooking_reminder');
      const payload = made!.payload as CookingReminderPayload;
      expect(payload.date).toBe('2026-11-10');
      expect(payload.dishes.map((dish) => dish.plannedMealId).sort()).toEqual(
        cookedThere.map((meal) => meal.id).sort(),
      );
      for (const dish of payload.dishes) {
        expect(dish.dish.length).toBeGreaterThan(0);
        expect(['2026-11-10', '2026-11-11']).toContain(dish.alsoDate);
      }
    });

    /**
     * A package of 286 g of chicken in the freezer, and a plan from Tuesday, made on Monday, that keeps it to take out
     * for Wednesday's lunch, the only meal with chicken: its plan, that lunch and the package's row.
     */
    const chickenOnWednesday = async () => {
      // An account in Polish reads the food's Polish name.
      await t.prisma.user.update({ where: { id: user.id }, data: { locale: 'pl' } });
      const chicken = await t.prisma.ingredient.findFirstOrThrow({
        where: { slug: 'chicken-breast' },
      });
      const row = await t.prisma.inventoryItem.create({
        data: {
          profileId: profile.id,
          ingredientId: chicken.id,
          quantity: 286,
          unit: 'g',
          bestBefore: new Date('2026-12-09'),
          frozen: true,
        },
      });
      const generation = t.app.get(PlanGenerationService);
      const today = generation.today;
      generation.today = () => '2026-11-09';
      const plan = await aPlan(t, user, profile, {
        startDate: '2026-11-10',
        durationDays: 3,
      }).finally(() => (generation.today = today));
      // As a plan that eats the portion whole keeps it.
      const kept = await t.prisma.mealPlan.findUniqueOrThrow({ where: { id: plan.id } });
      await t.prisma.mealPlan.update({
        where: { id: plan.id },
        data: {
          report: {
            ...(kept.report as object),
            freezer: { from: '2026-11-10', stock: [{ ingredientId: chicken.id, amount: 286 }] },
          },
        },
      });
      // Chicken at Wednesday's lunch alone: the whole 286 g the freezer held come out for it.
      const [tofu, chickenRice] = await Promise.all(
        ['tofu-rice-bowl', 'chicken-rice-broccoli'].map((slug) =>
          t.prisma.recipe.findUniqueOrThrow({ where: { slug } }),
        ),
      );
      for (const [index, day] of plan.days.entries())
        for (const meal of day.meals)
          await t.prisma.plannedMeal.update({
            where: { id: meal.id },
            data: {
              recipeId: (index === 1 && meal.mealType === 'lunch' ? chickenRice! : tofu!).id,
              servings: 1,
              quantityScale: 1,
              source: 'CATALOGUE',
              leftoverFromDate: null,
              leftoverFromMealType: null,
              toppingKey: null,
              toppingAmount: null,
            },
          });

      const lunch = plan.days[1]!.meals.find((meal) => meal.mealType === 'lunch')!;
      return { plan, lunch, row };
    };

    it('says the evening before what tomorrow takes out of the freezer, in a plan that does not cook ahead', async () => {
      const { plan, lunch, row } = await chickenOnWednesday();

      // Monday evening: Tuesday takes nothing out of the freezer, and cooks nothing ahead.
      expect(await cooking.scan(at('2026-11-09T18:05:00Z'))).toBe(0);
      expect(await cooking.scan(at('2026-11-10T18:05:00Z'))).toBe(1);

      const [made] = await reminders('cooking_reminder');
      expect(made!.payload).toEqual({
        date: '2026-11-11',
        dishes: [],
        thaw: [
          {
            planId: plan.id,
            plannedMealId: lunch.id,
            mealType: 'lunch',
            name: 'Pierś z kurczaka',
            amount: 286,
            unit: 'g',
          },
        ],
        // Food by food: the package, the meal it is for, and what the day does not eat of it (lunch takes 150 g).
        foods: [
          {
            planId: plan.id,
            ingredientId: row.ingredientId,
            name: 'Pierś z kurczaka',
            unit: 'g',
            parcels: [
              {
                parcel: 0,
                profileId: profile.id,
                amount: 286,
                mealType: 'lunch',
                date: '2026-11-11',
                out: false,
              },
            ],
            amount: 286,
            mealTypes: ['lunch'],
            later: null,
            left: 136,
          },
        ],
      });
    });

    it('names nothing to take out that the freezer no longer holds: a package removed by hand', async () => {
      const { row } = await chickenOnWednesday();
      await t.prisma.inventoryItem.delete({ where: { id: row.id } });

      expect(await cooking.scan(at('2026-11-10T18:05:00Z'))).toBe(0);
      expect(await reminders('cooking_reminder')).toEqual([]);
    });

    it('names no package taken out already for its day, and nothing of a day said "Nic nie wyjmuję"', async () => {
      const { plan, row } = await chickenOnWednesday();
      // "Wyjęte" on Tuesday morning for Wednesday, before Tuesday evening's reminder: the package is out.
      await t.prisma.thawAnswer.create({
        data: {
          profileId: profile.id,
          date: new Date('2026-11-11'),
          taken: [
            {
              planId: plan.id,
              ingredientId: row.ingredientId,
              parcel: 0,
              profileId: profile.id,
              amount: 286,
            },
          ],
        },
      });
      expect(await cooking.scan(at('2026-11-10T18:05:00Z'))).toBe(0);

      // Nothing taken out, and "Nic nie wyjmuję" said of the day: nothing to remind of either.
      await t.prisma.thawAnswer.update({
        where: { profileId_date: { profileId: profile.id, date: new Date('2026-11-11') } },
        data: { taken: [], none: true },
      });
      expect(await cooking.scan(at('2026-11-10T18:05:00Z'))).toBe(0);
      expect(await reminders('cooking_reminder')).toEqual([]);

      // Without an answer the package is named, which proves the two above left it out.
      await t.prisma.thawAnswer.deleteMany({ where: { profileId: profile.id } });
      expect(await cooking.scan(at('2026-11-10T18:05:00Z'))).toBe(1);
    });

    it('says the evening before what tomorrow takes of a rest a plan that wastes less froze', async () => {
      const plan = await aPlan(t, user, profile, {
        startDate: '2026-11-10',
        durationDays: 3,
        lessWaste: true,
      });
      // Chicken at Tuesday's and Thursday's lunch: 150 g each of a pack of 500 g, which keeps two days. What Tuesday
      // leaves goes in the freezer, and Thursday takes its portion out.
      const [tofu, chickenRice] = await Promise.all(
        ['tofu-rice-bowl', 'chicken-rice-broccoli'].map((slug) =>
          t.prisma.recipe.findUniqueOrThrow({ where: { slug } }),
        ),
      );
      for (const [index, day] of plan.days.entries())
        for (const meal of day.meals)
          await t.prisma.plannedMeal.update({
            where: { id: meal.id },
            data: {
              recipeId: (index !== 1 && meal.mealType === 'lunch' ? chickenRice! : tofu!).id,
              servings: 1,
              quantityScale: 1,
              source: 'CATALOGUE',
              leftoverFromDate: null,
              leftoverFromMealType: null,
              toppingKey: null,
              toppingAmount: null,
              rests: [],
            },
          });
      const lunch = plan.days[2]!.meals.find((meal) => meal.mealType === 'lunch')!;

      // Tuesday evening: Wednesday takes nothing out of the freezer.
      expect(await cooking.scan(at('2026-11-10T18:05:00Z'))).toBe(0);
      expect(await cooking.scan(at('2026-11-11T18:05:00Z'))).toBe(1);
      const chicken = await t.prisma.ingredient.findFirstOrThrow({
        where: { slug: 'chicken-breast' },
      });

      const [made] = await reminders('cooking_reminder');
      expect(made!.payload).toEqual({
        date: '2026-11-12',
        dishes: [],
        thaw: [
          {
            planId: plan.id,
            plannedMealId: lunch.id,
            mealType: 'lunch',
            name: 'Chicken breast',
            amount: 150,
            unit: 'g',
          },
        ],
        foods: [
          {
            planId: plan.id,
            ingredientId: chicken.id,
            name: 'Chicken breast',
            unit: 'g',
            // A portion of the rest the plan froze itself has no package of the pantry.
            parcels: [
              {
                parcel: null,
                profileId: null,
                amount: 150,
                mealType: 'lunch',
                date: '2026-11-12',
                out: false,
              },
            ],
            amount: 150,
            mealTypes: ['lunch'],
            later: null,
            left: 0,
          },
        ],
      });
    });

    it('reminds nobody who switched it off, nor of a plan that is not for cooking ahead', async () => {
      await aPlan(t, user, profile, { startDate: '2026-11-10', durationDays: 4 });
      expect(await cooking.scan(at('2026-11-09T18:30:00Z'))).toBe(0);
      await aPlan(t, user, profile, {
        startDate: '2026-11-10',
        durationDays: 4,
        mealPrepFriendly: true,
      });
      await t.prisma.profile.update({
        where: { id: profile.id },
        data: { cookingReminders: false },
      });
      expect(await cooking.scan(at('2026-11-09T18:30:00Z'))).toBe(0);
    });
  });

  describe('writing the day down', () => {
    const day = '2026-11-09';
    const switchOn = (diaryReminderHour?: number) =>
      t
        .http()
        .patch(`/api/profiles/${profile.id}`)
        .set(as(user))
        .send({ diaryReminders: true, ...(diaryReminderHour ? { diaryReminderHour } : {}) })
        .expect(200);

    beforeEach(async () => {
      await zone('Europe/Warsaw');
    });

    it('is off, at 20 by default, and once switched on reminds of an empty day from its hour by the account’s clock, once', async () => {
      expect(profile).toMatchObject({ diaryReminders: false, diaryReminderHour: 20 });
      // Switched off: nothing at any hour.
      expect(await diary.scan(at(`${day}T20:30:00Z`))).toBe(0);

      expect((await switchOn(21)).body).toMatchObject({
        diaryReminders: true,
        diaryReminderHour: 21,
      });
      // 20:30 in Warsaw is before its hour; 21:00 there is 20:00 UTC in November.
      expect(await diary.scan(at(`${day}T19:30:00Z`))).toBe(0);
      expect(await diary.scan(at(`${day}T20:00:00Z`))).toBe(1);
      expect(await diary.scan(at(`${day}T21:00:00Z`))).toBe(0);
      const [made] = await reminders('diary_reminder');
      expect(made!.payload).toEqual({ day });
      expect(made!.readAt).toBeNull();
    });

    it('takes an hour of the evening only', async () => {
      await t
        .http()
        .patch(`/api/profiles/${profile.id}`)
        .set(as(user))
        .send({ diaryReminderHour: 17 })
        .expect(400);
      await t
        .http()
        .patch(`/api/profiles/${profile.id}`)
        .set(as(user))
        .send({ diaryReminderHour: 24 })
        .expect(400);
    });

    it('reminds nobody whose day holds an entry or an eaten meal of a plan, and an entry written reads the reminder', async () => {
      // Days by the real clock: an entry is written through the API on today alone.
      const dayOn = (offset: number) => dayAfter(new Date().toISOString().slice(0, 10), offset);
      const [written, eaten, empty] = [dayOn(-2), dayOn(-1), dayOn(0)];
      await switchOn();
      await t.prisma.diaryEntry.create({
        data: {
          profileId: profile.id,
          date: new Date(written),
          mealType: 'lunch',
          kind: 'meal',
          name: 'Soup',
          servings: 1,
          calories: 300,
          protein: 15,
          fat: 10,
          carbs: 38,
        },
      });
      expect(await diary.scan(at(`${written}T20:00:00Z`))).toBe(0);

      // A meal of a plan eaten on the next day.
      const plan = await aPlan(t, user, profile, { startDate: eaten, durationDays: 1 });
      await t.prisma.plannedMeal.update({
        where: { id: plan.days[0]!.meals[0]!.id },
        data: { eatenAt: new Date(`${eaten}T12:00:00Z`) },
      });
      expect(await diary.scan(at(`${eaten}T20:00:00Z`))).toBe(0);

      // Today is empty: reminded, and an entry written reads the reminder.
      expect(await diary.scan(at(`${empty}T20:00:00Z`))).toBe(1);
      await t
        .http()
        .post('/api/diary/entries')
        .set(as(user))
        .set('X-Client-Date', empty)
        .send({
          profileId: profile.id,
          date: empty,
          mealType: 'dinner',
          kind: 'meal',
          name: 'Soup',
          nutrition: { calories: 300 },
        })
        .expect(201);
      const [read] = await reminders('diary_reminder');
      expect(read!.payload).toEqual({ day: empty });
      expect(read!.readAt).not.toBeNull();
    });
  });
});
