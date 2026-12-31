// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiSuggestIngredientResponse, Profile } from '@diet-app/shared';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase } from '../testing/database.js';
import { aPlan, aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

/**
 * A model that is asked for a substitute is shown the foods it may name. What it answers is text, and can name any food
 * of the catalogue: that there is one of that id says nothing of whether this profile may eat it.
 */
describe('a food of the catalogue that a model names as a substitute without being offered it', () => {
  let t: TestApp;
  let user: TestUser;
  let planId: string;
  let mealId: string;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
    user = await aUser(t);
    await t.prisma.user.update({ where: { id: user.id }, data: { aiMode: 'admin' } });
    const profile = await aProfile(t, user, {
      preferences: { allergens: ['eggs'] } as Profile['preferences'],
    });
    expect(profile.preferences.allergens).toEqual(['eggs']);
    const plan = await aPlan(t, user, profile);
    planId = plan.id;
    // Greek yogurt and banana. Of the kind of the yogurt the catalogue has milk and eggs besides.
    mealId = plan.days[0]!.meals.find((meal) => meal.mealType === 'breakfast')!.id;
    const { id: recipeId } = await t.prisma.recipe.findUniqueOrThrow({
      where: { slug: 'yogurt-with-banana' },
    });
    await t.prisma.plannedMeal.update({ where: { id: mealId }, data: { recipeId } });
  });

  afterAll(async () => {
    await t.close();
  });

  it('is not taken where the profile is allergic to it: the engine chooses', async () => {
    const idOf = async (slug: string): Promise<string> =>
      (await t.prisma.ingredient.findUniqueOrThrow({ where: { slug } })).id;
    const [yogurt, milk, egg] = [
      await idOf('greek-yogurt'),
      await idOf('whole-milk'),
      await idOf('large-egg'),
    ];
    t.model.reply({ text: JSON.stringify({ ingredientId: egg, reason: 'More protein.' }) });

    const { toIngredient, aiMeta, pick }: AiSuggestIngredientResponse = (
      await t
        .http()
        .post('/api/meal-plans/swap-ingredient/ai-suggest')
        .set(as(user))
        .send({ planId, plannedMealId: mealId, fromIngredientId: yogurt })
        .expect(201)
    ).body;

    const { prompt } = t.model.requests[0]!;
    expect(prompt).toContain(`id=${milk}`);
    expect(prompt).not.toContain(egg);
    expect(toIngredient.id).toBe(milk);
    expect(aiMeta).toMatchObject({
      usedDeterministicFallback: true,
      fallbackReason: 'invalid_output',
    });
    expect(pick).toBeNull();
  });
});
