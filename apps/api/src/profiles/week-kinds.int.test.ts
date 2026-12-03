// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { DiaryDay, Profile, WeekKinds } from '@diet-app/shared';
import { weekdayOf } from '@diet-app/shared';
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
});
