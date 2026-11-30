// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Prisma } from '@prisma/client';
import { DietType, MEAL_SLOTS_BY_COUNT, MealType, VARIETY_DEPTH, fitsDiet } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { COVERAGE_TARGET } from '../engine/coverage.js';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import {
  aPrivateRecipe,
  aProfile,
  aRecipeDraft,
  as,
  asAdmin,
  aUser,
} from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { CatalogueCoverageService } from './catalogue-coverage.service.js';

describe('what the catalogue can serve', () => {
  let t: TestApp;
  const basic = asAdmin;
  // The statements the service asks while one test counts them. SLOW_QUERY_MS
  // is what makes the client report its statements; set this high, it warns of none.
  let counting = false;
  let asked: string[] = [];

  beforeAll(async () => {
    t = await createTestApp({ SLOW_QUERY_MS: '600000' });
    t.prisma.onStatement((event) => {
      if (counting) asked.push(event.query);
    });
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    await t.prisma.recipe.updateMany({ data: { retiredAt: null } });
    await t.app.get(CatalogueCoverageService).count();
  });

  /** The same count, straight from the rows a plan may use. */
  const counted = async (diet: DietType, meal: MealType): Promise<number> => {
    const shared = await t.prisma.recipe.findMany({
      where: { createdByUserId: null, retiredAt: null, deletedAt: null },
      select: { dietTags: true, mealTypes: true },
    });
    return shared.filter((r) => r.mealTypes.includes(meal) && fitsDiet(r.dietTags, diet)).length;
  };

  it('is published for every diet and number of meals: the recipes the thinnest meal can choose from, and whether that is enough', async () => {
    const { supply } = (await t.http().get('/api/config').expect(200)).body.catalogue;

    for (const diet of DietType.options) {
      for (const [count, meals] of Object.entries(MEAL_SLOTS_BY_COUNT)) {
        const thinnest = Math.min(...(await Promise.all(meals.map((meal) => counted(diet, meal)))));
        expect(supply[diet][count].recipes, `${diet}, ${count} meals`).toBe(thinnest);
        expect(supply[diet][count].level, `${diet}, ${count} meals`).toBe(
          thinnest === 0 ? 'none' : thinnest < VARIETY_DEPTH ? 'thin' : 'enough',
        );
      }
    }
    expect(supply.balanced['3'].recipes).toBeGreaterThan(0);
  });

  it('is shown to the administrator meal by meal, with how many a release needs for each', async () => {
    const { coverage, coverageTarget } = (
      await t.http().get('/api/admin/stats').set(basic).expect(200)
    ).body;

    expect(coverage.vegan.lunch).toBe(await counted('vegan', 'lunch'));
    expect(Object.keys(coverage.balanced).sort()).toEqual([...MealType.options].sort());
    expect(coverageTarget).toBe(COVERAGE_TARGET);
  });

  it('shows the administrator the drafts that wait for each diet and meal: those nobody rejected and that have not shipped', async () => {
    // Oats, an oat drink and a banana: a breakfast for every diet but the two that keep carbohydrate low.
    await aRecipeDraft(t);
    await aRecipeDraft(t, { status: 'APPROVED', mealTypes: ['breakfast', 'snack'] });
    await aRecipeDraft(t, { status: 'REJECTED' });
    await aRecipeDraft(t, { status: 'SHIPPED' });

    const { coverageWaiting } = (await t.http().get('/api/admin/stats').set(basic).expect(200))
      .body;

    expect(coverageWaiting.vegan).toEqual({
      breakfast: 2,
      second_breakfast: 0,
      lunch: 0,
      snack: 1,
      dinner: 0,
    });
    expect(coverageWaiting.balanced.breakfast).toBe(2);
    expect(coverageWaiting.keto.breakfast).toBe(0);
    expect(Object.keys(coverageWaiting).sort()).toEqual([...DietType.options].sort());
  });

  it("tells the administrator what each diet aims at and what its plans reach, as shares of a day's energy", async () => {
    const { macros } = (await t.http().get('/api/admin/stats').set(basic).expect(200)).body;

    expect(macros.outOfReach).toBe(0.1);
    expect(macros.diets.high_protein.target).toEqual({ protein: 0.35, fat: 0.3, carbs: 0.35 });
    // The catalogue has what a balanced plan needs, and less of what a high-protein one does: its plans end further from their aim.
    const { balanced, high_protein: highProtein } = macros.diets;
    expect(balanced.reached.protein + balanced.reached.fat + balanced.reached.carbs).toBeCloseTo(1);
    expect(balanced.reached.distance).toBeLessThan(0.1);
    expect(highProtein.reached.protein).toBeGreaterThan(balanced.reached.protein);
    expect(highProtein.reached.distance).toBeGreaterThan(balanced.reached.distance);
    // No plan can be made where a meal of the day has no recipe for the diet.
    expect(macros.diets.keto.reached).toBeNull();
  });

  it('measures what the plans reach once for the recipes as they are, and anew when one of them changes', async () => {
    const coverage = t.app.get(CatalogueCoverageService);
    const first = await coverage.macroReach();
    // The same answer, not one worked out again: making the weeks holds the process up.
    expect(await coverage.macroReach()).toBe(first);

    // A dinner that takes more of something: what the plans reach is measured with it.
    const line = await t.prisma.recipeIngredient.findFirstOrThrow({
      where: { recipe: { createdByUserId: null, mealTypes: { has: 'dinner' } } },
      orderBy: { id: 'asc' },
    });
    await t.prisma.recipeIngredient.update({
      where: { id: line.id },
      data: { quantity: line.quantity * 3 },
    });
    const second = await coverage.macroReach();
    expect(second).not.toBe(first);
    expect(await coverage.macroReach()).toBe(second);

    // A recipe of a user's own is none of the recipes the measure reads.
    await aPrivateRecipe(t, await aUser(t), { mealTypes: ['lunch'] });
    expect(await coverage.macroReach()).toBe(second);

    await t.prisma.recipeIngredient.update({
      where: { id: line.id },
      data: { quantity: line.quantity },
    });
    expect(await coverage.macroReach()).toEqual(first);
  });

  it("measures anew when a shared recipe's fibre changes, which keto and low-carb take off its carbohydrate", async () => {
    const coverage = t.app.get(CatalogueCoverageService);
    const first = await coverage.macroReach();
    const recipe = await t.prisma.recipe.findFirstOrThrow({
      where: { createdByUserId: null },
      orderBy: { id: 'asc' },
    });
    const fiber = { grams: 12, atLeast: false };

    await t.prisma.recipe.update({
      where: { id: recipe.id },
      data: { labelPerServing: { fiber, sugars: null, salt: null, saturatedFat: null } },
    });
    expect(await coverage.macroReach()).not.toBe(first);

    await t.prisma.recipe.update({
      where: { id: recipe.id },
      data: { labelPerServing: recipe.labelPerServing ?? Prisma.JsonNull },
    });
    expect(await coverage.macroReach()).toEqual(first);
  });

  it('keeps the measure while a shared recipe changes only in what the measure does not read', async () => {
    const coverage = t.app.get(CatalogueCoverageService);
    const first = await coverage.macroReach();
    const recipe = await t.prisma.recipe.findFirstOrThrow({
      where: { createdByUserId: null },
      orderBy: { id: 'asc' },
    });

    await t.prisma.recipe.update({
      where: { id: recipe.id },
      data: { description: `${recipe.description} Serve warm.` },
    });
    expect(await coverage.macroReach()).toBe(first);

    await t.prisma.recipe.update({
      where: { id: recipe.id },
      data: { description: recipe.description },
    });
  });

  it('measures anew when an ingredient changes how a line of it is bought', async () => {
    const coverage = t.app.get(CatalogueCoverageService);
    const first = await coverage.macroReach();
    const line = await t.prisma.recipeIngredient.findFirstOrThrow({
      where: { recipe: { createdByUserId: null } },
      orderBy: { id: 'asc' },
      include: { ingredient: true },
    });
    const { perishable, packSize } = line.ingredient;

    await t.prisma.ingredient.update({
      where: { id: line.ingredientId },
      data: { perishable: !perishable, packSize: packSize ?? 100 },
    });
    expect(await coverage.macroReach()).not.toBe(first);

    await t.prisma.ingredient.update({
      where: { id: line.ingredientId },
      data: { perishable, packSize },
    });
    expect(await coverage.macroReach()).toEqual(first);
  });

  it('measures anew when an ingredient keeps an opened pack another number of days', async () => {
    const coverage = t.app.get(CatalogueCoverageService);
    const first = await coverage.macroReach();
    const line = await t.prisma.recipeIngredient.findFirstOrThrow({
      where: { recipe: { createdByUserId: null }, ingredient: { perishable: true } },
      orderBy: { id: 'asc' },
      include: { ingredient: true },
    });
    const { keepDays } = line.ingredient;

    await t.prisma.ingredient.update({
      where: { id: line.ingredientId },
      data: { keepDays: (keepDays ?? 3) + 4 },
    });
    expect(await coverage.macroReach()).not.toBe(first);

    await t.prisma.ingredient.update({ where: { id: line.ingredientId }, data: { keepDays } });
    expect(await coverage.macroReach()).toEqual(first);
  });

  it('reads one row of the database, and no recipe, while the recipes stay as they are', async () => {
    const coverage = t.app.get(CatalogueCoverageService);
    await coverage.macroReach();

    asked = [];
    counting = true;
    await coverage.macroReach();
    counting = false;

    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('"CatalogueVersion"');
    expect(asked[0]).not.toContain('"Recipe"');
  });

  it('publishes how many recipes and ingredients the shared catalogue holds, none a user made for themselves', async () => {
    await aPrivateRecipe(t, await aUser(t), { mealTypes: ['lunch'] });
    // The administrator's statistics count anew, and what they found is what is published.
    await t.http().get('/api/admin/stats').set(basic).expect(200);

    const { catalogue } = (await t.http().get('/api/config').expect(200)).body;
    expect(catalogue.recipes).toBe(
      await t.prisma.recipe.count({
        where: { createdByUserId: null, retiredAt: null, deletedAt: null },
      }),
    );
    expect(catalogue.recipes).toBeGreaterThan(0);
    expect(catalogue.ingredients).toBe(
      await t.prisma.ingredient.count({ where: { retiredAt: null } }),
    );
    expect(catalogue.ingredients).toBeGreaterThan(0);
  });

  it('leaves out what a user made for themselves', async () => {
    const before = (await t.http().get('/api/admin/stats').set(basic).expect(200)).body.coverage;
    await aPrivateRecipe(t, await aUser(t), { mealTypes: ['lunch'] });

    const after = (await t.http().get('/api/admin/stats').set(basic).expect(200)).body.coverage;

    expect(
      await t.prisma.recipe.count({
        where: {
          createdByUserId: { not: null },
          mealTypes: { has: 'lunch' },
          dietTags: { has: 'vegan' },
        },
      }),
    ).toBe(1);
    expect(after).toEqual(before);
  });

  it('leaves out what an update retired, and is read anew once a minute or when the administrator looks', async () => {
    const before = (await t.http().get('/api/config')).body.catalogue.supply;
    const dinners = await t.prisma.recipe.findMany({
      where: { createdByUserId: null, mealTypes: { has: 'dinner' } },
      select: { id: true },
    });
    await t.prisma.recipe.updateMany({
      where: { id: { in: dinners.map((r) => r.id) } },
      data: { retiredAt: new Date() },
    });

    // Kept for a minute: the public configuration is asked for on every page.
    expect((await t.http().get('/api/config')).body.catalogue.supply).toEqual(before);
    // The administrator's statistics count anew, and what they found is what is published from then on.
    const { coverage } = (await t.http().get('/api/admin/stats').set(basic).expect(200)).body;
    const after = (await t.http().get('/api/config')).body.catalogue.supply;

    expect(before.balanced['2'].recipes).toBeGreaterThan(0);
    expect(coverage.balanced.dinner).toBe(0);
    expect(after.balanced['2']).toEqual({ level: 'none', recipes: 0, fewerMeals: null });
    expect(after.balanced['3']).toMatchObject({ level: 'none', recipes: 0 });
  });

  it('is named when a plan cannot be made: which meal, which diet', async () => {
    const user = await aUser(t);
    const profile = await aProfile(t, user, { dietType: 'vegan' });
    const lunches = await t.prisma.recipe.findMany({
      where: { createdByUserId: null, mealTypes: { has: 'lunch' }, dietTags: { has: 'vegan' } },
      select: { id: true },
    });
    await t.prisma.recipe.updateMany({
      where: { id: { in: lunches.map((r) => r.id) } },
      data: { retiredAt: new Date() },
    });

    const res = await t
      .http()
      .post('/api/meal-plans/generate')
      .set(as(user))
      .send({ profileId: profile.id, startDate: '2026-01-05', durationDays: 3, mealCount: 3 });

    expect(res.status).toBe(400);
    // Nothing was ruled out by the profile: the catalogue has no such recipe.
    expect(res.body).toMatchObject({
      error: 'NO_ELIGIBLE_RECIPE',
      details: { slot: 'lunch', dietType: 'vegan', ruledOut: 0 },
    });
    // A day of two meals has no lunch, so fewer meals can help.
    expect(res.body.message).toBe(
      'There is no recipe for lunch on the vegan diet. Choose another diet or fewer meals a day.',
    );
  });

  it('does not advise fewer meals a day for a meal that every day has', async () => {
    const user = await aUser(t);
    const profile = await aProfile(t, user, { dietType: 'vegan' });
    const breakfasts = await t.prisma.recipe.findMany({
      where: { createdByUserId: null, mealTypes: { has: 'breakfast' }, dietTags: { has: 'vegan' } },
      select: { id: true },
    });
    await t.prisma.recipe.updateMany({
      where: { id: { in: breakfasts.map((r) => r.id) } },
      data: { retiredAt: new Date() },
    });

    const res = await t
      .http()
      .post('/api/meal-plans/generate')
      .set(as(user))
      .send({ profileId: profile.id, startDate: '2026-01-05', durationDays: 3, mealCount: 3 });

    expect(res.body).toMatchObject({
      error: 'NO_ELIGIBLE_RECIPE',
      details: { slot: 'breakfast', dietType: 'vegan', ruledOut: 0 },
    });
    expect(res.body.message).toBe(
      'There is no recipe for breakfast on the vegan diet. Choose another diet.',
    );
  });

  it('is told apart from a profile that rules out every recipe there is', async () => {
    const user = await aUser(t);
    const lunches = await t.prisma.recipe.findMany({
      where: { createdByUserId: null, mealTypes: { has: 'lunch' }, dietTags: { has: 'vegan' } },
      select: { allergens: true, ingredients: { select: { ingredientId: true } } },
    });
    expect(lunches.length).toBeGreaterThan(0);
    // Skip one ingredient of every vegan lunch: each is ruled out, none is missing from the catalogue.
    const skipped = [...new Set(lunches.map((r) => r.ingredients[0]!.ingredientId))];
    const profile = await aProfile(t, user, {
      dietType: 'vegan',
      preferences: {
        favoriteIngredientIds: [],
        excludedIngredientIds: skipped,
        allergens: [],
        dislikedIngredientIds: [],
        preferredCuisines: [],
        maxConsecutiveDaysSameMeal: 2,
        maxTimesPerWeekSameMeal: 3,
        inventoryBiasResetEvery: 5,
      },
    });

    const res = await t
      .http()
      .post('/api/meal-plans/generate')
      .set(as(user))
      .send({ profileId: profile.id, startDate: '2026-01-05', durationDays: 3, mealCount: 3 });

    // Breakfast may share a skipped ingredient: whichever meal runs dry first, it had recipes before the profile's rules.
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('NO_ELIGIBLE_RECIPE');
    expect(res.body.details.dietType).toBe('vegan');
    expect(res.body.details.ruledOut).toBeGreaterThan(0);
    expect(res.body.message).toContain(
      "is ruled out by this profile's allergens, skipped ingredients or avoided recipes",
    );
  });
});
