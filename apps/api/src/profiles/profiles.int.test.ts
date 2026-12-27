// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  DEFAULT_PROFILES_PER_ACCOUNT,
  type CalorieCalculation,
  type Profile,
} from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aProfile, aUser, as, race, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { ProfilesService } from './profiles.service.js';

describe('changing a profile', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;
  let rice: string;
  let oats: string;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
    rice = (await t.prisma.ingredient.findFirstOrThrow({ where: { slug: 'white-rice' } })).id;
    oats = (await t.prisma.ingredient.findFirstOrThrow({ where: { slug: 'rolled-oats' } })).id;
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    user = await aUser(t);
    // A profile that is nowhere at its defaults, so that a default put back would show.
    profile = await aProfile(t, user, {
      name: 'Anna',
      sex: 'female',
      activityLevel: 'active',
      dietType: 'vegan',
      weeklyLossTarget: null,
      manualCalorieTarget: 2100,
      mealCount: 5,
      weightReminderCadence: 'off',
      preferences: {
        favoriteIngredientIds: [rice],
        excludedIngredientIds: [oats],
        allergens: ['peanuts', 'fish'],
        dislikedIngredientIds: ['7b0e6a52-0d0a-4d6f-9d3e-3f5f0a1b2c3d'],
        preferredCuisines: ['asian', 'polish'],
        maxConsecutiveDaysSameMeal: 4,
        maxTimesPerWeekSameMeal: 5,
        maxMealsPerDaySameKind: 3,
        maxMealsPerWeekSameKind: 10,
        kindLimits: [{ kind: 'eggs', perDay: 1, perWeek: null }],
        inventoryBiasResetEvery: 9,
      },
    });
  });

  /** `from` without some of its parts. */
  const without = (from: object, ...parts: string[]): Record<string, unknown> =>
    Object.fromEntries(Object.entries(from).filter(([part]) => !parts.includes(part)));
  /** What a client that shows every part of the profile sends back. */
  const whole = (): Record<string, unknown> =>
    without(profile, 'id', 'userId', 'createdAt', 'updatedAt');
  const put = (body: Record<string, unknown>) =>
    t.http().put(`/api/profiles/${profile.id}`).set(as(user)).send(body);
  const patch = (body: unknown) =>
    t
      .http()
      .patch(`/api/profiles/${profile.id}/preferences`)
      .set(as(user))
      .send(body as object);
  const stored = async (): Promise<Profile> =>
    (await t.http().get(`/api/profiles/${profile.id}`).set(as(user)).expect(200)).body;

  describe('as a whole', () => {
    it('takes every part of it, and changes what was sent', async () => {
      const changed: Profile = (
        await put({
          ...whole(),
          name: 'Anna K.',
          weightKg: 61.5,
          weightReminderCadence: 'daily',
        }).expect(200)
      ).body;

      expect(changed).toMatchObject({
        name: 'Anna K.',
        weightKg: 61.5,
        weightReminderCadence: 'daily',
        dietType: 'vegan',
        mealCount: 5,
      });
      expect(changed.preferences).toEqual(profile.preferences);
    });

    it.each([
      'name',
      'age',
      'sex',
      'heightCm',
      'weightKg',
      'activityLevel',
      'dietType',
      'weeklyLossTarget',
      'manualCalorieTarget',
      'mealCount',
      'weightReminderCadence',
      'customMacroSplit',
      'targetWeightKg',
      'preferences',
    ])('refuses a profile without its %s, and puts nothing back to a default', async (part) => {
      const refused = await put(without(whole(), part)).expect(400);

      expect(refused.body.error).toBe('VALIDATION_FAILED');
      expect(refused.body.issues[0].path).toBe(part);
      expect(await stored()).toEqual(profile);
    });

    it('refuses preferences that are not whole', async () => {
      const refused = await put({
        ...whole(),
        preferences: without(profile.preferences, 'allergens'),
      }).expect(400);

      expect(refused.body.issues[0].path).toBe('preferences.allergens');
      expect((await stored()).preferences.allergens).toEqual(['peanuts', 'fish']);
    });

    it('still gives a new profile what it leaves out', async () => {
      await t.prisma.profile.delete({ where: { id: profile.id } });

      const made: Profile = (
        await t
          .http()
          .post('/api/profiles')
          .set(as(user))
          .send({ name: 'New', age: 30, heightCm: 180, weightKg: 80 })
          .expect(201)
      ).body;

      expect(made).toMatchObject({
        sex: null,
        activityLevel: 'moderate',
        dietType: 'balanced',
        weeklyLossTarget: '0.5',
        mealCount: 3,
        weightReminderCadence: 'weekly',
        waterTargetMl: 2000,
        waterTracking: true,
        targetWeightBy: null,
        mealShares: false,
      });
      expect(made.preferences).toMatchObject({
        allergens: [],
        maxConsecutiveDaysSameMeal: 2,
        maxTimesPerWeekSameMeal: 3,
        inventoryBiasResetEvery: 5,
      });
    });
  });

  describe('with its water', () => {
    it('stops tracking water and keeps its target, and a client that sends no word of it leaves it as it is', async () => {
      const off: Profile = (await put({ ...whole(), waterTracking: false }).expect(200)).body;
      expect(off).toMatchObject({ waterTracking: false, waterTargetMl: profile.waterTargetMl });

      await put(without(whole(), 'waterTracking')).expect(200);
      expect((await stored()).waterTracking).toBe(false);

      await put({ ...whole(), waterTracking: true }).expect(200);
      expect((await stored()).waterTracking).toBe(true);
    });
  });

  describe('with a weight to work towards', () => {
    it('keeps the weight, in kilograms, and gives it up again', async () => {
      const set: Profile = (await put({ ...whole(), targetWeightKg: 62.5 }).expect(200)).body;
      const cleared: Profile = (await put({ ...whole(), targetWeightKg: null }).expect(200)).body;

      expect(set.targetWeightKg).toBe(62.5);
      expect(cleared.targetWeightKg).toBeNull();
    });

    it.each([29, 401])('refuses %d kg, which no weight of a profile is', async (kg) => {
      const refused = await put({ ...whole(), targetWeightKg: kg }).expect(400);

      expect(refused.body.issues[0].path).toBe('targetWeightKg');
      expect((await stored()).targetWeightKg).toBeNull();
    });

    it('keeps the day it is to be weighed by, leaves it to a client that sends none and gives it up again', async () => {
      const set: Profile = (
        await put({ ...whole(), targetWeightKg: 62.5, targetWeightBy: '2027-03-01' }).expect(200)
      ).body;
      // A client from before the day sends every other part, and nothing of it.
      const left: Profile = (
        await put(without(set, 'id', 'userId', 'createdAt', 'updatedAt', 'targetWeightBy')).expect(
          200,
        )
      ).body;
      const cleared: Profile = (await put({ ...whole(), targetWeightBy: null }).expect(200)).body;

      expect(set.targetWeightBy).toBe('2027-03-01');
      expect(left.targetWeightBy).toBe('2027-03-01');
      expect(cleared.targetWeightBy).toBeNull();
    });

    it('keeps the shares of the meals switched on, and leaves them to a client that sends none', async () => {
      const on: Profile = (await put({ ...whole(), mealShares: true }).expect(200)).body;
      const left: Profile = (
        await put(without(on, 'id', 'userId', 'createdAt', 'updatedAt', 'mealShares')).expect(200)
      ).body;

      expect(on.mealShares).toBe(true);
      expect(left.mealShares).toBe(true);
      expect((await put({ ...whole(), mealShares: false }).expect(200)).body.mealShares).toBe(
        false,
      );
    });

    it.each(['2027-02-30', '1999-12-31', '2027-3-1'])(
      'refuses %s, which is no day the application is for',
      async (day) => {
        const refused = await put({ ...whole(), targetWeightBy: day }).expect(400);

        expect(refused.body.issues[0].path).toBe('targetWeightBy');
        expect((await stored()).targetWeightBy).toBeNull();
      },
    );

    it('is made with the day it is to be weighed by', async () => {
      await t.prisma.profile.delete({ where: { id: profile.id } });

      const made: Profile = (
        await t
          .http()
          .post('/api/profiles')
          .set(as(user))
          .send({
            name: 'New',
            age: 30,
            heightCm: 180,
            weightKg: 80,
            targetWeightKg: 74,
            targetWeightBy: '2027-06-30',
          })
          .expect(201)
      ).body;

      expect(made).toMatchObject({ targetWeightKg: 74, targetWeightBy: '2027-06-30' });
      expect(
        (await t.http().get(`/api/profiles/${made.id}`).set(as(user)).expect(200)).body
          .targetWeightBy,
      ).toBe('2027-06-30');
    });
  });

  describe('to the custom diet', () => {
    const OWN = { protein: 30, fat: 40, carbs: 30 };

    it('is refused without the split the profile aims at, and stays on its diet', async () => {
      const refused = await put({ ...whole(), dietType: 'custom' }).expect(400);

      expect(refused.body.issues[0].path).toBe('customMacroSplit');
      expect((await stored()).dietType).toBe('vegan');
    });

    it.each([
      ['does not add up to a hundred', { protein: 30, fat: 40, carbs: 40 }],
      ['gives protein less than a diet needs', { protein: 5, fat: 45, carbs: 50 }],
      ['is not in whole per cent', { protein: 30.5, fat: 39.5, carbs: 30 }],
    ])('is refused with a split that %s', async (_why, split) => {
      const refused = await put({ ...whole(), dietType: 'custom', customMacroSplit: split }).expect(
        400,
      );

      expect(refused.body.error).toBe('VALIDATION_FAILED');
      expect(refused.body.issues[0].path).toMatch(/^customMacroSplit/);
      expect((await stored()).customMacroSplit).toBeNull();
    });

    it("takes the split, and the profile's target is split by it", async () => {
      const changed: Profile = (
        await put({ ...whole(), dietType: 'custom', customMacroSplit: OWN }).expect(200)
      ).body;
      const calories = (
        await t.http().get(`/api/profiles/${profile.id}/calories`).set(as(user)).expect(200)
      ).body;

      expect(changed).toMatchObject({ dietType: 'custom', customMacroSplit: OWN });
      // The typed target of 2,100 kcal: 630, 840 and 630 of them, at four, nine and four a gram.
      expect(calories).toMatchObject({
        dailyTarget: 2100,
        targetMacros: { protein: 158, fat: 93, carbs: 158 },
      });
    });

    it('keeps the split for a profile that goes to another diet, where it changes nothing', async () => {
      await put({ ...whole(), dietType: 'custom', customMacroSplit: OWN }).expect(200);
      const vegan = (
        await t.http().get(`/api/profiles/${profile.id}/calories`).set(as(user)).expect(200)
      ).body.targetMacros;
      const back: Profile = (
        await put({ ...whole(), dietType: 'vegan', customMacroSplit: OWN }).expect(200)
      ).body;
      const calories = (
        await t.http().get(`/api/profiles/${profile.id}/calories`).set(as(user)).expect(200)
      ).body;

      expect(back).toMatchObject({ dietType: 'vegan', customMacroSplit: OWN });
      expect(calories.targetMacros).not.toEqual(vegan);
      // 20 %, 28 % and 52 % of 2,100 kcal: the vegan diet's own split.
      expect(calories.targetMacros).toEqual({
        protein: 105,
        fat: 65,
        carbs: 273,
        carbsFloor: null,
        fatCeiling: null,
      });
    });

    it('is where a new profile can begin', async () => {
      const made = await t
        .http()
        .post('/api/profiles')
        .set(as(user))
        .send({
          name: 'Second',
          age: 30,
          heightCm: 180,
          weightKg: 80,
          dietType: 'custom',
          customMacroSplit: OWN,
        })
        .expect(201);
      const refused = await t
        .http()
        .post('/api/profiles')
        .set(as(user))
        .send({ name: 'Third', age: 30, heightCm: 180, weightKg: 80, dietType: 'custom' })
        .expect(400);

      expect(made.body.customMacroSplit).toEqual(OWN);
      expect(refused.body.issues[0].path).toBe('customMacroSplit');
    });
  });

  describe('in some of its preferences', () => {
    it('changes what was sent and leaves the rest of the profile as it is', async () => {
      const changed: Profile = (await patch({ allergens: ['gluten'] }).expect(200)).body;

      expect(changed.preferences).toEqual({ ...profile.preferences, allergens: ['gluten'] });
      expect({ ...changed, preferences: null, updatedAt: null }).toEqual({
        ...profile,
        preferences: null,
        updatedAt: null,
      });
    });

    it('takes several at once, and an empty list for a list that is emptied', async () => {
      const changed: Profile = (
        await patch({
          favoriteIngredientIds: [],
          excludedIngredientIds: [rice, oats],
          kindLimits: [{ kind: 'fish', perDay: null, perWeek: 3 }],
        }).expect(200)
      ).body;

      expect(changed.preferences).toEqual({
        ...profile.preferences,
        favoriteIngredientIds: [],
        excludedIngredientIds: [rice, oats],
        kindLimits: [{ kind: 'fish', perDay: null, perWeek: 3 }],
      });
    });

    it.each([
      ['nothing', {}, ''],
      ['a preference there is not', { allergens: [], spiceLevel: 3 }, ''],
      ['an allergen there is not', { allergens: ['gluten', 'kryptonite'] }, 'allergens.1'],
      [
        'an ingredient that is no id',
        { favoriteIngredientIds: ['rice'] },
        'favoriteIngredientIds.0',
      ],
      [
        'more ingredients than a profile holds',
        {
          excludedIngredientIds: Array.from(
            { length: 201 },
            (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
          ),
        },
        'excludedIngredientIds',
      ],
      [
        "a food to rather not eat that is no ingredient's id",
        { dislikedIngredientIds: ['liver'] },
        'dislikedIngredientIds.0',
      ],
      [
        'a cuisine the application does not know',
        { preferredCuisines: ['asian', 'martian'] },
        'preferredCuisines.1',
      ],
      ['a limit outside its range', { maxTimesPerWeekSameMeal: 0 }, 'maxTimesPerWeekSameMeal'],
    ])('refuses %s, and changes nothing', async (_name, body, part) => {
      const refused = await patch(body).expect(400);

      expect(refused.body.error).toBe('VALIDATION_FAILED');
      expect(refused.body.issues[0].path).toBe(part);
      expect(await stored()).toEqual(profile);
    });

    it('gives a profile from before preferences were kept the ones a new profile starts with, and the change', async () => {
      await t.prisma.profilePreference.deleteMany({ where: { profileId: profile.id } });

      const changed: Profile = (await patch({ allergens: ['soy'] }).expect(200)).body;

      expect(changed.preferences).toMatchObject({
        allergens: ['soy'],
        favoriteIngredientIds: [],
        maxConsecutiveDaysSameMeal: 2,
        maxTimesPerWeekSameMeal: 3,
      });
    });
  });

  describe('in some of its parts', () => {
    const change = (body: unknown, of: Profile = profile, by: TestUser = user) =>
      t
        .http()
        .patch(`/api/profiles/${of.id}`)
        .set(as(by))
        .send(body as object);
    const OWN = { protein: 30, fat: 40, carbs: 30 };

    it('changes what was sent and leaves every other part as it is, its preferences too', async () => {
      const changed: Profile = (await change({ weightKg: 72.5, mealCount: 3 }).expect(200)).body;

      expect(changed).toMatchObject({ weightKg: 72.5, mealCount: 3 });
      expect({ ...changed, weightKg: null, mealCount: null, updatedAt: null }).toEqual({
        ...profile,
        weightKg: null,
        mealCount: null,
        updatedAt: null,
      });
      expect(await stored()).toEqual(changed);
    });

    it('keeps the day the target weight is to be weighed by alone, and gives it up again', async () => {
      const set: Profile = (await change({ targetWeightBy: '2027-03-01' }).expect(200)).body;

      expect(set.targetWeightBy).toBe('2027-03-01');
      expect({ ...set, targetWeightBy: null, updatedAt: null }).toEqual({
        ...profile,
        updatedAt: null,
      });
      expect(await stored()).toEqual(set);
      const cleared: Profile = (await change({ targetWeightBy: null }).expect(200)).body;
      expect(cleared.targetWeightBy).toBeNull();
      expect((await stored()).targetWeightBy).toBeNull();
    });

    it('takes back no preference changed while it was on its way, as a form that keeps each change sends them', async () => {
      // The form was opened on the profile as it was; an allergen is ticked below it, then a field of the form is left.
      await patch({ allergens: ['gluten'] }).expect(200);
      await change({ name: 'Anna B.' }).expect(200);

      const now = await stored();
      expect(now.name).toBe('Anna B.');
      expect(now.preferences).toEqual({ ...profile.preferences, allergens: ['gluten'] });
    });

    it('takes back no target of its own another device set since the profile was read', async () => {
      await change({ dietType: 'custom', customMacroSplit: OWN, customProteinPerKg: 1.6 }).expect(
        200,
      );
      const grams = { protein: 120, fat: 70, carbs: 220 };
      const profiles = t.app.get(ProfilesService) as unknown as {
        load: (userId: string, id: string) => Promise<unknown>;
      };
      const read = profiles.load.bind(profiles);
      const reading = vi.spyOn(profiles, 'load').mockImplementationOnce(async (userId, id) => {
        const row = await read(userId, id);
        await change({ macroGrams: grams, customProteinPerKg: 1.8 }).expect(200);
        return row;
      });
      try {
        await change({ name: 'Anna B.' }).expect(200);
      } finally {
        reading.mockRestore();
      }

      expect(await stored()).toMatchObject({
        name: 'Anna B.',
        macroGrams: grams,
        customProteinPerKg: 1.8,
      });
    });

    it('is refused for the custom diet without a split, and changes nothing', async () => {
      const refused = await change({ dietType: 'custom', name: 'Anna B.' }).expect(400);

      expect(refused.body.error).toBe('VALIDATION_FAILED');
      expect(refused.body.issues[0].path).toBe('customMacroSplit');
      expect(await stored()).toEqual(profile);
    });

    it('takes the custom diet with its split, and later on the split the profile kept', async () => {
      await change({ dietType: 'custom', customMacroSplit: OWN }).expect(200);
      await change({ dietType: 'vegan' }).expect(200);
      const back: Profile = (await change({ dietType: 'custom' }).expect(200)).body;

      expect(back).toMatchObject({ dietType: 'custom', customMacroSplit: OWN });
    });

    it('refuses the split taken away from a profile on the custom diet', async () => {
      await change({ dietType: 'custom', customMacroSplit: OWN }).expect(200);

      const refused = await change({ customMacroSplit: null }).expect(400);

      expect(refused.body.issues[0].path).toBe('customMacroSplit');
      expect((await stored()).customMacroSplit).toEqual(OWN);
    });

    it.each([
      ['nothing', {}, ''],
      ['a part out of its bounds', { weightKg: 12 }, 'weightKg'],
      ['preferences, which have a change of their own', { preferences: { allergens: [] } }, ''],
      ['what a profile has no part of', { colour: 'green' }, ''],
    ])('refuses a change of %s', async (_what, body, path) => {
      const refused = await change(body).expect(400);

      expect(refused.body.error).toBe('VALIDATION_FAILED');
      if (path) expect(refused.body.issues[0].path).toBe(path);
      expect(await stored()).toEqual(profile);
    });

    it('takes a word about losing weight from a client of before, and keeps nothing of it', async () => {
      await change({ age: 16 }).expect(200);
      const given: Profile = (await change({ acknowledgeRisk: true }).expect(200)).body;

      expect(given).not.toHaveProperty('riskAcknowledgedAt');
      expect(given).toEqual({ ...(await stored()), updatedAt: given.updatedAt });
    });

    it('refuses a typed target under the least this body may be given, and takes one at it', async () => {
      const refused = await change({ manualCalorieTarget: 1199 }).expect(400);
      expect(refused.body.error).toBe('VALIDATION_FAILED');
      expect(refused.body.issues[0]).toMatchObject({
        path: 'manualCalorieTarget',
        code: 'too_small',
        minimum: 1200,
      });
      expect(refused.body.issues[0].message).toContain('1200 kcal');

      expect(
        (await change({ manualCalorieTarget: 1200 }).expect(200)).body.manualCalorieTarget,
      ).toBe(1200);
    });

    it('keeps a typed target from before the least while other parts change, sent back whole or not', async () => {
      await t.prisma.profile.update({
        where: { id: profile.id },
        data: { manualCalorieTarget: 1000 },
      });

      expect((await change({ weightKg: 79 }).expect(200)).body.manualCalorieTarget).toBe(1000);
      profile = await stored();
      expect(
        (await put({ ...whole(), activityLevel: 'light' }).expect(200)).body.manualCalorieTarget,
      ).toBe(1000);
      // Typed again, it is held to the least.
      expect((await change({ manualCalorieTarget: 1100 }).expect(400)).body.error).toBe(
        'VALIDATION_FAILED',
      );
    });

    it('lets a body whose maintenance is under 1200 kcal type its maintenance', async () => {
      // 85 years, 150 cm, 45 kg, sedentary: maintenance 1123.
      await change({
        age: 85,
        sex: 'female',
        heightCm: 150,
        weightKg: 45,
        activityLevel: 'sedentary',
      }).expect(200);

      expect(
        (await change({ manualCalorieTarget: 1123 }).expect(200)).body.manualCalorieTarget,
      ).toBe(1123);
      expect(
        (await change({ manualCalorieTarget: 1122 }).expect(400)).body.issues[0].message,
      ).toContain('1123 kcal');
    });

    it("is not for another account's profile", async () => {
      const other = await aUser(t);

      const refused = await change({ name: 'Mine now' }, profile, other).expect(404);

      expect(refused.body.error).toBe('PROFILE_NOT_FOUND');
      expect(await stored()).toEqual(profile);
    });
  });

  it('keeps a choice of neither of the two, and works it out as where nothing is said', async () => {
    const body = { name: 'Another', age: 30, heightCm: 180, weightKg: 80 };
    await t.prisma.profile.deleteMany({ where: { userId: user.id } });

    const chosen = await t
      .http()
      .post('/api/profiles')
      .set(as(user))
      .send({ ...body, sex: 'non_binary' })
      .expect(201);
    const unsaid = await t
      .http()
      .post('/api/profiles')
      .set(as(user))
      .send({ ...body, name: 'Unsaid', sex: null })
      .expect(201);

    expect(chosen.body.sex).toBe('non_binary');
    const read = await t.http().get(`/api/profiles/${chosen.body.id}`).set(as(user)).expect(200);
    expect(read.body.sex).toBe('non_binary');
    expect(chosen.body.calorieTarget).toEqual(unsaid.body.calorieTarget);
  });

  it('is one of as many as an account may have, however many more are asked for together', async () => {
    const another = { name: 'Another', age: 30, sex: 'male', heightCm: 180, weightKg: 80 };

    const answers = await race(DEFAULT_PROFILES_PER_ACCOUNT + 3, () =>
      t.http().post('/api/profiles').set(as(user)).send(another),
    );

    const made = answers.flatMap((answer) => (answer.status === 'fulfilled' ? [answer.value] : []));
    expect(made).toHaveLength(DEFAULT_PROFILES_PER_ACCOUNT + 3);
    // The account has one already.
    expect(made.filter((answer) => answer.status === 201)).toHaveLength(
      DEFAULT_PROFILES_PER_ACCOUNT - 1,
    );
    expect(
      new Set(
        made
          .filter((answer) => answer.status !== 201)
          .map((answer) => `${answer.status} ${answer.body.error}`),
      ),
    ).toEqual(new Set(['409 PROFILE_LIMIT_REACHED']));
    expect(await t.prisma.profile.count({ where: { userId: user.id } })).toBe(
      DEFAULT_PROFILES_PER_ACCOUNT,
    );
  });
  it.each(['meatlessBreakfasts', 'sweetBreakfasts'] as const)(
    'keeps %s where a whole profile from a client of before leaves them out',
    async (setting) => {
      await patch({ [setting]: true }).expect(200);
      // What a client from before the setting sends: every other preference.
      const older: Record<string, unknown> = { ...(await stored()).preferences };
      delete older[setting];

      await put({ ...whole(), preferences: older }).expect(200);

      expect((await stored()).preferences[setting]).toBe(true);
    },
  );

  describe('with grams that stand', () => {
    // 150 g of protein, 70 g of fat, 220 g of carbohydrate: 600 + 630 + 880 = 2110 kcal, 1.875 g of protein a kilogram.
    const GRAMS = { protein: 150, fat: 70, carbs: 220 };
    const change = (body: Record<string, unknown>) =>
      t.http().patch(`/api/profiles/${profile.id}`).set(as(user)).send(body);
    const calories = async (): Promise<CalorieCalculation> =>
      (await t.http().get(`/api/profiles/${profile.id}/calories`).set(as(user)).expect(200)).body;
    const issuesOf = (body: { issues?: { path: string; code: string }[] }) =>
      (body.issues ?? []).map((issue) => `${issue.path} ${issue.code}`);

    it('keeps them, and the day aims at them beside the typed target, which says the difference', async () => {
      await change({ macroGrams: GRAMS }).expect(200);

      expect((await stored()).macroGrams).toEqual(GRAMS);
      // Anna types 2100 kcal: the grams stand beside it, 10 kcal over it.
      const typedBeside = await calories();
      expect(typedBeside.dailyTarget).toBe(2100);
      expect(typedBeside.targetMacros).toEqual({ ...GRAMS, carbsFloor: null, fatCeiling: null });
      expect(typedBeside.grams).toMatchObject({ calories: 2110, difference: -10 });

      await change({ manualCalorieTarget: null }).expect(200);
      const alone = await calories();
      expect(alone.dailyTarget).toBe(2110);
      expect(alone.source).toBe('manual_override');
      expect(alone.grams?.difference).toBe(0);

      // At the weight worked towards with a pace left on the profile: the grams set the target, not the pace, so no
      // offer to keep the weight is made, as for a typed target.
      await change({ targetWeightKg: 85, weeklyLossTarget: '0.5' }).expect(200);
      expect((await stored()).targetWeightReached).toBe(false);
      await change({ macroGrams: null }).expect(200);
      expect((await stored()).targetWeightReached).toBe(true);
    });

    it("refuses grams set outside the body's bounds, naming each bound", async () => {
      // 300 g for 80 kg is 3.75 g a kilogram: 240 at most.
      const over = await change({ macroGrams: { ...GRAMS, protein: 300 } }).expect(400);
      expect(issuesOf(over.body)).toEqual(['macroGrams.protein too_big']);
      expect(over.body.issues[0].maximum).toBe(240);
      // 10 g of fat is under three twentieths of 1890 kcal: at least 36 g with these grams.
      const lean = await change({ macroGrams: { protein: 150, fat: 10, carbs: 300 } }).expect(400);
      expect(issuesOf(lean.body)).toEqual(['macroGrams.fat too_small']);
      expect(lean.body.issues[0].minimum).toBe(36);
      // 40 g is 0.5 g a kilogram: at least 64.
      const short = await change({ macroGrams: { protein: 40, fat: 70, carbs: 400 } }).expect(400);
      expect(issuesOf(short.body)).toEqual(['macroGrams.protein too_small']);
      expect(short.body.issues[0].minimum).toBe(64);
      // 1030 kcal is under the 1200 this body may type.
      const little = await change({ macroGrams: { protein: 70, fat: 30, carbs: 120 } }).expect(400);
      expect(issuesOf(little.body)).toEqual(['macroGrams too_small']);
      expect(little.body.issues[0].minimum).toBe(1200);

      expect((await stored()).macroGrams).toBeNull();
    });

    it('stand through a later weight that takes their protein past the bounds, which the target says', async () => {
      await change({ macroGrams: { protein: 200, fat: 70, carbs: 200 } }).expect(200);

      await change({ weightKg: 62 }).expect(200);

      expect((await stored()).macroGrams).toEqual({ protein: 200, fat: 70, carbs: 200 });
      const now = await calories();
      expect(now.targetMacros.protein).toBe(200);
      expect(now.grams).toMatchObject({ proteinPerKg: 3.23, proteinOutside: 'over' });
    });

    it('stay where a whole profile from a client of before leaves them out, and go where a change names the split alone', async () => {
      await change({ macroGrams: GRAMS }).expect(200);

      await put(without(whole(), 'macroGrams')).expect(200);
      expect((await stored()).macroGrams).toEqual(GRAMS);

      await change({ customMacroSplit: { protein: 25, fat: 30, carbs: 45 } }).expect(200);
      expect((await stored()).macroGrams).toBeNull();
    });

    it("stand in for the custom diet's split, which a client that reads the split alone is shown", async () => {
      await change({ dietType: 'custom', macroGrams: GRAMS }).expect(200);

      const kept = await stored();
      expect(kept.dietType).toBe('custom');
      expect(kept.macroGrams).toEqual(GRAMS);
      // 28.4 %, 29.9 % and 41.7 % of 2110 kcal, in whole per cent that add up to a hundred.
      expect(kept.customMacroSplit).toEqual({ protein: 28, fat: 30, carbs: 42 });
    });

    it('are kept on a new profile', async () => {
      await t.prisma.profile.deleteMany({ where: { userId: user.id } });

      const made = await t
        .http()
        .post('/api/profiles')
        .set(as(user))
        .send({ name: 'Ola', age: 35, heightCm: 170, weightKg: 70, macroGrams: GRAMS })
        .expect(201);

      expect((made.body as Profile).macroGrams).toEqual(GRAMS);
    });
  });

  describe('to the diary alone', () => {
    const make = (body: Record<string, unknown>) =>
      t
        .http()
        .post('/api/profiles')
        .set(as(user))
        .send({ name: 'Ewa', age: 40, heightCm: 165, weightKg: 70, ...body });

    it('is a choice a new profile makes, and one that says nothing keeps the planner', async () => {
      await t.prisma.profile.deleteMany({ where: { userId: user.id } });

      const diary = (await make({ diaryOnly: true }).expect(201)).body as Profile;
      const planner = (await make({ name: 'Jan' }).expect(201)).body as Profile;

      expect(diary.diaryOnly).toBe(true);
      expect(planner.diaryOnly).toBe(false);
      expect(
        (await t.prisma.profile.findUniqueOrThrow({ where: { id: diary.id } })).diaryOnly,
      ).toBe(true);
    });

    it('changes nothing else the profile holds, its preferences and its target included, and goes back', async () => {
      const before = await stored();
      const calories = async () =>
        (await t.http().get(`/api/profiles/${profile.id}/calories`).set(as(user)).expect(200)).body;
      const aimed = await calories();

      await t
        .http()
        .patch(`/api/profiles/${profile.id}`)
        .set(as(user))
        .send({ diaryOnly: true })
        .expect(200);

      const after = await stored();
      expect(after.diaryOnly).toBe(true);
      expect(without(after, 'diaryOnly', 'updatedAt')).toEqual(
        without(before, 'diaryOnly', 'updatedAt'),
      );
      expect(await calories()).toEqual(aimed);

      await t
        .http()
        .patch(`/api/profiles/${profile.id}`)
        .set(as(user))
        .send({ diaryOnly: false })
        .expect(200);
      expect((await stored()).diaryOnly).toBe(false);
    });

    it('stays where a whole profile from a client of before leaves it out, and changes where one names it', async () => {
      await t
        .http()
        .patch(`/api/profiles/${profile.id}`)
        .set(as(user))
        .send({ diaryOnly: true })
        .expect(200);

      // What a client from before the choice sends: every other part.
      await put(without(whole(), 'diaryOnly')).expect(200);
      expect((await stored()).diaryOnly).toBe(true);

      await put({ ...whole(), diaryOnly: false }).expect(200);
      expect((await stored()).diaryOnly).toBe(false);
    });

    it('is a yes or a no', async () => {
      await t
        .http()
        .patch(`/api/profiles/${profile.id}`)
        .set(as(user))
        .send({ diaryOnly: 'diary' })
        .expect(400);
      await make({ diaryOnly: 1 }).expect(400);
    });
  });

  describe('a move into keto or low-carb', () => {
    const profilePatch = (body: object) =>
      t.http().patch(`/api/profiles/${profile.id}`).set(as(user)).send(body).expect(200);
    const limits = async () => (await stored()).preferences.labelLimits;

    it('switches on the limits of fibre and saturated fat the profile has not set, once', async () => {
      await profilePatch({ dietType: 'keto' });
      // 2100 kcal typed: a tenth is 210 kcal, 23 g of fat.
      expect(await limits()).toEqual({
        saltAtMost: null,
        fiberAtLeast: 25,
        saturatedFatAtMost: 23,
        sugarsAtMost: null,
      });
      // Turned off on keto it stays off: a change of something else, or to low-carb, switches nothing on.
      await patch({ labelLimits: { saturatedFatAtMost: null } }).expect(200);
      await profilePatch({ mealCount: 4 });
      await profilePatch({ dietType: 'low_carb' });
      expect((await limits()).saturatedFatAtMost).toBeNull();
      // Leaving the diet leaves them as they are.
      await profilePatch({ dietType: 'balanced' });
      expect((await limits()).fiberAtLeast).toBe(25);
    });

    it('keeps a limit the profile has set', async () => {
      await patch({ labelLimits: { fiberAtLeast: 30 } }).expect(200);
      await profilePatch({ dietType: 'low_carb' });
      expect(await limits()).toEqual({
        saltAtMost: null,
        fiberAtLeast: 30,
        saturatedFatAtMost: 23,
        sugarsAtMost: null,
      });
    });

    it('switches them on for a profile made on keto, and for a whole profile sent with the diet, keeping a limit sent with it', async () => {
      // 1800 kcal typed: 20 g.
      const made = await aProfile(t, user, {
        name: 'Ola',
        dietType: 'keto',
        manualCalorieTarget: 1800,
      });
      expect(made.preferences.labelLimits).toEqual({
        saltAtMost: null,
        fiberAtLeast: 25,
        saturatedFatAtMost: 20,
        sugarsAtMost: null,
      });

      const sent: Profile = (
        await put({
          ...whole(),
          dietType: 'low_carb',
          preferences: {
            ...profile.preferences,
            labelLimits: { ...profile.preferences.labelLimits, fiberAtLeast: 32 },
          },
        }).expect(200)
      ).body;
      expect(sent.preferences.labelLimits).toEqual({
        saltAtMost: null,
        fiberAtLeast: 32,
        saturatedFatAtMost: 23,
        sugarsAtMost: null,
      });
    });

    it('takes a change of one limit alone, the others staying as they are', async () => {
      await patch({ labelLimits: { saltAtMost: 5, sugarsAtMost: 60 } }).expect(200);
      await patch({ labelLimits: { saltAtMost: 4 } }).expect(200);
      expect(await limits()).toEqual({
        saltAtMost: 4,
        fiberAtLeast: null,
        saturatedFatAtMost: null,
        sugarsAtMost: 60,
      });
    });
  });
});

