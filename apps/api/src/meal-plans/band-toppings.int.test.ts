// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { MealPlan, Profile, ShoppingList } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BAND_CARB_TOPPINGS } from '../engine/toppings.js';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { PlanGenerationService } from './plan-generation.service.js';

const DAY_MS = 86_400_000;
/** The day `offset` days from today: the API takes a client's date only near its own. */
const day = (offset: number): string =>
  new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);

describe('a topping of carbohydrate on a low-carb day under the floor of its band', () => {
  let t: TestApp;
  let user: TestUser;
  /** Tofu, which the low-carb dishes of the catalogue of the tests hold: left out, the plans take the dishes below. */
  let tofu: string;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
    t.app.get(PlanGenerationService).nextSeed = () => 7;
    tofu = (await t.prisma.ingredient.findFirstOrThrow({ where: { slug: 'firm-tofu' } })).id;
    // Dishes of meat, fish or eggs in oil: a day of them holds under 1 % of its energy from carbohydrate, far under the
    // 10 % low-carb's band starts at, so that one topping brings it nearer and leaves it under. The catalogue of the
    // tests has none so low.
    const foods = new Map(
      (
        await t.prisma.ingredient.findMany({
          where: {
            slug: {
              in: ['large-egg', 'chicken-breast', 'salmon', 'olive-oil'],
            },
          },
        })
      ).map((food) => [food.slug, food]),
    );
    const dish = async (
      slug: string,
      mealTypes: string[],
      lines: [slug: string, grams: number][],
    ) => {
      const sum = (key: 'caloriesPer100' | 'proteinPer100' | 'fatPer100' | 'carbsPer100') =>
        lines.reduce((total, [food, grams]) => total + (foods.get(food)![key] * grams) / 100, 0);
      await t.prisma.recipe.create({
        data: {
          slug,
          title: slug,
          description: `${slug} for one.`,
          servings: 1,
          mealTypes,
          dietTags: ['balanced', 'high_protein', 'low_carb'],
          steps: ['Cook it.'],
          prepMinutes: 5,
          cookMinutes: 15,
          taste: 'savoury',
          form: 'plate',
          starchBase: 'none',
          caloriesPerServing: sum('caloriesPer100'),
          proteinPerServing: sum('proteinPer100'),
          fatPerServing: sum('fatPer100'),
          carbsPerServing: sum('carbsPer100'),
          ingredients: {
            create: lines.map(([food, grams], position) => ({
              ingredientId: foods.get(food)!.id,
              quantity: grams,
              unit: 'g',
              position,
            })),
          },
        },
      });
    };
    await dish(
      'eggs-in-oil',
      ['breakfast'],
      [
        ['large-egg', 165],
        ['olive-oil', 10],
      ],
    );
    await dish(
      'chicken-in-oil',
      ['lunch'],
      [
        ['chicken-breast', 200],
        ['olive-oil', 25],
      ],
    );
    await dish(
      'salmon-in-oil',
      ['dinner'],
      [
        ['salmon', 200],
        ['olive-oil', 15],
      ],
    );
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    user = await aUser(t);
  });

  const lowCarb = (over: Parameters<typeof aProfile>[2] = {}): Promise<Profile> =>
    aProfile(t, user, {
      mealCount: 3,
      dietType: 'low_carb',
      ...over,
      preferences: { excludedIngredientIds: [tofu], ...over.preferences },
    });
  const read = async (planId: string): Promise<MealPlan> =>
    (
      await t
        .http()
        .get(`/api/meal-plans/${planId}`)
        .set(as(user))
        .set('X-Client-Date', day(0))
        .expect(200)
    ).body;
  const toppingsOf = (plan: MealPlan) =>
    plan.days.flatMap((one) =>
      one.meals.flatMap((meal) =>
        meal.topping
          ? [{ date: one.date, mealId: meal.id, mealType: meal.mealType, ...meal.topping }]
          : [],
      ),
    );
  /** Each meal's portion and topping, by its id. */
  const portionsOf = (plan: MealPlan) =>
    new Map(
      plan.days.flatMap((one) =>
        one.meals.map((meal) => [
          meal.id,
          { scale: meal.quantityScale, topping: meal.topping?.ingredient.quantity ?? null },
        ]),
      ),
    );

  it("gives a day of one person's plan under the floor one topping of good carbohydrate, counted in the day", async () => {
    const plan = await aPlan(t, user, await lowCarb(), { startDate: day(0), durationDays: 2 });

    const topped = toppingsOf(plan);
    expect(topped.length).toBeGreaterThan(0);
    for (const one of plan.days) {
      const given = one.meals.filter((meal) => meal.topping !== null);
      expect(given.length).toBeLessThanOrEqual(1);
      for (const meal of given) expect(BAND_CARB_TOPPINGS.has(meal.topping!.key)).toBe(true);
      // The day's figures count it beside the dishes' own.
      const sum = (key: 'calories' | 'protein' | 'fat' | 'carbs') =>
        one.meals.reduce(
          (total, meal) => total + meal.nutrition[key] + (meal.topping?.nutrition[key] ?? 0),
          0,
        );
      expect(one.dayNutrition).toEqual({
        calories: sum('calories'),
        protein: sum('protein'),
        fat: sum('fat'),
        carbs: sum('carbs'),
      });
    }
    // Bought with the plan.
    const list = (
      await t
        .http()
        .post('/api/shopping-lists/generate')
        .set(as(user))
        .set('X-Client-Date', day(0))
        .send({ planId: plan.id })
        .expect(201)
    ).body as ShoppingList;
    const bought = list.groups.flatMap((group) => group.items).map((item) => item.ingredientId);
    for (const one of topped) expect(bought).toContain(one.ingredient.ingredientId);
  });

  it('keeps its topping and portions when a day is sized again with nothing changed', async () => {
    const plan = await aPlan(t, user, await lowCarb(), { startDate: day(0), durationDays: 2 });
    expect(toppingsOf(plan).length).toBeGreaterThan(0);

    for (const one of plan.days)
      await t
        .http()
        .post(`/api/meal-plans/${plan.id}/rebalance`)
        .set(as(user))
        .set('X-Client-Date', day(0))
        .send({ scope: 'day', date: one.date })
        .expect(201);

    const again = await read(plan.id);
    expect(toppingsOf(again)).toEqual(toppingsOf(plan));
    expect(portionsOf(again)).toEqual(portionsOf(plan));
  });

  it('keeps the topping of a meal eaten with it as the day’s one, and gives the day no second', async () => {
    const plan = await aPlan(t, user, await lowCarb(), { startDate: day(0), durationDays: 1 });
    const [given] = toppingsOf(plan);
    expect(given).toBeDefined();
    const eat = (mealId: string) =>
      t
        .http()
        .patch(`/api/meal-plans/${plan.id}/meals/${mealId}/eaten`)
        .set(as(user))
        .set('X-Client-Date', day(0))
        .send({ eaten: true, forAll: false })
        .expect(200);

    // Another meal eaten first: the topping stays where it was.
    const other = plan.days[0]!.meals.find((meal) => meal.id !== given!.mealId)!;
    await eat(other.id);
    expect(toppingsOf(await read(plan.id))).toEqual([given]);

    await eat(given!.mealId);
    const after = await read(plan.id);
    expect(toppingsOf(after)).toEqual([given]);
    expect(after.days[0]!.meals.find((meal) => meal.id === given!.mealId)!.eatenAt).not.toBeNull();
    // Still under its floor, with a meal not eaten that a second could go on.
    expect(after.days[0]!.countedCarbs!).toBeLessThan(after.days[0]!.targetMacros.carbsFloor!);
    expect(after.days[0]!.meals.some((meal) => meal.eatenAt === null)).toBe(true);
  });

  it('keeps the topping of a meal whose portion is held, and takes it off once the hold is', async () => {
    const profile = await lowCarb();
    const plan = await aPlan(t, user, profile, { startDate: day(0), durationDays: 1 });
    const [given] = toppingsOf(plan);
    expect(given).toBeDefined();
    const hold = (held: boolean) =>
      t
        .http()
        .patch(`/api/meal-plans/${plan.id}/meals/${given!.mealId}/hold`)
        .set(as(user))
        .set('X-Client-Date', day(0))
        .send({ held })
        .expect(200);

    // Carbohydrate enough written beside it: the day, sized around the entry, has no more use for the topping.
    await hold(true);
    await t
      .http()
      .post('/api/diary/entries')
      .set(as(user))
      .set('X-Client-Date', day(0))
      .send({
        profileId: profile.id,
        date: day(0),
        mealType: 'snack',
        kind: 'meal',
        name: 'Rice',
        nutrition: { calories: 400, protein: 8, fat: 1, carbs: 88 },
      })
      .expect(201);
    expect(toppingsOf(await read(plan.id))).toEqual([given]);

    await hold(false);
    expect(toppingsOf(await read(plan.id))).toEqual([]);
  });

  it('gives no topping to a plan of a diet whose carbohydrate is no band', async () => {
    const plan = await aPlan(t, user, await lowCarb({ dietType: 'high_protein' }), {
      startDate: day(0),
      durationDays: 2,
    });

    expect(toppingsOf(plan)).toEqual([]);
  });

  it('gives no topping whose food says no figure of a limit the profile sets', async () => {
    // The chickpeas of the catalogue of the tests give no figure of salt: no limit of salt is kept by them.
    const plan = await aPlan(
      t,
      user,
      await lowCarb({
        preferences: {
          labelLimits: {
            saltAtMost: 6,
            fiberAtLeast: null,
            saturatedFatAtMost: null,
            sugarsAtMost: null,
          },
        },
      }),
      { startDate: day(0), durationDays: 2 },
    );

    expect(toppingsOf(plan).filter((one) => one.key === 'chickpeas')).toEqual([]);
  });
});
