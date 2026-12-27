// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  AiSwapMealRequest,
  GeneratePlanRequest,
  ProfileUpdate,
  SwapIngredientRequest,
  SwapMealRequest,
  type DaySettingsPreview,
  type MacroKinds,
  type MealPlan,
  type MealPlanDay,
  type PlanCalendar,
  type PlannedMeal,
  type Profile,
  type RebalanceResult,
  type ShoppingList,
} from '@diet-app/shared';
import { Prisma } from '@prisma/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TOPPING_BY_KEY, toppingRefusal } from '../engine/toppings.js';
import type { ModelRequest } from '../testing/fake-model.js';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aProfile, aSwap, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { ProfilesService } from '../profiles/profiles.service.js';
import { IngredientSwapService } from './ingredient-swap.service.js';
import { MealPlansService } from './meal-plans.service.js';
import { MealSwapService } from './meal-swap.service.js';
import { PlanGenerationService } from './plan-generation.service.js';
import { dishTraitsOf, toppingAskOfDay, toppingOptionsOf } from './toppings-store.js';

describe('a topping on one plate of a joint plan', () => {
  let t: TestApp;
  let user: TestUser;
  let adam: Profile;
  let ewa: Profile;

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
    adam = await aProfile(t, user, { name: 'Adam', mealCount: 3, dietType: 'high_protein' });
    ewa = await aProfile(t, user, {
      name: 'Ewa',
      sex: 'female',
      heightCm: 165,
      weightKg: 60,
      mealCount: 3,
    });
  });

  const together = (first: Profile, second: Profile): Promise<MealPlan> =>
    t.app.get(PlanGenerationService).generate(
      user.id,
      'en',
      GeneratePlanRequest.parse({
        profileId: first.id,
        withProfileId: second.id,
        startDate: '2026-01-05',
        durationDays: 7,
      }),
    );
  const read = (planId: string): Promise<MealPlan> =>
    t.app.get(MealPlansService).get(user.id, 'en', planId);
  /**
   * Ewa on a vegan diet: the dishes the two eat leave Adam's high-protein day off its split on most days, whatever the
   * draw, so the plans have toppings to draw.
   */
  const veganEwa = async (): Promise<Profile> =>
    (
      await t
        .http()
        .patch(`/api/profiles/${ewa.id}`)
        .set(as(user))
        .send({ dietType: 'vegan' })
        .expect(200)
    ).body;
  const toppingsOf = (plan: MealPlan) =>
    plan.days.flatMap((day) =>
      day.meals.filter((meal) => meal.topping !== null).map((meal) => ({ day, meal })),
    );

  it('goes on a shared plate of the person whose day the shared dishes leave off its split, and fits dish and person', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    const topped = toppingsOf(adams);

    expect(topped.length).toBeGreaterThan(0);
    const traits = await dishTraitsOf(
      t.prisma,
      topped.map(({ meal }) => meal.recipe!.id),
    );
    const foods = new Map(
      (await toppingOptionsOf(t.prisma)).map((option) => [option.topping.key, option.food]),
    );
    for (const { meal } of topped) {
      // On a meal both eat, and on that plate alone.
      expect(meal.shared).not.toBeNull();
      const theirs = ewas.days
        .flatMap((day) => day.meals)
        .find((one) => one.id === meal.shared!.with.mealId)!;
      expect(theirs.topping).toBeNull();
      const topping = TOPPING_BY_KEY.get(meal.topping!.key)!;
      expect(
        toppingRefusal(
          topping,
          foods.get(topping.key)!,
          traits.get(meal.recipe!.id)!,
          meal.mealType,
          {
            diet: 'high_protein',
            kinds: null,
            banded: true,
            allergens: [],
            excluded: new Set(),
            disliked: new Set(),
            fullKinds: new Set(),
          },
        ),
      ).toBeNull();
      expect(topping.amounts).toContain(meal.topping!.ingredient.quantity);
    }
  });

  it('reads a dish built on tofu as one whose plate beside it stays of plants', async () => {
    const [onTofu, withChicken] = await Promise.all(
      ['baked-tofu-with-broccoli', 'chicken-rice-broccoli'].map((slug) =>
        t.prisma.recipe.findFirstOrThrow({ where: { slug }, select: { id: true } }),
      ),
    );
    const dishes = await dishTraitsOf(t.prisma, [onTofu.id, withChicken.id]);
    expect(dishes.get(onTofu.id)!.meatStandIn).toBe(true);
    expect(dishes.get(withChicken.id)!.meatStandIn).toBe(false);
  });

  it('is chosen knowing what the person had on the other days of the weeks around its day', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    const topped = toppingsOf(adams);
    const [{ day }] = topped;
    const plan = await t.prisma.mealPlan.findUniqueOrThrow({
      where: { id: adams.id },
      select: { id: true, profileId: true },
    });

    const { used } = await toppingAskOfDay(
      t.prisma,
      plan,
      { diet: 'high_protein', kinds: null, banded: true },
      new Date(`${day!.date}T00:00:00Z`),
      [],
    );

    const others = new Map<string, number>();
    for (const one of topped) {
      if (one.day.date === day!.date) continue;
      others.set(one.meal.topping!.key, (others.get(one.meal.topping!.key) ?? 0) + 1);
    }
    expect(used).toEqual(others);
  });

  it('counts in its day, beside the dish’s own figures', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    for (const day of adams.days) {
      const sum = (key: 'calories' | 'protein' | 'fat' | 'carbs') =>
        day.meals.reduce(
          (total, meal) => total + meal.nutrition[key] + (meal.topping?.nutrition[key] ?? 0),
          0,
        );
      expect(day.dayNutrition).toEqual({
        calories: sum('calories'),
        protein: sum('protein'),
        fat: sum('fat'),
        carbs: sum('carbs'),
      });
    }
    const [{ meal }] = toppingsOf(adams);
    // The meal's own figures are its dish's.
    expect(meal!.nutrition.calories).toBe(
      Math.round(meal!.recipe!.nutritionPerServing.calories * meal!.servings * meal!.quantityScale),
    );
  });

  it('counts in its day in the calendar as in the plan, and in where the day stands', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    expect(toppingsOf(adams).length).toBeGreaterThan(0);

    const calendar = (
      await t
        .http()
        .get(
          `/api/meal-plans/calendar?profileId=${adam.id}&from=${adams.startDate}&to=${adams.days.at(-1)!.date}`,
        )
        .set(as(user))
        .expect(200)
    ).body as PlanCalendar;

    expect(
      calendar.days.map(({ date, calories, offTarget }) => ({ date, calories, offTarget })),
    ).toEqual(
      adams.days.map(({ date, dayNutrition, offTarget }) => ({
        date,
        calories: dayNutrition.calories,
        offTarget,
      })),
    );
  });

  it('stays on a plate eaten with it, and goes from a meal no longer shared', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    const [first, second] = toppingsOf(adams);
    // A meal is marked eaten on its day.
    const plans = t.app.get(MealPlansService);
    const today = plans.today;
    plans.today = () => first!.day.date;

    await t
      .http()
      .patch(`/api/meal-plans/${adams.id}/meals/${first!.meal.id}/eaten`)
      .set(as(user))
      .send({ eaten: true, forAll: false })
      .expect(200);
    const eaten = (await read(adams.id)).days
      .flatMap((day) => day.meals)
      .find((meal) => meal.id === first!.meal.id)!;
    expect(eaten.eatenAt).not.toBeNull();
    expect(eaten.topping).toEqual(first!.meal.topping);

    // The diary has it with the meal, its figures in the meal's.
    const diary = await t
      .http()
      .get(`/api/diary/day?profileId=${adam.id}&date=${first!.day.date}`)
      .set(as(user))
      .expect(200);
    const inDiary = (
      diary.body.plan.meals as { id: string; nutrition: { calories: number }; topping: unknown }[]
    ).find((meal) => meal.id === eaten.id)!;
    expect(inDiary.topping).toEqual({
      name: eaten.topping!.ingredient.name,
      display: eaten.topping!.ingredient.display,
    });
    expect(inDiary.nutrition.calories).toBe(
      eaten.nutrition.calories + eaten.topping!.nutrition.calories,
    );

    plans.today = today;
    const other =
      second ?? toppingsOf(await read(adams.id)).find(({ meal }) => meal.id !== first!.meal.id);
    if (!other) return;
    const swapped = await aSwap(t, user, {
      planId: adams.id,
      plannedMealId: other.meal.id,
      strategy: 'random',
    });
    const now = swapped.plan.days
      .flatMap((day) => day.meals)
      .find(
        (meal) =>
          meal.mealType === other.meal.mealType &&
          swapped.plan.days.find((day) => day.date === other.day.date)!.meals.includes(meal),
      )!;
    expect(now.shared).toBeNull();
    expect(now.topping).toBeNull();
  });

  it('goes from the plate when the other person changes the dish they shared for themselves alone, and their plan says it changed', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    const [{ meal }] = toppingsOf(adams);

    // Ewa takes another recipe for her own meal: the dish is no longer one both eat.
    await aSwap(t, user, {
      planId: ewas.id,
      plannedMealId: meal!.shared!.with.mealId,
      strategy: 'random',
    });

    const after = await read(adams.id);
    const his = after.days.flatMap((day) => day.meals).find((one) => one.id === meal!.id)!;
    expect(his.recipe!.id).toBe(meal!.recipe!.id);
    expect(his.shared).toBeNull();
    expect(his.topping).toBeNull();
    expect(after.revision).toBeGreaterThan(adams.revision);
  });

  it('goes from the plate when the other person changes the dish they shared, on plans that waste less as well', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    // Plans that waste less keep a day on its target as it is: a dish no longer both eat is put right all the same.
    for (const id of [ewas.id, adams.id]) {
      const stored = (await t.prisma.mealPlan.findUniqueOrThrow({ where: { id } }))
        .options as Record<string, unknown>;
      await t.prisma.mealPlan.update({
        where: { id },
        data: { options: { ...stored, lessWaste: true } },
      });
    }
    const [{ day, meal }] = toppingsOf(adams);
    // His day of the topping at its target, the topping counted: a day such a plan keeps as it is.
    const toppings = day.meals.reduce(
      (sum, one) => sum + (one.topping?.nutrition.calories ?? 0),
      0,
    );
    const dishes = day.meals.filter((one) => one.recipe !== null);
    const dishKcal = dishes.reduce((sum, one) => sum + one.nutrition.calories, 0);
    for (const one of dishes) {
      await t.prisma.plannedMeal.update({
        where: { id: one.id },
        data: { quantityScale: (one.quantityScale * (day.calorieTarget - toppings)) / dishKcal },
      });
    }

    await aSwap(t, user, {
      planId: ewas.id,
      plannedMealId: meal!.shared!.with.mealId,
      strategy: 'random',
    });

    const after = await read(adams.id);
    const his = after.days.flatMap((one) => one.meals).find((one) => one.id === meal!.id)!;
    expect(his.shared).toBeNull();
    expect(his.topping).toBeNull();
  });

  /** What the meals of the days hold that a swap and its undo move, as the plan keeps them. */
  const rowsOf = (dayIds: readonly string[]) =>
    t.prisma.plannedMeal.findMany({
      where: { dayId: { in: [...dayIds] } },
      select: {
        id: true,
        recipeId: true,
        servings: true,
        quantityScale: true,
        swapHistory: true,
        toppingKey: true,
        toppingAmount: true,
        plate: true,
        rests: true,
        sharedMealId: true,
      },
      orderBy: { id: 'asc' },
    });

  it('comes back with a dish both ate when a swap made for one alone is taken back, the topping with it', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    const [{ day, meal }] = toppingsOf(adams);
    const herDay = ewas.days.find((one) => one.date === day!.date)!;
    const before = await rowsOf([day!.id, herDay.id]);

    // Adam takes another recipe for his own meal alone: the dish is no longer one both eat.
    const swapped = await aSwap(t, user, {
      planId: adams.id,
      plannedMealId: meal!.id,
      strategy: 'random',
    });
    const unlinked = await rowsOf([day!.id, herDay.id]);
    expect(unlinked.find((row) => row.id === meal!.shared!.with.mealId)!.sharedMealId).toBeNull();

    await t.app
      .get(MealPlansService)
      .undoSwap(user.id, 'en', { planId: adams.id, revision: swapped.plan.revision });

    // The meal is one both eat again, under its own link, and both days hold the portions, plates and toppings
    // they held before the swap.
    expect(await rowsOf([day!.id, herDay.id])).toEqual(before);
    const history = await t.app.get(MealPlansService).dayHistory(user.id, 'en', adams.id, day!.id);
    expect(history.events[0]!.cause).toBe('swap-undo');
  });

  it('puts back the other person’s day the swap sized without the dish both ate, and her plan and day say so', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    // A meal both eat whose plate is her own: a topping or a plate of hers, which a swap of his alone takes off.
    const hers = await t.prisma.plannedMeal.findFirstOrThrow({
      where: {
        day: { planId: ewas.id },
        sharedMealId: { not: null },
        OR: [{ toppingKey: { not: null } }, { plate: { not: Prisma.DbNull } }],
      },
      select: { id: true, dayId: true, sharedMealId: true },
    });
    const his = await t.prisma.plannedMeal.findFirstOrThrow({
      where: { sharedMealId: hers.sharedMealId, day: { planId: adams.id } },
      select: { id: true, dayId: true },
    });
    const before = await rowsOf([his.dayId, hers.dayId]);

    const swapped = await aSwap(t, user, {
      planId: adams.id,
      plannedMealId: his.id,
      strategy: 'random',
    });
    const herPlanSwapped = await read(ewas.id);
    const [sized] = (await rowsOf([hers.dayId])).filter((row) => row.id === hers.id);
    expect(sized).toMatchObject({ sharedMealId: null, toppingKey: null, plate: null });

    await t.app
      .get(MealPlansService)
      .undoSwap(user.id, 'en', { planId: adams.id, revision: swapped.plan.revision });

    expect(await rowsOf([his.dayId, hers.dayId])).toEqual(before);
    // Her plan changed again: a client that holds it reads it again, and her day says why.
    expect((await read(ewas.id)).revision).toBeGreaterThan(herPlanSwapped.revision);
    const history = await t.app
      .get(MealPlansService)
      .dayHistory(user.id, 'en', ewas.id, hers.dayId);
    expect(history.events[0]!.cause).toBe('swap-undo');
  });

  it('links the dish again when the other person changed another day since the swap, and sizes her day with it', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    const hers = await t.prisma.plannedMeal.findFirstOrThrow({
      where: {
        day: { planId: ewas.id },
        sharedMealId: { not: null },
        OR: [{ toppingKey: { not: null } }, { plate: { not: Prisma.DbNull } }],
      },
      select: { id: true, dayId: true, sharedMealId: true },
    });
    const his = await t.prisma.plannedMeal.findFirstOrThrow({
      where: { sharedMealId: hers.sharedMealId, day: { planId: adams.id } },
      select: { id: true },
    });
    const swapped = await aSwap(t, user, {
      planId: adams.id,
      plannedMealId: his.id,
      strategy: 'random',
    });
    // Ewa then changes a meal of another day: her plan no longer stands as the swap left it.
    const another = ewas.days.find((day) => day.id !== hers.dayId)!.meals[0]!;
    await aSwap(t, user, { planId: ewas.id, plannedMealId: another.id, strategy: 'random' });
    const herPlanMoved = await read(ewas.id);

    await t.app
      .get(MealPlansService)
      .undoSwap(user.id, 'en', { planId: adams.id, revision: swapped.plan.revision });

    // Both hold the dish again: it is shared again under its link, and her day is sized with it.
    const [herMeal] = (await rowsOf([hers.dayId])).filter((row) => row.id === hers.id);
    expect(herMeal!.sharedMealId).toBe(hers.sharedMealId);
    expect((await read(ewas.id)).revision).toBeGreaterThan(herPlanMoved.revision);
    const history = await t.app
      .get(MealPlansService)
      .dayHistory(user.id, 'en', ewas.id, hers.dayId);
    expect(history.events[0]!.cause).toBe('swap-undo');
  });

  it('comes back as a dish of his own when a swap for both is taken back after her plan moved on, its topping off', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    const [{ day, meal }] = toppingsOf(adams);
    const swaps = t.app.get(MealSwapService);
    const asked = SwapMealRequest.parse({
      planId: adams.id,
      plannedMealId: meal!.id,
      strategy: 'random',
      forAll: true,
    });
    const offer = await swaps.preview(user.id, 'en', asked);
    const swapped = await swaps.apply(user.id, 'en', {
      planId: adams.id,
      plannedMealId: meal!.id,
      recipeId: offer.recipe.id,
      revision: offer.revision,
      strategy: 'random',
      allowOffDiet: false,
      forAll: true,
    });
    // Her plan no longer stands as the swap left it: the undo takes back his meal alone.
    await t.prisma.mealPlan.update({
      where: { id: ewas.id },
      data: { revision: { increment: 1 } },
    });

    await t.app
      .get(MealPlansService)
      .undoSwap(user.id, 'en', { planId: adams.id, revision: swapped.plan.revision });

    // His dish is back and hers is the new one: no plate or topping of a dish both ate stays on his.
    const [his] = (await rowsOf([day!.id])).filter((row) => row.id === meal!.id);
    expect(his).toMatchObject({
      recipeId: meal!.recipe!.id,
      sharedMealId: null,
      toppingKey: null,
      plate: null,
    });
  });

  it('comes back with a dish both ate when a swap of one of its ingredients for one alone is taken back', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    const swaps = t.app.get(IngredientSwapService);
    // A meal both eat with an ingredient the catalogue has a substitute for.
    let found: { day: MealPlanDay; meal: PlannedMeal; from: string; to: string } | null = null;
    for (const day of adams.days)
      for (const meal of day.meals) {
        if (found || !meal.shared) continue;
        const [suggestion] = await swaps.suggestions(user.id, 'en', adams.id, meal.id);
        if (suggestion)
          found = { day, meal, from: suggestion.fromIngredientId, to: suggestion.to.id };
      }
    expect(found).not.toBeNull();
    const herDay = ewas.days.find((one) => one.date === found!.day.date)!;
    const before = await rowsOf([found!.day.id, herDay.id]);

    const swapped = await swaps.applyIngredientSwap(
      user.id,
      'en',
      SwapIngredientRequest.parse({
        planId: adams.id,
        plannedMealId: found!.meal.id,
        fromIngredientId: found!.from,
        toIngredientId: found!.to,
        acceptChange: true,
      }),
    );
    const hers = (await rowsOf([herDay.id])).find(
      (row) => row.id === found!.meal.shared!.with.mealId,
    )!;
    expect(hers.sharedMealId).toBeNull();

    await t.app
      .get(MealPlansService)
      .undoSwap(user.id, 'en', { planId: adams.id, revision: swapped.plan.revision });

    expect(await rowsOf([found!.day.id, herDay.id])).toEqual(before);
  });

  it('comes back as a dish of his own when the other person changed theirs after the swap, and his day takes the topping off', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    const [{ day, meal }] = toppingsOf(adams);
    const swapped = await aSwap(t, user, {
      planId: adams.id,
      plannedMealId: meal!.id,
      strategy: 'random',
    });
    // Ewa then takes another recipe for her meal of that time of day as well.
    await aSwap(t, user, {
      planId: ewas.id,
      plannedMealId: meal!.shared!.with.mealId,
      strategy: 'random',
    });

    await t.app
      .get(MealPlansService)
      .undoSwap(user.id, 'en', { planId: adams.id, revision: swapped.plan.revision });

    // His dish is back, his own: no plate and no topping are kept for a dish nobody shares with him.
    const [his] = (await rowsOf([day!.id])).filter((row) => row.id === meal!.id);
    expect(his).toMatchObject({
      recipeId: meal!.recipe!.id,
      sharedMealId: null,
      toppingKey: null,
      toppingAmount: null,
      plate: null,
    });
  });

  it('is bought with the plan: the shopping list holds as much more of its food as the plates take', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    const plates = new Map<string, number>();
    for (const { meal } of toppingsOf(adams)) {
      const { ingredientId, quantity } = meal.topping!.ingredient;
      plates.set(ingredientId, (plates.get(ingredientId) ?? 0) + quantity);
    }
    expect(plates.size).toBeGreaterThan(0);
    /** The plan's list, as much of each food as it says to buy, in the unit of the food's amounts. */
    const bought = async () => {
      const list = (
        await t
          .http()
          .post('/api/shopping-lists/generate')
          .set(as(user))
          .send({ planId: adams.id })
          .expect(201)
      ).body as ShoppingList;
      return new Map(
        list.groups
          .flatMap((group) => group.items)
          .map((item) => [
            item.ingredientId,
            {
              amount:
                item.unit === 'piece'
                  ? item.totalQuantity * item.gramsPerPiece!
                  : item.totalQuantity,
              // A list buys whole pieces, or the next 5 g or 5 ml.
              step: item.unit === 'piece' ? item.gramsPerPiece! : 5,
            },
          ]),
      );
    };

    const topped = await bought();
    await t.prisma.plannedMeal.updateMany({
      where: { day: { planId: adams.id } },
      data: { toppingKey: null, toppingAmount: null },
    });
    const plain = await bought();

    for (const [ingredientId, plate] of plates) {
      const more = topped.get(ingredientId)!.amount - (plain.get(ingredientId)?.amount ?? 0);
      expect(more).toBeGreaterThanOrEqual(plate - topped.get(ingredientId)!.step);
      expect(more).toBeLessThanOrEqual(plate + topped.get(ingredientId)!.step);
    }
  });

  it('opens its pack as a line of a recipe does, in what the plan’s packs use', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    const bare = adams.days.flatMap((day) => day.meals).find((meal) => meal.topping === null)!;
    const before = adams.packs.used;

    // 150 g of Greek yogurt, whose 400 g pack does not keep once open.
    await t.prisma.plannedMeal.update({
      where: { id: bare.id },
      data: { toppingKey: 'greek_yogurt', toppingAmount: 150 },
    });

    expect((await read(adams.id)).packs.used).toBe(before + 150);
  });

  it('goes with the dish a leftover takes the place of, and comes back with it when the leftover is undone', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    const target = toppingsOf(adams).find(({ day }) => day.date !== adams.days[0]!.date)!;
    const eve = adams.days[adams.days.findIndex((day) => day.id === target.day.id) - 1]!;
    const source = eve.meals.find((meal) => meal.recipe !== null)!;
    // Carried on the evening before the topped meal's day, from a meal of that evening.
    const plans = t.app.get(MealPlansService);
    const today = plans.today;
    plans.today = () => eve.date;
    const path = `/api/meal-plans/${adams.id}/meals/${source.id}/leftover`;

    const carried = (
      (
        await t
          .http()
          .post(path)
          .set(as(user))
          .send({ mealType: target.meal.mealType, left: 1 })
          .expect(200)
      ).body as RebalanceResult
    ).plan;
    const there = carried.days
      .find((day) => day.id === target.day.id)!
      .meals.find((meal) => meal.mealType === target.meal.mealType)!;
    expect(there.leftover).not.toBeNull();
    expect(there.topping).toBeNull();

    const leftover = carried.days.flatMap((day) => day.meals).find((meal) => meal.id === there.id)!;
    await t
      .http()
      .delete(`/api/meal-plans/${adams.id}/meals/${leftover.id}/leftover`)
      .set(as(user))
      .expect(200);
    plans.today = today;
    const back = (await read(adams.id)).days
      .find((day) => day.id === target.day.id)!
      .meals.find((meal) => meal.mealType === target.meal.mealType)!;
    expect(back.leftover).toBeNull();
    expect(back.topping).toEqual(target.meal.topping);
  });

  it('counts in what a change of its day’s settings says the day comes to', async () => {
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    const [{ day }] = toppingsOf(adams);

    // On its day, the settings as they are: nothing is drawn or sized again, so the day comes to what it holds now.
    const plans = t.app.get(MealPlansService);
    const today = plans.today;
    plans.today = () => day!.date;
    const preview = (
      await t
        .http()
        .post(`/api/meal-plans/${adams.id}/days/${day!.id}/settings/preview`)
        .set(as(user))
        .send({
          dayType: day!.overrides?.dayType ?? 'normal',
          skip: false,
          mealCount: day!.mealCount,
          calorieTarget: day!.overrides?.calorieTarget ?? null,
          cookTimeBudgetMinutes: day!.overrides?.cookTimeBudgetMinutes ?? null,
          useUpBy: day!.overrides?.useUpBy ?? false,
        })
        .expect(200)
    ).body as DaySettingsPreview;
    plans.today = today;

    expect(preview.unchanged).toBe(true);
    expect(preview.dayCalories).toBe(day!.dayNutrition.calories);
  });

  describe('on days sized again', () => {
    let adams: MealPlan;
    let today: () => string;

    beforeEach(async () => {
      adams = await read((await together(await veganEwa(), adam)).joint!.planId);
      const plans = t.app.get(MealPlansService);
      today = plans.today;
      plans.today = () => adams.days[0]!.date;
    });

    afterEach(() => {
      t.app.get(MealPlansService).today = today;
    });

    it('counts in what another target of its day comes to, given, changed or taken off as the change does it', async () => {
      const given = (day: MealPlanDay) =>
        day.meals.flatMap(({ topping }) =>
          topping ? [[topping.key, topping.ingredient.quantity]] : [],
        );
      let [held, moved] = [0, 0];
      for (const [index, { id }] of adams.days.entries()) {
        const before = (await read(adams.id)).days.find((day) => day.id === id)!;
        const settings = {
          dayType: 'normal',
          skip: false,
          mealCount: before.mealCount,
          calorieTarget: Math.round(before.calorieTarget) + [500, -400, 900][index % 3]!,
          cookTimeBudgetMinutes: null,
          useUpBy: false,
        };
        const said: DaySettingsPreview = (
          await t
            .http()
            .post(`/api/meal-plans/${adams.id}/days/${id}/settings/preview`)
            .set(as(user))
            .send(settings)
            .expect(200)
        ).body;
        await t
          .http()
          .put(`/api/meal-plans/${adams.id}/days/${id}/settings`)
          .set(as(user))
          .send({ ...settings, revision: said.revision })
          .expect(200);

        const after = (await read(adams.id)).days.find((day) => day.id === id)!;
        expect(said.dayCalories).toBe(after.dayNutrition.calories);
        for (const meal of said.meals)
          if (meal.portion)
            expect(meal.portion.calories.then).toBe(
              after.meals.find((one) => one.id === meal.mealId)!.nutrition.calories,
            );
        if (given(after).length > 0) held += 1;
        if (JSON.stringify(given(after)) !== JSON.stringify(given(before))) moved += 1;
      }
      // A day with a topping after the change is among them, and one the change gave another, or took it off.
      expect(held).toBeGreaterThan(0);
      expect(moved).toBeGreaterThan(0);
    });

    it('counts in its day as the rest of the plan is shared again, which leaves a day on its target there', async () => {
      const onTarget = toppingsOf(adams).filter(({ day }) => day!.offTarget === null);
      expect(onTarget.length).toBeGreaterThan(0);

      await t
        .http()
        .post(`/api/meal-plans/${adams.id}/rebalance`)
        .set(as(user))
        .send({ scope: 'plan', date: adams.days[0]!.date })
        .expect(201);

      const after = await read(adams.id);
      for (const { day, meal } of onTarget) {
        const now = after.days.find((one) => one.id === day!.id)!;
        expect(now.meals.find((one) => one.id === meal.id)!.topping).toEqual(meal.topping);
        // No further from its target than it was, but for the rounding of its meals.
        expect(Math.abs(now.dayNutrition.calories - now.calorieTarget)).toBeLessThanOrEqual(
          Math.abs(day!.dayNutrition.calories - day!.calorieTarget) + now.meals.length,
        );
      }
    });
  });

  it('is drawn again with the days made again for both, and goes with a dish made again for one alone', async () => {
    const ewas = await together(await veganEwa(), adam);
    const again = (planId: string, forAll: boolean) =>
      t
        .http()
        .post(`/api/meal-plans/${planId}/regenerate`)
        .set(as(user))
        .send({ from: '2026-01-05', to: '2026-01-11', includePast: true, forAll })
        .expect(201);

    await again(ewas.id, true);
    const adams = await read(ewas.joint!.planId);
    const topped = toppingsOf(adams);
    expect(topped.length).toBeGreaterThan(0);
    expect(topped.every(({ meal }) => meal.shared !== null)).toBe(true);
    expect(toppingsOf(await read(ewas.id))).toEqual([]);

    // Made again for Adam alone, no meal of his is shared, and none has a topping.
    await again(adams.id, false);
    expect(toppingsOf(await read(adams.id))).toEqual([]);
  });

  describe('named by a model', () => {
    beforeEach(async () => {
      await t.prisma.user.update({ where: { id: user.id }, data: { aiMode: 'admin' } });
    });

    /** The toppings whose foods the test catalogue has. */
    const here = [
      'egg',
      'rice',
      'chickpeas',
      'greek_yogurt',
      'peanut_butter',
      'banana',
      'olive_oil',
    ];
    /** The first candidate the prompt lists toppings beside, with the first of them, or one this instance has that it does not list. */
    const answer = (listed: boolean) => (request: ModelRequest) => {
      const line = request.prompt.split('\n').find((one) => one.includes('| toppings: '))!;
      const recipeId = /id=([0-9a-f-]{36})/.exec(line)![1]!;
      const keys = line.split('| toppings: ')[1]!.split(', ');
      const topping = listed ? keys[0]! : here.find((key) => !keys.includes(key))!;
      return JSON.stringify({ recipeId, reason: 'It goes with the day.', topping });
    };

    it('at an AI swap of a shared meal, is offered and put on the plate, as the engine sizes it', async () => {
      const ewas = await together(ewa, adam);
      const adams = await read(ewas.joint!.planId);
      const meal = adams.days
        .flatMap((day) => day.meals)
        .find((one) => one.shared !== null && one.topping !== null)!;
      let named = '';
      t.model.reply({
        text: (request) => {
          const answered = answer(true)(request);
          named = JSON.parse(answered).topping;
          return answered;
        },
      });

      const swaps = t.app.get(MealSwapService);
      const offer = await swaps.previewWithAi(
        user.id,
        'en',
        AiSwapMealRequest.parse({ planId: adams.id, plannedMealId: meal.id, forAll: true }),
      );
      expect(offer.topping?.key).toBe(named);
      const made = await swaps.apply(user.id, 'en', {
        planId: adams.id,
        plannedMealId: meal.id,
        recipeId: offer.recipe.id,
        revision: offer.revision,
        strategy: 'random',
        allowOffDiet: false,
        forAll: true,
        pick: offer.pick!,
      });
      const swapped = made.plan.days.flatMap((day) => day.meals).find((one) => one.id === meal.id)!;
      // Still shared, and given the topping named, or none where it brings the day no nearer: never another.
      expect(swapped.shared).not.toBeNull();
      expect(swapped.topping === null || swapped.topping.key === named).toBe(true);
    });

    it("is weighed with the other meals' toppings in what the rest of the day holds", async () => {
      const ewas = await together(ewa, adam);
      const adams = await read(ewas.joint!.planId);
      const { day, meal: topped } = toppingsOf(adams)[0]!;
      const other = day.meals.find((one) => one.id !== topped.id && one.recipe !== null)!;
      // On a high-protein day a plate is topped up with protein: enough to tell it apart from rounding.
      expect(topped.topping!.nutrition.protein).toBeGreaterThan(2);
      t.model.reply({ text: 'none of them' });

      await t.app
        .get(MealSwapService)
        .previewWithAi(
          user.id,
          'en',
          AiSwapMealRequest.parse({ planId: adams.id, plannedMealId: other.id }),
        );

      const said = /The rest of the day holds (\d+)P/.exec(t.model.requests.at(-1)!.prompt)!;
      const held = day.meals
        .filter((one) => one.id !== other.id)
        .reduce(
          (sum, one) => sum + one.nutrition.protein + (one.topping?.nutrition.protein ?? 0),
          0,
        );
      expect(Math.abs(Number(said[1]) - held)).toBeLessThanOrEqual(1);
    });

    it('naming a topping not listed beside the dish, is offered none', async () => {
      const ewas = await together(ewa, adam);
      const adams = await read(ewas.joint!.planId);
      const meal = adams.days
        .flatMap((day) => day.meals)
        .find((one) => one.shared !== null && one.topping !== null)!;
      t.model.reply({ text: answer(false) });
      const offer = await t.app
        .get(MealSwapService)
        .previewWithAi(
          user.id,
          'en',
          AiSwapMealRequest.parse({ planId: adams.id, plannedMealId: meal.id, forAll: true }),
        );
      expect(offer.topping).toBeNull();
    });
  });

  it('goes from the meals not eaten of the other plan when one plan of the two is removed, and the days say so', async () => {
    const ewas = await together(await veganEwa(), adam);
    const adams = await read(ewas.joint!.planId);
    const topped = toppingsOf(adams);
    expect(topped.length).toBeGreaterThan(1);
    // A meal eaten with its topping keeps it.
    const eaten = topped[0]!.meal;
    await t.prisma.plannedMeal.update({
      where: { id: eaten.id },
      data: { eatenAt: new Date(`${topped[0]!.day.date}T12:00:00Z`) },
    });

    await t.app.get(MealPlansService).remove(user.id, 'en', ewas.id, '2026-01-05');

    const after = await read(adams.id);
    expect(after.joint).toBeNull();
    expect(toppingsOf(after).map(({ meal }) => meal.id)).toEqual([eaten.id]);
    // Each day that lost one says why in its history.
    for (const { day } of topped.slice(1)) {
      const history = await t.app.get(MealPlansService).dayHistory(user.id, 'en', adams.id, day.id);
      expect(history.events.map((event) => event.cause)).toContain('joint-removed');
    }
  });

  it.each([
    [
      'its preferences alone',
      (food: string) =>
        t.app
          .get(ProfilesService)
          .patchPreferences(user.id, adam.id, { excludedIngredientIds: [food] }, '2026-01-05'),
    ],
    [
      'the whole of it',
      (food: string) =>
        t.app.get(ProfilesService).update(
          user.id,
          adam.id,
          ProfileUpdate.parse({
            ...adam,
            preferences: { ...adam.preferences, excludedIngredientIds: [food] },
          }),
          '2026-01-05',
        ),
    ],
  ])(
    'goes from a plate whose eater may no longer be given it once the profile leaves its food out, sent with %s, and the days say so',
    async (_sent, leaveOut) => {
      // A draw that tops two days, each with a food of its own: the food left out tops one of them.
      const generation = t.app.get(PlanGenerationService);
      generation.nextSeed = () => 4;
      const ewas = await together(await veganEwa(), adam).finally(() => {
        generation.nextSeed = () => 7;
      });
      const adams = await read(ewas.joint!.planId);
      const topped = toppingsOf(adams);
      const foodOf = ({ meal }: (typeof topped)[number]) => meal.topping!.ingredient.ingredientId;
      const foodsOn = (dayId: string) =>
        new Set(topped.filter(({ day }) => day.id === dayId).map(foodOf));
      const food = foodOf(topped[0]!);
      // The toppings of the days the food does not top: leaving it out is no reason to change them.
      const untouched = topped.filter(({ day }) => !foodsOn(day.id).has(food));
      expect(untouched.length).toBeGreaterThan(0);

      await leaveOut(food);

      const after = toppingsOf(await read(adams.id));
      expect(after.filter((topping) => foodOf(topping) === food)).toEqual([]);
      for (const { meal } of untouched) {
        expect(
          after.find((topping) => topping.meal.id === meal.id)?.meal.topping?.ingredient
            .ingredientId,
        ).toBe(meal.topping!.ingredient.ingredientId);
      }
      const history = await t.app
        .get(MealPlansService)
        .dayHistory(user.id, 'en', adams.id, topped[0]!.day.id);
      expect(history.events.map((event) => event.cause)).toContain('preferences');
    },
  );

  describe('beside 110 g of protein drunk that day', () => {
    /** Today: the diary takes a client's date only near its own. */
    const today = new Date().toISOString().slice(0, 10);
    /** The first day of Adam's plan made with Ewa's, both balanced, sized again around the drink. */
    const dayWithTheDrink = async (macroKinds: MacroKinds | null): Promise<MealPlanDay> => {
      await t.prisma.profile.update({
        where: { id: adam.id },
        data: { dietType: 'balanced', macroKinds: macroKinds ?? Prisma.DbNull },
      });
      const { id } = await t.app.get(PlanGenerationService).generate(
        user.id,
        'en',
        GeneratePlanRequest.parse({
          profileId: adam.id,
          withProfileId: ewa.id,
          startDate: today,
          durationDays: 3,
        }),
      );
      expect(toppingsOf(await read(id))).toEqual([]);
      await t
        .http()
        .post('/api/diary/entries')
        .set(as(user))
        .set('X-Client-Date', today)
        .send({
          profileId: adam.id,
          date: today,
          mealType: 'snack',
          kind: 'meal',
          name: 'Protein drink',
          nutrition: { calories: 491, protein: 110, fat: 3, carbs: 6 },
        })
        .expect(201);
      const day = (await read(id)).days[0]!;
      expect(day.dayNutrition.protein).toBeGreaterThan(day.targetMacros.protein + 50);
      return day;
    };
    const keysOf = (day: MealPlanDay) =>
      day.meals.flatMap(({ topping }) => (topping ? [topping.key] : []));

    it('goes on a plate where every macro is an aim: so much protein leaves the day off its split', async () => {
      expect(keysOf(await dayWithTheDrink(null))).toEqual(['olive_oil']);
    });

    it('goes on none where protein is a least: the day is within what its profile sets', async () => {
      const day = await dayWithTheDrink({ protein: 'least', fat: 'most', carbs: 'most' });
      expect(keysOf(day)).toEqual([]);
      expect(day.macrosOff).toBe(false);
    });
  });

  it('is put on no plate of two people the shared dishes suit', async () => {
    await t.prisma.profile.update({ where: { id: adam.id }, data: { dietType: 'balanced' } });
    const ewas = await together(ewa, adam);
    const adams = await read(ewas.joint!.planId);
    expect(toppingsOf(ewas)).toEqual([]);
    expect(toppingsOf(adams)).toEqual([]);
  });
});