describe('the calorie target that figures somebody typed would come to', () => {
  let t: TestApp;
  let user: TestUser;
  const TYPED = { age: 30, sex: 'male', heightCm: 180, weightKg: 80 };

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
  });

  const preview = (body: Record<string, unknown>) =>
    t.http().post('/api/profiles/calories').set(as(user)).send(body);

  it('is worked out as a profile with them would have it, and nothing is kept', async () => {
    const answer = (await preview(TYPED).expect(200)).body.calculation;

    // A basal rate of 1,780 kcal, three fifths more for moderate activity, less the 550 a day that half a kilogram a week takes.
    expect(answer).toMatchObject({
      bmr: 1780,
      maintenance: 2848,
      requestedDeficit: 550,
      dailyTarget: 2298,
      source: 'calculated',
      goalHeld: false,
      warnings: [],
    });
    // A quarter, three tenths and the rest of 2,298 kcal: the balanced diet, which a new profile begins with.
    expect(answer.targetMacros).toEqual({
      protein: 144,
      fat: 77,
      carbs: 259,
      carbsFloor: null,
      fatCeiling: null,
    });
    expect(await t.prisma.profile.count({ where: { userId: user.id } })).toBe(0);

    const made: Profile = (
      await t
        .http()
        .post('/api/profiles')
        .set(as(user))
        .send({ ...TYPED, name: 'Adam' })
        .expect(201)
    ).body;
    expect(
      (await t.http().get(`/api/profiles/${made.id}/calories`).set(as(user)).expect(200)).body,
    ).toEqual(answer);
  });

  it('says what each pace of loss would come to for the same body, a typed target left aside', async () => {
    const answer = (
      await preview({ ...TYPED, weeklyLossTarget: '0.75', manualCalorieTarget: 1900 }).expect(200)
    ).body;

    expect(answer.calculation).toMatchObject({ dailyTarget: 1900, source: 'manual_override' });
    expect(
      answer.paces.map((pace: { weeklyLossTarget: string | null }) => pace.weeklyLossTarget),
    ).toEqual([null, '0.25', '0.5', '0.75', '1.0']);
    // 275 kcal a day for each quarter of a kilogram a week, and never more than a quarter of maintenance: 712 kcal.
    expect(answer.paces.map((pace: { dailyTarget: number }) => pace.dailyTarget)).toEqual([
      2848, 2573, 2298, 2136, 2136,
    ]);
    expect(answer.paces.map((pace: { deficitCapped: boolean }) => pace.deficitCapped)).toEqual([
      false,
      false,
      false,
      true,
      true,
    ]);
    expect(new Set(answer.paces.map((pace: { source: string }) => pace.source))).toEqual(
      new Set(['calculated']),
    );
  });

  it("follows the activity, the pace, the diet and a target of one's own", async () => {
    const paced = (
      await preview({
        ...TYPED,
        activityLevel: 'sedentary',
        weeklyLossTarget: null,
        dietType: 'custom',
        customMacroSplit: { protein: 30, fat: 40, carbs: 30 },
      }).expect(200)
    ).body.calculation;
    const own = (await preview({ ...TYPED, manualCalorieTarget: 1900 }).expect(200)).body
      .calculation;

    // Sedentary: 1,780 kcal and two fifths. No pace: nothing is taken away.
    expect(paced).toMatchObject({
      maintenance: 2492,
      dailyDeficit: 0,
      dailyTarget: 2492,
      targetMacros: { protein: 187, fat: 111, carbs: 187 },
    });
    expect(own).toMatchObject({ dailyTarget: 1900, source: 'manual_override' });
  });

  it.each([
    ['under 18', { ...TYPED, age: 16 }, 'minor'],
    ['underweight', { ...TYPED, weightKg: 55 }, 'underweight'],
  ])(
    'holds the goal of somebody %s at maintenance, whatever a client of before says about the risk',
    async (_who, typed, risk) => {
      const held = (await preview(typed).expect(200)).body.calculation;
      const said = (await preview({ ...typed, acknowledgeRisk: true }).expect(200)).body
        .calculation;

      expect(held).toMatchObject({ goalHeld: true, dailyDeficit: 0 });
      expect(held.dailyTarget).toBe(held.maintenance);
      expect(held.warnings).toContain(risk);
      expect(said).toEqual(held);
    },
  );

  it.each([
    ['an age no profile may have', { ...TYPED, age: 5 }, 'age'],
    ['no weight', { age: 30, heightCm: 180 }, 'weightKg'],
    ['the custom diet without its split', { ...TYPED, dietType: 'custom' }, 'customMacroSplit'],
  ])('is refused for %s', async (_what, typed, path) => {
    const refused = await preview(typed).expect(400);

    expect(refused.body.error).toBe('VALIDATION_FAILED');
    expect(refused.body.issues[0].path).toBe(path);
  });

  it('is for an account that is signed in', async () => {
    await t.http().post('/api/profiles/calories').send(TYPED).expect(401);
  });
});
