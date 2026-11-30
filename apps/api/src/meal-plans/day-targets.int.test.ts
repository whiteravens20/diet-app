// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  ProfileInput,
  type CalorieCalculation,
  type GeneratePlanRequest,
  type MealPlan,
  type Profile,
} from '@diet-app/shared';
import { BadRequestException } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { PlanGenerationService } from './plan-generation.service.js';

describe('the calorie target of a profile, and of the days of its plans', () => {
  let t: TestApp;
  let user: TestUser;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    user = await aUser(t);
  });

  afterAll(async () => {
    await t.close();
  });

  const calories = async (profile: Profile): Promise<CalorieCalculation> =>
    (await t.http().get(`/api/profiles/${profile.id}/calories`).set(as(user)).expect(200)).body;
  const save = async (profile: Profile, change: Record<string, unknown>): Promise<Profile> =>
    (
      await t
        .http()
        .put(`/api/profiles/${profile.id}`)
        .set(as(user))
        .send({ ...ProfileInput.parse(profile), ...change })
        .expect(200)
    ).body;
  const targets = (plan: { days: { calorieTarget: number }[] }) =>
    plan.days.map((day) => day.calorieTarget);
  /** A day's target is a round ten. */
  const toTen = (kcal: number) => Math.round(kcal / 10) * 10;
  /** Three days from the plan's first: a normal one, a rest day, a training day. */
  const threeKinds = {
    durationDays: 3,
    dayOverrides: [
      { date: '2026-01-06', dayType: 'rest' as const },
      { date: '2026-01-07', dayType: 'training' as const },
    ],
  };

  describe('somebody whose calculated target is the floor', () => {
    // 70 years, 155 cm, 55 kg, sedentary: maintenance 1411; a kilogram a week counts as half a kilogram from 65 (550 kcal), and capped at a quarter of maintenance would leave 1058, under the floor for a woman, 1200.
    const onTheFloor = () =>
      aProfile(t, user, {
        age: 70,
        sex: 'female',
        heightCm: 155,
        weightKg: 55,
        activityLevel: 'sedentary',
        weeklyLossTarget: '1.0',
      });

    it('is told the real deficit, that the pace was slowed and that the floor was applied', async () => {
      expect(await calories(await onTheFloor())).toMatchObject({
        maintenance: 1411,
        dailyTarget: 1200,
        requestedDeficit: 550,
        dailyDeficit: 211,
        safetyFloor: 1200,
        deficitCapped: true,
        safetyFloorApplied: true,
        maintenanceUnderFloor: false,
        goalHeld: false,
      });
    });

    it('is not planned under the floor on a rest day, when the plan is made and when it is made again', async () => {
      const plan = await aPlan(t, user, await onTheFloor(), threeKinds);
      expect(targets(plan)).toEqual([1200, 1200, 1380]);

      expect(
        targets(await t.app.get(PlanGenerationService).regenerate(user.id, 'en', plan.id)),
      ).toEqual([1200, 1200, 1380]);
    });

    it('is followed by a rest day when they typed a target for the plan, under the least a typed target may be', async () => {
      const plan = await aPlan(t, user, await onTheFloor(), {
        ...threeKinds,
        calorieTargetOverride: 1200,
      });

      // The week holds 1200 a day: the rest day 1200 × 0.85, the training day 1200 × 1.15.
      expect(targets(plan)).toEqual([1200, 1020, 1380]);
    });

    it('gets the target they set for one day as they set it', async () => {
      const plan = await aPlan(t, user, await onTheFloor(), {
        durationDays: 2,
        dayOverrides: [{ date: '2026-01-06', dayType: 'rest', calorieTarget: 1250 }],
      });

      expect(targets(plan)).toEqual([1200, 1250]);
    });

    it('cannot type a target under 1200 kcal, for the plan or for a day', async () => {
      const profile = await onTheFloor();

      // Each refused at its own field, as a client places it: the plan's target, and the second day sent.
      const refusals: [Partial<GeneratePlanRequest>, string][] = [
        [{ calorieTargetOverride: 1199 }, 'calorieTargetOverride'],
        [
          {
            dayOverrides: [
              { date: '2026-01-05', dayType: 'rest' },
              { date: '2026-01-06', calorieTarget: 1100 },
            ],
          },
          'dayOverrides.1.calorieTarget',
        ],
      ];
      for (const [body, path] of refusals) {
        const refused: unknown = await aPlan(t, user, profile, { durationDays: 2, ...body }).catch(
          (err: unknown) => err,
        );
        expect(refused).toBeInstanceOf(BadRequestException);
        expect((refused as BadRequestException).getResponse()).toMatchObject({
          error: 'VALIDATION_FAILED',
          issues: [{ path, code: 'too_small', minimum: 1200 }],
        });
        expect(JSON.stringify((refused as BadRequestException).getResponse())).toContain(
          '1200 kcal',
        );
      }
    });
  });

  describe('somebody under 18 or underweight who asks to lose weight', () => {
    // 16 years, 165 cm, 55 kg, moderately active: maintenance 2077.
    const aMinor = (over: Partial<ProfileInput> = {}) =>
      aProfile(t, user, {
        age: 16,
        sex: 'female',
        heightCm: 165,
        weightKg: 55,
        weeklyLossTarget: '1.0',
        ...over,
      });

    it('is planned maintenance, with the warning', async () => {
      const profile = await aMinor();

      const held = await calories(profile);
      expect(held).toMatchObject({
        goalHeld: true,
        dailyTarget: held.maintenance,
        dailyDeficit: 0,
        warnings: ['minor'],
      });
      expect(targets(await aPlan(t, user, profile, { durationDays: 2 }))).toEqual([
        toTen(held.maintenance),
        toTen(held.maintenance),
      ]);
    });

    it('cannot get under maintenance by typing a target for the plan or for a day', async () => {
      const profile = await aMinor();
      const { maintenance } = await calories(profile);

      const plan = await aPlan(t, user, profile, {
        durationDays: 2,
        calorieTargetOverride: 1300,
        dayOverrides: [{ date: '2026-01-06', calorieTarget: 1250 }],
      });

      expect(targets(plan)).toEqual([toTen(maintenance), toTen(maintenance)]);
    });

    it('is planned no loss whatever a client of before says about the risk', async () => {
      const profile = await aMinor();

      const patched = (
        await t
          .http()
          .patch(`/api/profiles/${profile.id}`)
          .set(as(user))
          .send({ acknowledgeRisk: true })
          .expect(200)
      ).body as Profile;
      expect(patched).not.toHaveProperty('riskAcknowledgedAt');
      expect(await calories(patched)).toMatchObject({ goalHeld: true, dailyDeficit: 0 });

      const saved = await save(profile, { acknowledgeRisk: true });
      expect(await calories(saved)).toMatchObject({ goalHeld: true, dailyDeficit: 0 });
    });

    it('is planned the loss once they are neither, within the limits everybody has', async () => {
      const grownUp = await save(await aMinor(), { age: 18 });

      const applied = await calories(grownUp);
      expect(applied).toMatchObject({ goalHeld: false, deficitCapped: true, warnings: [] });
      expect(applied.dailyTarget).toBe(
        applied.maintenance - Math.round(applied.maintenance * 0.25),
      );
    });

    it('is warned without being held when no loss is asked for', async () => {
      const profile = await aProfile(t, user, {
        age: 25,
        sex: 'female',
        heightCm: 170,
        weightKg: 50,
        weeklyLossTarget: null,
      });

      expect(await calories(profile)).toMatchObject({
        goalHeld: false,
        warnings: ['underweight'],
        dailyDeficit: 0,
      });
    });
  });

  describe('the protein, fat and carbohydrate a plan aims at', () => {
    /** What a plan's days hold of protein, as a share of their energy. */
    const proteinShare = (plan: {
      days: { dayNutrition: { protein: number; fat: number; carbs: number } }[];
    }): number => {
      const held = plan.days.reduce(
        (sum, day) => ({
          protein: sum.protein + day.dayNutrition.protein,
          energy:
            sum.energy +
            4 * day.dayNutrition.protein +
            9 * day.dayNutrition.fat +
            4 * day.dayNutrition.carbs,
        }),
        { protein: 0, energy: 0 },
      );
      return (4 * held.protein) / held.energy;
    };

    it("on low-carb has carbohydrate as a band, and fat as what protein and the day's carbohydrate leave", async () => {
      const profile = await aProfile(t, user, { manualCalorieTarget: 2000 });
      // The catalogue of the tests has too few low-carb meals for a plan: one made and moved to the diet.
      const made = await aPlan(t, user, profile, { durationDays: 2 });
      await t.prisma.mealPlan.update({ where: { id: made.id }, data: { dietType: 'low_carb' } });

      const plan: MealPlan = (
        await t.http().get(`/api/meal-plans/${made.id}`).set(as(user)).expect(200)
      ).body;

      for (const day of plan.days) {
        const { protein, carbs, carbsFloor, fat } = day.targetMacros;
        // A tenth of the day's energy is the floor, a fifth (its split's share) the ceiling.
        expect(carbsFloor).toBe(Math.round((day.calorieTarget * 0.1) / 4));
        expect(carbs).toBe(Math.round((day.calorieTarget * 0.2) / 4));
        // The day's carbohydrate as low-carb counts it: less the fibre of its dishes, all of them the catalogue's.
        const counted = day.dayNutrition.carbs - (day.dayLabel.fiber?.grams ?? 0);
        const held = Math.min(carbs, Math.max(carbsFloor!, counted));
        expect(fat).toBe(Math.round((day.calorieTarget - 4 * protein - 4 * held) / 9));
      }
      expect(plan.targetMacros.carbsFloor).toBe(50);
    });

    it("on low-carb holds the day's carbohydrate less the fibre of its dishes against the band", async () => {
      const profile = await aProfile(t, user, { manualCalorieTarget: 2000 });
      const made = await aPlan(t, user, profile, { durationDays: 1 });
      await t.prisma.mealPlan.update({ where: { id: made.id }, data: { dietType: 'low_carb' } });
      // The day's one dish: 68 g of carbohydrate, 10 g of it fibre, inside the band of 50 to 100 g either way.
      const oats = await t.prisma.ingredient.findFirstOrThrow({ where: { slug: 'rolled-oats' } });
      const dish = await t.prisma.recipe.create({
        data: {
          title: 'Oats with oil',
          description: 'A dish of one day.',
          servings: 1,
          mealTypes: ['lunch'],
          dietTags: ['vegetarian', 'vegan'],
          steps: ['Mix.'],
          prepMinutes: 5,
          cookMinutes: 0,
          allergens: ['gluten'],
          origin: 'ai',
          caloriesPerServing: 1440,
          proteinPerServing: 13,
          fatPerServing: 127,
          carbsPerServing: 68,
          labelPerServing: {
            fiber: { grams: 10, atLeast: false },
            sugars: null,
            salt: null,
            saturatedFat: null,
          },
          createdByUserId: user.id,
          ingredients: { create: [{ ingredientId: oats.id, quantity: 100, unit: 'g' }] },
        },
      });
      const stored = await t.prisma.mealPlanDay.findFirstOrThrow({
        where: { planId: made.id },
        include: { meals: { orderBy: { mealType: 'asc' } } },
      });
      const [kept, ...others] = stored.meals;
      await t.prisma.plannedMeal.deleteMany({
        where: { id: { in: others.map((meal) => meal.id) } },
      });
      await t.prisma.plannedMeal.update({
        where: { id: kept!.id },
        data: { recipeId: dish.id, servings: 1, quantityScale: 1 },
      });

      const plan: MealPlan = (
        await t.http().get(`/api/meal-plans/${made.id}`).set(as(user)).expect(200)
      ).body;

      const [day] = plan.days;
      expect(day!.dayNutrition.carbs).toBe(68);
      expect(day!.countedCarbs).toBe(58);
      expect(plan.averageCountedCarbs).toBe(58);
      // 58 g counted: fat takes what the protein and 58 g leave (on all of it, 68 g, it would take 4 g less).
      expect(day!.targetMacros.fat).toBe(
        Math.round((day!.calorieTarget - 4 * day!.targetMacros.protein - 4 * 58) / 9),
      );
    });

    it('is the split of its diet over the target of the plan, and over the target of each day', async () => {
      // Seven twentieths of the energy from protein and from carbohydrate, three tenths from fat.
      const profile = await aProfile(t, user, {
        dietType: 'high_protein',
        manualCalorieTarget: 2000,
      });

      const plan = await aPlan(t, user, profile, {
        durationDays: 2,
        dayOverrides: [{ date: '2026-01-06', calorieTarget: 2400 }],
      });

      expect(plan.targetMacros).toEqual({ protein: 175, fat: 67, carbs: 175, carbsFloor: null });
      expect(plan.days.map((day) => day.targetMacros)).toEqual([
        { protein: 175, fat: 67, carbs: 175, carbsFloor: null },
        { protein: 210, fat: 80, carbs: 210, carbsFloor: null },
      ]);
    });

    it("follows the diet that was asked for the plan, not the profile's", async () => {
      const profile = await aProfile(t, user, { manualCalorieTarget: 2000 });

      const plan = await aPlan(t, user, profile, { durationDays: 1, dietType: 'vegan' });

      // A fifth from protein, 28 hundredths from fat, 52 from carbohydrate.
      expect(plan.targetMacros).toEqual({ protein: 100, fat: 62, carbs: 260, carbsFloor: null });
    });

    it('draws a plan towards it: a high-protein week holds more protein than a balanced one of the same recipes', async () => {
      const balanced = await aProfile(t, user, { name: 'Even', manualCalorieTarget: 2200 });
      const highProtein = await aProfile(t, user, {
        name: 'Lean',
        dietType: 'high_protein',
        manualCalorieTarget: 2200,
      });
      const shares = { balanced: [] as number[], highProtein: [] as number[] };

      for (let week = 0; week < 12; week += 1) {
        shares.balanced.push(
          proteinShare(await aPlan(t, user, balanced, { startDate: '2026-02-02' })),
        );
        shares.highProtein.push(
          proteinShare(await aPlan(t, user, highProtein, { startDate: '2026-02-02' })),
        );
      }

      const mean = (values: number[]) =>
        values.reduce((sum, value) => sum + value, 0) / values.length;
      // The catalogue of the tests has little that is rich in protein: about two and a half points more is what it
      // gives, with the weeks of one diet up to four points apart. Twelve weeks of each keep the two means apart.
      expect(mean(shares.highProtein)).toBeGreaterThan(mean(shares.balanced) + 0.01);
    });
  });

  describe('the kinds of day of a week', () => {
    // 37 years, 190 cm, 91 kg, sedentary, half a kilogram a week: a target of 2135 kcal.
    const losing = () =>
      aProfile(t, user, {
        age: 37,
        heightCm: 190,
        weightKg: 91,
        activityLevel: 'sedentary',
        weeklyLossTarget: '0.5',
      });
    const average = (values: number[]) =>
      values.reduce((sum, value) => sum + value, 0) / values.length;

    it("move calories between the days of a week and leave their average on the plan's target", async () => {
      const plan = await aPlan(t, user, await losing(), {
        startDate: '2026-01-05',
        durationDays: 7,
        dayOverrides: ['2026-01-05', '2026-01-07', '2026-01-09'].map((date) => ({
          date,
          dayType: 'training' as const,
        })),
      });

      // Added on top of the target, as they were, the three training days made the week 2274 kcal a day.
      expect(targets(plan)).toEqual([2310, 2010, 2310, 2010, 2310, 2010, 2010]);
      expect(Math.abs(average(targets(plan)) - 2135)).toBeLessThan(5);
      expect(plan.weeks).toEqual([
        {
          from: '2026-01-05',
          to: '2026-01-11',
          target: 2135,
          average: 2139,
          uneven: false,
          listOutOfDate: false,
        },
      ]);
    });

    it('keep the protein of a usual day on a training day, which gains carbohydrate and fat', async () => {
      const plan = await aPlan(t, user, await losing(), {
        startDate: '2026-01-05',
        durationDays: 7,
        dayOverrides: [
          { date: '2026-01-05', dayType: 'training' },
          { date: '2026-01-06', dayType: 'rest' },
        ],
      });
      const [training, rest, usual] = plan.days.map((day) => day.targetMacros);

      expect(training!.protein).toBe(usual!.protein);
      expect(rest!.protein).toBe(usual!.protein);
      expect(training!.carbs).toBeGreaterThan(usual!.carbs);
      expect(training!.fat).toBeGreaterThan(usual!.fat);
      expect(rest!.carbs).toBeLessThan(usual!.carbs);
    });

    it('move nothing in a plan of one day, which has no other day to take from', async () => {
      const plan = await aPlan(t, user, await losing(), {
        durationDays: 1,
        dayOverrides: [{ date: '2026-01-05', dayType: 'training' }],
      });

      expect(targets(plan)).toEqual([toTen(2135)]);
    });
  });
});
