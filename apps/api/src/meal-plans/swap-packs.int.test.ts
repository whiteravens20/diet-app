// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  dayAfter,
  GeneratePlanRequest,
  SwapMealRequest,
  type MealPlan,
  type MealType,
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
  type KitchenCount,
} from './plan-packs-store.js';
import { packEffect, packRank, saidOfPacks, type PackEffect } from './swap-packs.js';

/**
 * A swap and the packs of the plan's kitchen: what an offer says the swap does to them is what taking it does, all of
 * it, in every kind of plan; the swap an offer tries for that is taken back whole; and the quick count of the packs the
 * offer weighs dishes by takes the meals as the swap leaves them, and gives what counting the whole kitchen again gives.
 */
describe('a swap by the packs of the kitchen', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;
  /** The other person of the joint plans of a test, once one was made. */
  let second: Profile | null;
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
    second = null;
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
  /** A joint plan of two profiles from tomorrow, made as `over` says: the first person's plan. */
  const jointPlan = async (over: Partial<GeneratePlanRequest> = {}): Promise<MealPlan> => {
    second ??= await aProfile(t, user, { name: 'Second' });
    const made = await t.app.get(PlanGenerationService).generate(
      user.id,
      'en',
      GeneratePlanRequest.parse({
        profileId: profile.id,
        withProfileId: second.id,
        startDate: dayAfter(today, 1),
        durationDays: 3,
        ...over,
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
        name: 'cooked ahead, wasting less',
        plan: () => planOf({ mealPrepFriendly: true, lessWaste: true }),
      },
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
      { name: 'made together, for both', plan: () => jointPlan(), forAll: true },
      {
        name: 'made together and cooked ahead, for both',
        plan: () => jointPlan({ mealPrepFriendly: true, durationDays: 4 }),
        forAll: true,
      },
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
          expect(offer.packs, `${kind.name}, offer ${ask + 1}`).toEqual(
            saidOfPacks(packEffect(before, after)),
          );
          offers += 1;
        }
      }
      expect(offers, kind.name).toBeGreaterThan(1);
    }
  });

  describe('weighs a dish as taking it leaves the plan', () => {
    /** What each meal of the plans holds. */
    const portions = async (planIds: string[]) =>
      new Map(
        (
          await t.prisma.plannedMeal.findMany({
            where: { day: { planId: { in: planIds } } },
            select: { id: true, recipeId: true, servings: true, quantityScale: true },
          })
        ).map(({ id, ...meal }) => [
          id,
          { ...meal, quantityScale: Number(meal.quantityScale.toFixed(6)) },
        ]),
      );

    /**
     * An offer for the meal, taken: what the offer's quick count took each meal of the plans to hold with the dish it
     * offered, and what each holds once the offer is taken. `byHand` is a favourite picked for it.
     */
    const weighedAndTaken = async (
      planId: string,
      plannedMealId: string,
      { forAll = false, byHand }: { forAll?: boolean; byHand?: string } = {},
    ) => {
      const strategy = byHand ? ('favorite' as const) : ('random' as const);
      const swaps = t.app.get(MealSwapService);
      const inside = swaps as unknown as {
        countOf: (...args: unknown[]) => Promise<{ count: KitchenCount } | null>;
      };
      const real = inside.countOf.bind(swaps);
      const weighed: ReadonlyMap<string, HeldInstead>[] = [];
      const spy = vi.spyOn(inside, 'countOf').mockImplementation(async (...args) => {
        const read = (await real(...args))!;
        const { effect } = read.count;
        read.count.effect = (instead) => {
          weighed.push(instead);
          return effect(instead);
        };
        return read;
      });
      const plan = await read(planId);
      const planIds = [planId, ...(plan.joint ? [plan.joint.planId] : [])];
      const before = await portions(planIds);
      const offer = await swaps.preview(
        user.id,
        'en',
        SwapMealRequest.parse({
          planId,
          plannedMealId,
          strategy,
          forAll,
          ...(byHand ? { favoriteRecipeId: byHand } : {}),
        }),
      );
      spy.mockRestore();
      await swaps.apply(user.id, 'en', {
        planId,
        plannedMealId,
        recipeId: offer.recipe.id,
        revision: offer.revision,
        strategy,
        allowOffDiet: false,
        together: (offer.cooking?.changes.length ?? 0) > 0,
        forAll,
      });
      const instead = weighed.find((one) => one.get(plannedMealId)?.recipeId === offer.recipe.id)!;
      const counted = new Map(
        [...before].map(([id, meal]) => {
          const now = instead.get(id);
          return [
            id,
            {
              recipeId: now?.recipeId ?? meal.recipeId,
              servings: now?.servings ?? meal.servings,
              quantityScale: Number((now?.quantityScale ?? meal.quantityScale).toFixed(6)),
            },
          ];
        }),
      );
      return { offer, before, counted, after: await portions(planIds), instead };
    };

    /** A meal of a day of a plan cooked ahead: the first day's lunch is cooked for the second as well. */
    const mealOf = (plan: MealPlan, day: number, type: MealType) =>
      plan.days[day]!.meals.find((meal) => meal.mealType === type)!;
    const lunchOf = (plan: MealPlan, day: number) => mealOf(plan, day, 'lunch');
    /** The meals of the plans that hold another dish now than they did. */
    const given = (
      before: ReadonlyMap<string, { recipeId: string | null }>,
      now: ReadonlyMap<string, { recipeId: string | null }>,
    ) =>
      [...now]
        .filter(([id, meal]) => meal.recipeId !== before.get(id)!.recipeId)
        .map(([id]) => id)
        .sort();
    /** The days of the plan aim at a tenth more than they hold: sizing one raises its portions. */
    const aimHigher = async (planId: string) => {
      for (const day of await t.prisma.mealPlanDay.findMany({ where: { planId } }))
        await t.prisma.mealPlanDay.update({
          where: { id: day.id },
          data: { calorieTarget: Math.round(day.calorieTarget * 1.1) },
        });
    };

    it('in every portion of its pot, each of their days sized around it', async () => {
      const plan = await planOf({ mealPrepFriendly: true });
      await aimHigher(plan.id);

      const { offer, counted, after } = await weighedAndTaken(plan.id, lunchOf(plan, 0).id);

      expect(offer.cooking!.changes).toHaveLength(1);
      expect(after.get(lunchOf(plan, 1).id)!.recipeId).toBe(offer.recipe.id);
      expect(counted).toEqual(after);
    });

    it('its portion free of the hold on the dish it replaces', async () => {
      const plan = await planOf({ mealPrepFriendly: true });
      const held = [lunchOf(plan, 0).id, lunchOf(plan, 1).id];
      await t.prisma.plannedMeal.updateMany({
        where: { id: { in: held } },
        data: { portionHeld: true },
      });
      await aimHigher(plan.id);

      const { counted, after } = await weighedAndTaken(plan.id, held[0]!);

      for (const id of held) expect(after.get(id)!.quantityScale).toBeGreaterThan(1.02);
      expect(counted).toEqual(after);
    });

    it('no more held to the pot of the dish it replaces, cooked already', async () => {
      const plan = await planOf({ mealPrepFriendly: true });
      await t.prisma.plannedMeal.updateMany({
        where: { dayId: plan.days[0]!.id },
        data: { eatenAt: new Date() },
      });
      await aimHigher(plan.id);
      const fromPots = (await read(plan.id)).days[1]!.meals.filter((meal) => meal.pot !== null);
      let past = 0;

      for (const { id, pot } of fromPots) {
        const { counted, after } = await weighedAndTaken(plan.id, id);

        expect(counted).toEqual(after);
        const { servings, quantityScale } = after.get(id)!;
        if (servings * quantityScale > pot!.cooked + 0.02) past += 1;
      }

      // Some take more than the pot of the dish before held for them: they would have been held to it.
      expect(past).toBeGreaterThan(0);
    });

    it("in every portion of its pot in both plans, where it is the other person's dish too, but one eaten", async () => {
      const plan = await jointPlan({ mealPrepFriendly: true, durationDays: 4 });
      const theirs = await read(plan.joint!.planId);
      const eaten = lunchOf(theirs, 1).id;
      const taking = [lunchOf(plan, 0).id, lunchOf(plan, 1).id, lunchOf(theirs, 0).id];

      for (const someEaten of [false, true]) {
        await aimHigher(plan.id);
        await aimHigher(theirs.id);
        await t.prisma.plannedMeal.update({
          where: { id: eaten },
          data: { eatenAt: someEaten ? new Date() : null },
        });
        const { offer, before, counted, after, instead } = await weighedAndTaken(
          plan.id,
          lunchOf(plan, 0).id,
          { forAll: true },
        );

        expect(given(before, after)).toEqual([...taking, ...(someEaten ? [] : [eaten])].sort());
        expect(given(before, counted)).toEqual(given(before, after));
        for (const id of given(before, after))
          expect(counted.get(id)).toMatchObject({
            recipeId: offer.recipe.id,
            servings: after.get(id)!.servings,
          });
        // Each meal the swap changes, on every day it changes, is counted as the day sized again leaves it.
        const changed = [...after]
          .filter(([id, meal]) => JSON.stringify(meal) !== JSON.stringify(before.get(id)))
          .map(([id]) => id);
        expect(changed.length).toBeGreaterThan(taking.length + 1);
        expect(changed.filter((id) => !instead.has(id))).toEqual([]);
      }
    });

    it('in no portion of its pot it may not stand on, in either plan', async () => {
      const plan = await jointPlan({ mealPrepFriendly: true, durationDays: 4 });
      const theirs = await read(plan.joint!.planId);
      // The first day's dinner holds the dish of its lunch too, for both: one pot for the three meals of each.
      await t.prisma.plannedMeal.updateMany({
        where: { id: { in: [plan, theirs].map((of) => mealOf(of, 0, 'dinner').id) } },
        data: { recipeId: lunchOf(plan, 0).recipe!.id },
      });
      const forLunch = await t.prisma.recipe.findFirstOrThrow({
        where: { mealTypes: { equals: ['lunch'] }, id: { not: lunchOf(plan, 0).recipe!.id } },
      });

      const { offer, before, counted, after } = await weighedAndTaken(
        plan.id,
        lunchOf(plan, 0).id,
        { forAll: true, byHand: forLunch.id },
      );

      expect(offer.cooking!.stays).toEqual([{ date: plan.days[0]!.date, mealType: 'dinner' }]);
      expect(given(before, after)).toEqual(
        [plan, theirs].flatMap((of) => [lunchOf(of, 0).id, lunchOf(of, 1).id]).sort(),
      );
      expect(given(before, counted)).toEqual(given(before, after));
    });
  });

  it('offers a dish that does best by the packs of all it weighs, in a plan that wastes less', async () => {
    const swaps = t.app.get(MealSwapService);
    const inside = swaps as unknown as {
      quickCounts: (...args: unknown[]) => Promise<Map<string, PackEffect>>;
      tryOffer: (...args: unknown[]) => Promise<PackEffect>;
    };
    const quick = vi.spyOn(inside, 'quickCounts');
    const tried = vi.spyOn(inside, 'tryOffer');
    const plan = await planOf({ lessWaste: true }, profile, 7);
    let closing = 0;
    for (const meal of toSwap(plan)) {
      quick.mockClear();
      tried.mockClear();
      const offer = await swaps.preview(
        user.id,
        'en',
        SwapMealRequest.parse({ planId: plan.id, plannedMealId: meal.id, strategy: 'random' }),
      );
      const counts = (await quick.mock.results[0]!.value) as Map<string, PackEffect>;
      const best = Math.min(...[...counts.values()].map(packRank));
      // A dish the full count found worse gives its place to another; the first one chosen is what the rule says.
      if (tried.mock.calls.length > 1 || best > 0) continue;
      expect(packRank(counts.get(offer.recipe.id))).toBe(best);
      if (best < 0) closing += 1;
    }
    expect(closing).toBeGreaterThan(1);
    quick.mockRestore();
    tried.mockRestore();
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
