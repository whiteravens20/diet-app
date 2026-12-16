// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  AiSuggestIngredientRequest,
  AiSwapMealRequest,
  RegenerateRequest,
  SwapIngredientRequest,
  type Locale,
  type MealPlan,
} from '@diet-app/shared';
import { HttpException } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import {
  anAiSwap,
  aPlan,
  aProfile,
  as,
  aSwap,
  aUser,
  race,
  type TestUser,
} from '../testing/factories.js';
import type { ModelRequest } from '../testing/fake-model.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { IngredientSwapService } from './ingredient-swap.service.js';
import { MealPlansService } from './meal-plans.service.js';
import { MealSwapService } from './meal-swap.service.js';
import { PlanGenerationService } from './plan-generation.service.js';

/** How each request ended: `ok`, or the error code it was refused with. */
function outcomes(results: PromiseSettledResult<unknown>[]): string[] {
  return results
    .map((r) => {
      if (r.status === 'fulfilled') return 'ok';
      const response = r.reason instanceof HttpException ? r.reason.getResponse() : undefined;
      return typeof response === 'object' && response !== null && 'error' in response
        ? String(response.error)
        : `unexpected: ${String(r.reason)}`;
    })
    .sort();
}

describe('editing a plan', () => {
  let t: TestApp;
  let plans: MealPlansService;
  let user: TestUser;
  let plan: MealPlan;

  beforeAll(async () => {
    t = await createTestApp();
    plans = t.app.get(MealPlansService);
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    t.model.reset();
    user = await aUser(t);
    plan = await aPlan(t, user, await aProfile(t, user));
  });

  afterAll(async () => {
    await t.close();
  });

  const swap = (plannedMealId: string) =>
    aSwap(t, user, { planId: plan.id, plannedMealId, strategy: 'random' });

  it('lets one of two overlapping swaps of a meal through', async () => {
    const meal = plan.days[0]!.meals[0]!;

    const results = await race(2, () => swap(meal.id));

    expect(outcomes(results)).toEqual(['PLAN_CHANGED', 'ok']);
    const after = await plans.get(user.id, 'en', plan.id);
    expect(after.revision).toBe(1);
    expect(after.days[0]!.meals).toHaveLength(3);
    expect(after.days[0]!.meals.find((m) => m.id === meal.id)!.recipe!.id).not.toBe(
      meal.recipe!.id,
    );
  });

  it('marks a meal eaten once, however often it is asked', async () => {
    const meal = plan.days[0]!.meals[1]!;
    const path = `/api/meal-plans/${plan.id}/meals/${meal.id}/eaten`;

    const first = await t.http().patch(path).set(as(user)).send({ eaten: true }).expect(200);
    const again = await t.http().patch(path).set(as(user)).send({ eaten: true }).expect(200);

    const eatenAt = (body: { plan: MealPlan }) =>
      body.plan.days[0]!.meals.find((m) => m.id === meal.id)!.eatenAt;
    expect(eatenAt(first.body)).not.toBeNull();
    expect(eatenAt(again.body)).toBe(eatenAt(first.body));
    // The repeat changed nothing, so it did not count as a change either.
    expect(again.body.plan.revision).toBe(first.body.plan.revision);

    const undone = await t.http().patch(path).set(as(user)).send({ eaten: false }).expect(200);
    expect(eatenAt(undone.body)).toBeNull();
  });

  it('sizes a day off its target at an eaten mark; an undone sizing holds the portions it put back until their holds come off', async () => {
    const day = plan.days[0]!;
    const portions = async () =>
      Object.fromEntries(
        (
          await t.prisma.plannedMeal.findMany({
            where: { dayId: day.id },
            select: { id: true, quantityScale: true },
          })
        ).map((meal) => [meal.id, meal.quantityScale]),
      );
    const held = async () =>
      new Set(
        (
          await t.prisma.plannedMeal.findMany({
            where: { dayId: day.id, portionHeld: true },
            select: { id: true },
          })
        ).map((meal) => meal.id),
      );
    // A day off its target: its first dish a good deal larger.
    await t.prisma.plannedMeal.update({
      where: { id: day.meals[0]!.id },
      data: { quantityScale: 1.4 },
    });
    const off = await portions();
    const path = `/api/meal-plans/${plan.id}/meals/${day.meals[1]!.id}/eaten`;

    // The mark sizes the day as every change does, and says so, with the meals it moved.
    const eaten = await t.http().patch(path).set(as(user)).send({ eaten: true }).expect(200);
    const changes = eaten.body.rebalance.changes as { mealId: string; before: number }[];
    expect(changes.length).toBeGreaterThan(0);
    expect(await portions()).not.toEqual(off);

    // Undone, the portions put back are held.
    await t
      .http()
      .post(`/api/meal-plans/${plan.id}/rebalance`)
      .set(as(user))
      .send({ scope: 'day', restore: changes.map((c) => ({ mealId: c.mealId, scale: c.before })) })
      .expect(201);
    expect(await portions()).toEqual(off);
    const heldIds = new Set(changes.map((c) => c.mealId));
    expect(await held()).toEqual(heldIds);
    const ofHeld = (all: Record<string, number>) =>
      Object.fromEntries(Object.entries(all).filter(([id]) => heldIds.has(id)));

    // Taking the mark off sizes the day around them, and so does "Dopasuj porcje dnia": the held portions stay.
    await t.http().patch(path).set(as(user)).send({ eaten: false }).expect(200);
    expect(ofHeld(await portions())).toEqual(ofHeld(off));
    await plans.rebalance(user.id, 'en', plan.id, { scope: 'day', date: day.date });
    expect(ofHeld(await portions())).toEqual(ofHeld(off));
    expect(await held()).toEqual(heldIds);

    // "Odblokuj porcje dnia": the holds come off, and the day is sized.
    const released = await t
      .http()
      .post(`/api/meal-plans/${plan.id}/days/${day.id}/release`)
      .set(as(user))
      .expect(200);
    expect(released.body.rebalance.changes.length).toBeGreaterThan(0);
    expect(await held()).toEqual(new Set());
  });

  it('ends eaten when two requests to mark a meal eaten overlap', async () => {
    const meal = plan.days[0]!.meals[0]!;

    const results = await race(2, () => plans.setEaten(user.id, 'en', plan.id, meal.id, true));

    expect(outcomes(results)).toEqual(['PLAN_CHANGED', 'ok']);
    expect(
      (await t.prisma.plannedMeal.findUniqueOrThrow({ where: { id: meal.id } })).eatenAt,
    ).not.toBeNull();
  });

  it('refuses an eaten request that does not say which state is wanted', async () => {
    const meal = plan.days[0]!.meals[0]!;
    await t
      .http()
      .patch(`/api/meal-plans/${plan.id}/meals/${meal.id}/eaten`)
      .set(as(user))
      .send({})
      .expect(400);
  });

  it('keeps the plan whole when a custom meal and a regeneration overlap', async () => {
    const date = plan.days[3]!.date;
    const customMeal = {
      name: 'Birthday cake',
      mealType: 'snack' as const,
      nutrition: { calories: 420, protein: 5, fat: 20, carbs: 55 },
      servings: 1,
    };

    const results = await Promise.allSettled([
      plans.addCustomMeal(user.id, 'en', plan.id, date, customMeal),
      t.app.get(PlanGenerationService).regenerate(user.id, 'en', plan.id),
    ]);

    expect(outcomes(results)).toEqual(['PLAN_CHANGED', 'ok']);
    const after = await plans.get(user.id, 'en', plan.id);
    expect(after.days).toHaveLength(7);
    const day = after.days[3]!;
    const cakeAdded = results[0].status === 'fulfilled';
    expect(day.meals.filter((m) => m.source === 'USER_CUSTOM')).toHaveLength(cakeAdded ? 1 : 0);
    expect(day.meals.filter((m) => m.source === 'CATALOGUE')).toHaveLength(3);
  });

  it('writes the scales an undo names, under the same revision check', async () => {
    const [first, second] = plan.days[0]!.meals;
    const restore = [
      { mealId: first!.id, scale: 1.25 },
      { mealId: second!.id, scale: 0.75 },
    ];
    const undo = () =>
      plans.rebalance(user.id, 'en', plan.id, { scope: 'day', date: plan.days[0]!.date, restore });

    const results = await race(2, undo);

    expect(outcomes(results)).toEqual(['PLAN_CHANGED', 'ok']);
    for (const r of restore) {
      const row = await t.prisma.plannedMeal.findUniqueOrThrow({ where: { id: r.mealId } });
      expect(row.quantityScale).toBe(r.scale);
    }
    expect((await plans.get(user.id, 'en', plan.id)).revision).toBe(1);
  });

  // Repeated: only some interleavings reach the half-deleted plan this guards against.
  it(
    'never answers an edit that overlaps a delete with a server error',
    { repeats: 25 },
    async () => {
      const meal = plan.days[0]!.meals[0]!;

      const results = await Promise.allSettled([
        swap(meal.id),
        plans.remove(user.id, 'en', plan.id),
      ]);

      for (const outcome of outcomes(results)) {
        expect(['ok', 'PLAN_CHANGED', 'PLAN_NOT_FOUND', 'MEAL_NOT_FOUND']).toContain(outcome);
      }
      expect(await t.prisma.mealPlan.count({ where: { id: plan.id } })).toBe(0);
    },
  );

  describe('substituting an ingredient of a planned meal', () => {
    const ingredientId = async (slug: string) =>
      (await t.prisma.ingredient.findUniqueOrThrow({ where: { slug } })).id;

    /** Put the fixture recipe `slug` into the first lunch of the plan and return that meal's id. */
    async function planned(slug: string): Promise<string> {
      const meal = plan.days[0]!.meals.find((m) => m.mealType === 'lunch')!;
      const recipe = await t.prisma.recipe.findUniqueOrThrow({ where: { slug } });
      await t.prisma.plannedMeal.update({ where: { id: meal.id }, data: { recipeId: recipe.id } });
      return meal.id;
    }

    async function substitute(plannedMealId: string, from: string, to: string) {
      const result = await t.app.get(IngredientSwapService).applyIngredientSwap(
        user.id,
        'en',
        SwapIngredientRequest.parse({
          planId: plan.id,
          plannedMealId,
          fromIngredientId: await ingredientId(from),
          toIngredientId: await ingredientId(to),
          acceptChange: true,
        }),
      );
      const meal = result.plan.days[0]!.meals.find((m) => m.id === plannedMealId)!;
      return t.prisma.recipe.findUniqueOrThrow({
        where: { id: meal.recipe!.id },
        include: { ingredients: true },
      });
    }

    it('takes the hold off the portion of the dish its variant replaces', async () => {
      const mealId = await planned('tofu-rice-bowl');
      await t.prisma.plannedMeal.update({ where: { id: mealId }, data: { portionHeld: true } });

      await substitute(mealId, 'firm-tofu', 'chicken-breast');

      expect(
        (await t.prisma.plannedMeal.findUniqueOrThrow({ where: { id: mealId } })).portionHeld,
      ).toBe(false);
    });

    it('gives the variant the diets of its own ingredients, not those of the recipe it came from', async () => {
      const source = await t.prisma.recipe.findUniqueOrThrow({ where: { slug: 'tofu-rice-bowl' } });
      expect(source.dietTags).toEqual(expect.arrayContaining(['vegetarian', 'vegan']));

      const variant = await substitute(
        await planned('tofu-rice-bowl'),
        'firm-tofu',
        'chicken-breast',
      );

      expect(variant.id).not.toBe(source.id);
      expect(variant.createdByUserId).toBe(user.id);
      // Chicken in place of tofu: no longer for vegetarians, and the soy is gone.
      expect(variant.dietTags).not.toContain('vegan');
      expect(variant.dietTags).not.toContain('vegetarian');
      expect(variant.allergens).not.toContain('soy');
      expect(source.allergens).toContain('soy');
    });

    it('lets a variant gain a diet its source did not have', async () => {
      const source = await t.prisma.recipe.findUniqueOrThrow({
        where: { slug: 'chicken-rice-broccoli' },
      });
      expect(source.dietTags).not.toContain('vegan');

      const variant = await substitute(
        await planned('chicken-rice-broccoli'),
        'chicken-breast',
        'firm-tofu',
      );

      expect(variant.dietTags).toEqual(expect.arrayContaining(['vegetarian', 'vegan']));
      expect(variant.allergens).toContain('soy');
    });

    it('never offers a variant with meat to a vegan plan of the same account', async () => {
      const variant = await substitute(
        await planned('tofu-rice-bowl'),
        'firm-tofu',
        'chicken-breast',
      );
      const veganProfile = await aProfile(t, user, { name: 'Vegan', dietType: 'vegan' });

      const veganPlan = await aPlan(t, user, veganProfile, { durationDays: 14 });

      const plannedIds = veganPlan.days.flatMap((day) => day.meals.map((meal) => meal.recipe!.id));
      expect(plannedIds).not.toContain(variant.id);
    });

    it('refuses a substitution that would take the meal out of the diet of the plan', async () => {
      // A low-carbohydrate plan with a low-carbohydrate dinner of the user's own.
      await t.prisma.mealPlan.update({ where: { id: plan.id }, data: { dietType: 'low_carb' } });
      const chicken = await ingredientId('chicken-breast');
      const oil = await ingredientId('olive-oil');
      const own = await t.prisma.recipe.create({
        data: {
          title: 'Chicken in oil',
          description: 'Low in carbohydrate.',
          servings: 1,
          mealTypes: ['lunch'],
          // What the engine works out for chicken and oil: no carbohydrate at all.
          dietTags: ['low_carb', 'keto'],
          steps: ['Fry.', 'Serve.'],
          prepMinutes: 5,
          cookMinutes: 10,
          origin: 'ai',
          caloriesPerServing: 320,
          createdByUserId: user.id,
          ingredients: {
            create: [
              { ingredientId: chicken, quantity: 200, unit: 'g' },
              { ingredientId: oil, quantity: 10, unit: 'ml' },
            ],
          },
        },
      });
      const meal = plan.days[0]!.meals.find((m) => m.mealType === 'lunch')!;
      await t.prisma.plannedMeal.update({ where: { id: meal.id }, data: { recipeId: own.id } });

      // Rice may appear in a low-carbohydrate recipe; a dish that is mostly rice is not one.
      const swap = t.app.get(IngredientSwapService).applyIngredientSwap(
        user.id,
        'en',
        SwapIngredientRequest.parse({
          planId: plan.id,
          plannedMealId: meal.id,
          fromIngredientId: chicken,
          toIngredientId: await ingredientId('white-rice'),
          acceptChange: true,
        }),
      );

      await expect(swap).rejects.toMatchObject({
        status: 400,
        response: { error: 'INVALID_SUBSTITUTION', details: { violations: ['off_diet'] } },
      });
      expect(
        (await t.prisma.plannedMeal.findUniqueOrThrow({ where: { id: meal.id } })).recipeId,
      ).toBe(own.id);
    });

    it('stores the nutrition the engine works out for the variant', async () => {
      const variant = await substitute(
        await planned('tofu-rice-bowl'),
        'firm-tofu',
        'chicken-breast',
      );
      const lines = await t.prisma.recipeIngredient.findMany({
        where: { recipeId: variant.id },
        include: { ingredient: true },
      });

      // Every fixture ingredient here is weighed in grams or measured in millilitres of its own unit.
      const kcal = lines.reduce(
        (sum, line) => sum + (line.quantity * line.ingredient.caloriesPer100) / 100,
        0,
      );
      expect(variant.caloriesPerServing).toBe(Math.round(kcal / variant.servings));
    });
  });

  describe('with a model behind the swap', () => {
    beforeEach(async () => {
      await t.prisma.user.update({ where: { id: user.id }, data: { aiMode: 'admin' } });
    });

    const aiSwap = (plannedMealId: string, locale: Locale = 'en') =>
      anAiSwap(t, user, { planId: plan.id, plannedMealId }, locale);

    /** The first candidate the prompt offers, as a model that follows the prompt would pick it. */
    const firstOffered = (request: ModelRequest): string =>
      /id=([0-9a-f-]{36})/.exec(request.prompt)![1]!;

    it('returns the rebalance summary together with the swapped plan', async () => {
      const meal = plan.days[0]!.meals[0]!;

      const result = await aiSwap(meal.id);

      expect(t.model.requests).toHaveLength(1);
      expect(result).toHaveProperty('rebalance');
      expect(result.plan.days[0]!.meals.find((m) => m.id === meal.id)!.recipe!.id).not.toBe(
        meal.recipe!.id,
      );
    });

    it.each([
      [
        'a long run of spaces after the object',
        '```json\n{"recipeId":"x"}' + ' '.repeat(120_000) + 'x',
      ],
      ['a long run of opening braces', '{'.repeat(120_000)],
      ['five megabytes of text', 'A'.repeat(5_000_000)],
    ])('stays responsive and still swaps when the model answers with %s', async (_name, text) => {
      const meal = plan.days[0]!.meals[0]!;
      t.model.reply({ text });

      const started = performance.now();
      const result = await aiSwap(meal.id);

      // Read with a backtracking pattern, the first two took ten seconds each.
      expect(performance.now() - started).toBeLessThan(3_000);
      // The answer was unusable, so the engine picked: the user still gets a swap.
      expect(result.plan.days[0]!.meals.find((m) => m.id === meal.id)!.recipe!.id).not.toBe(
        meal.recipe!.id,
      );
    });

    it("makes the model's pick and passes on its reason", async () => {
      const meal = plan.days[0]!.meals[0]!;
      let picked = '';
      t.model.reply({
        text: (request) => {
          picked = firstOffered(request);
          return JSON.stringify({
            recipeId: picked,
            reason: 'Closest to the calorie budget of the slot.',
          });
        },
      });

      const result = await aiSwap(meal.id);

      expect(result.plan.days[0]!.meals.find((m) => m.id === meal.id)!.recipe!.id).toBe(picked);
      expect(result.aiMeta).toMatchObject({
        provider: 'ollama',
        model: 'test-model',
        usedDeterministicFallback: false,
        fallbackReason: null,
        reason: 'Closest to the calorie budget of the slot.',
      });
    });

    describe('and the plan', () => {
      /** A swap of the first meal for what a model picked, taken with the note of the pick. */
      const takeTheModelsPick = async (): Promise<MealPlan> => {
        const meal = plan.days[0]!.meals[0]!;
        t.model.reply({
          text: (request) =>
            JSON.stringify({ recipeId: firstOffered(request), reason: 'Lighter.' }),
        });
        const swaps = t.app.get(MealSwapService);
        const offer = await swaps.previewWithAi(
          user.id,
          'en',
          AiSwapMealRequest.parse({ planId: plan.id, plannedMealId: meal.id }),
        );
        return (
          await swaps.apply(user.id, 'en', {
            planId: plan.id,
            plannedMealId: meal.id,
            recipeId: offer.recipe.id,
            revision: offer.revision,
            strategy: 'random',
            allowOffDiet: false,
            pick: offer.pick!,
          })
        ).plan;
      };
      const madeAgain = (): Promise<MealPlan> =>
        t.app
          .get(PlanGenerationService)
          .regenerate(
            user.id,
            'en',
            plan.id,
            RegenerateRequest.parse({ includePast: true }),
            plan.startDate,
          );

      it("is the engine's alone until a pick of a model's is written into it, and says so from then on", async () => {
        expect(plan.generationMode).toBe('deterministic');
        // A swap the engine picked changes nothing about that.
        expect((await swap(plan.days[1]!.meals[0]!.id)).plan.generationMode).toBe('deterministic');

        expect((await takeTheModelsPick()).generationMode).toBe('ai_assisted');
        // It goes on saying so, whatever is changed in it afterwards.
        expect((await swap(plan.days[1]!.meals[1]!.id)).plan.generationMode).toBe('ai_assisted');
      });

      it("is the engine's again once it is made again as a whole, and not while a meal a model picked stays in it", async () => {
        const picked = await takeTheModelsPick();
        const meal = picked.days[0]!.meals.find((planned) => planned.modelPick !== null)!;
        // Eaten, the meal stays when the plan is made again.
        await plans.setEaten(user.id, 'en', plan.id, meal.id, true);
        expect((await madeAgain()).generationMode).toBe('ai_assisted');

        await plans.setEaten(user.id, 'en', plan.id, meal.id, false);
        expect((await madeAgain()).generationMode).toBe('deterministic');
      });
    });

    it('passes on a reason as one plain line of at most 200 characters, whatever the model wrote', async () => {
      const meal = plan.days[0]!.meals[0]!;
      t.model.reply({
        text: (request) =>
          JSON.stringify({
            recipeId: firstOffered(request),
            reason: `Line one.\n\u0007Line two. ${'very '.repeat(80)}long.`,
          }),
      });

      const { reason } = (await aiSwap(meal.id)).aiMeta;

      expect(reason).toMatch(/^Line one\. Line two\. very /);
      expect(reason!.length).toBeLessThanOrEqual(200);
      expect(reason!.endsWith('…')).toBe(true);
    });

    it('takes a pick that comes without a reason, or with one that is not text', async () => {
      t.model.reply({ text: (request) => JSON.stringify({ recipeId: firstOffered(request) }) });

      const without = await aiSwap(plan.days[0]!.meals[0]!.id);

      expect(without.aiMeta).toMatchObject({ usedDeterministicFallback: false, reason: null });

      t.model.reply({
        text: (request) =>
          JSON.stringify({ recipeId: firstOffered(request), reason: { why: 'nested' } }),
      });

      const nested = await aiSwap(plan.days[1]!.meals[0]!.id);

      expect(nested.aiMeta).toMatchObject({ usedDeterministicFallback: false, reason: null });
    });

    it.each([
      [
        'named a recipe that was not on offer',
        '{"recipeId":"not-on-the-list","reason":"It sounded nice."}',
      ],
      ['answered in prose', 'I would go with the porridge.'],
      ['answered with the wrong shape', '{"recipe":"oat-porridge"}'],
    ])('says that the engine picked when the model %s', async (_name, text) => {
      const meal = plan.days[0]!.meals[0]!;
      t.model.reply({ text });

      const result = await aiSwap(meal.id);

      // The user still gets a swap, and is not told that the model chose it.
      expect(result.plan.days[0]!.meals.find((m) => m.id === meal.id)!.recipe!.id).not.toBe(
        meal.recipe!.id,
      );
      expect(result.aiMeta).toMatchObject({
        provider: 'ollama',
        usedDeterministicFallback: true,
        fallbackReason: 'invalid_output',
        reason: null,
      });
    });

    it('says that the engine picked, and names no provider, when the provider failed', async () => {
      const meal = plan.days[0]!.meals[0]!;
      t.model.reply({ status: 500, text: 'out of memory' });

      const result = await aiSwap(meal.id);

      expect(result.aiMeta).toMatchObject({
        provider: null,
        usedDeterministicFallback: true,
        fallbackReason: 'all_providers_failed',
        failoverChain: ['ollama'],
        reason: null,
      });
    });

    it('still swaps, and says that a saved key has to be entered again, when that key can no longer be read', async () => {
      const meal = plan.days[0]!.meals[0]!;
      await t
        .http()
        .put('/api/ai/providers')
        .set(as(user))
        .send({ provider: 'openai', apiKey: 'sk-test-key', model: 'gpt-4o-mini' })
        .expect(200);
      await t.http().patch('/api/users/me').set(as(user)).send({ aiMode: 'byok' }).expect(200);
      // As after a change of the instance's encryption secret.
      await t.prisma.aiProviderConfig.updateMany({ data: { encryptedKey: '00:00:00' } });

      const offer = await t
        .http()
        .post('/api/meal-plans/ai-swap-meal/preview')
        .set(as(user))
        .send({ planId: plan.id, plannedMealId: meal.id })
        .expect(201);

      // The engine offers a recipe all the same, and it can be taken.
      expect(offer.body.aiMeta).toMatchObject({
        usedDeterministicFallback: true,
        fallbackReason: 'key_unreadable',
      });
      await t
        .http()
        .post('/api/meal-plans/swap-meal')
        .set(as(user))
        .send({
          planId: plan.id,
          plannedMealId: meal.id,
          recipeId: offer.body.recipe.id,
          revision: offer.body.revision,
          strategy: 'random',
        })
        .expect(201);
      const providers = await t.http().get('/api/ai/providers').set(as(user)).expect(200);
      expect(providers.body).toEqual([
        expect.objectContaining({ provider: 'openai', hasKey: true, keyUnreadable: true }),
      ]);
    });

    it("asks for the reason in the user's language", async () => {
      const meal = plan.days[0]!.meals[0]!;

      await aiSwap(meal.id, 'pl');

      expect(t.model.requests[0]!.prompt).toContain('write it in Polish');
      expect(t.model.requests[0]!.prompt).toContain('"reason"');
    });

    describe('suggesting a substitute for an ingredient', () => {
      /** A planned meal and one of its ingredients that the catalogue has substitutes for. */
      async function aLineWithSubstitutes(): Promise<{
        plannedMealId: string;
        fromIngredientId: string;
      }> {
        for (const meal of plan.days.flatMap((day) => day.meals)) {
          for (const line of meal.recipe?.ingredients ?? []) {
            const ingredient = await t.prisma.ingredient.findUniqueOrThrow({
              where: { id: line.ingredientId },
            });
            if (['grains', 'vegetables', 'legumes'].includes(ingredient.category)) {
              return { plannedMealId: meal.id, fromIngredientId: line.ingredientId };
            }
          }
        }
        throw new Error('the fixture plan has no ingredient with a substitute');
      }

      const suggest = async () =>
        t.app.get(IngredientSwapService).aiSuggestIngredient(
          user.id,
          'en',
          AiSuggestIngredientRequest.parse({
            planId: plan.id,
            ...(await aLineWithSubstitutes()),
          }),
        );

      it("returns the model's pick with its reason", async () => {
        let picked = '';
        t.model.reply({
          text: (request) => {
            picked = firstOffered(request);
            return JSON.stringify({ ingredientId: picked, reason: 'The closest in texture.' });
          },
        });

        const result = await suggest();

        expect(result.toIngredient.id).toBe(picked);
        expect(result.aiMeta).toMatchObject({
          usedDeterministicFallback: false,
          reason: 'The closest in texture.',
        });
      });

      it('says that the engine picked when the model named an ingredient that was not on offer', async () => {
        t.model.reply({ text: '{"ingredientId":"not-on-the-list"}' });

        const result = await suggest();

        expect(result.toIngredient.id).toBeTruthy();
        expect(result.aiMeta).toMatchObject({
          provider: 'ollama',
          usedDeterministicFallback: true,
          fallbackReason: 'invalid_output',
          reason: null,
        });
      });
    });

    it('does not write a pick the model returned after the plan changed', async () => {
      const meal = plan.days[0]!.meals[0]!;
      let answer!: () => void;
      const held = new Promise<void>((done) => (answer = done));
      t.model.reply({ text: '{"recipeId":"too-late"}', until: held });

      const asked = t.model.requests.length + 1;
      const pending = aiSwap(meal.id);
      // The model has the call and holds its answer: change the plan underneath it, then let it answer.
      await t.model.received(asked);
      const regenerated = await t.app.get(PlanGenerationService).regenerate(user.id, 'en', plan.id);
      answer();

      await expect(pending).rejects.toMatchObject({ response: { error: 'PLAN_CHANGED' } });
      const after = await plans.get(user.id, 'en', plan.id);
      expect(after.revision).toBe(regenerated.revision);
      expect(after.days.flatMap((d) => d.meals.map((m) => m.id)).sort()).toEqual(
        regenerated.days.flatMap((d) => d.meals.map((m) => m.id)).sort(),
      );
    });
  });
});
