// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Prisma } from '@prisma/client';
import {
  RegenerateDayRequest,
  type DayVariations,
  type MealPlan,
  type Profile,
} from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { ShoppingListsService } from '../shopping-lists/shopping-lists.service.js';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { plansTodayIs } from '../testing/plans-today.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { DayVariationsService } from './day-variations.service.js';
import { MealPlansService } from './meal-plans.service.js';
import { PlanGenerationService, SharedReads } from './plan-generation.service.js';

describe('other ways to fill a day of a plan', () => {
  let t: TestApp;
  let variations: DayVariationsService;
  let plans: MealPlansService;
  let user: TestUser;
  let profile: Profile;
  let plan: MealPlan;

  beforeAll(async () => {
    t = await createTestApp();
    variations = t.app.get(DayVariationsService);
    plans = t.app.get(MealPlansService);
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
    // Three days of three meals from Monday 5 January 2026.
    plan = await aPlan(t, user, profile, { durationDays: 3 });
  });

  const day = (index = 1) => plan.days[index]!;
  /** The ways for the second day, as somebody is offered them for whom it is the plan's first day. */
  const offered = (weigh = false, locale: 'en' | 'pl' = 'en', index = 1): Promise<DayVariations> =>
    variations.offer(user.id, locale, plan.id, day(index).id, { weigh }, plan.startDate);
  const recipesOf = (meals: { recipeId: string | null }[]): (string | null)[] =>
    meals.map((meal) => meal.recipeId);
  const read = (): Promise<MealPlan> => plans.get(user.id, 'en', plan.id);
  /**
   * The second day keeps the aim of a diet whose carbohydrate is held to a band (low-carb unless said), as a day does
   * from before a change of its plan's diet (`planOfDay`): its carbohydrate is counted less its fibre, while the ways
   * are drawn from the catalogue's dishes for the plan. The dishes of the tests' catalogue mostly have no fibre worked
   * out: each gets 5 g a serving on its label meanwhile.
   */
  const bandedDay = async (diet: 'low_carb' | 'keto' = 'low_carb'): Promise<void> => {
    const { calorieTarget } = await t.prisma.mealPlan.findUniqueOrThrow({ where: { id: plan.id } });
    await t.prisma.mealPlanDay.update({
      where: { id: day().id },
      data: { aim: { dietType: diet, macroSplit: null, calorieTarget } },
    });
    const labels = await t.prisma.recipe.findMany({ select: { id: true, labelPerServing: true } });
    await t.prisma.recipe.updateMany({
      data: {
        labelPerServing: {
          fiber: { grams: 5, atLeast: false },
          sugars: null,
          salt: null,
          saturatedFat: null,
        },
      },
    });
    onTestFinished(async () => {
      for (const recipe of labels)
        await t.prisma.recipe.update({
          where: { id: recipe.id },
          data: { labelPerServing: recipe.labelPerServing ?? Prisma.JsonNull },
        });
    });
  };

  it('says, once one is taken, the lists it made stop matching', async () => {
    const list = await t.app.get(ShoppingListsService).generate(user.id, 'en', {
      planId: plan.id,
      fromDate: plan.startDate,
      toDate: plan.days.at(-1)!.date,
    });
    const { variations: ways } = await offered();

    const after = await variations.take(user.id, 'en', plan.id, day().id, {
      offer: ways[0]!.offer,
    });

    expect(after.effects?.lists.map((one) => one.id)).toEqual([list.id]);
  });

  describe('as the engine makes them', () => {
    it('are up to three, each with the meals of the day in order, and none is the day as it is or another of them', async () => {
      const { variations: ways, date, calorieTarget, aiMeta } = await offered();

      expect(date).toBe(day().date);
      expect(calorieTarget).toBe(day().calorieTarget);
      expect(aiMeta).toBeNull();
      expect(ways.length).toBeGreaterThan(0);
      expect(ways.length).toBeLessThanOrEqual(3);
      const now = recipesOf(day().meals.map((meal) => ({ recipeId: meal.recipe!.id }))).join(' ');
      const seen = new Set([now]);
      for (const way of ways) {
        expect(way.meals.map((meal) => meal.mealType)).toEqual(['breakfast', 'lunch', 'dinner']);
        expect(way.meals.every((meal) => !meal.stays && meal.title !== '')).toBe(true);
        const made = recipesOf(way.meals).join(' ');
        expect(seen.has(made), 'a way that was there already').toBe(false);
        seen.add(made);
        expect(way.reason).toBeNull();
      }
    });

    it('are other days and not the same day with a meal changed: no way holds a recipe the day holds, or one a way before it holds', async () => {
      const { variations: ways } = await offered();

      const held = new Set(day().meals.map((meal) => meal.recipe!.id));
      for (const way of ways) {
        // The test catalogue has four recipes and more for every meal of a balanced day: enough for three ways and the day.
        for (const meal of way.meals)
          expect(held.has(meal.recipeId!), `${meal.title} twice`).toBe(false);
        for (const meal of way.meals) held.add(meal.recipeId!);
      }
      expect(ways).toHaveLength(3);
    });

    it('are the same ways when they are asked for again of the plan as it stands, and others once the plan has changed', async () => {
      const first = await offered();
      const again = await offered();

      expect(again.variations.map((way) => recipesOf(way.meals))).toEqual(
        first.variations.map((way) => recipesOf(way.meals)),
      );

      await variations.take(user.id, 'en', plan.id, day().id, {
        offer: first.variations[0]!.offer,
      });
      const after = await offered();
      // The day now holds what the first way held: no way offers that again.
      expect(after.variations.map((way) => recipesOf(way.meals).join(' '))).not.toContain(
        recipesOf(first.variations[0]!.meals).join(' '),
      );
    });

    it('say what each way comes to: the day, and the packs of the whole plan', async () => {
      const { variations: ways, current } = await offered();

      expect(current.dayNutrition).toEqual(day().dayNutrition);
      // A balanced day counts all of its carbohydrate, and says no other figure of it.
      expect(ways.map((way) => way.countedCarbs)).toEqual(ways.map(() => null));
      expect(current.packs).toEqual({
        bought: plan.packs.bought,
        used: plan.packs.used,
        wasted: plan.packs.open.filter((pack) => pack.wasted).length,
      });
      for (const way of ways) {
        expect(way.dayNutrition.calories).toBe(
          way.meals.reduce((sum, meal) => sum + meal.nutrition.calories, 0),
        );
        // A day the engine makes is inside the tenth around its target.
        expect(Math.abs(way.dayNutrition.calories - day().calorieTarget)).toBeLessThanOrEqual(
          day().calorieTarget * 0.1 + 1,
        );
        expect(way.packs.used).toBeLessThanOrEqual(way.packs.bought);
      }
    });

    it("count each way's carbohydrate as the day's diet does, the figure the day says once the way is taken", async () => {
      await bandedDay();
      // A meal eaten, which stays on every way with its fibre, and oats in the diary, 5 g of fibre in 50 g.
      const lunch = day().meals.find((meal) => meal.mealType === 'lunch')!;
      plansTodayIs(day().date);
      await t
        .http()
        .patch(`/api/meal-plans/${plan.id}/meals/${lunch.id}/eaten`)
        .set(as(user))
        .send({ eaten: true })
        .expect(200);
      // Written straight into the diary, which takes entries only near the day it is where the client is.
      await t.prisma.diaryEntry.create({
        data: {
          profileId: profile.id,
          date: new Date(day().date),
          mealType: 'snack',
          kind: 'ingredient',
          ingredientId: (
            await t.prisma.ingredient.findFirstOrThrow({ where: { slug: 'rolled-oats' } })
          ).id,
          name: 'Rolled oats',
          quantity: 50,
          unit: 'g',
          calories: 190,
          protein: 7,
          fat: 3,
          carbs: 34,
          fiber: 5,
        },
      });

      const { variations: ways } = await offered();

      expect(ways.length).toBeGreaterThan(0);
      // Less the fibre of its dishes and of the diary's oats, which the catalogue knows.
      for (const way of ways) expect(way.countedCarbs).toBeLessThan(way.dayNutrition.carbs);
      const after = await variations.take(user.id, 'en', plan.id, day().id, {
        offer: ways[0]!.offer,
      });
      expect(after.days[1]!.countedCarbs).toBe(ways[0]!.countedCarbs);
    });

    it("are, of every way the draws found, the three nearest the day's band of carbohydrate, nearest first", async () => {
      await bandedDay();
      const { targetMacros } = (await read()).days[1]!;
      const band = { floor: targetMacros.carbsFloor!, ceiling: targetMacros.carbs };
      const off = (counted: number): number =>
        counted < band.floor
          ? band.floor - counted
          : counted > band.ceiling
            ? counted - band.ceiling
            : 0;
      const signature = (meals: readonly { slot: string; recipeId: string }[]): string =>
        meals
          .map((meal) => `${meal.slot}:${meal.recipeId}`)
          .sort()
          .join(' ');
      // Each draw that comes to another way gives that way's dishes the fibre that puts it in the middle of the band,
      // and every other dish none. The draws read the dishes once, before the first of them, so the ways are the same;
      // what each way is counted, after the last draw, is not: the last way found is inside the band, and a way that
      // holds enough of its dishes may be as well.
      const seen = new Set([
        signature(day().meals.map((meal) => ({ slot: meal.mealType, recipeId: meal.recipe!.id }))),
      ]);
      const found: string[] = [];
      const generation = t.app.get(PlanGenerationService);
      const draw = generation.draw.bind(generation);
      const drawn = vi
        .spyOn(generation, 'draw')
        .mockImplementation(async (...args: Parameters<PlanGenerationService['draw']>) => {
          const result = await draw(...args);
          const { dayIndex } = args[1].filled[0]!;
          const placed = result.assignments.filter((meal) => meal.dayIndex === dayIndex);
          if (result.report.relaxations.some((entry) => entry.date === day().date)) return result;
          if (placed.length === 0 || seen.has(signature(placed))) return result;
          seen.add(signature(placed));
          found.push(signature(placed));
          const dishes = await t.prisma.recipe.findMany({
            where: { id: { in: placed.map((meal) => meal.recipeId) } },
            select: { id: true, carbsPerServing: true },
          });
          const carbsOf = new Map(dishes.map((dish) => [dish.id, dish.carbsPerServing]));
          const carbs = placed.reduce(
            (sum, meal) => sum + carbsOf.get(meal.recipeId)! * meal.servings * meal.quantityScale,
            0,
          );
          const fibre = 1 - (band.floor + band.ceiling) / 2 / carbs;
          const label = (grams: number) => ({
            fiber: { grams, atLeast: false },
            sugars: null,
            salt: null,
            saturatedFat: null,
          });
          await t.prisma.recipe.updateMany({ data: { labelPerServing: label(0) } });
          for (const dish of dishes)
            await t.prisma.recipe.update({
              where: { id: dish.id },
              data: { labelPerServing: label(dish.carbsPerServing * fibre) },
            });
          return result;
        });
      onTestFinished(() => drawn.mockRestore());

      const { variations: ways } = await offered();

      // Every draw is made, though three ways may be found sooner, and more ways are found than are offered.
      expect(drawn).toHaveBeenCalledTimes(5);
      expect(found.length).toBeGreaterThan(3);
      expect(ways).toHaveLength(3);
      const offeredWays = ways.map((way) =>
        signature(way.meals.map((meal) => ({ slot: meal.mealType, recipeId: meal.recipeId! }))),
      );
      for (const one of offeredWays) expect(found).toContain(one);
      // The last way found, inside the band, is offered, though at least three were found before it. A way found
      // before it that holds enough of its dishes to be inside the band as well may come first: ways as near keep the
      // order of their draws.
      expect(offeredWays).toContain(found.at(-1));
      expect(off(ways[0]!.countedCarbs!)).toBe(0);
      const offs = ways.map((way) => off(way.countedCarbs!));
      expect(offs).toEqual([...offs].sort((a, b) => a - b));
    });

    it('are drawn reading once what every draw reads, each the way the same draw comes to alone', async () => {
      const generation = t.app.get(PlanGenerationService);
      // A plan that wastes less, with food in the pantry and a package of chicken in the freezer: what closing the packs
      // reads of the pantry and the freezer is shared too.
      const ingredient = (slug: string) =>
        t.prisma.ingredient.findFirstOrThrow({ where: { slug } });
      for (const [slug, quantity, frozen] of [
        ['white-rice', 600, false],
        ['broccoli', 300, false],
        ['chicken-breast', 150, true],
      ] as const)
        await t.prisma.inventoryItem.create({
          data: {
            profileId: profile.id,
            ingredientId: (await ingredient(slug)).id,
            quantity,
            unit: 'g',
            bestBefore: new Date('2026-03-01'),
            frozen,
            ...(frozen ? { parcel: 1 } : {}),
          },
        });
      const wastingLess = await aPlan(t, user, profile, { durationDays: 3, lessWaste: true });

      for (const [made, which] of [
        [plan, 'the plan'],
        [wastingLess, 'the plan that wastes less'],
      ] as const) {
        const date = made.days[1]!.date;
        const prepared = await generation.prepare(
          user.id,
          made.id,
          { from: date, to: date },
          RegenerateDayRequest.parse({}),
          made.startDate,
        );
        const { dayIndex } = prepared.filled[0]!;
        const shared = new SharedReads();
        // As the ways are drawn: each with the next seed, doing without what the day and the draws before it hold.
        const avoid = new Set(made.days[1]!.meals.map((meal) => meal.recipe!.id));
        for (let draw = 0; draw < 5; draw += 1) {
          const asked = {
            ...prepared,
            days: prepared.days.map((other, index) =>
              index === dayIndex ? { ...other, avoid: new Set(avoid) } : other,
            ),
          };
          const together = await generation.draw(user.id, asked, 1000 + draw, shared);
          const alone = await generation.draw(user.id, asked, 1000 + draw);
          expect(together, `draw ${draw + 1} of ${which}`).toEqual(alone);
          // The pantry counts in both: what is shared of it is there to be changed.
          expect(together.report.pantry, which).toBe('counted');
          for (const meal of together.assignments)
            if (meal.dayIndex === dayIndex) avoid.add(meal.recipeId);
        }
      }
    });

    it("keep on the day what was eaten and what is the user's own, and say so", async () => {
      const lunch = day().meals.find((meal) => meal.mealType === 'lunch')!;
      plansTodayIs(day().date);
      await t
        .http()
        .patch(`/api/meal-plans/${plan.id}/meals/${lunch.id}/eaten`)
        .set(as(user))
        .send({ eaten: true })
        .expect(200);
      await t
        .http()
        .post(`/api/meal-plans/${plan.id}/days/${day().date}/custom-meal`)
        .set(as(user))
        .send({
          name: 'A slice of cake',
          mealType: 'snack',
          nutrition: { calories: 250, protein: 3, fat: 10, carbs: 35 },
        })
        .expect(201);

      const { variations: ways } = await offered();

      expect(ways.length).toBeGreaterThan(0);
      for (const way of ways) {
        expect(
          way.meals
            .filter((meal) => meal.stays)
            .map((meal) => [meal.mealType, meal.title, meal.recipeId]),
        ).toEqual([
          ['lunch', lunch.recipe!.title, lunch.recipe!.id],
          ['snack', 'A slice of cake', null],
        ]);
        expect(way.meals.map((meal) => meal.mealType)).toEqual([
          'breakfast',
          'lunch',
          'snack',
          'dinner',
        ]);
      }
    });

    it("place no recipe at the time of day the user's own meal took from a meal of the plan", async () => {
      const breakfast = day().meals.find((meal) => meal.mealType === 'breakfast')!;
      plansTodayIs(day().date);
      await t
        .http()
        .post(`/api/meal-plans/${plan.id}/days/${day().date}/custom-meal`)
        .set(as(user))
        .send({
          name: 'Porridge of my own',
          mealType: 'breakfast',
          nutrition: { calories: 450, protein: 15, fat: 12, carbs: 70 },
          replaces: breakfast.id,
        })
        .expect(201);

      const { variations: ways } = await offered();

      expect(ways.length).toBeGreaterThan(0);
      for (const way of ways) {
        expect(
          way.meals
            .filter((meal) => meal.mealType === 'breakfast')
            .map((meal) => [meal.title, meal.recipeId, meal.stays]),
        ).toEqual([['Porridge of my own', null, true]]);
        expect(way.meals.map((meal) => meal.mealType)).toEqual(['breakfast', 'lunch', 'dinner']);
      }
    });

    it('name recipes in the language asked for', async () => {
      const { variations: ways } = await offered(false, 'pl');

      expect(ways[0]!.meals.every((meal) => meal.title.endsWith('(pl)'))).toBe(true);
    });

    it('are not made for a day that has passed', async () => {
      await expect(
        variations.offer(user.id, 'en', plan.id, day(0).id, { weigh: false }, day(1).date),
      ).rejects.toMatchObject({ response: { error: 'NOTHING_TO_REGENERATE' } });
    });
  });

  describe('when one is taken', () => {
    it('the day gets its meals as the offer had them, and the other days stay as they were', async () => {
      const [way] = (await offered()).variations;

      const after = await variations.take(user.id, 'en', plan.id, day().id, { offer: way!.offer });

      expect(
        after.days[1]!.meals.map((meal) => [
          meal.mealType,
          meal.recipe!.id,
          meal.servings * meal.quantityScale,
        ]),
      ).toEqual(way!.meals.map((meal) => [meal.mealType, meal.recipeId, meal.servings]));
      expect(after.days[1]!.dayNutrition).toEqual(way!.dayNutrition);
      expect(after.days[0]).toEqual(plan.days[0]);
      expect(after.days[2]).toEqual(plan.days[2]);
      expect(after.revision).toBe(plan.revision + 1);
      // The engine's own order: no model is said to have chosen anything.
      expect(after.days[1]!.meals.every((meal) => meal.modelPick === null)).toBe(true);
      expect(after.generationMode).toBe('deterministic');
      expect({
        bought: after.packs.bought,
        used: after.packs.used,
        wasted: after.packs.open.filter((pack) => pack.wasted).length,
      }).toEqual(way!.packs);
    });

    it.each([
      ['cooks ahead', { mealPrepFriendly: true }],
      ['wastes nothing', { noWaste: true }],
      ['wastes less and cooks ahead', { lessWaste: true, mealPrepFriendly: true }],
    ])(
      'the day comes to what the offer said, meal by meal, in a plan that %s',
      async (_what, made) => {
        plan = await aPlan(t, user, profile, { durationDays: 5, ...made });
        // Every day in turn, each on the plan as the way before left it: dishes cooked with another day's, whose eggs the
        // pot takes whole, and rests of packs that move after every change.
        for (const index of plan.days.keys()) {
          const { variations: ways } = await offered(false, 'en', index);
          const way = ways.at(-1)!;

          const after = await variations.take(
            user.id,
            'en',
            plan.id,
            day(index).id,
            { offer: way.offer, together: true },
            plan.startDate,
          );

          const filled = after.days[index]!;
          expect(filled.dayNutrition, filled.date).toEqual(way.dayNutrition);
          expect(filled.meals.map((meal) => [meal.recipe?.id, meal.nutrition])).toEqual(
            way.meals.map((meal) => [meal.recipeId, meal.nutrition]),
          );
        }
      },
    );

    it("keeps what was eaten and what is the user's own on the day", async () => {
      const lunch = day().meals.find((meal) => meal.mealType === 'lunch')!;
      plansTodayIs(day().date);
      await t
        .http()
        .patch(`/api/meal-plans/${plan.id}/meals/${lunch.id}/eaten`)
        .set(as(user))
        .send({ eaten: true })
        .expect(200);
      const [way] = (await offered()).variations;

      const after = await variations.take(user.id, 'en', plan.id, day().id, { offer: way!.offer });

      const kept = after.days[1]!.meals.find((meal) => meal.mealType === 'lunch')!;
      expect([kept.id, kept.recipe!.id, kept.eatenAt !== null]).toEqual([
        lunch.id,
        lunch.recipe!.id,
        true,
      ]);
      expect(after.days[1]!.meals).toHaveLength(3);
    });

    it('is refused on a plan that changed since the offer, and the plan stays as it is', async () => {
      const [way] = (await offered()).variations;
      const breakfast = day(2).meals[0]!;
      plansTodayIs(day(2).date);
      await t
        .http()
        .patch(`/api/meal-plans/${plan.id}/meals/${breakfast.id}/eaten`)
        .set(as(user))
        .send({ eaten: true })
        .expect(200);
      const before = await read();

      await expect(
        variations.take(user.id, 'en', plan.id, day().id, { offer: way!.offer }),
      ).rejects.toMatchObject({ response: { error: 'PLAN_CHANGED' } });

      expect(await read()).toEqual(before);
    });

    it('is refused with a note that is not for this day of this plan, or that somebody made up', async () => {
      const [way] = (await offered()).variations;

      await expect(
        variations.take(user.id, 'en', plan.id, day(2).id, { offer: way!.offer }),
      ).rejects.toMatchObject({ response: { error: 'OFFER_INVALID' } });
      await expect(
        variations.take(user.id, 'en', plan.id, day().id, { offer: 'a-note-of-my-own' }),
      ).rejects.toMatchObject({ response: { error: 'OFFER_INVALID' } });
      // The note of another account's offer is no note of this account's.
      const other = await aUser(t);
      const theirs = await aPlan(t, other, await aProfile(t, other), { durationDays: 3 });
      const [stolen] = (
        await variations.offer(
          other.id,
          'en',
          theirs.id,
          theirs.days[1]!.id,
          { weigh: false },
          theirs.startDate,
        )
      ).variations;
      await expect(
        variations.take(user.id, 'en', plan.id, day().id, { offer: stolen!.offer }),
      ).rejects.toMatchObject({ response: { error: 'OFFER_INVALID' } });
    });

    it('judges every recipe again: one the profile has ruled out since is not written', async () => {
      const [way] = (await offered()).variations;
      const ruledOut = way!.meals[0]!.recipeId!;
      await t
        .http()
        .post('/api/favorites')
        .set(as(user))
        .send({ profileId: profile.id, recipeId: ruledOut, sentiment: 'avoid' })
        .expect(201);
      const before = await read();

      await expect(
        variations.take(user.id, 'en', plan.id, day().id, { offer: way!.offer }),
      ).rejects.toMatchObject({ response: { error: 'RECIPE_NOT_ELIGIBLE' } });

      expect((await read()).days[1]!.meals.map((meal) => meal.recipe!.id)).toEqual(
        before.days[1]!.meals.map((meal) => meal.recipe!.id),
      );
    });
  });

  describe('as a model weighs them', () => {
    beforeEach(async () => {
      await t.prisma.user.update({ where: { id: user.id }, data: { aiMode: 'admin' } });
    });

    it('are put before the model under letters, with what the day aims at and what each way comes to', async () => {
      t.model.reply({ text: JSON.stringify({ order: ['a'] }) });

      const { variations: ways } = await offered(true);

      expect(t.model.requests).toHaveLength(1);
      const { prompt } = t.model.requests[0]!;
      expect(prompt).toContain(
        `Ways to fill ${day().date} of a balanced meal plan. The day aims at ${Math.round(day().calorieTarget)} kcal`,
      );
      expect(prompt).toContain(`breakfast: ${ways.find((way) => way.offer)!.meals[0]!.title}`);
      expect(prompt).toContain('opened packs left more than a fifth full: ');
      expect(prompt).not.toContain(plan.id);
      // A balanced day has no band of carbohydrate: what matters first is the day's energy, then its protein.
      expect(prompt).toContain(
        'What matters, the most important first:\n1. How near the day comes to what it aims at, energy first, then protein.',
      );
      expect(prompt).not.toContain('band');
    });

    it("say to the model each way's figures of the label the profile limits, and that keeping to them matters, only where it limits them", async () => {
      await t
        .http()
        .patch(`/api/profiles/${profile.id}/preferences`)
        .set(as(user))
        .send({ labelLimits: { saltAtMost: 5, fiberAtLeast: 25 } })
        .expect(200);
      t.model.reply({ text: JSON.stringify({ order: ['a'] }) });

      const { variations: ways } = await offered(true);

      const { prompt } = t.model.requests[0]!;
      expect(prompt).toContain(
        "2. How well the day keeps to the person's limits of its label (salt at most 5 g, fibre at least 25 g): a way within them before one outside them, and of those outside them the nearer the better. Fibre beyond its least never counts against a way.",
      );
      const options = prompt.split('\n').filter((line) => line.startsWith('- id='));
      expect(options).toHaveLength(ways.length);
      // Each figure with where it stands against its limit, as its grams say.
      for (const line of options) {
        const found = line.match(
          / \| salt (?:(at least )?(\d+(?:\.\d)?) g, (over its limit of 5 g|within its limit of 5 g|not known whole, its limit 5 g)|not known, its limit 5 g); fibre (?:(at least )?(\d+) g, (reaching its least of 25 g|short of its least of 25 g|not known whole, its least 25 g)|not known, its least 25 g)$/,
        );
        expect(found, line).not.toBeNull();
        const [, saltSome, salt, saltStands, fibreSome, fibre, fibreStands] = found!;
        if (salt !== undefined && Number(salt) > 5)
          expect(saltStands).toBe('over its limit of 5 g');
        if (salt !== undefined && Number(salt) <= 5)
          expect(saltStands).toBe(
            saltSome ? 'not known whole, its limit 5 g' : 'within its limit of 5 g',
          );
        if (fibre !== undefined && Number(fibre) >= 25)
          expect(fibreStands).toBe('reaching its least of 25 g');
        if (fibre !== undefined && Number(fibre) < 25)
          expect(fibreStands).toBe(
            fibreSome ? 'not known whole, its least 25 g' : 'short of its least of 25 g',
          );
      }
      // Each way's own figures, not a blank: a way whose dishes say their salt says it.
      expect(options.some((line) => / \| salt (at least )?\d/.test(line))).toBe(true);
      expect(prompt).not.toContain('saturated fat');

      // Fibre no longer limited: nothing of it, nor of what lies beyond its least.
      await t
        .http()
        .patch(`/api/profiles/${profile.id}/preferences`)
        .set(as(user))
        .send({ labelLimits: { saltAtMost: 5, fiberAtLeast: null } })
        .expect(200);
      t.model.reply({ text: JSON.stringify({ order: ['a'] }) });
      await offered(true);
      const { prompt: again } = t.model.requests[1]!;
      expect(again).toContain(
        '(salt at most 5 g): a way within them before one outside them, and of those outside them the nearer the better.\n',
      );
      expect(again).not.toContain('Fibre beyond');
      expect(again).not.toMatch(/; fibre /);
    });

    it('say to the model the carbohydrate of a diet that counts it less its fibre as the diet counts it, and that it does', async () => {
      await bandedDay();
      t.model.reply({ text: JSON.stringify({ order: ['a'] }) });

      const { variations: ways } = await offered(true);

      const { prompt } = t.model.requests[0]!;
      expect(prompt).toContain(`Ways to fill ${day().date} of a low carb meal plan.`);
      expect(prompt).toContain(
        "On the low carb diet carbohydrate is counted less its fibre, which is what the day's aim holds it to, and so is every figure of carbohydrate here.",
      );
      for (const way of ways) expect(prompt).toContain(`carbohydrate ${way.countedCarbs} g |`);
      // The day's band, and that how near a way comes to it matters before anything else.
      const { targetMacros } = (await read()).days[1]!;
      expect(targetMacros.carbsFloor).toBeGreaterThan(0);
      expect(prompt).toContain(
        `and between ${targetMacros.carbsFloor} and ${targetMacros.carbs} g of carbohydrate.`,
      );
      expect(prompt).toContain(
        "What matters, the most important first:\n1. How near the day's carbohydrate comes to its band: a way inside it before one outside it, and of those outside it the fewer grams off the better.\n2. How near the day comes to what it aims at",
      );
    });

    it("say to the model a keto day's ceiling of carbohydrate as its band", async () => {
      await bandedDay('keto');
      t.model.reply({ text: JSON.stringify({ order: ['a'] }) });

      await offered(true);

      const { prompt } = t.model.requests[0]!;
      const { targetMacros } = (await read()).days[1]!;
      expect(targetMacros.carbsFloor).toBe(0);
      expect(prompt).toContain(`and at most ${targetMacros.carbs} g of carbohydrate.`);
      expect(prompt).toContain("1. How near the day's carbohydrate comes to its band");
    });

    it("come back in the model's order with its sentences; the way it put first is written as its pick, and the plan says a model had a part in it", async () => {
      const plain = (await offered()).variations;
      t.model.reset();
      const last = String.fromCharCode(97 + plain.length - 1);
      t.model.reply({
        text: JSON.stringify({
          order: [last],
          reasons: { [last]: 'Closest to the target, and it finishes the chicken.' },
        }),
      });

      const { variations: ways, aiMeta } = await offered(true);

      expect(aiMeta).toMatchObject({ provider: 'ollama', usedDeterministicFallback: false });
      expect(ways[0]!.reason).toBe('Closest to the target, and it finishes the chicken.');
      expect(ways.slice(1).every((way) => way.reason === null)).toBe(true);

      const after = await variations.take(user.id, 'en', plan.id, day().id, {
        offer: ways[0]!.offer,
      });

      expect(after.days[1]!.meals.map((meal) => meal.modelPick)).toEqual(
        after.days[1]!.meals.map(() => ({
          reason: 'Closest to the target, and it finishes the chicken.',
        })),
      );
      expect(after.generationMode).toBe('ai_assisted');
    });

    it("write a way the model did not put first as nobody's pick", async () => {
      t.model.reply({
        text: JSON.stringify({
          order: ['a', 'b', 'c'],
          reasons: { a: 'Best.', b: 'Fine.', c: 'Heavier.' },
        }),
      });
      const { variations: ways } = await offered(true);
      // Where the catalogue leaves one other way only, there is no second to take.
      if (ways.length < 2) return;

      const after = await variations.take(user.id, 'en', plan.id, day().id, {
        offer: ways[1]!.offer,
      });

      expect(after.days[1]!.meals.every((meal) => meal.modelPick === null)).toBe(true);
      expect(after.generationMode).toBe('deterministic');
    });

    it("stay in the engine's order, as nobody's pick, when the model's answer cannot be used", async () => {
      t.model.reply({ text: 'All of them look fine to me.' });

      const { variations: ways, aiMeta } = await offered(true);

      expect(aiMeta).toMatchObject({
        usedDeterministicFallback: true,
        fallbackReason: 'invalid_output',
      });
      const after = await variations.take(user.id, 'en', plan.id, day().id, {
        offer: ways[0]!.offer,
      });
      expect(after.days[1]!.meals.every((meal) => meal.modelPick === null)).toBe(true);
    });

    it("count against the account's allowance like any request to a model", async () => {
      t.model.reply({ text: JSON.stringify({ order: ['a'] }) });

      await offered(true);

      expect(
        (await t.prisma.aiUsageLog.findMany({ where: { userId: user.id } })).map(
          (call) => call.operation,
        ),
      ).toEqual(['day-variations']);
    });
  });

  it('are answered and taken by the routes, by the owner of the plan alone', async () => {
    // A plan that begins today: the routes go by the day it is.
    const today = new Date().toISOString().slice(0, 10);
    const current = await aPlan(t, user, profile, { startDate: today, durationDays: 2 });
    const path = `/api/meal-plans/${current.id}/days/${current.days[1]!.id}/variations`;

    const answer = await t.http().post(path).set(as(user)).send({}).expect(200);
    expect(answer.body.variations.length).toBeGreaterThan(0);
    const taken = await t
      .http()
      .post(`${path}/take`)
      .set(as(user))
      .send({ offer: answer.body.variations[0].offer })
      .expect(200);
    expect(taken.body.revision).toBe(current.revision + 1);

    const other = await aUser(t);
    await t.http().post(path).set(as(other)).send({}).expect(404);
    await t
      .http()
      .post(`${path}/take`)
      .set(as(other))
      .send({ offer: answer.body.variations[0].offer })
      .expect(404);
    await t.http().post(`${path}/take`).set(as(user)).send({}).expect(400);
  });
});
