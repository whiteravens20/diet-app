// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  dayAfter,
  GeneratePlanRequest,
  SwapMealRequest,
  type MealPlan,
  type Profile,
} from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, aUser, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { MealPlansService } from './meal-plans.service.js';
import { MealSwapService } from './meal-swap.service.js';
import { PlanGenerationService } from './plan-generation.service.js';
import {
  countOfKitchen,
  kitchenOfPlan,
  packsOfKitchen,
  packsOfPlan,
  readCountedRecipes,
  type HeldInstead,
} from './plan-packs-store.js';
import { packEffect } from './swap-packs.js';

/**
 * A swap and the packs of the plan's kitchen: what an offer says the swap does to them is what taking it does, all of
 * it, in every kind of plan; the swap an offer tries for that is taken back whole; and the quick count of the packs the
 * offer weighs dishes by gives what counting the whole kitchen again gives.
 */
describe('a swap by the packs of the kitchen', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;
  const today = new Date().toISOString().slice(0, 10);

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
    t.app.get(PlanGenerationService).nextSeed = () => 7;
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    user = await aUser(t);
    profile = await aProfile(t, user);
  });

  /** The meals of a plan a swap may give another dish: those of the catalogue not eaten. */
  const toSwap = (plan: MealPlan) =>
    plan.days.flatMap((day) =>
      day.meals.filter(
        (meal) => meal.recipe !== null && meal.source === 'CATALOGUE' && meal.eatenAt === null,
      ),
    );
  const read = (planId: string): Promise<MealPlan> =>
    t.app.get(MealPlansService).get(user.id, 'en', planId);
  /** A plan from tomorrow of `days` days, made as `over` says. */
  const planOf = (over: Partial<GeneratePlanRequest>, of: Profile = profile, days = 4) =>
    aPlan(t, user, of, { startDate: dayAfter(today, 1), durationDays: days, ...over });
  /** A joint plan of two profiles from tomorrow: the first person's plan. */
  const jointPlan = async (): Promise<MealPlan> => {
    const second = await aProfile(t, user, { name: 'Second' });
    const made = await t.app.get(PlanGenerationService).generate(
      user.id,
      'en',
      GeneratePlanRequest.parse({
        profileId: profile.id,
        withProfileId: second.id,
        startDate: dayAfter(today, 1),
        durationDays: 3,
      }),
    );
    return read(made.id);
  };

  it('says in its offer what taking it does to the packs, all a swap does, in every kind of plan', async () => {
    const swaps = t.app.get(MealSwapService);
    const kinds: {
      name: string;
      plan: () => Promise<MealPlan>;
      forAll?: boolean;
      allowOffDiet?: boolean;
    }[] = [
      { name: 'made as usual', plan: () => planOf({}) },
      { name: 'wasting less', plan: () => planOf({ lessWaste: true }) },
      { name: 'wasting nothing', plan: () => planOf({ noWaste: true }) },
      { name: 'cooked ahead', plan: () => planOf({ mealPrepFriendly: true }) },
      {
        // The catalogue of the tests has too few low-carb dishes: a plan made as usual, its diet low-carb then, its
        // days sized as the band sizes them, and the dishes offered whatever their diet.
        name: 'of a low-carb diet',
        plan: async () => {
          const made = await planOf({});
          await t.prisma.mealPlan.update({
            where: { id: made.id },
            data: { dietType: 'low_carb' },
          });
          return read(made.id);
        },
        allowOffDiet: true,
      },
      {
        name: 'with chicken in the freezer',
        plan: async () => {
          const chicken = await t.prisma.ingredient.findFirstOrThrow({
            where: { slug: 'chicken-breast' },
          });
          await t.prisma.inventoryItem.create({
            data: {
              profileId: profile.id,
              ingredientId: chicken.id,
              quantity: 300,
              unit: 'g',
              bestBefore: new Date(dayAfter(today, 30)),
              frozen: true,
            },
          });
          return planOf({ respectInventory: true, lessWaste: true });
        },
      },
      { name: 'made together, for both', plan: jointPlan, forAll: true },
    ];
    for (const kind of kinds) {
      let plan = await kind.plan();
      let offers = 0;
      const meals = toSwap(plan)
        .filter((meal) => !kind.forAll || meal.shared !== null)
        .slice(0, 3);
      for (const { id } of meals) {
        // The offers one after another, as asking again gives them, each taken on the plan the last one left.
        const shown: string[] = [];
        for (let ask = 0; ask < 3; ask += 1) {
          plan = await read(plan.id);
          const before = (await packsOfPlan(t.prisma, user.id, plan.id, 'en'))!;
          const offer = await swaps
            .preview(
              user.id,
              'en',
              SwapMealRequest.parse({
                planId: plan.id,
                plannedMealId: id,
                strategy: 'random',
                skip: shown,
                forAll: kind.forAll ?? false,
                allowOffDiet: kind.allowOffDiet ?? false,
              }),
            )
            // A meal no other dish may take the place of has nothing to offer.
            .catch((err: unknown) => {
              if ((err as { response?: { error?: string } }).response?.error === 'NO_ALTERNATIVE')
                return null;
              throw err;
            });
          if (!offer || shown.includes(offer.recipe.id)) break;
          shown.push(offer.recipe.id);
          await swaps.apply(user.id, 'en', {
            planId: plan.id,
            plannedMealId: id,
            recipeId: offer.recipe.id,
            revision: offer.revision,
            strategy: 'random',
            allowOffDiet: kind.allowOffDiet ?? false,
            // As taking the offer does: the other meals of the same cooking too, where it names some.
            together: (offer.cooking?.changes.length ?? 0) > 0,
            forAll: kind.forAll ?? false,
          });
          const after = (await packsOfPlan(t.prisma, user.id, plan.id, 'en'))!;
          expect(offer.packs, `${kind.name}, offer ${ask + 1}`).toEqual(packEffect(before, after));
          offers += 1;
        }
      }
      expect(offers, kind.name).toBeGreaterThan(1);
    }
  });

  it('keeps nothing of the swap an offer tries to say what it does to the packs', async () => {
    const swaps = t.app.get(MealSwapService);
    const plan = await planOf({ noWaste: true });
    const state = async () => ({
      plan: await t.prisma.mealPlan.findUniqueOrThrow({ where: { id: plan.id } }),
      days: await t.prisma.mealPlanDay.findMany({
        where: { planId: plan.id },
        orderBy: { date: 'asc' },
      }),
      meals: await t.prisma.plannedMeal.findMany({
        where: { day: { planId: plan.id } },
        orderBy: { id: 'asc' },
      }),
      events: await t.prisma.planDayEvent.count(),
      pantry: await t.prisma.inventoryItem.findMany({ orderBy: { id: 'asc' } }),
    });
    const tried = vi.spyOn(
      swaps as unknown as { tryOffer: (...args: unknown[]) => Promise<unknown> },
      'tryOffer',
    );
    const before = await state();
    for (const meal of toSwap(plan).slice(0, 3))
      await swaps.preview(
        user.id,
        'en',
        SwapMealRequest.parse({ planId: plan.id, plannedMealId: meal.id, strategy: 'random' }),
      );
    expect(tried).toHaveBeenCalled();
    expect(await state()).toEqual(before);
    tried.mockRestore();
  });

  it('keeps nothing of the swap an offer tries for both people of a joint plan, in either plan', async () => {
    const swaps = t.app.get(MealSwapService);
    const plan = await jointPlan();
    const planIds = [plan.id, plan.joint!.planId].sort();
    const state = async () => ({
      plans: await t.prisma.mealPlan.findMany({
        where: { id: { in: planIds } },
        orderBy: { id: 'asc' },
      }),
      days: await t.prisma.mealPlanDay.findMany({
        where: { planId: { in: planIds } },
        orderBy: { id: 'asc' },
      }),
      meals: await t.prisma.plannedMeal.findMany({
        where: { day: { planId: { in: planIds } } },
        orderBy: { id: 'asc' },
      }),
      shared: await t.prisma.sharedMeal.findMany({ orderBy: { id: 'asc' } }),
      events: await t.prisma.planDayEvent.count(),
    });
    const tried = vi.spyOn(
      swaps as unknown as { tryOffer: (...args: unknown[]) => Promise<unknown> },
      'tryOffer',
    );
    const before = await state();
    for (const meal of toSwap(plan)
      .filter((one) => one.shared !== null)
      .slice(0, 3))
      await swaps.preview(
        user.id,
        'en',
        SwapMealRequest.parse({
          planId: plan.id,
          plannedMealId: meal.id,
          strategy: 'random',
          forAll: true,
        }),
      );
    expect(tried).toHaveBeenCalled();
    expect(await state()).toEqual(before);
    tried.mockRestore();
  });

  it('counts food by food what counting the whole kitchen again gives', async () => {
    // A plain pseudo-random sequence, the same on every run.
    let seed = 20261209;
    const next = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const recipes = (
      await t.prisma.recipe.findMany({ select: { id: true }, orderBy: { slug: 'asc' } })
    ).map((recipe) => recipe.id);
    for (const plan of [
      await planOf({}),
      await planOf({ lessWaste: true }),
      await planOf({ noWaste: true }),
      await planOf({ mealPrepFriendly: true }),
      await jointPlan(),
    ]) {
      const kitchen = (await kitchenOfPlan(t.prisma, user.id, plan.id, 'en'))!;
      await readCountedRecipes(t.prisma, recipes, 'en', kitchen.recipes);
      const count = countOfKitchen(kitchen);
      const meals = [...kitchen.own.days, ...(kitchen.partner?.days ?? [])].flatMap(
        (day) => day.meals,
      );
      for (let change = 0; change < 25; change += 1) {
        const instead = new Map<string, HeldInstead>();
        for (let one = 0; one < 1 + Math.floor(next() * 3); one += 1) {
          const meal = meals[Math.floor(next() * meals.length)]!;
          instead.set(meal.id, {
            recipeId: recipes[Math.floor(next() * recipes.length)]!,
            source: 'CATALOGUE',
            servings: 1 + Math.floor(next() * 2),
            quantityScale: 0.8 + next() * 0.4,
            rests: null,
            plate: null,
            ...(next() < 0.3 ? { toppingKey: null, toppingAmount: null } : {}),
          });
        }
        expect(count.effect(instead)).toEqual(
          packEffect(packsOfKitchen(kitchen), packsOfKitchen(kitchen, instead)),
        );
      }
    }
  });
});
