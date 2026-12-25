// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Prisma } from '@prisma/client';
import type { MealPlan, MealSwapPreview, PlannedMeal } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { fitServings } from '../engine/index.js';
import { aimAtMeals, aPlan, aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { MealPlansService } from './meal-plans.service.js';

describe('putting another recipe in the place of a planned meal', () => {
  let t: TestApp;
  let user: TestUser;
  let plan: MealPlan;
  /** The lunch of the plan's only day. */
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
    plan = await aPlan(t, user, await aProfile(t, user), { durationDays: 1 });
    lunch = plan.days[0]!.meals.find((meal) => meal.mealType === 'lunch')!;
  });

  const now = (): Promise<MealPlan> => t.app.get(MealPlansService).get(user.id, 'en', plan.id);
  const asked = (over: Record<string, unknown> = {}) => ({
    planId: plan.id,
    plannedMealId: lunch.id,
    strategy: 'random',
    ...over,
  });
  const offer = (over: Record<string, unknown> = {}) =>
    t.http().post('/api/meal-plans/swap-meal/preview').set(as(user)).send(asked(over));
  const take = (preview: MealSwapPreview, over: Record<string, unknown> = {}) =>
    t
      .http()
      .post('/api/meal-plans/swap-meal')
      .set(as(user))
      .send({ ...asked(), recipeId: preview.recipe.id, revision: preview.revision, ...over });
  const recipeId = async (slug: string): Promise<string> =>
    (await t.prisma.recipe.findUniqueOrThrow({ where: { slug } })).id;
  /** The lunches the catalogue has besides the one on the plate and the recipes of the day's other meals. */
  const otherLunches = async (): Promise<string[]> => {
    const onTheDay = (await now()).days[0]!.meals.map((meal) => meal.recipe!.id);
    return (
      await t.prisma.recipe.findMany({
        where: { mealTypes: { has: 'lunch' }, id: { notIn: onTheDay } },
        orderBy: { id: 'asc' },
      })
    ).map((recipe) => recipe.id);
  };
  /** Make the day's dinner a recipe that would do for its lunch as well, and is not its lunch. */
  const aLunchForDinner = async (): Promise<string> => {
    const both = await t.prisma.recipe.findFirstOrThrow({
      where: { mealTypes: { hasEvery: ['lunch', 'dinner'] }, id: { not: lunch.recipe!.id } },
      orderBy: { slug: 'asc' },
    });
    const dinner = plan.days[0]!.meals.find((meal) => meal.mealType === 'dinner')!;
    await t.prisma.plannedMeal.update({ where: { id: dinner.id }, data: { recipeId: both.id } });
    return both.id;
  };

  describe('the offer', () => {
    /** The day as taking the offer leaves it, its lunch and how many of its other meals came to another portion. */
    const taking = async (preview: MealSwapPreview, over: Record<string, unknown> = {}) => {
      const portionOf = (meal: PlannedMeal): string =>
        (meal.servings * meal.quantityScale).toFixed(2);
      const before = (await now()).days[0]!;
      const day = ((await take(preview, over).expect(201)).body.plan as MealPlan).days[0]!;
      const others = day.meals.filter(
        (meal) =>
          meal.id !== lunch.id &&
          portionOf(meal) !== portionOf(before.meals.find((one) => one.id === meal.id)!),
      ).length;
      return { day, others, meal: day.meals.find((one) => one.id === lunch.id)! };
    };

    it.each([
      ['stands at its target', 1],
      ['is a fifth short of its target', 1.2],
    ])(
      'names a recipe and says the meal and the day as the plan shows them once it is taken, where the day %s',
      async (_, part) => {
        await aimAtMeals(t, user, plan.id, part);
        const before = (await now()).days[0]!;

        const preview: MealSwapPreview = (await offer().expect(201)).body;

        expect(preview.recipe.id).not.toBe(lunch.recipe!.id);
        expect(preview.recipe.mealTypes).toContain('lunch');
        expect(preview.before).toEqual(lunch.nutrition);
        expect(preview.dayBefore).toEqual(before.dayNutrition);
        expect(preview).toMatchObject({
          calorieTarget: before.calorieTarget,
          revision: plan.revision,
        });

        const { day, meal, others } = await taking(preview);
        expect(meal.recipe!.id).toBe(preview.recipe.id);
        expect(preview.servings).toBeCloseTo(meal.servings * meal.quantityScale, 2);
        expect(preview.after).toEqual(meal.nutrition);
        expect(preview.dayAfter).toEqual(day.dayNutrition);
        expect(preview.otherMeals).toBe(others);
        // A day short of its target gives its other meals more as well.
        if (part > 1) expect(others).toBeGreaterThan(0);
      },
    );

    it('says so of a favourite picked by hand as well', async () => {
      const favorite = { strategy: 'favorite', favoriteRecipeId: await recipeId('egg-fried-rice') };
      await aimAtMeals(t, user, plan.id, 1.2);

      const preview: MealSwapPreview = (await offer(favorite).expect(201)).body;

      const { day, meal, others } = await taking(preview, { strategy: 'favorite' });
      expect(preview.after).toEqual(meal.nutrition);
      expect(preview.dayAfter).toEqual(day.dayNutrition);
      expect(preview.otherMeals).toBe(others);
    });

    it('counts what the diary holds for the day beside its meals', async () => {
      await t
        .http()
        .post('/api/diary/entries')
        .set(as(user))
        .send({
          profileId: plan.profileId,
          date: plan.days[0]!.date,
          mealType: 'snack',
          kind: 'meal',
          name: 'Cake',
          nutrition: { calories: 300, protein: 5, fat: 12, carbs: 40 },
        })
        .expect(201);
      const before = (await now()).days[0]!;

      const preview: MealSwapPreview = (await offer().expect(201)).body;

      expect(preview.dayBefore).toEqual(before.dayNutrition);
      const { day } = await taking(preview);
      expect(preview.dayAfter).toEqual(day.dayNutrition);
    });

    it('says the carbohydrate a diet whose carbohydrate is a ceiling counts, before and after, and none on any other', async () => {
      const balanced: MealSwapPreview = (await offer().expect(201)).body;
      expect(balanced.dayCountedCarbs).toBeNull();

      await t.prisma.mealPlan.update({ where: { id: plan.id }, data: { dietType: 'low_carb' } });
      const day = (await now()).days[0]!;
      const preview: MealSwapPreview = (await offer({ allowOffDiet: true }).expect(201)).body;

      expect(preview.dayCountedCarbs!.before).toBe(day.countedCarbs);
      const after = await taking(preview, { allowOffDiet: true });
      expect(after.day.countedCarbs).not.toBe(after.day.dayNutrition.carbs);
      expect(preview.dayCountedCarbs!.after).toBe(after.day.countedCarbs);
    });

    it('writes nothing', async () => {
      await offer().expect(201);

      const after = await now();
      expect(after.revision).toBe(plan.revision);
      expect(after.days[0]!.meals.map((meal) => meal.recipe!.id)).toEqual(
        plan.days[0]!.meals.map((meal) => meal.recipe!.id),
      );
    });

    it('is a recipe of which a serving holds about as much as the meal does', async () => {
      // Every other lunch of the catalogue is offered in turn.
      const others = await otherLunches();
      const holds = lunch.nutrition.calories;
      const seen: string[] = [];
      for (let round = 0; round < others.length; round += 1) {
        const { recipe }: MealSwapPreview = (await offer({ skip: seen }).expect(201)).body;
        const { calories } = recipe.nutritionPerServing;
        expect(
          Math.abs(calories * fitServings(calories, holds) - holds),
          recipe.title,
        ).toBeLessThanOrEqual(holds * 0.15 + 1);
        seen.push(recipe.id);
      }
      expect(others.length).toBeGreaterThanOrEqual(5);
      expect([...seen].sort()).toEqual(others);
    });

    it('goes round again once every recipe was offered', async () => {
      const all = await otherLunches();

      const preview: MealSwapPreview = (await offer({ skip: all }).expect(201)).body;

      expect(all).toContain(preview.recipe.id);
    });

    it('is never a recipe another meal of the day holds', async () => {
      const dinner = await aLunchForDinner();

      const seen: string[] = [];
      for (let round = 0; round < 7; round += 1)
        seen.push(((await offer({ skip: seen }).expect(201)).body as MealSwapPreview).recipe.id);

      expect(seen).not.toContain(dinner);
    });

    it.each([
      ['is for cooking ahead', { mealPrepFriendly: true }],
      ['was let have a recipe twice a day', { allowRelaxations: ['same_day'] }],
    ])('may be one where the plan %s', async (_, option) => {
      const kept = await t.prisma.mealPlan.findUniqueOrThrow({ where: { id: plan.id } });
      await t.prisma.mealPlan.update({
        where: { id: plan.id },
        data: { options: { ...(kept.options as object), ...option } },
      });
      const dinner = await aLunchForDinner();

      const seen: string[] = [];
      for (let round = 0; round < 7; round += 1)
        seen.push(((await offer({ skip: seen }).expect(201)).body as MealSwapPreview).recipe.id);

      expect(seen).toContain(dinner);
    });

    it('is refused where no recipe holds about as much, and a favourite picked by hand is offered all the same', async () => {
      // A lunch of a hundred kilocalories: half a serving of anything the catalogue has holds twice that.
      await t.prisma.plannedMeal.update({
        where: { id: lunch.id },
        data: { servings: 0.5, quantityScale: 0.3 },
      });

      expect((await offer().expect(404)).body.error).toBe('NO_ALTERNATIVE');

      const byHand: MealSwapPreview = (
        await offer({
          strategy: 'favorite',
          favoriteRecipeId: await recipeId('egg-fried-rice'),
        }).expect(201)
      ).body;
      expect(byHand.recipe.id).toBe(await recipeId('egg-fried-rice'));
      expect(byHand.after.calories).toBeGreaterThan(byHand.before.calories * 1.15);
    });

    it('says that the plan changed where the plan went while the offer was being made', async () => {
      // The meal is there when the swap looks it up, and gone with its day when the plan is read for the offer.
      const plans = t.app.get(MealPlansService);
      const read = plans.get.bind(plans);
      const spy = vi.spyOn(plans, 'get').mockImplementationOnce(async (...args) => {
        await t.prisma.mealPlanDay.deleteMany({ where: { planId: plan.id } });
        return read(...args);
      });
      try {
        expect((await offer().expect(409)).body.error).toBe('PLAN_CHANGED');
      } finally {
        spy.mockRestore();
      }
    });

    it('is refused for a favourite the profile rules out, with the rule', async () => {
      const profile = await t.prisma.profile.findFirstOrThrow({ where: { userId: user.id } });
      await t.prisma.profilePreference.update({
        where: { profileId: profile.id },
        data: { allergens: ['fish'] },
      });

      const refused = await offer({
        strategy: 'favorite',
        favoriteRecipeId: await recipeId('salmon-with-rice'),
      }).expect(400);

      expect(refused.body).toMatchObject({
        error: 'OFF_DIET_FAVORITE_NOT_ALLOWED',
        details: { violations: ['allergen'] },
      });
    });
  });

  describe('taking the offer', () => {
    it('puts the offered recipe in the place of the meal, in as many servings as hold what the meal did before the day is fitted around it', async () => {
      const preview: MealSwapPreview = (await offer().expect(201)).body;

      const taken = await take(preview).expect(201);

      const meal = (taken.body.plan as MealPlan).days[0]!.meals.find(
        (candidate) => candidate.id === lunch.id,
      )!;
      expect(meal.recipe!.id).toBe(preview.recipe.id);
      expect(meal.servings).toBe(
        fitServings(preview.recipe.nutritionPerServing.calories, lunch.nutrition.calories),
      );
      expect((taken.body.plan as MealPlan).revision).toBe(plan.revision + 1);
    });

    it('is refused on a plan that changed since the offer, and nothing is written', async () => {
      const preview: MealSwapPreview = (await offer().expect(201)).body;
      const breakfast = plan.days[0]!.meals.find((meal) => meal.mealType === 'breakfast')!;
      await t
        .http()
        .patch(`/api/meal-plans/${plan.id}/meals/${breakfast.id}/eaten`)
        .set(as(user))
        .send({ eaten: true })
        .expect(200);

      expect((await take(preview).expect(409)).body.error).toBe('PLAN_CHANGED');
      expect((await now()).days[0]!.meals.find((meal) => meal.id === lunch.id)!.recipe!.id).toBe(
        lunch.recipe!.id,
      );
    });

    it('judges the recipe again: what the profile rules out is refused whatever was offered', async () => {
      const preview: MealSwapPreview = (await offer().expect(201)).body;
      const profile = await t.prisma.profile.findFirstOrThrow({ where: { userId: user.id } });
      await t.prisma.profilePreference.update({
        where: { profileId: profile.id },
        data: {
          allergens: preview.recipe.allergens.length > 0 ? preview.recipe.allergens : ['fish'],
        },
      });

      const refused = await take(
        preview,
        preview.recipe.allergens.length > 0 ? {} : { recipeId: await recipeId('salmon-with-rice') },
      ).expect(400);

      expect(refused.body).toMatchObject({
        error: 'RECIPE_NOT_ELIGIBLE',
        details: { violations: ['allergen'] },
      });
    });

    it('refuses a recipe that was not offered because no serving of it holds about as much as the meal', async () => {
      await t.prisma.plannedMeal.update({
        where: { id: lunch.id },
        data: { servings: 0.5, quantityScale: 0.3 },
      });
      const fresh = await now();

      const refused = await t
        .http()
        .post('/api/meal-plans/swap-meal')
        .set(as(user))
        .send({ ...asked(), recipeId: await recipeId('egg-fried-rice'), revision: fresh.revision })
        .expect(400);
      expect(refused.body.error).toBe('RECIPE_NOT_ELIGIBLE');

      // Picked by hand as a favourite, the same recipe is the user's own choice.
      await t
        .http()
        .post('/api/meal-plans/swap-meal')
        .set(as(user))
        .send({
          ...asked({ strategy: 'favorite' }),
          recipeId: await recipeId('egg-fried-rice'),
          revision: fresh.revision,
        })
        .expect(201);
    });

    it('refuses a recipe that was not offered because another meal of the day holds it, unless it was picked by hand', async () => {
      const dinner = await aLunchForDinner();
      const send = (strategy: string) =>
        t
          .http()
          .post('/api/meal-plans/swap-meal')
          .set(as(user))
          .send({ ...asked({ strategy }), recipeId: dinner, revision: plan.revision });

      const refused = await send('random');
      expect(refused.status).toBe(400);
      expect(refused.body.error).toBe('RECIPE_NOT_ELIGIBLE');

      const taken = await send('favorite');
      expect(taken.status).toBe(201);
      expect(
        (taken.body.plan as MealPlan).days[0]!.meals.filter((meal) => meal.recipe!.id === dinner),
      ).toHaveLength(2);
    });
  });

  describe('with a model asked', () => {
    beforeEach(async () => {
      await t.prisma.user.update({ where: { id: user.id }, data: { aiMode: 'admin' } });
    });

    it('offers the recipe the model named, says who picked, and writes nothing', async () => {
      const named = (await otherLunches())[2]!;
      t.model.reply({ text: JSON.stringify({ recipeId: named, reason: 'Lighter.' }) });

      const preview = (
        await t
          .http()
          .post('/api/meal-plans/ai-swap-meal/preview')
          .set(as(user))
          .send({ planId: plan.id, plannedMealId: lunch.id })
          .expect(201)
      ).body;

      expect(preview.recipe.id).toBe(named);
      expect(preview.aiMeta).toMatchObject({
        usedDeterministicFallback: false,
        reason: 'Lighter.',
      });
      expect(preview.revision).toBe(plan.revision);
      expect((await now()).revision).toBe(plan.revision);

      await take(preview).expect(201);
      expect((await now()).days[0]!.meals.find((meal) => meal.id === lunch.id)!.recipe!.id).toBe(
        named,
      );
    });

    it("tells the model the figures of the label the profile limits, each candidate's and the rest of the day's, and none where it limits none", async () => {
      const ask = async () => {
        t.model.reply({
          text: JSON.stringify({ recipeId: (await otherLunches())[0]!, reason: 'Lighter.' }),
        });
        await t
          .http()
          .post('/api/meal-plans/ai-swap-meal/preview')
          .set(as(user))
          .send({ planId: plan.id, plannedMealId: lunch.id })
          .expect(201);
        return t.model.requests.at(-1)!.prompt;
      };
      const free = await ask();
      expect(free).not.toContain('The person limits');
      expect(free).not.toMatch(/ \| salt /);
      expect(free).toContain('3. is meaningfully different from the currently planned meal.');

      await t
        .http()
        .patch(`/api/profiles/${plan.profileId}/preferences`)
        .set(as(user))
        .send({ labelLimits: { saltAtMost: 5 } })
        .expect(200);
      const limited = await ask();
      expect(limited).toMatch(
        /The person limits their day's label: salt at most 5 g, of which the rest of the day holds \d+(\.\d)? g\. A candidate's figures are those of one serving\./,
      );
      expect(limited).toContain(
        "3. keeps the day within the person's limits of its label, or nearest them where none does,",
      );
      expect(limited).toContain('4. is meaningfully different from the currently planned meal.');
      const candidates = limited.split('\n').filter((line) => line.startsWith('- id='));
      expect(candidates.length).toBeGreaterThan(0);
      for (const line of candidates)
        expect(line).toMatch(/ \| salt ((at least )?\d+(\.\d)? g|not known) \| /);
    });

    describe('what the meal says of who chose its recipe', () => {
      const lunchNow = async (): Promise<PlannedMeal> =>
        (await now()).days[0]!.meals.find((meal) => meal.id === lunch.id)!;
      /** An offer a model picked, with the note that came with it. */
      const aModelsOffer = async (reason: unknown = 'Lighter.') => {
        t.model.reply({ text: JSON.stringify({ recipeId: (await otherLunches())[2]!, reason }) });
        return (
          await t
            .http()
            .post('/api/meal-plans/ai-swap-meal/preview')
            .set(as(user))
            .send({ planId: plan.id, plannedMealId: lunch.id })
            .expect(201)
        ).body as MealSwapPreview & { pick: string | null };
      };

      it('is nothing for a meal the plan was made with', async () => {
        expect(plan.days[0]!.meals.map((meal) => meal.modelPick)).toEqual(
          plan.days[0]!.meals.map(() => null),
        );
      });

      it('is the model, with its reason, once its offer is taken with the note that came with it', async () => {
        const preview = await aModelsOffer();
        expect(preview.pick).toEqual(expect.any(String));

        await take(preview, { pick: preview.pick }).expect(201);

        expect((await lunchNow()).modelPick).toEqual({ reason: 'Lighter.' });
      });

      it('is the model without a reason when it gave none', async () => {
        const preview = await aModelsOffer(null);

        await take(preview, { pick: preview.pick }).expect(201);

        expect((await lunchNow()).modelPick).toEqual({ reason: null });
      });

      it('is nothing when the offer is taken without the note: the request does not say that a model chose', async () => {
        const preview = await aModelsOffer();

        await take(preview).expect(201);

        expect((await lunchNow()).modelPick).toBeNull();
      });

      it("comes with no note when the engine picked in the model's place", async () => {
        t.model.reply({ text: 'no idea' });

        const preview = (
          await t
            .http()
            .post('/api/meal-plans/ai-swap-meal/preview')
            .set(as(user))
            .send({ planId: plan.id, plannedMealId: lunch.id })
            .expect(201)
        ).body;

        expect(preview.aiMeta.usedDeterministicFallback).toBe(true);
        expect(preview.pick).toBeNull();
      });

      it('is refused on a note that is for another recipe, another meal, the plan as it was, another account, or is none at all', async () => {
        const preview = await aModelsOffer();
        const [other] = (await otherLunches()).filter((id) => id !== preview.recipe.id);
        const dinner = plan.days[0]!.meals.find((meal) => meal.mealType === 'dinner')!;
        const stranger = await aUser(t);
        const refused = async (
          send: PromiseLike<{ status: number; body: { error?: string } }>,
        ): Promise<void> => {
          const res = await send;
          expect([res.status, res.body.error]).toEqual([400, 'MODEL_PICK_INVALID']);
        };

        // Another recipe than the one the model picked.
        await refused(take(preview, { recipeId: other, pick: preview.pick }));
        // Another meal of the same plan.
        await refused(take(preview, { plannedMealId: dinner.id, pick: preview.pick }));
        // The plan as it was said to stand at another revision.
        await refused(take(preview, { revision: preview.revision + 1, pick: preview.pick }));
        // A note that was changed, and one that never was one.
        await refused(take(preview, { pick: `${preview.pick!.slice(0, -3)}abc` }));
        await refused(take(preview, { pick: 'made-up' }));
        // An access token is signed with the same key, and is no note.
        await refused(take(preview, { pick: user.accessToken }));
        // Somebody else's note, on a plan of their own.
        const theirs = await aPlan(t, stranger, await aProfile(t, stranger), { durationDays: 1 });
        const theirLunch = theirs.days[0]!.meals.find((meal) => meal.mealType === 'lunch')!;
        await refused(
          t.http().post('/api/meal-plans/swap-meal').set(as(stranger)).send({
            planId: theirs.id,
            plannedMealId: theirLunch.id,
            strategy: 'random',
            recipeId: preview.recipe.id,
            revision: theirs.revision,
            pick: preview.pick,
          }),
        );

        // Nothing was written by any of them.
        expect((await now()).revision).toBe(plan.revision);
        expect((await lunchNow()).modelPick).toBeNull();
      });

      it('is nothing again once the meal gets another recipe some other way', async () => {
        const preview = await aModelsOffer();
        await take(preview, { pick: preview.pick }).expect(201);
        expect((await lunchNow()).modelPick).not.toBeNull();

        const next: MealSwapPreview = (await offer().expect(201)).body;
        await take(next).expect(201);

        expect((await lunchNow()).modelPick).toBeNull();
      });
    });

    it("gives the model one carbohydrate on low-carb: less its fibre, as the day's aim holds it", async () => {
      await t.prisma.mealPlan.update({ where: { id: plan.id }, data: { dietType: 'low_carb' } });
      // The lunches of the tests' catalogue taken as low-carb, so that the model has some to choose from.
      const tagged = await t.prisma.recipe.findMany({
        where: { mealTypes: { has: 'lunch' } },
        select: { id: true, dietTags: true },
      });
      await t.prisma.recipe.updateMany({
        where: { mealTypes: { has: 'lunch' } },
        data: { dietTags: { push: 'low_carb' } },
      });
      // One of them with 5 g of fibre a serving on its label.
      const [withFibre] = await otherLunches();
      const label = (await t.prisma.recipe.findUniqueOrThrow({ where: { id: withFibre! } }))
        .labelPerServing;
      await t.prisma.recipe.update({
        where: { id: withFibre! },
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
        for (const recipe of tagged)
          await t.prisma.recipe.update({
            where: { id: recipe.id },
            data: { dietTags: recipe.dietTags },
          });
        await t.prisma.recipe.update({
          where: { id: withFibre! },
          data: { labelPerServing: label ?? Prisma.JsonNull },
        });
      });
      t.model.reply({ text: 'no idea' });

      await t
        .http()
        .post('/api/meal-plans/ai-swap-meal/preview')
        .set(as(user))
        .send({ planId: plan.id, plannedMealId: lunch.id })
        .expect(201);

      const prompt = t.model.requests.at(-1)!.prompt;
      expect(prompt).toContain(
        "On the low_carb diet C is carbohydrate less its fibre, which is what the day's aim holds it to.",
      );
      // Each candidate's C is its carbohydrate less the fibre of its label.
      const fibreOf = new Map(
        (
          await t.prisma.recipe.findMany({
            select: { id: true, carbsPerServing: true, labelPerServing: true },
          })
        ).map((recipe) => [
          recipe.id,
          Math.round(
            Math.max(
              0,
              recipe.carbsPerServing -
                ((recipe.labelPerServing as { fiber: { grams: number } | null } | null)?.fiber
                  ?.grams ?? 0),
            ),
          ),
        ]),
      );
      const lines = prompt.split('\n').filter((line) => line.startsWith('- id='));
      expect(lines.some((line) => line.includes(`id=${withFibre}`))).toBe(true);
      for (const line of lines) {
        const id = /id=([0-9a-f-]+)/.exec(line)![1]!;
        expect(line).toContain(`/${fibreOf.get(id)}C |`);
      }
    });

    it('says nothing of fibre to the model on a diet that counts all of its carbohydrate', async () => {
      t.model.reply({ text: 'no idea' });
      await t
        .http()
        .post('/api/meal-plans/ai-swap-meal/preview')
        .set(as(user))
        .send({ planId: plan.id, plannedMealId: lunch.id })
        .expect(201);
      expect(t.model.requests.at(-1)!.prompt).not.toContain('less its fibre');
    });

    it('is not shown the recipes this sitting has offered already, nor one another meal of the day holds', async () => {
      const dinner = await aLunchForDinner();
      const others = await otherLunches();
      const seen = others.slice(0, 3);
      t.model.reply({ text: 'no idea' });

      await t
        .http()
        .post('/api/meal-plans/ai-swap-meal/preview')
        .set(as(user))
        .send({ planId: plan.id, plannedMealId: lunch.id, skip: seen })
        .expect(201);

      const prompt = t.model.requests.at(-1)!.prompt;
      for (const id of [...seen, dinner]) expect(prompt).not.toContain(`id=${id}`);
      expect(others.length).toBeGreaterThan(3);
      for (const id of others.slice(3)) expect(prompt).toContain(`id=${id}`);
    });
  });
});
