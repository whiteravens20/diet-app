// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ChangedPlan, DiaryDay, MealPlan, Profile, WeekKinds } from '@diet-app/shared';
import { dayAfter, weekdayOf } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

/** The day `offset` days from today, as a client names it. */
const day = (offset: number): string =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** The week a profile trains in: Monday, Wednesday and Friday, resting on Sunday. */
const WEEK: WeekKinds = ['training', 'normal', 'training', 'normal', 'training', 'normal', 'rest'];

describe('the kind of each day of a profile’s week', () => {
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

  const profileNow = async (): Promise<Profile> =>
    (await t.http().get(`/api/profiles/${profile.id}`).set(as(user)).expect(200)).body;
  const dayOf = async (date: string): Promise<DiaryDay> =>
    (
      await t
        .http()
        .get(`/api/diary/day?profileId=${profile.id}&date=${date}`)
        .set(as(user))
        .set('X-Client-Date', day(0))
        .expect(200)
    ).body;

  it('is a week of usual days to begin with, kept as it is changed, and left as it is by a change that names it not', async () => {
    expect((await profileNow()).weekKinds).toBeNull();

    await t
      .http()
      .patch(`/api/profiles/${profile.id}`)
      .set(as(user))
      .send({ weekKinds: WEEK })
      .expect(200);
    expect((await profileNow()).weekKinds).toEqual(WEEK);

    await t.http().patch(`/api/profiles/${profile.id}`).set(as(user)).send({ age: 41 }).expect(200);
    expect((await profileNow()).weekKinds).toEqual(WEEK);

    // A week is seven days, each of a kind the API knows.
    await t
      .http()
      .patch(`/api/profiles/${profile.id}`)
      .set(as(user))
      .send({ weekKinds: WEEK.slice(1) })
      .expect(400);
    await t
      .http()
      .patch(`/api/profiles/${profile.id}`)
      .set(as(user))
      .send({ weekKinds: [...WEEK.slice(1), 'holiday'] })
      .expect(400);

    await t
      .http()
      .patch(`/api/profiles/${profile.id}`)
      .set(as(user))
      .send({ weekKinds: null })
      .expect(200);
    expect((await profileNow()).weekKinds).toBeNull();
  });

  it('shapes a day no plan holds by the kind of its weekday, the week’s average held on the target', async () => {
    const own = (
      await t.http().get(`/api/profiles/${profile.id}/calories`).set(as(user)).expect(200)
    ).body;
    await t
      .http()
      .patch(`/api/profiles/${profile.id}`)
      .set(as(user))
      .set('X-Client-Date', day(0))
      .send({ weekKinds: WEEK })
      .expect(200);
    // The seven days of the week after this one, Monday first: the profile as it stands aims them.
    const monday = day(7 - weekdayOf(day(0)) + 7);
    const week = await Promise.all(
      [0, 1, 2, 3, 4, 5, 6].map(async (offset) => {
        const date = new Date(`${monday}T00:00:00Z`);
        date.setUTCDate(date.getUTCDate() + offset);
        return dayOf(date.toISOString().slice(0, 10));
      }),
    );
    const targets = week.map((shown) => shown.target.calories);

    expect(targets[0]).toBeGreaterThan(own.dailyTarget);
    expect(targets[6]).toBeLessThan(own.dailyTarget);
    expect(targets[1]).toBeLessThan(own.dailyTarget);
    expect(targets[0]).toBe(targets[2]);
    expect(
      Math.abs(targets.reduce((sum, calories) => sum + calories, 0) / 7 - own.dailyTarget),
    ).toBeLessThanOrEqual(10);
    expect(week.every((shown) => shown.target.from === 'profile')).toBe(true);
  });

  describe('"Ustawienia dnia" of a day no plan holds', () => {
    const setDay = (body: Record<string, unknown>) =>
      t
        .http()
        .put('/api/diary/day-setting')
        .set(as(user))
        .set('X-Client-Date', day(0))
        .send({ profileId: profile.id, ...body });

    it('moves that date alone, by a kind or a target of its own, and goes back once taken away', async () => {
      const usual = (await dayOf(day(3))).target.calories;

      const training = (await setDay({ date: day(3), dayType: 'training' }).expect(200))
        .body as DiaryDay;
      expect(training.setting).toEqual({ dayType: 'training', calorieTarget: null });
      expect(training.target.calories).toBeGreaterThan(usual);
      // The days around it keep their targets.
      expect((await dayOf(day(2))).target.calories).toBe(usual);
      expect((await dayOf(day(4))).target.calories).toBe(usual);

      const own = (await setDay({ date: day(3), calorieTarget: 2700 }).expect(200))
        .body as DiaryDay;
      expect(own.setting).toEqual({ dayType: null, calorieTarget: 2700 });
      expect(own.target.calories).toBe(2700);

      const back = (
        await t
          .http()
          .delete(`/api/diary/day-setting?profileId=${profile.id}&date=${day(3)}`)
          .set(as(user))
          .set('X-Client-Date', day(0))
          .expect(200)
      ).body as DiaryDay;
      expect(back.setting).toBeNull();
      expect(back.target.calories).toBe(usual);
    });

    it('refuses a day a plan holds, a target under what this body may type, a day past a year, and a kind beside a target', async () => {
      await aPlan(t, user, profile, { startDate: day(5), durationDays: 2 });
      const least = (
        await t.http().get(`/api/profiles/${profile.id}/calories`).set(as(user)).expect(200)
      ).body.leastTypedTarget as number;

      expect((await setDay({ date: day(5), dayType: 'rest' }).expect(409)).body.error).toBe(
        'DIARY_DAY_IN_PLAN',
      );
      const under = (await setDay({ date: day(3), calorieTarget: least - 10 }).expect(400)).body;
      expect(under.issues).toEqual([
        expect.objectContaining({ path: 'calorieTarget', code: 'too_small', minimum: least }),
      ]);
      expect(
        (await setDay({ date: day(370), dayType: 'rest' }).expect(400)).body.issues[0].path,
      ).toBe('date');
      await setDay({ date: day(3), dayType: 'rest', calorieTarget: 2500 }).expect(400);
      await setDay({ date: day(3) }).expect(400);
      expect(await t.prisma.diaryDaySetting.count()).toBe(0);
    });

    it('is the profile’s own: another account sets none of it', async () => {
      const other = await aUser(t);
      await t
        .http()
        .put('/api/diary/day-setting')
        .set(as(other))
        .set('X-Client-Date', day(0))
        .send({ profileId: profile.id, date: day(3), dayType: 'rest' })
        .expect(404);
    });
  });

  const setWeek = (weekKinds: WeekKinds | null) =>
    t
      .http()
      .patch(`/api/profiles/${profile.id}`)
      .set(as(user))
      .set('X-Client-Date', day(0))
      .send({ weekKinds })
      .expect(200);
  const made = async (request: Record<string, unknown>): Promise<MealPlan> =>
    (
      await t
        .http()
        .post('/api/meal-plans/generate')
        .set(as(user))
        .set('X-Client-Date', day(0))
        .send({ profileId: profile.id, ...request })
        .expect(201)
    ).body;
  const kindsOf = (plan: MealPlan) =>
    plan.days.map((planned) => planned.overrides?.dayType ?? null);
  const kept = (plan: MealPlan) =>
    t.prisma.mealPlan.findUniqueOrThrow({
      where: { id: plan.id },
      select: { calorieTarget: true, weekKinds: true },
    });

  describe('a new plan', () => {
    /** The Monday of next week, and the days of that week by their distance from it. */
    const monday = day(7 - weekdayOf(day(0)));
    const ofTheWeek = (offset: number): string => dayAfter(monday, offset);

    it('takes the kind of its weekday for a day it is asked no kind and no target for, and keeps what it is asked', async () => {
      await setWeek(WEEK);

      const plan = await made({
        startDate: monday,
        durationDays: 7,
        dayOverrides: [
          // A usual Tuesday asked to be a training day, a training Friday asked to be usual, a Saturday's own target.
          { date: ofTheWeek(1), dayType: 'training' },
          { date: ofTheWeek(4), dayType: 'normal' },
          { date: ofTheWeek(5), calorieTarget: 2600 },
        ],
      });

      expect(kindsOf(plan)).toEqual([
        'training',
        'training',
        'training',
        null,
        'normal',
        null,
        'rest',
      ]);
      const targets = plan.days.map((planned) => planned.calorieTarget);
      expect(targets[5]).toBe(2600);
      expect(targets[0]).toBeGreaterThan(targets[3]!);
      expect(targets[6]).toBeLessThan(targets[3]!);
      // The days that share the week hold the plan's target on average.
      const { calorieTarget, weekKinds } = await kept(plan);
      const sharing = targets.filter((_, index) => index !== 5);
      expect(
        Math.abs(sharing.reduce((sum, kcal) => sum + kcal, 0) / sharing.length - calorieTarget),
      ).toBeLessThanOrEqual(10);
      expect(weekKinds).toEqual(WEEK);
    });

    it('takes a date’s own setting in the diary before the kind of its weekday', async () => {
      await setWeek(WEEK);
      const setDay = (body: Record<string, unknown>) =>
        t
          .http()
          .put('/api/diary/day-setting')
          .set(as(user))
          .set('X-Client-Date', day(0))
          .send({ profileId: profile.id, ...body })
          .expect(200);
      await setDay({ date: ofTheWeek(0), dayType: 'rest' });
      await setDay({ date: ofTheWeek(3), calorieTarget: 2700 });

      const plan = await made({ startDate: monday, durationDays: 7 });

      expect(kindsOf(plan)).toEqual(['rest', null, 'training', null, 'training', null, 'rest']);
      expect(plan.days[3]!.calorieTarget).toBe(2700);
    });

    it('of two people takes each one’s own week', async () => {
      const second = await aProfile(t, user, { name: 'Ewa' });
      await setWeek(WEEK);
      // Hers: a rest day on Monday, a training day on Thursday.
      const hers: WeekKinds = [
        'rest',
        'normal',
        'normal',
        'training',
        'normal',
        'normal',
        'normal',
      ];
      await t
        .http()
        .patch(`/api/profiles/${second.id}`)
        .set(as(user))
        .send({ weekKinds: hers })
        .expect(200);

      const first = await made({ startDate: monday, durationDays: 7, withProfileId: second.id });
      const theirs = (
        await t
          .http()
          .get(`/api/meal-plans/${first.joint!.planId}`)
          .set(as(user))
          .set('X-Client-Date', day(0))
          .expect(200)
      ).body as MealPlan;

      expect(kindsOf(first)).toEqual([
        'training',
        null,
        'training',
        null,
        'training',
        null,
        'rest',
      ]);
      expect(theirs.profileId).toBe(second.id);
      expect(kindsOf(theirs)).toEqual(['rest', null, null, 'training', null, null, null]);
      expect((await kept(first)).weekKinds).toEqual(WEEK);
      expect((await kept(theirs)).weekKinds).toEqual(hers);
    });
  });

  describe('a running plan, once its profile’s week moved', () => {
    const read = async (plan: MealPlan): Promise<MealPlan> =>
      (
        await t
          .http()
          .get(`/api/meal-plans/${plan.id}`)
          .set(as(user))
          .set('X-Client-Date', day(0))
          .expect(200)
      ).body;
    const retarget = (plan: MealPlan, expected = 200) =>
      t
        .http()
        .post(`/api/meal-plans/${plan.id}/retarget`)
        .set(as(user))
        .set('X-Client-Date', day(0))
        .send({ revision: plan.revision })
        .expect(expected);
    const dishes = (plan: MealPlan) =>
      plan.days.map((planned) => planned.meals.map((meal) => meal.recipe?.id ?? meal.customName));
    /** The kind the profile's week gives a date, as a day of a plan keeps it: none for a usual day. */
    const ofWeek = (date: string) => {
      const kind = WEEK[weekdayOf(date)]!;
      return kind === 'normal' ? null : kind;
    };

    it('says so, and takes the week from today on the days still at the kind it took, with the same dishes', async () => {
      // A kind set by hand the day after tomorrow, other than the one the week will give it, and a target of its own
      // the day after.
      const byHand = WEEK[weekdayOf(day(2))] === 'training' ? 'rest' : 'training';
      const before = await made({
        startDate: day(-2),
        durationDays: 7,
        dayOverrides: [
          { date: day(2), dayType: byHand },
          { date: day(3), calorieTarget: 2600 },
        ],
      });
      // A plan and a profile that keep no week: nothing moved.
      expect(before.weekMoved).toBe(false);

      await setWeek(WEEK);
      const moved = await read(before);
      expect(moved.weekMoved).toBe(true);
      expect(moved.targetMoved).toBeNull();

      const after = (await retarget(moved)).body as ChangedPlan;

      expect(kindsOf(after)).toEqual(
        before.days.map((planned) =>
          planned.date < day(0)
            ? null
            : planned.date === day(2)
              ? byHand
              : planned.date === day(3)
                ? null
                : ofWeek(planned.date),
        ),
      );
      // The days before today and the day with its own target aim as they did.
      const targets = (plan: MealPlan) => plan.days.map((planned) => planned.calorieTarget);
      expect(targets(after).slice(0, 2)).toEqual(targets(before).slice(0, 2));
      expect(targets(after)[5]).toBe(2600);
      expect(dishes(after)).toEqual(dishes(before));
      expect(after.weekMoved).toBe(false);
      expect((await kept(after)).weekKinds).toEqual(WEEK);
    });

    it('takes the week on a plan whose target was typed for it, which has nothing else to take', async () => {
      const before = await made({
        startDate: day(0),
        durationDays: 7,
        calorieTargetOverride: 2100,
      });
      expect((await retarget(before, 409)).body.error).toBe('PLAN_TARGET_TYPED');

      await setWeek(WEEK);
      const after = (await retarget(await read(before))).body as ChangedPlan;

      expect(kindsOf(after)).toEqual(before.days.map((planned) => ofWeek(planned.date)));
      expect(after.weekMoved).toBe(false);
    });
  });
});
