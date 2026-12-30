// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { MealPlan, PlannedMeal, Profile } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

/** The one of the two dishes below that takes rice, and the one that takes broccoli. */
const STEW = 'chickpea-tomato-stew';
const SALAD = 'chickpea-broccoli-salad';
/** A day whose lunch a swap would give one of those two: they bring it nearest what it aims at. */
const DAY = {
  breakfast: 'milk-porridge',
  lunch: 'chicken-sandwich',
  dinner: 'baked-tofu-with-broccoli',
} as const;

describe('a swap that takes what is at home', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;
  let plan: MealPlan;
  let lunch: PlannedMeal;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    t.model.reset();
    user = await aUser(t);
    profile = await aProfile(t, user);
    plan = await aPlan(t, user, profile, { durationDays: 1 });
    lunch = mealOf(plan, 'lunch');
    for (const [mealType, slug] of Object.entries(DAY)) await holds(mealOf(plan, mealType), slug);
  });

  const mealOf = (of: MealPlan, mealType: string): PlannedMeal =>
    of.days[0]!.meals.find((meal) => meal.mealType === mealType)!;
  const recipeOf = (slug: string) =>
    t.prisma.recipe.findUniqueOrThrow({ where: { slug }, include: { ingredients: true } });
  const slugOf = async (id: string): Promise<string> =>
    (await t.prisma.recipe.findUniqueOrThrow({ where: { id } })).slug!;
  const holds = async (meal: PlannedMeal, slug: string, servings = 1) =>
    t.prisma.plannedMeal.update({
      where: { id: meal.id },
      data: { recipeId: (await recipeOf(slug)).id, servings, quantityScale: 1 },
    });
  /** Some of one food in the pantry. */
  const atHome = async (slug: string, quantity: number, bestBefore: string | null = null) =>
    t.prisma.inventoryItem.create({
      data: {
        profileId: profile.id,
        ingredientId: (await t.prisma.ingredient.findUniqueOrThrow({ where: { slug } })).id,
        quantity,
        unit: 'g',
        bestBefore: bestBefore ? new Date(bestBefore) : null,
      },
    });

  describe('of a dish', () => {
    const offered = async (over: Record<string, unknown> = {}): Promise<string> => {
      const { body } = await t
        .http()
        .post('/api/meal-plans/swap-meal/preview')
        .set(as(user))
        .send({ planId: plan.id, plannedMealId: lunch.id, strategy: 'random', ...over })
        .expect(201);
      return slugOf((body as { recipe: { id: string } }).recipe.id);
    };

    it.each([
      ['white-rice', STEW],
      ['broccoli', SALAD],
    ])('offers the dish that takes it, and asked again another: %s', async (food, dish) => {
      // Which of the two is offered with an empty pantry is a matter of the meal: here it is of the pantry.
      expect([STEW, SALAD]).toContain(await offered());
      await atHome(food, 500);

      expect(await offered()).toBe(dish);
      expect(await offered({ skip: [(await recipeOf(dish)).id] })).not.toBe(dish);
    });

    /** Of the two foods, the one whose dish is not offered with an empty pantry, and that dish. */
    const notTheUsual = async () =>
      (await offered()) === STEW
        ? ({ food: 'broccoli', dish: SALAD, usual: STEW } as const)
        : ({ food: 'white-rice', dish: STEW, usual: SALAD } as const);

    it('leaves the pantry aside when it is asked to', async () => {
      const { food, dish, usual } = await notTheUsual();
      await atHome(food, 500);

      expect(await offered({ respectInventory: false })).toBe(usual);
      expect(await offered()).toBe(dish);
    });

    it('counts nothing that is past its day', async () => {
      const { food, usual } = await notTheUsual();
      await atHome(food, 500, '2025-12-20');

      expect(await offered()).toBe(usual);
    });

    it('counts nothing that another plan of the profile is to eat, and all that it leaves', async () => {
      const { food, dish, usual } = await notTheUsual();
      const other = await aPlan(t, user, profile, { startDate: '2026-02-02', durationDays: 1 });
      // Three servings at each of its three meals: more of the food than there is.
      for (const meal of other.days[0]!.meals) await holds(meal, dish, 3);
      const { id } = await atHome(food, 300);
      const thereAre = (quantity: number) =>
        t.prisma.inventoryItem.update({ where: { id }, data: { quantity } });

      expect(await offered()).toBe(usual);

      await thereAre(5000);
      expect(await offered()).toBe(dish);

      await thereAre(300);
      await t.http().delete(`/api/meal-plans/${other.id}`).set(as(user)).expect(204);
      expect(await offered()).toBe(dish);
    });
  });

  describe('of a dish, a model asked', () => {
    beforeEach(async () => {
      await t.prisma.user.update({ where: { id: user.id }, data: { aiMode: 'admin' } });
    });

    const asked = async (over: Record<string, unknown> = {}) =>
      (
        await t
          .http()
          .post('/api/meal-plans/ai-swap-meal/preview')
          .set(as(user))
          .send({ planId: plan.id, plannedMealId: lunch.id, ...over })
          .expect(201)
      ).body as { recipe: { id: string }; aiMeta: { usedDeterministicFallback: boolean } };
    /** The dishes the model was given to choose from, in their order. */
    const candidates = async (): Promise<string[]> => {
      const { prompt } = t.model.requests.at(-1)!;
      const all = await t.prisma.recipe.findMany({ select: { id: true, slug: true } });
      return all
        .map(({ id, slug }) => ({ slug: slug!, at: prompt.indexOf(id) }))
        .filter(({ at }) => at >= 0)
        .sort((a, b) => a.at - b.at)
        .map(({ slug }) => slug);
    };

    it('puts the dish that takes it before the model first', async () => {
      await asked();
      const usual = await candidates();
      expect(usual).toContain('salmon-with-rice');
      expect(usual[0]).not.toBe('salmon-with-rice');
      await atHome('salmon', 500);

      await asked();
      expect((await candidates())[0]).toBe('salmon-with-rice');

      await asked({ respectInventory: false });
      expect(await candidates()).toEqual(usual);
    });

    it('offers that dish itself when the answer is no use', async () => {
      await atHome('salmon', 500);
      t.model.reply({ text: 'I would rather not.' });

      const offer = await asked();

      expect(await slugOf(offer.recipe.id)).toBe('salmon-with-rice');
      expect(offer.aiMeta.usedDeterministicFallback).toBe(true);
    });

    it('asks no model where no dish holds about as much as the meal, whatever is at home', async () => {
      await atHome('salmon', 500);
      // A lunch of a hundred kilocalories: half a serving of anything the catalogue has holds twice that.
      await t.prisma.plannedMeal.update({
        where: { id: lunch.id },
        data: { servings: 0.5, quantityScale: 0.3 },
      });

      const { status, body } = await t
        .http()
        .post('/api/meal-plans/ai-swap-meal/preview')
        .set(as(user))
        .send({ planId: plan.id, plannedMealId: lunch.id });

      expect([status, (body as { error: string }).error]).toEqual([404, 'NO_ALTERNATIVE']);
      expect(t.model.requests).toHaveLength(0);
    });
  });

  describe('of an ingredient, a model asked', () => {
    const PORRIDGE = 'milk-porridge';
    let breakfast: PlannedMeal;

    beforeEach(async () => {
      await t.prisma.user.update({ where: { id: user.id }, data: { aiMode: 'admin' } });
      breakfast = mealOf(plan, 'breakfast');
      await holds(breakfast, PORRIDGE);
    });

    const idOf = async (slug: string): Promise<string> =>
      (await t.prisma.ingredient.findUniqueOrThrow({ where: { slug } })).id;
    /** What the model was given to choose from in the place of the milk: which of the two foods came first. */
    const firstOf = async (one: string, other: string, over: Record<string, unknown> = {}) => {
      await t
        .http()
        .post('/api/meal-plans/swap-ingredient/ai-suggest')
        .set(as(user))
        .send({
          planId: plan.id,
          plannedMealId: breakfast.id,
          fromIngredientId: await idOf('whole-milk'),
          ...over,
        })
        .expect(201);
      const { prompt } = t.model.requests.at(-1)!;
      const [at, then] = [prompt.indexOf(await idOf(one)), prompt.indexOf(await idOf(other))];
      expect(Math.min(at, then)).toBeGreaterThan(-1);
      return at < then ? one : other;
    };
    const has = async (slug: string, bestBefore: string | null = null) =>
      t.prisma.inventoryItem.create({
        data: {
          profileId: profile.id,
          ingredientId: await idOf(slug),
          quantity: 300,
          unit: 'g',
          bestBefore: bestBefore ? new Date(bestBefore) : null,
        },
      });

    it('puts a food that is there before the model first, whichever it is', async () => {
      const usual = await firstOf('greek-yogurt', 'large-egg');
      const other = usual === 'large-egg' ? 'greek-yogurt' : 'large-egg';
      await has(other);

      expect(await firstOf('greek-yogurt', 'large-egg')).toBe(other);
      expect(await firstOf('greek-yogurt', 'large-egg', { respectInventory: false })).toBe(usual);
    });

    it('counts nothing that is past its day', async () => {
      const usual = await firstOf('greek-yogurt', 'large-egg');
      await has(usual === 'large-egg' ? 'greek-yogurt' : 'large-egg', '2025-12-20');

      expect(await firstOf('greek-yogurt', 'large-egg')).toBe(usual);
    });
  });
});
