// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { DiaryRecent, DiaryRecentItem, MealPlan, Profile } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aPrivateRecipe, aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

const DAY_MS = 86_400_000;
/** The day `offset` days from today: the API takes a client's date only near its own. */
const day = (offset: number): string =>
  new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);

/** What an item offered is, by the name it is shown under. */
const named = (item: DiaryRecentItem): string =>
  item.kind === 'recipe'
    ? item.recipe.title
    : item.kind === 'ingredient'
      ? item.ingredient.name
      : item.kind === 'product'
        ? item.product.name
        : item.name;

describe("what the diary's add window offers again", () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    user = await aUser(t);
    profile = await aProfile(t, user);
  });

  afterAll(async () => {
    await t.close();
  });

  /** Write an entry for `date` at breakfast, unless the entry says another meal. */
  const write = (entry: Record<string, unknown>, date: string) =>
    t
      .http()
      .post('/api/diary/entries')
      .set(as(user))
      .set('X-Client-Date', day(0))
      .send({ profileId: profile.id, date, mealType: 'breakfast', ...entry })
      .expect(201);
  const offered = async (mealType: string, who = user, id = profile.id): Promise<DiaryRecent> =>
    (
      await t
        .http()
        .get(`/api/diary/recent?profileId=${id}&mealType=${mealType}`)
        .set(as(who))
        .set('X-Client-Date', day(0))
        .expect(200)
    ).body;
  const ingredient = (slug: string) => t.prisma.ingredient.findFirstOrThrow({ where: { slug } });
  const aProduct = (code: string, name: string, calories: number | null = 400) =>
    t.prisma.product.create({
      data: {
        code,
        name,
        searchText: name.toLowerCase(),
        unit: 'g',
        calories,
        protein: 10,
        fat: 20,
        carbs: 30,
        origin: 'imported',
      },
    });

  it('offers what was eaten at the meal twice or more, the most often first, then what was eaten lately, each in its last amount there', async () => {
    const oats = await ingredient('rolled-oats');
    const banana = await ingredient('banana');
    const soup = await aPrivateRecipe(t, user, { title: 'Our soup', mealTypes: ['lunch'] });
    const bar = await aProduct('5900000000024', 'Bar');
    await write(
      { kind: 'ingredient', ingredientId: oats.id, amount: { quantity: 40, unit: 'g' } },
      day(-5),
    );
    await write(
      { kind: 'meal', name: 'Kawa z mlekiem', nutrition: { calories: 60, protein: 3 } },
      day(-4),
    );
    await write(
      { kind: 'ingredient', ingredientId: oats.id, amount: { quantity: 50, unit: 'g' } },
      day(-3),
    );
    // The same meal of one's own whatever its case and spaces, offered as it was written last.
    await write(
      { kind: 'meal', name: 'kawa  z MLEKIEM', nutrition: { calories: 70, protein: 4 } },
      day(-2),
    );
    await write(
      { kind: 'ingredient', ingredientId: banana.id, amount: { quantity: 120, unit: 'g' } },
      day(-2),
    );
    await write({ kind: 'recipe', recipeId: soup.id, servings: 1.5, mealType: 'lunch' }, day(-6));
    await write({ kind: 'recipe', recipeId: soup.id, servings: 1, mealType: 'lunch' }, day(-1));
    await write(
      { kind: 'ingredient', ingredientId: oats.id, amount: { quantity: 60, unit: 'g' } },
      day(-1),
    );
    // Oats as a snack today: their amount at breakfast stays the breakfast's.
    await write(
      {
        kind: 'ingredient',
        ingredientId: oats.id,
        amount: { quantity: 20, unit: 'g' },
        mealType: 'snack',
      },
      day(0),
    );
    await write({ kind: 'product', productId: bar.id, quantity: 30, mealType: 'snack' }, day(0));

    const breakfast = await offered('breakfast');

    expect(breakfast.frequent.map(named)).toEqual([oats.name, 'kawa  z MLEKIEM']);
    expect(breakfast.frequent[0]).toMatchObject({
      kind: 'ingredient',
      amount: { quantity: 60, unit: 'g' },
    });
    // Its given figures of a serving; those estimated are estimated again when it is written again.
    expect(breakfast.frequent[1]).toEqual({
      kind: 'meal',
      name: 'kawa  z MLEKIEM',
      servings: 1,
      nutrition: { calories: 70, protein: 4 },
      calories: 70,
    });
    // The rest by when they were eaten last, whatever the meal: the bar of today, the soup of yesterday, the banana.
    expect(breakfast.recent.map(named)).toEqual(['Bar', 'Our soup', banana.name]);
    expect(breakfast.recent[0]).toMatchObject({ kind: 'product', quantity: 30, calories: 120 });
    expect(breakfast.recent[1]).toMatchObject({ kind: 'recipe', servings: 1 });

    const lunch = await offered('lunch');
    expect(lunch.frequent.map(named)).toEqual(['Our soup']);
    const [soupOffered] = lunch.frequent;
    expect(soupOffered).toMatchObject({ kind: 'recipe', servings: 1 });
    // The energy the serving holds as it would be written now.
    if (soupOffered?.kind === 'recipe')
      expect(soupOffered.calories).toBe(
        Math.round(soupOffered.recipe.nutritionPerServing.calories),
      );
  });

  it('counts a recipe a plan had marked eaten, in the servings eaten there', async () => {
    const plan: MealPlan = await aPlan(t, user, profile, { startDate: day(-1), durationDays: 1 });
    const breakfast = plan.days[0]!.meals.find((meal) => meal.mealType === 'breakfast')!;
    await t
      .http()
      .patch(`/api/meal-plans/${plan.id}/meals/${breakfast.id}/eaten`)
      .set(as(user))
      .set('X-Client-Date', day(0))
      .send({ eaten: true })
      .expect(200);

    // Once from the plan: recent. Once more in the diary: frequent, in the diary's servings, written after.
    expect((await offered('breakfast')).recent).toMatchObject([
      {
        kind: 'recipe',
        recipe: { id: breakfast.recipe!.id },
        servings: Math.round(breakfast.servings * breakfast.quantityScale * 100) / 100,
      },
    ]);
    await write({ kind: 'recipe', recipeId: breakfast.recipe!.id, servings: 2 }, day(-1));
    const now = await offered('breakfast');
    expect(now.frequent).toMatchObject([
      { kind: 'recipe', recipe: { id: breakfast.recipe!.id }, servings: 2 },
    ]);
    expect(now.recent).toEqual([]);
  });

  it("looks back sixty days by the client's day", async () => {
    const oats = await ingredient('rolled-oats');
    const banana = await ingredient('banana');
    await write(
      { kind: 'ingredient', ingredientId: oats.id, amount: { quantity: 40, unit: 'g' } },
      day(-59),
    );
    await write(
      { kind: 'ingredient', ingredientId: banana.id, amount: { quantity: 120, unit: 'g' } },
      day(-60),
    );

    expect((await offered('breakfast')).recent.map(named)).toEqual([oats.name]);
  });

  it('leaves out what can no longer be written, and keeps to six of each', async () => {
    const oats = await ingredient('rolled-oats');
    const gone = await aPrivateRecipe(t, user, { title: 'Gone soup' });
    const retired = await t.prisma.ingredient.findFirstOrThrow({ where: { slug: 'banana' } });
    const unlabelled = await aProduct('5900000000031', 'No label', null);
    const corrected = await aProduct('5900000000048', 'Corrected');
    await write({ kind: 'recipe', recipeId: gone.id, servings: 1 }, day(-3));
    await write(
      { kind: 'ingredient', ingredientId: retired.id, amount: { quantity: 120, unit: 'g' } },
      day(-3),
    );
    await write({ kind: 'product', productId: corrected.id, quantity: 50 }, day(-3));
    await write(
      { kind: 'ingredient', ingredientId: oats.id, amount: { quantity: 40, unit: 'g' } },
      day(-3),
    );
    await t.prisma.recipe.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
    await t.prisma.ingredient.update({
      where: { id: retired.id },
      data: { retiredAt: new Date() },
    });
    await t.prisma.ownProduct.create({
      data: {
        userId: user.id,
        code: corrected.code,
        name: 'Corrected, mine',
        searchText: 'corrected, mine',
        unit: 'g',
        calories: 300,
        protein: 1,
        fat: 1,
        carbs: 1,
        correction: true,
      },
    });
    // An entry of a product with no energy, and one of another account's own recipe, as the database may keep them.
    const someone = await aUser(t);
    const theirs = await aPrivateRecipe(t, someone, { title: 'Their soup' });
    await t.prisma.diaryEntry.createMany({
      data: [
        {
          profileId: profile.id,
          date: new Date(day(-2)),
          mealType: 'lunch',
          kind: 'product',
          productId: unlabelled.id,
          name: 'No label',
          quantity: 30,
          unit: 'g',
          calories: 0,
          protein: 0,
          fat: 0,
          carbs: 0,
        },
        {
          profileId: profile.id,
          date: new Date(day(-2)),
          mealType: 'lunch',
          kind: 'recipe',
          recipeId: theirs.id,
          name: 'Their soup',
          servings: 1,
          calories: 300,
          protein: 10,
          fat: 10,
          carbs: 40,
        },
      ],
    });

    expect((await offered('lunch')).recent.map(named)).toEqual([oats.name]);

    // Ten meals of one's own: six of them.
    for (let i = 0; i < 10; i++)
      await write({ kind: 'meal', name: `Meal ${i}`, nutrition: { calories: 100 + i } }, day(-1));
    expect((await offered('lunch')).recent).toHaveLength(6);
  });

  it("answers another account's profile as one that is not there", async () => {
    const someone = await aUser(t);
    const res = await t
      .http()
      .get(`/api/diary/recent?profileId=${profile.id}&mealType=lunch`)
      .set(as(someone))
      .set('X-Client-Date', day(0))
      .expect(404);
    expect(res.body.error).toBe('PROFILE_NOT_FOUND');
  });
});
