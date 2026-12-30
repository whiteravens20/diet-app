// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  dayAfter,
  DIARY_DAYS_BACK,
  type DiaryExport,
  type DiaryDay,
  type Expenditure,
  type Profile,
  type WeekSummary,
} from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

const DAY_MS = 86_400_000;

describe("what a profile's diary and weights come to", () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;
  // The server's day, which a client may name as its own.
  const today = new Date().toISOString().slice(0, 10);
  const daysAgo = (days: number) => dayAfter(today, -days);

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    user = await aUser(t);
    // 37 years, 190 cm, 91 kg, sedentary, half a kilogram a week: maintenance 2685, target 2135.
    profile = await aProfile(t, user, {
      age: 37,
      heightCm: 190,
      weightKg: 91,
      activityLevel: 'sedentary',
      weeklyLossTarget: '0.5',
    });
    // Set up two months ago, on the diet it has now.
    await begunAgo(60);
  });

  /** As if the profile had been set up so many days ago, its target written down from then. */
  const begunAgo = async (days: number) => {
    await t.prisma.profile.update({
      where: { id: profile.id },
      data: { createdAt: new Date(daysAgo(days)) },
    });
    await t.prisma.profileTarget.updateMany({
      where: { profileId: profile.id },
      data: { from: new Date(daysAgo(days)) },
    });
  };

  const eat = (date: string, calories: number) =>
    t
      .http()
      .post('/api/diary/entries')
      .set(as(user))
      .set('X-Client-Date', today)
      .send({
        profileId: profile.id,
        date,
        mealType: 'lunch',
        kind: 'meal',
        name: 'Obiad',
        // A fifth of the energy from protein, three tenths from fat, half from carbohydrate.
        nutrition: {
          calories,
          protein: Math.round((calories * 0.2) / 4),
          fat: Math.round((calories * 0.3) / 9),
          carbs: Math.round((calories * 0.5) / 4),
        },
      })
      .expect(201);
  /** A weight noted so many days back, written as the log keeps it; the profile's own weight stays 91 kg. */
  const weigh = (days: number, kg: number) =>
    t.prisma.weightEntry.create({
      data: { profileId: profile.id, kg, recordedAt: new Date(Date.now() - days * DAY_MS) },
    });
  const get = async <T>(path: string): Promise<T> =>
    (await t.http().get(path).set(as(user)).set('X-Client-Date', today).expect(200)).body as T;
  const act = (what: 'accept' | 'later' | 'drop', expected = 200) =>
    t
      .http()
      .post(`/api/diary/expenditure/${what}`)
      .set(as(user))
      .set('X-Client-Date', today)
      .send({ profileId: profile.id })
      .expect(expected);
  const expenditure = () => get<Expenditure>(`/api/diary/expenditure?profileId=${profile.id}`);
  /** As if the last working out were a week and a day old: the next asking works it out again. */
  const outOfDate = () =>
    t.prisma.profile.update({
      where: { id: profile.id },
      data: { expenditureCheckedOn: new Date(daysAgo(8)) },
    });
  /**
   * Fifteen days eaten at 2400 kcal a day, the last `inPart` of them written at 1600 (three quarters of the target),
   * and four weeks of weights falling half a kilogram a week to 91 kg.
   */
  const weeksAt2400 = async (inPart = 0) => {
    for (let days = 1; days <= 15; days++) await eat(daysAgo(days), days <= inPart ? 1600 : 2400);
    for (const days of [27, 20, 13, 6, 1]) await weigh(days, 91 + days / 14);
  };
  /** The profile's diet changed so many days ago, to low-carb: its target written down from then. */
  const dietChangedAgo = async (days: number) => {
    const row = await t.prisma.profileTarget.findFirstOrThrow({ where: { profileId: profile.id } });
    await t.prisma.profileTarget.create({
      data: {
        profileId: profile.id,
        from: new Date(daysAgo(days)),
        target: { ...(row.target as object), dietType: 'low_carb' },
      },
    });
  };

  describe('the week in sum', () => {
    it('averages the days that count against their targets, and names the empty ones', async () => {
      for (const [days, kcal] of [
        [1, 2135],
        [2, 2135],
        [3, 2400],
        [5, 2000],
        [7, 2200],
      ] as const)
        await eat(daysAgo(days), kcal);

      const week = await get<WeekSummary>(`/api/diary/week?profileId=${profile.id}`);
      expect(week).toMatchObject({ from: daysAgo(7), to: daysAgo(1), counted: 5, empty: 2 });
      expect(week.eaten?.calories).toBe(2174);
      expect(week.target?.calories).toBe(2135);
      // 2400 is more than a tenth over 2135; the rest are within it.
      expect(week.withinTarget).toBe(4);
    });

    it('says where the weights lead, and when they reach the target weight at this pace', async () => {
      await t.prisma.profile.update({ where: { id: profile.id }, data: { targetWeightKg: 85 } });
      for (const days of [27, 20, 13, 6]) await weigh(days, 91 + (days - 6) / 14 + 0.5);

      const { weight } = await get<WeekSummary>(`/api/diary/week?profileId=${profile.id}`);
      expect(weight.kgPerWeek).toBeCloseTo(-0.5, 1);
      expect(weight.targetKg).toBe(85);
      // About 6 kg to go at half a kilogram a week: some twelve weeks after yesterday.
      const ahead = (Date.parse(weight.reachesTargetOn!) - Date.parse(daysAgo(1))) / DAY_MS;
      expect(ahead).toBeGreaterThan(75);
      expect(ahead).toBeLessThan(95);
    });

    it('counts the days between the first weight and the last, whatever the hour of each', async () => {
      const noted = async (days: number, hour: string, kg: number) =>
        t.prisma.weightEntry.create({
          data: { profileId: profile.id, kg, recordedAt: new Date(`${daysAgo(days)}T${hour}:00Z`) },
        });
      // From the evening of a day to a morning thirteen days and a half later: the fourteenth day after it.
      await noted(15, '20:00', 91);
      await noted(8, '08:00', 90.5);
      await noted(1, '08:00', 90);

      const { weight } = await get<WeekSummary>(`/api/diary/week?profileId=${profile.id}`);
      expect(weight.kgPerWeek).toBeCloseTo(-0.52, 1);

      // One day fewer is not enough.
      await t.prisma.weightEntry.deleteMany({ where: { profileId: profile.id, kg: 91 } });
      await noted(14, '20:00', 91);
      expect(
        (await get<WeekSummary>(`/api/diary/week?profileId=${profile.id}`)).weight.kgPerWeek,
      ).toBeNull();
    });

    it('tells a target weight that is far off at this pace from one the weights lead away from', async () => {
      // A tenth of a kilogram a week, down to 90.9 kg.
      for (const days of [27, 20, 13, 6]) await weigh(days, 90.9 + (days - 6) / 70);
      const at = async (targetWeightKg: number) => {
        await t.prisma.profile.update({ where: { id: profile.id }, data: { targetWeightKg } });
        return (await get<WeekSummary>(`/api/diary/week?profileId=${profile.id}`)).weight;
      };

      // Some 200 weeks to go, where a day is named for no more than two years.
      expect(await at(70)).toMatchObject({ reachesTargetOn: null, targetOutOfSight: true });
      expect(await at(95)).toMatchObject({ reachesTargetOn: null, targetOutOfSight: false });
      expect(await at(88)).toMatchObject({
        reachesTargetOn: expect.any(String),
        targetOutOfSight: false,
      });
    });

    it('says how many weeks before or after the day of the target weight the line reaches it', async () => {
      await t.prisma.profile.update({ where: { id: profile.id }, data: { targetWeightKg: 85 } });
      for (const days of [27, 20, 13, 6]) await weigh(days, 91 + (days - 6) / 14 + 0.5);
      const reaches = (await get<WeekSummary>(`/api/diary/week?profileId=${profile.id}`)).weight
        .reachesTargetOn!;
      const by = async (day: string | null) => {
        await t.prisma.profile.update({
          where: { id: profile.id },
          data: { targetWeightBy: day === null ? null : new Date(day) },
        });
        return (await get<WeekSummary>(`/api/diary/week?profileId=${profile.id}`)).weight;
      };

      expect(await by(dayAfter(reaches, 21))).toMatchObject({
        reachesTargetOn: reaches,
        targetBy: dayAfter(reaches, 21),
        weeksBeforeTargetBy: 3,
      });
      expect((await by(dayAfter(reaches, -15))).weeksBeforeTargetBy).toBe(-2);
      expect((await by(dayAfter(reaches, 3))).weeksBeforeTargetBy).toBe(0);
      expect(await by(null)).toMatchObject({ targetBy: null, weeksBeforeTargetBy: null });
    });

    it('says what the week drank: the days that hold water, their average, and those that reached the target', async () => {
      const drink = (day: string, ml: number) =>
        t.prisma.waterEntry.create({ data: { profileId: profile.id, day: new Date(day), ml } });
      await drink(daysAgo(1), 1200);
      await drink(daysAgo(1), 800);
      await drink(daysAgo(2), 1500);
      await drink(daysAgo(3), 2500);
      // Today is not in the week, nor is the day before its first.
      await drink(today, 3000);
      await drink(daysAgo(8), 3000);

      const { water } = await get<WeekSummary>(`/api/diary/week?profileId=${profile.id}`);
      expect(water).toEqual({ counted: 3, averageMl: 2000, target: 2000, reached: 2 });

      // A profile that does not track water hears nothing of it, what it drank kept all the same.
      await t.prisma.profile.update({ where: { id: profile.id }, data: { waterTracking: false } });
      expect((await get<WeekSummary>(`/api/diary/week?profileId=${profile.id}`)).water).toBeNull();
      expect(await t.prisma.waterEntry.count({ where: { profileId: profile.id } })).toBe(6);
    });

    it('draws no line from too few weights, and goes back a week when asked', async () => {
      await t.prisma.profile.update({
        where: { id: profile.id },
        data: { targetWeightKg: 85, targetWeightBy: new Date('2027-06-30') },
      });
      await weigh(3, 90.5);
      await weigh(1, 90.2);
      const week = await get<WeekSummary>(
        `/api/diary/week?profileId=${profile.id}&to=${daysAgo(8)}`,
      );
      expect(week).toMatchObject({ from: daysAgo(14), to: daysAgo(8), counted: 0, empty: 7 });
      expect(week.eaten).toBeNull();
      expect(week.weight).toEqual({
        kgPerWeek: null,
        targetKg: 85,
        reachesTargetOn: null,
        targetOutOfSight: false,
        targetBy: '2027-06-30',
        weeksBeforeTargetBy: null,
      });
    });
  });

  describe('the diary as its files take it', () => {
    const exported = (from: string, to: string, expected = 200) =>
      t
        .http()
        .get(`/api/diary/export?profileId=${profile.id}&from=${from}&to=${to}`)
        .set(as(user))
        .set('X-Client-Date', today)
        .expect(expected);

    it('gives each day of the span with what it aimed at and ate, its water and weight, and each thing eaten', async () => {
      await eat(daysAgo(2), 1800);
      await eat(daysAgo(2), 300);
      await t.prisma.waterEntry.create({
        data: { profileId: profile.id, day: new Date(daysAgo(2)), ml: 750 },
      });
      await weigh(2, 90.4);

      const file: DiaryExport = (await exported(daysAgo(3), daysAgo(1))).body;

      expect(file.days.map((day) => day.date)).toEqual([daysAgo(3), daysAgo(2), daysAgo(1)]);
      const [before, written, after] = file.days;
      expect(written).toMatchObject({ eaten: { calories: 2100 }, waterMl: 750, weightKg: 90.4 });
      expect(written!.target.calories).toBe(2135);
      expect(before).toMatchObject({ eaten: { calories: 0 }, waterMl: null, weightKg: null });
      expect(after!.target.calories).toBe(2135);
      expect(file.entries).toHaveLength(2);
      expect(file.entries[0]).toMatchObject({
        date: daysAgo(2),
        mealType: 'lunch',
        name: 'Obiad',
        calories: 1800,
        fromPlan: false,
        estimated: false,
      });
    });

    it('refuses a span ahead of today, ending before it begins, or older than the diary keeps', async () => {
      expect((await exported(today, dayAfter(today, 1), 400)).body.issues[0].path).toBe('to');
      expect((await exported(daysAgo(1), daysAgo(3), 400)).body.issues[0].path).toBe('from');
      expect((await exported(daysAgo(DIARY_DAYS_BACK + 1), today, 400)).body.issues[0].path).toBe(
        'from',
      );
      await exported(daysAgo(DIARY_DAYS_BACK), today);
    });
  });

  describe('the days gone, as they aimed', () => {
    /** As if the profile had been made a month ago: its first row of what it aims at is from then. */
    const madeAMonthAgo = () =>
      t.prisma.profileTarget.updateMany({
        where: { profileId: profile.id },
        data: { from: new Date(daysAgo(30)) },
      });
    const day = (date: string) =>
      get<DiaryDay>(`/api/diary/day?profileId=${profile.id}&date=${date}`);

    it("show the profile's meals, with their shares of the day where it shows them, a day gone as it had them", async () => {
      await madeAMonthAgo();
      const change = (parts: object) =>
        t
          .http()
          .patch(`/api/profiles/${profile.id}`)
          .set(as(user))
          .set('X-Client-Date', today)
          .send(parts)
          .expect(200);
      const sum = (meals: DiaryDay['meals']) =>
        meals!.reduce((all, meal) => all + (meal.target ?? 0), 0);
      const types = (meals: DiaryDay['meals']) => meals!.map((meal) => meal.mealType);

      // A record from before the shares: the profile's three meals, each with no share.
      expect((await day(today)).meals).toEqual([
        { mealType: 'breakfast', target: null },
        { mealType: 'lunch', target: null },
        { mealType: 'dinner', target: null },
      ]);

      // Switched on today: the target shared as the planner weighs the slots, 0.25, 0.35 and 0.30 of 0.90 of 2135.
      await change({ mealShares: true });
      const now = await day(today);
      expect(now.meals).toEqual([
        { mealType: 'breakfast', target: 593 },
        { mealType: 'lunch', target: 830 },
        { mealType: 'dinner', target: 712 },
      ]);
      // A day gone keeps what it had: no shares.
      expect((await day(daysAgo(1))).meals!.every((meal) => meal.target === null)).toBe(true);

      // What was switched on is a day gone's from the day it was: a later change of the meals leaves that day as it was.
      await t.prisma.profileTarget.updateMany({
        where: { profileId: profile.id, from: new Date(today) },
        data: { from: new Date(daysAgo(2)) },
      });
      for (const [count, slots] of [
        [2, ['breakfast', 'dinner']],
        [4, ['breakfast', 'lunch', 'dinner', 'snack']],
        [5, ['breakfast', 'second_breakfast', 'lunch', 'snack', 'dinner']],
      ] as const) {
        await change({ mealCount: count });
        const shown = await day(today);
        expect(types(shown.meals)).toEqual(slots);
        expect(sum(shown.meals)).toBe(shown.target.calories);
      }
      expect((await day(daysAgo(1))).meals).toEqual(now.meals);

      // A day with a target of its own shares that one.
      await t
        .http()
        .put('/api/diary/day-setting')
        .set(as(user))
        .set('X-Client-Date', today)
        .send({ profileId: profile.id, date: today, calorieTarget: 1800 })
        .expect((answer) => expect(answer.status).toBeLessThan(300));
      const own = await day(today);
      expect(own.target.calories).toBe(1800);
      expect(sum(own.meals)).toBe(1800);

      // Switched off: the meals stay, with no share.
      await change({ mealShares: false });
      expect((await day(today)).meals!.every((meal) => meal.target === null)).toBe(true);
    });

    it('keep the target they had when a weight logged today moves it', async () => {
      await madeAMonthAgo();
      for (const days of [1, 2, 3]) await eat(daysAgo(days), 2135);
      const before = await get<WeekSummary>(`/api/diary/week?profileId=${profile.id}`);
      expect(before).toMatchObject({ counted: 3, withinTarget: 3 });

      // 70 kg from 91: the profile's target falls from today on.
      await t
        .http()
        .post('/api/weights')
        .set(as(user))
        .set('X-Client-Date', today)
        .send({ profileId: profile.id, kg: 70 })
        .expect(201);

      const after = await get<WeekSummary>(`/api/diary/week?profileId=${profile.id}`);
      expect(after).toMatchObject({ counted: 3, withinTarget: 3 });
      expect(after.target?.calories).toBe(2135);
      expect((await day(daysAgo(1))).target.calories).toBe(2135);
      // Today aims at the profile as it stands.
      expect((await day(today)).target.calories).toBeLessThan(2135 - 100);
    });

    it('are judged by the diet they had when the diet changes', async () => {
      await madeAMonthAgo();
      const yesterday = (await day(daysAgo(1))).target;

      await t
        .http()
        .patch(`/api/profiles/${profile.id}`)
        .set(as(user))
        .set('X-Client-Date', today)
        .send({ dietType: 'keto' })
        .expect(200);

      expect((await day(daysAgo(1))).target).toEqual(yesterday);
      // Keto's carbohydrate is a ceiling of a twentieth of the day: today aims at that.
      expect((await day(today)).target.carbs).toBeLessThan(yesterday.carbs / 4);
    });
  });

  describe('the real expenditure', () => {
    it('says nothing is proposed while there is too little to go by', async () => {
      expect(await expenditure()).toMatchObject({
        state: 'too_little',
        estimate: null,
        maintenance: 2685,
        target: 2135,
        checkedOn: today,
      });
    });

    it('proposes a corrected target, which counts once accepted and leaves once taken away', async () => {
      await weeksAt2400();
      await outOfDate();

      // 2400 eaten a day while the body lost half a kilogram a week: about 2950 used, 265 over the formula.
      const proposed = await expenditure();
      expect(proposed).toMatchObject({
        state: 'proposed',
        estimate: 2950,
        correction: 270,
        days: 15,
        weights: 5,
        held: false,
      });
      expect(proposed.targetCorrected).toBe(2135 + 270);
      const before = await get<{ dailyTarget: number }>(`/api/profiles/${profile.id}/calories`);
      expect(before.dailyTarget).toBe(2135);

      const kept = (await act('accept')).body as Expenditure;
      expect(kept).toMatchObject({ state: 'kept', correction: 270, target: 2405 });
      const after = await get<{ dailyTarget: number }>(`/api/profiles/${profile.id}/calories`);
      expect(after.dailyTarget).toBe(2405);
      expect((await get<Profile>(`/api/profiles/${profile.id}`)).expenditureCorrectionKcal).toBe(
        270,
      );

      // Taken away: the formula's target again, and no proposal for two weeks.
      const dropped = (await act('drop')).body as Expenditure;
      expect(dropped).toMatchObject({
        state: 'later',
        target: 2135,
        laterUntil: dayAfter(today, 14),
      });
      expect((await act('accept', 409)).body.error).toBe('EXPENDITURE_NOTHING_PROPOSED');
    });

    it('proposes no target under what the body uses at rest, and says that it stopped there', async () => {
      // 1800 a day written at a steady weight: a diary kept in part, which the formula's 2685 cannot be.
      for (let days = 1; days <= 15; days++) await eat(daysAgo(days), 1800);
      for (const days of [27, 20, 13, 6, 1]) await weigh(days, 91);
      await outOfDate();

      const { bmr } = await get<{ bmr: number }>(`/api/profiles/${profile.id}/calories`);
      const proposed = await expenditure();
      expect(proposed).toMatchObject({ state: 'proposed', held: true, targetCorrected: bmr });
      expect(proposed.correction).toBeLessThan(0);

      expect((await act('accept')).body).toMatchObject({ state: 'kept', held: true, target: bmr });
      expect(await get(`/api/profiles/${profile.id}/calories`)).toMatchObject({
        dailyTarget: bmr,
        correctionHeld: true,
      });
    });

    it('puts a proposal off for two weeks', async () => {
      await weeksAt2400();
      await outOfDate();
      expect((await expenditure()).state).toBe('proposed');

      expect((await act('later')).body).toMatchObject({
        state: 'later',
        laterUntil: dayAfter(today, 14),
      });
      expect((await expenditure()).state).toBe('later');
    });

    it('counts no day written at less than four fifths of its target', async () => {
      await weeksAt2400(3);
      await outOfDate();

      expect(await expenditure()).toMatchObject({ state: 'too_little', days: 12 });
    });

    it('counts the four weeks before the day, with weights over three of them', async () => {
      for (let days = 1; days <= 30; days++) await eat(daysAgo(days), 2400);
      for (const days of [27, 20, 13, 6, 1]) await weigh(days, 91 + days / 14);
      await outOfDate();
      expect(await expenditure()).toMatchObject({ state: 'proposed', days: 28, weights: 5 });

      // Weights over 19 days: too short a stretch to fit.
      await t.prisma.weightEntry.deleteMany({ where: { profileId: profile.id } });
      for (const days of [20, 13, 6, 1]) await weigh(days, 91 + days / 14);
      await outOfDate();
      expect(await expenditure()).toMatchObject({
        state: 'too_little',
        estimate: null,
        days: 28,
        weights: 4,
      });
    });

    it('counts nothing of the two weeks after a change of diet, nor of the days before it', async () => {
      await weeksAt2400();
      await dietChangedAgo(10);
      await outOfDate();
      expect(await expenditure()).toMatchObject({ state: 'too_little', days: 0, weights: 0 });

      // Changed 20 days ago: the six days from two weeks after count, and their two weights.
      await t.prisma.profileTarget.deleteMany({
        where: { profileId: profile.id, from: new Date(daysAgo(10)) },
      });
      await dietChangedAgo(20);
      await outOfDate();
      expect(await expenditure()).toMatchObject({ state: 'too_little', days: 6, weights: 2 });

      // Changed long before the four weeks: every day counts.
      await t.prisma.profileTarget.deleteMany({
        where: { profileId: profile.id, from: new Date(daysAgo(20)) },
      });
      await dietChangedAgo(45);
      await outOfDate();
      expect(await expenditure()).toMatchObject({ state: 'proposed', days: 15, weights: 5 });
    });

    it("counts a profile's start as a change of diet", async () => {
      await weeksAt2400();
      await begunAgo(20);
      await outOfDate();

      expect(await expenditure()).toMatchObject({ state: 'too_little', days: 6, weights: 2 });
    });

    it('proposes nothing while the weight changes faster than a hundredth of the body a week, either way', async () => {
      for (let days = 1; days <= 15; days++) await eat(daysAgo(days), 2400);
      // Falling 1.4 kg a week to 91 kg, over the 0.91 kg a hundredth of it is.
      for (const days of [27, 20, 13, 6, 1]) await weigh(days, 91 + (1.4 * days) / 7);
      await outOfDate();
      expect(await expenditure()).toMatchObject({
        state: 'too_fast',
        kgPerWeek: -1.4,
        correction: null,
        targetCorrected: null,
      });
      expect((await act('accept', 409)).body.error).toBe('EXPENDITURE_NOTHING_PROPOSED');

      // Rising a kilogram a week.
      await t.prisma.weightEntry.deleteMany({ where: { profileId: profile.id } });
      for (const days of [27, 20, 13, 6, 1]) await weigh(days, 91 - days / 7);
      await outOfDate();
      expect(await expenditure()).toMatchObject({ state: 'too_fast', kgPerWeek: 1 });

      // Falling 0.84 kg a week, within a hundredth: proposed.
      await t.prisma.weightEntry.deleteMany({ where: { profileId: profile.id } });
      for (const days of [27, 20, 13, 6, 1]) await weigh(days, 91 + (0.84 * days) / 7);
      await outOfDate();
      expect(await expenditure()).toMatchObject({ state: 'proposed', kgPerWeek: -0.84 });
    });

    it('is worked out once a week, not on every asking', async () => {
      expect((await expenditure()).state).toBe('too_little');
      await weeksAt2400();

      expect(await expenditure()).toMatchObject({ state: 'too_little', days: 0, checkedOn: today });
      await outOfDate();
      expect((await expenditure()).state).toBe('proposed');
    });
  });
});
