// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Prisma } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { catalogueDirectory, seedCatalogue } from '../../testing/catalogue.js';
import { resetDatabase } from '../../testing/database.js';
import {
  aPlan,
  aPrivateRecipe,
  aProfile,
  aRecipeDraft,
  as,
  asAdmin,
  aUser,
} from '../../testing/factories.js';
import { createTestApp, type TestApp } from '../../testing/test-app.js';
import { computeFingerprint } from '../drafts/fingerprint.js';
import { CatalogueError } from './catalogue.js';
import { updateDatabase } from './seeder.js';

const quiet = () => undefined;

/** A copy of the fixture data that a test can edit before updating from it. */
function editableData(): {
  dir: string;
  edit<T>(file: string, change: (rows: T[]) => T[]): void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'diet-app-update-'));
  cpSync(catalogueDirectory(), dir, { recursive: true });
  return {
    dir,
    edit(file, change) {
      const path = join(dir, file);
      writeFileSync(path, JSON.stringify(change(JSON.parse(readFileSync(path, 'utf8')))));
    },
  };
}

interface Row {
  slug: string;
  [key: string]: unknown;
}

describe('updating the curated database', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  const idOf = async (slug: string) =>
    (await t.prisma.ingredient.findUniqueOrThrow({ where: { slug } })).id;

  it('keeps every id and every user row over two updates of unchanged data', async () => {
    const user = await aUser(t);
    const salmon = await idOf('salmon');
    const tofu = await idOf('firm-tofu');
    const profile = await aProfile(t, user, {
      preferences: {
        favoriteIngredientIds: [tofu],
        excludedIngredientIds: [salmon],
        allergens: [],
        dislikedIngredientIds: [],
        preferredCuisines: [],
        maxConsecutiveDaysSameMeal: 2,
        maxTimesPerWeekSameMeal: 3,
        inventoryBiasResetEvery: 5,
      },
    });
    const plan = await aPlan(t, user, profile);
    const plannedRecipe = plan.days[0]!.meals[0]!.recipe!.id;
    await t.prisma.inventoryItem.create({
      data: { profileId: profile.id, ingredientId: salmon, quantity: 400, unit: 'g' },
    });
    await t.prisma.favorite.create({ data: { profileId: profile.id, recipeId: plannedRecipe } });
    await t.prisma.favoriteSet.create({
      data: { profileId: profile.id, label: 'Usual', slots: { breakfast: plannedRecipe } },
    });
    await t.prisma.ingredientTranslation.update({
      where: { ingredientId_locale: { ingredientId: salmon, locale: 'pl' } },
      data: { name: 'Łosoś atlantycki', source: 'MANUAL' },
    });
    const ingredientsBefore = await t.prisma.ingredient.findMany({
      select: { id: true, slug: true },
      orderBy: { slug: 'asc' },
    });
    const recipesBefore = await t.prisma.recipe.findMany({
      select: { id: true, slug: true },
      orderBy: { slug: 'asc' },
    });

    const first = await updateDatabase(t.prisma, catalogueDirectory(), quiet);
    const second = await updateDatabase(t.prisma, catalogueDirectory(), quiet);

    for (const result of [first, second]) {
      expect(result).toMatchObject({
        deletedRecipes: 0,
        deletedIngredients: 0,
        retiredRecipes: 0,
        retiredIngredients: 0,
        repairedProfiles: 0,
      });
    }
    expect(
      await t.prisma.ingredient.findMany({
        select: { id: true, slug: true },
        orderBy: { slug: 'asc' },
      }),
    ).toEqual(ingredientsBefore);
    expect(
      await t.prisma.recipe.findMany({
        select: { id: true, slug: true },
        orderBy: { slug: 'asc' },
      }),
    ).toEqual(recipesBefore);
    expect(
      await t.prisma.inventoryItem.findMany({ where: { profileId: profile.id } }),
    ).toMatchObject([{ ingredientId: salmon, quantity: 400, unit: 'g' }]);
    const preferences = await t.prisma.profilePreference.findUniqueOrThrow({
      where: { profileId: profile.id },
    });
    expect(preferences.excludedIngredientIds).toEqual([salmon]);
    expect(preferences.favoriteIngredientIds).toEqual([tofu]);
    expect(await t.prisma.favorite.count({ where: { profileId: profile.id } })).toBe(1);
    expect(await t.prisma.plannedMeal.count({ where: { day: { planId: plan.id } } })).toBe(21);
    // A name an operator approved outranks the curated file.
    expect(
      await t.prisma.ingredientTranslation.findUniqueOrThrow({
        where: { ingredientId_locale: { ingredientId: salmon, locale: 'pl' } },
      }),
    ).toMatchObject({ name: 'Łosoś atlantycki', source: 'MANUAL' });
  });

  it('keeps the lines of a recipe of the data in the order of its file, whatever the table does with them', async () => {
    const file = JSON.parse(readFileSync(join(catalogueDirectory(), 'recipes.json'), 'utf8')) as {
      slug: string;
      ingredients: { slug: string }[];
    }[];
    const written = file.find((recipe) => recipe.ingredients.length >= 3)!;
    const recipe = await t.prisma.recipe.findUniqueOrThrow({ where: { slug: written.slug } });
    // The table is put in the order of its keys, which is the reverse of the recipe's.
    const stored = await t.prisma.recipeIngredient.findMany({
      where: { recipeId: recipe.id },
      orderBy: { position: 'asc' },
    });
    for (const [index, line] of stored.entries()) {
      await t.prisma.recipeIngredient.update({
        where: { id: line.id },
        data: {
          id: `00000000-0000-4000-8000-0000000000${String(stored.length - index).padStart(2, '0')}`,
        },
      });
    }
    await t.prisma.$executeRawUnsafe('CLUSTER "RecipeIngredient" USING "RecipeIngredient_pkey"');
    const user = await aUser(t);

    const read = await t.http().get(`/api/recipes/${recipe.id}`).set(as(user)).expect(200);

    const slugOf = new Map(
      (await t.prisma.ingredient.findMany({ select: { id: true, slug: true } })).map((row) => [
        row.id,
        row.slug,
      ]),
    );
    expect(
      (read.body as { ingredients: { ingredientId: string }[] }).ingredients.map((line) =>
        slugOf.get(line.ingredientId),
      ),
    ).toEqual(written.ingredients.map((line) => line.slug));
  });

  it('retires an ingredient the data dropped while a pantry still holds it, and deletes one nobody uses', async () => {
    const user = await aUser(t);
    const profile = await aProfile(t, user);
    const data = editableData();
    // Two ingredients no recipe uses: one in a pantry, one referenced by nothing.
    data.edit<Row>('ingredients.json', (rows) => [
      ...rows,
      {
        ...rows.find((r) => r.slug === 'tomato')!,
        slug: 'heirloom-tomato',
        name: { en: 'Heirloom tomato' },
      },
      {
        ...rows.find((r) => r.slug === 'tomato')!,
        slug: 'cherry-tomato',
        name: { en: 'Cherry tomato' },
      },
    ]);
    await updateDatabase(t.prisma, data.dir, quiet);
    const heirloom = await idOf('heirloom-tomato');
    await t.prisma.inventoryItem.create({
      data: { profileId: profile.id, ingredientId: heirloom, quantity: 3, unit: 'piece' },
    });

    data.edit<Row>('ingredients.json', (rows) =>
      rows.filter((r) => !['heirloom-tomato', 'cherry-tomato'].includes(r.slug)),
    );
    const result = await updateDatabase(t.prisma, data.dir, quiet);

    expect(result).toMatchObject({ retiredIngredients: 1, deletedIngredients: 1 });
    expect(await t.prisma.ingredient.findUnique({ where: { slug: 'cherry-tomato' } })).toBeNull();
    const retired = await t.prisma.ingredient.findUniqueOrThrow({
      where: { slug: 'heirloom-tomato' },
    });
    expect(retired.id).toBe(heirloom);
    expect(retired.retiredAt).not.toBeNull();
    expect(
      await t.prisma.inventoryItem.count({
        where: { profileId: profile.id, ingredientId: heirloom },
      }),
    ).toBe(1);

    // Hidden from search, and back in it when the data carries it again.
    const search = () =>
      t
        .http()
        .get('/api/ingredients?search=heirloom')
        .set({ Authorization: `Bearer ${user.accessToken}` });
    expect((await search()).body).toEqual([]);
    data.edit<Row>('ingredients.json', (rows) => [
      ...rows,
      {
        ...rows.find((r) => r.slug === 'tomato')!,
        slug: 'heirloom-tomato',
        name: { en: 'Heirloom tomato' },
      },
    ]);
    await updateDatabase(t.prisma, data.dir, quiet);
    expect(
      (await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'heirloom-tomato' } }))
        .retiredAt,
    ).toBeNull();
    expect((await search()).body).toMatchObject([{ id: heirloom }]);
  });

  it('retires an ingredient the data dropped that a profile names alone: as a favourite, ruled out or disliked', async () => {
    const data = editableData();
    const slugs = ['heirloom-tomato', 'cherry-tomato', 'yellow-tomato'];
    data.edit<Row>('ingredients.json', (rows) => [
      ...rows,
      ...slugs.map((slug) => ({
        ...rows.find((r) => r.slug === 'tomato')!,
        slug,
        name: { en: slug },
      })),
    ]);
    await updateDatabase(t.prisma, data.dir, quiet);
    const [favourite, ruledOut, disliked] = await Promise.all(slugs.map(idOf));
    const named = {
      favoriteIngredientIds: [favourite!],
      excludedIngredientIds: [ruledOut!],
      dislikedIngredientIds: [disliked!],
    };
    const profile = await aProfile(t, await aUser(t));
    await t.prisma.profilePreference.update({ where: { profileId: profile.id }, data: named });

    data.edit<Row>('ingredients.json', (rows) => rows.filter((r) => !slugs.includes(r.slug)));
    const result = await updateDatabase(t.prisma, data.dir, quiet);

    expect(result).toMatchObject({
      retiredIngredients: 3,
      deletedIngredients: 0,
      repairedProfiles: 0,
    });
    expect(
      await t.prisma.profilePreference.findUniqueOrThrow({ where: { profileId: profile.id } }),
    ).toMatchObject(named);
  });

  it('retires a recipe the data dropped while a plan still uses it, and deletes the others', async () => {
    const user = await aUser(t);
    const plan = await aPlan(t, user, await aProfile(t, user));
    const planned = await t.prisma.recipe.findMany({
      where: { plannedMeals: { some: { day: { planId: plan.id } } } },
      select: { slug: true },
    });
    const data = editableData();
    const before = await t.prisma.recipe.count();

    data.edit<Row>('recipes.json', (rows) => rows.filter((r) => r.slug === 'tomato-toast'));
    const result = await updateDatabase(t.prisma, data.dir, quiet);

    const plannedAndDropped = planned.filter((recipe) => recipe.slug !== 'tomato-toast').length;
    expect(plannedAndDropped).toBeGreaterThan(0);
    expect(result.retiredRecipes).toBe(plannedAndDropped);
    expect(result.deletedRecipes).toBe(before - 1 - plannedAndDropped);
    expect(await t.prisma.plannedMeal.count({ where: { day: { planId: plan.id } } })).toBe(21);
    expect(await t.prisma.recipe.count({ where: { retiredAt: null, origin: 'seed' } })).toBe(1);
  });

  it('retires a recipe a leftover took the place of, and lets go of what would bring a deleted one back into a plan', async () => {
    const user = await aUser(t);
    const plan = await aPlan(t, user, await aProfile(t, user));
    const [day] = plan.days;
    const [replaced, removed] = await t.prisma.recipe.findMany({
      where: { origin: 'seed', slug: { not: 'tomato-toast' }, plannedMeals: { none: {} } },
      select: { id: true },
      take: 2,
    });
    await t.prisma.plannedMeal.update({
      where: { id: day!.meals[0]!.id },
      data: { leftoverUndo: { replaced: { recipeId: replaced!.id } } },
    });
    // A change of a day and a swap that each took a dish off, one of them a dish the plan still eats.
    const change = (recipeId: string) =>
      t.prisma.planDayEvent.create({
        data: {
          dayId: day!.id,
          change: randomUUID(),
          cause: 'meal-removed',
          own: true,
          changes: { meals: [], target: null, choice: null },
          undo: {
            meals: [{ id: randomUUID(), before: { recipeId }, after: null }],
            day: null,
            plan: null,
            across: false,
          },
          revision: 1,
        },
      });
    const [lost, kept] = [
      await change(removed!.id),
      await change(plan.days[1]!.meals[0]!.recipe!.id),
    ];
    await t.prisma.mealPlan.update({
      where: { id: plan.id },
      data: {
        lastSwap: { revision: 1, meals: [{ id: day!.meals[0]!.id, recipeId: removed!.id }] },
      },
    });
    const data = editableData();

    data.edit<Row>('recipes.json', (rows) => rows.filter((r) => r.slug === 'tomato-toast'));
    await updateDatabase(t.prisma, data.dir, quiet);

    expect(
      (await t.prisma.recipe.findUniqueOrThrow({ where: { id: replaced!.id } })).retiredAt,
    ).not.toBeNull();
    expect(await t.prisma.recipe.findUnique({ where: { id: removed!.id } })).toBeNull();
    const undoOf = async ({ id }: { id: string }) =>
      (await t.prisma.planDayEvent.findUniqueOrThrow({ where: { id } })).undo;
    expect(await undoOf(lost)).toBeNull();
    expect(await undoOf(kept)).toEqual(kept.undo);
    expect(
      (await t.prisma.mealPlan.findUniqueOrThrow({ where: { id: plan.id } })).lastSwap,
    ).toBeNull();
  });

  it('writes every corrected field of an ingredient, and the allergen reaches the recipes that contain it', async () => {
    const data = editableData();
    data.edit<Row>('ingredients.json', (rows) =>
      rows.map((r) =>
        r.slug === 'broccoli'
          ? {
              ...r,
              allergens: ['sesame'],
              dietCompatibility: ['balanced'],
              gramsPerPiece: 300,
              density: 0.6,
              category: 'other',
              packSize: 350,
              perishable: true,
              keepDays: 4,
            }
          : r,
      ),
    );

    await updateDatabase(t.prisma, data.dir, quiet);

    expect(
      await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'broccoli' } }),
    ).toMatchObject({
      allergens: ['sesame'],
      dietCompatibility: ['balanced'],
      gramsPerPiece: 300,
      density: 0.6,
      category: 'other',
      packSize: 350,
      perishable: true,
      keepDays: 4,
    });
    const withBroccoli = await t.prisma.recipe.findMany({
      where: { ingredients: { some: { ingredient: { slug: 'broccoli' } } } },
      select: { allergens: true },
    });
    expect(withBroccoli.length).toBeGreaterThan(0);
    expect(withBroccoli.every((r) => r.allergens.includes('sesame'))).toBe(true);
  });

  describe('the diets a recipe qualifies for', () => {
    const tagsOf = async (slug: string) =>
      (await t.prisma.recipe.findUniqueOrThrow({ where: { slug } })).dietTags;

    it('are worked out from its ingredients, whatever the data file claims', async () => {
      const data = editableData();
      // Oats and whole milk, declared vegan and ketogenic.
      data.edit<Row>('recipes.json', (rows) =>
        rows.map((row) =>
          row.slug === 'milk-porridge' ? { ...row, dietTags: ['vegan', 'keto'] } : row,
        ),
      );

      await updateDatabase(t.prisma, data.dir, quiet);

      expect(await tagsOf('milk-porridge')).toEqual(['vegetarian']);
      expect(await tagsOf('tofu-scramble')).toEqual(
        expect.arrayContaining(['vegetarian', 'vegan']),
      );
      expect(await tagsOf('chicken-rice-broccoli')).not.toEqual(
        expect.arrayContaining(['vegetarian']),
      );
    });

    it('follow a correction of an ingredient: a recipe stops being vegan when its ingredient does', async () => {
      expect(await tagsOf('tofu-scramble')).toContain('vegan');
      const data = editableData();
      data.edit<Row>('ingredients.json', (rows) =>
        rows.map((row) =>
          row.slug === 'firm-tofu'
            ? { ...row, dietCompatibility: ['balanced', 'vegetarian'] }
            : row,
        ),
      );

      await updateDatabase(t.prisma, data.dir, quiet);

      expect(await tagsOf('tofu-scramble')).not.toContain('vegan');
      expect(await tagsOf('tofu-scramble')).toContain('vegetarian');
    });

    it("are corrected on a user's own recipe too", async () => {
      const user = await aUser(t);
      const own = await aPrivateRecipe(t, user);
      await t.prisma.recipe.update({
        where: { id: own.id },
        data: { dietTags: ['keto', 'balanced'] },
      });

      await updateDatabase(t.prisma, catalogueDirectory(), quiet);

      // Rice alone: plants, and nearly all of its energy from carbohydrate.
      expect((await t.prisma.recipe.findUniqueOrThrow({ where: { id: own.id } })).dietTags).toEqual(
        ['vegetarian', 'vegan'],
      );
    });

    it('follow a correction of its ingredients on a draft not shipped yet, which then ships as it was reviewed', async () => {
      const draft = await aRecipeDraft(t, { status: 'APPROVED' });
      await t.prisma.recipeDraftLocaleReview.createMany({
        data: ['en', 'pl'].map((locale) => ({
          draftId: draft.id,
          locale,
          action: 'APPROVE',
          reviewedByLabel: 'admin',
        })),
      });
      const reviews = () =>
        t.prisma.recipeDraftLocaleReview.findMany({
          where: { draftId: draft.id },
          orderBy: { locale: 'asc' },
        });
      const reviewed = await reviews();
      expect(draft.dietTags).not.toContain('mediterranean');
      const data = editableData();
      // Oats, an oat drink and a banana, each now marked as fitting the Mediterranean diet.
      data.edit<Row>('ingredients.json', (rows) =>
        rows.map((row) =>
          ['rolled-oats', 'oat-drink', 'banana'].includes(row.slug)
            ? {
                ...row,
                dietCompatibility: [...(row.dietCompatibility as string[]), 'mediterranean'],
              }
            : row,
        ),
      );

      await updateDatabase(t.prisma, data.dir, quiet);

      const after = await t.prisma.recipeDraft.findUniqueOrThrow({ where: { id: draft.id } });
      expect([...after.dietTags].sort()).toEqual([...draft.dietTags, 'mediterranean'].sort());
      expect(after.status).toBe('APPROVED');
      expect(await reviews()).toEqual(reviewed);
      // The ship works the diets out again and finds them as they are now stored: nothing holds the draft back.
      const res = await t
        .http()
        .post('/api/admin/drafts/ship')
        .set(asAdmin)
        .send({ kind: 'recipe', mode: 'local' })
        .expect(201);
      expect(res.body.skipped).toEqual([]);
      expect(res.body.shippedDraftIds).toEqual([draft.id]);
      expect(
        (await t.prisma.recipe.findUniqueOrThrow({ where: { slug: draft.slug } })).dietTags,
      ).toContain('mediterranean');
    });

    it('keep a vegan plan free of anything that is not vegan', async () => {
      const user = await aUser(t);
      const profile = await aProfile(t, user, { dietType: 'vegan' });

      const plan = await aPlan(t, user, profile);

      const planned = [
        ...new Set(plan.days.flatMap((day) => day.meals.map((meal) => meal.recipe!.id))),
      ];
      const lines = await t.prisma.recipeIngredient.findMany({
        where: { recipeId: { in: planned } },
        include: { ingredient: true, recipe: true },
      });
      expect(lines.length).toBeGreaterThan(0);
      const notVegan = lines.filter((line) => !line.ingredient.dietCompatibility.includes('vegan'));
      expect(notVegan.map((line) => `${line.recipe.slug}: ${line.ingredient.slug}`)).toEqual([]);
    });
  });

  describe('the fingerprint a recipe is recognised by', () => {
    /** A personal recipe of 100 g of rice, as rows written before fingerprints took their present form: without one. */
    const riceOf = (userId: string, data: { createdAt?: Date; deletedAt?: Date } = {}) =>
      idOf('white-rice').then((rice) =>
        t.prisma.recipe.create({
          data: {
            title: 'Rice',
            description: '',
            servings: 1,
            mealTypes: ['lunch'],
            prepMinutes: 1,
            cookMinutes: 10,
            origin: 'swap',
            createdByUserId: userId,
            ingredients: { create: [{ ingredientId: rice, quantity: 100, unit: 'g' }] },
            ...data,
          },
        }),
      );
    const fingerprintOf = async (id: string) =>
      (await t.prisma.recipe.findUniqueOrThrow({ where: { id } })).fingerprint;

    it('is given to every recipe of the data, and no two of them share one', async () => {
      const seeded = await t.prisma.recipe.findMany({
        where: { origin: 'seed' },
        select: { fingerprint: true },
      });

      expect(seeded.length).toBeGreaterThan(10);
      for (const row of seeded) expect(row.fingerprint).toMatch(/^[0-9a-f]{64}$/);
      expect(new Set(seeded.map((row) => row.fingerprint)).size).toBe(seeded.length);
    });

    it('is filled in on the recipes of users that have none, the same for the same recipe', async () => {
      const [first, second] = [await aUser(t), await aUser(t)];
      const one = await riceOf(first.id);
      const two = await riceOf(second.id);
      expect(one.fingerprint).toBeNull();

      await updateDatabase(t.prisma, catalogueDirectory(), quiet);

      expect(await fingerprintOf(one.id)).toMatch(/^[0-9a-f]{64}$/);
      expect(await fingerprintOf(two.id)).toBe(await fingerprintOf(one.id));
    });

    it('goes to one of two identical recipes of one user: the one that is not deleted, then the older', async () => {
      const user = await aUser(t);
      const deleted = await riceOf(user.id, {
        createdAt: new Date('2026-01-01'),
        deletedAt: new Date('2026-02-01'),
      });
      const older = await riceOf(user.id, { createdAt: new Date('2026-03-01') });
      const newer = await riceOf(user.id, { createdAt: new Date('2026-04-01') });

      await updateDatabase(t.prisma, catalogueDirectory(), quiet);
      // A second update moves nothing.
      await updateDatabase(t.prisma, catalogueDirectory(), quiet);

      expect(await fingerprintOf(older.id)).toMatch(/^[0-9a-f]{64}$/);
      expect(await fingerprintOf(newer.id)).toBeNull();
      expect(await fingerprintOf(deleted.id)).toBeNull();
    });

    it('is left empty on a recipe with an ingredient that has no slug', async () => {
      const user = await aUser(t);
      const recipe = await riceOf(user.id);
      // Kept out of the update's reach: an ingredient of the data cannot lose its slug.
      const unnamed = await t.prisma.ingredient.create({
        data: {
          name: 'Home-made stock',
          category: 'other',
          canonicalUnit: 'ml',
          caloriesPer100: 5,
          proteinPer100: 1,
          fatPer100: 0,
          carbsPer100: 0,
          density: 1,
        },
      });
      await t.prisma.recipeIngredient.create({
        data: { recipeId: recipe.id, ingredientId: unnamed.id, quantity: 100, unit: 'ml' },
      });

      await updateDatabase(t.prisma, catalogueDirectory(), quiet);

      expect(await fingerprintOf(recipe.id)).toBeNull();
    });
  });

  describe('a recipe this instance added, whose slug the data now uses', () => {
    const lines = [
      { slug: 'white-rice', quantity: 150, unit: 'g' as const },
      { slug: 'tomato', quantity: 300, unit: 'g' as const },
    ];
    /** A recipe that shipped into this instance: shared, with a Polish text approved by people. */
    const shipped = async (quantities: [number, number]) => {
      const made = lines.map((line, i) => ({ ...line, quantity: quantities[i]! }));
      return t.prisma.recipe.create({
        data: {
          slug: 'tomato-rice',
          title: 'Tomato rice of this instance',
          description: 'Rice with tomatoes.',
          servings: 2,
          mealTypes: ['lunch'],
          steps: ['Cook.'],
          prepMinutes: 5,
          cookMinutes: 20,
          origin: 'curated',
          fingerprint: computeFingerprint({ ingredients: made, mealTypes: ['lunch'], servings: 2 }),
          ingredients: {
            create: await Promise.all(
              made.map(async (line) => ({
                ingredientId: await idOf(line.slug),
                quantity: line.quantity,
                unit: line.unit,
              })),
            ),
          },
          translations: {
            create: [
              {
                locale: 'pl',
                title: 'Ryż z pomidorami tej instancji',
                description: 'Ryż z pomidorami.',
                steps: ['Ugotuj.'],
                source: 'MANUAL',
              },
            ],
          },
        },
      });
    };
    /** The data with a recipe of that slug, made of 150 g of rice and 300 g of tomato. */
    const dataWithTomatoRice = () => {
      const data = editableData();
      data.edit<Row>('recipes.json', (rows) => [
        ...rows,
        {
          slug: 'tomato-rice',
          title: { en: 'Tomato rice', pl: 'Ryż z pomidorami' },
          description: { en: 'Rice with tomatoes.', pl: 'Ryż z pomidorami.' },
          servings: 2,
          mealTypes: ['lunch'],
          prepMinutes: 5,
          cookMinutes: 20,
          difficulty: 'easy',
          ingredients: lines,
          steps: { en: ['Cook the rice with the tomatoes.'], pl: ['Ugotuj ryż z pomidorami.'] },
        },
      ]);
      return data;
    };

    it('becomes the recipe of the data when it is made the same way, and keeps its id and its approved text', async () => {
      const mine = await shipped([150, 300]);

      await updateDatabase(t.prisma, dataWithTomatoRice().dir, quiet);

      const recipe = await t.prisma.recipe.findUniqueOrThrow({
        where: { slug: 'tomato-rice' },
        include: { translations: true },
      });
      expect(recipe).toMatchObject({ id: mine.id, origin: 'seed', title: 'Tomato rice' });
      expect(recipe.translations.map((row) => [row.locale, row.title, row.source]).sort()).toEqual([
        ['en', 'Tomato rice', 'CURATED_JSON'],
        ['pl', 'Ryż z pomidorami tej instancji', 'MANUAL'],
      ]);
      expect(await t.prisma.recipe.count({ where: { fingerprint: mine.fingerprint } })).toBe(1);
    });

    it('gets another slug when the recipe of the data is made differently, and both are in the library', async () => {
      const mine = await shipped([100, 100]);

      await updateDatabase(t.prisma, dataWithTomatoRice().dir, quiet);

      const fromData = await t.prisma.recipe.findUniqueOrThrow({ where: { slug: 'tomato-rice' } });
      expect(fromData).toMatchObject({ origin: 'seed', title: 'Tomato rice' });
      expect(fromData.id).not.toBe(mine.id);
      expect(await t.prisma.recipe.findUniqueOrThrow({ where: { id: mine.id } })).toMatchObject({
        slug: 'tomato-rice-2',
        origin: 'curated',
        title: 'Tomato rice of this instance',
        retiredAt: null,
      });
      // A second update finds nothing left to settle.
      await updateDatabase(t.prisma, dataWithTomatoRice().dir, quiet);
      expect(await t.prisma.recipe.count({ where: { title: { startsWith: 'Tomato rice' } } })).toBe(
        2,
      );
    });

    it('gets one from its title when an earlier update left it with none', async () => {
      const mine = await shipped([100, 100]);
      await t.prisma.recipe.update({ where: { id: mine.id }, data: { slug: null } });

      await updateDatabase(t.prisma, dataWithTomatoRice().dir, quiet);

      expect((await t.prisma.recipe.findUniqueOrThrow({ where: { id: mine.id } })).slug).toBe(
        'tomato-rice-of-this-instance',
      );
    });
  });

  it('changes nothing when a data file is malformed, and names the file', async () => {
    const data = editableData();
    data.edit<Row>('recipes.json', (rows) => rows.slice(0, 3));
    writeFileSync(join(data.dir, 'substitutions.json'), '[{"from": "whole-milk", ');
    const snapshot = async () => ({
      recipes: await t.prisma.recipe.findMany({ orderBy: { id: 'asc' } }),
      ingredients: await t.prisma.ingredient.findMany({ orderBy: { id: 'asc' } }),
      meta: await t.prisma.seedMeta.findMany(),
    });
    const before = await snapshot();

    const failure = await updateDatabase(t.prisma, data.dir, quiet).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(CatalogueError);
    expect((failure as CatalogueError).problems).toMatchObject([
      { file: 'substitutions.json', path: '<root>' },
    ]);
    expect(await snapshot()).toEqual(before);
  });

  it('refuses a recipe that names an ingredient the data does not have', async () => {
    const data = editableData();
    data.edit<Row>('ingredients.json', (rows) => rows.filter((r) => r.slug !== 'salmon'));

    const failure = await updateDatabase(t.prisma, data.dir, quiet).catch(
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(CatalogueError);
    expect((failure as CatalogueError).message).toContain('unknown ingredient "salmon"');
    expect(await t.prisma.ingredient.count({ where: { slug: 'salmon' } })).toBe(1);
  });

  it('removes references to rows that no longer exist and tells the profile', async () => {
    const user = await aUser(t);
    const profile = await aProfile(t, user);
    const tofu = await idOf('firm-tofu');
    const gone = '00000000-0000-4000-8000-000000000000';
    await t.prisma.profilePreference.update({
      where: { profileId: profile.id },
      data: {
        excludedIngredientIds: [gone, tofu],
        favoriteIngredientIds: [gone],
        dislikedIngredientIds: [tofu, gone],
      },
    });
    await t.prisma.favoriteSet.create({
      data: { profileId: profile.id, label: 'Lost', slots: { lunch: gone } },
    });

    const result = await updateDatabase(t.prisma, catalogueDirectory(), quiet);

    expect(result.repairedProfiles).toBe(1);
    const preferences = await t.prisma.profilePreference.findUniqueOrThrow({
      where: { profileId: profile.id },
    });
    expect(preferences.excludedIngredientIds).toEqual([tofu]);
    expect(preferences.favoriteIngredientIds).toEqual([]);
    expect(preferences.dislikedIngredientIds).toEqual([tofu]);
    expect(await t.prisma.favoriteSet.count({ where: { profileId: profile.id } })).toBe(0);
    expect(
      await t.prisma.notification.findMany({ where: { profileId: profile.id } }),
    ).toMatchObject([{ type: 'preferences_review', payload: { ingredients: 3, recipes: 1 } }]);
  });

  it('cannot delete an ingredient a pantry holds, whatever asks', async () => {
    const user = await aUser(t);
    const profile = await aProfile(t, user);
    const data = editableData();
    data.edit<Row>('ingredients.json', (rows) => [
      ...rows,
      {
        ...rows.find((r) => r.slug === 'tomato')!,
        slug: 'heirloom-tomato',
        name: { en: 'Heirloom tomato' },
      },
    ]);
    await updateDatabase(t.prisma, data.dir, quiet);
    const heirloom = await idOf('heirloom-tomato');
    await t.prisma.inventoryItem.create({
      data: { profileId: profile.id, ingredientId: heirloom, quantity: 2, unit: 'piece' },
    });

    await expect(t.prisma.ingredient.delete({ where: { id: heirloom } })).rejects.toMatchObject({
      code: 'P2003',
    });
  });

  describe('a food of an import that a curated ingredient is', () => {
    const IMPORTED = 'fish-salmon-atlantic-farm-raised-raw';

    /** The fixture data with an import that brings `food`, written beside it. */
    function withAnImport(food: Row) {
      const data = editableData();
      writeFileSync(join(data.dir, 'ingredients.generated.json'), JSON.stringify([food]));
      return data;
    }
    const rowOf = (data: { dir: string }, slug: string) =>
      (JSON.parse(readFileSync(join(data.dir, 'ingredients.json'), 'utf8')) as Row[]).find(
        (row) => row.slug === slug,
      )!;

    /** A recipe of `user`'s own with one line. */
    const anOwnRecipe = (
      user: { id: string },
      line: { ingredientId: string; quantity: number; unit: 'g' | 'ml' },
    ) =>
      t.prisma.recipe.create({
        data: {
          title: 'Salmon of my own',
          description: 'Mine.',
          servings: 1,
          mealTypes: ['dinner'],
          dietTags: [],
          steps: ['Bake it.'],
          prepMinutes: 5,
          cookMinutes: 15,
          allergens: [],
          origin: 'ai',
          caloriesPerServing: 0,
          proteinPerServing: 0,
          fatPerServing: 0,
          carbsPerServing: 0,
          createdByUserId: user.id,
          ingredients: { create: [line] },
        },
      });

    it('has what used it moved to the curated ingredient, with its amounts, and goes', async () => {
      const seed = editableData();
      const data = withAnImport({
        ...rowOf(seed, 'salmon'),
        slug: IMPORTED,
        name: { en: 'Fish, salmon, Atlantic, farm raised, raw' },
        caloriesPer100: 180,
        fatPer100: 10,
        tags: ['usda-imported'],
      });
      await updateDatabase(t.prisma, data.dir, quiet);
      const food = await idOf(IMPORTED);
      const salmon = await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'salmon' } });
      // A user's recipe, a pantry that holds salmon as well, a profile that leaves the food out, a draft and a list.
      const user = await aUser(t);
      const profile = await aProfile(t, user, {
        preferences: {
          favoriteIngredientIds: [],
          excludedIngredientIds: [food],
          allergens: [],
          dislikedIngredientIds: [],
          preferredCuisines: [],
          maxConsecutiveDaysSameMeal: 2,
          maxTimesPerWeekSameMeal: 3,
          inventoryBiasResetEvery: 5,
        },
      });
      const own = await anOwnRecipe(user, { ingredientId: food, quantity: 150, unit: 'g' });
      await t.prisma.inventoryItem.createMany({
        data: [
          { profileId: profile.id, ingredientId: food, quantity: 100, unit: 'g' },
          { profileId: profile.id, ingredientId: salmon.id, quantity: 200, unit: 'g' },
        ],
      });
      const draft = await aRecipeDraft(t, {}, [
        { slug: IMPORTED, quantity: 150, unit: 'g', note: null },
      ]);
      const plan = await aPlan(t, user, profile);
      const day = new Date(plan.days[0]!.date);
      const list = await t.prisma.shoppingList.create({
        data: {
          planId: plan.id,
          fromDate: day,
          toDate: day,
          items: {
            create: [
              {
                ingredientId: food,
                name: 'Fish, salmon, Atlantic, farm raised, raw',
                category: salmon.category,
                totalQuantity: 150,
                unit: 'g',
              },
            ],
          },
        },
      });

      // A dinner that was eaten and an entry written, each with what it took off the pantry, and what the plan froze.
      const took = [{ ingredientId: food, moves: [{ unit: 'g', quantity: -50 }] }];
      const { id: mealId } = await t.prisma.plannedMeal.findFirstOrThrow({
        where: { day: { planId: plan.id } },
      });
      await t.prisma.plannedMeal.update({
        where: { id: mealId },
        data: { pantryMoves: took, keptPieces: { [food]: 0.5 } },
      });
      const entry = await t.prisma.diaryEntry.create({
        data: {
          profileId: profile.id,
          date: day,
          mealType: 'dinner',
          kind: 'ingredient',
          ingredientId: food,
          name: 'Salmon',
          quantity: 100,
          unit: 'g',
          calories: 180,
          protein: 20,
          fat: 10,
          carbs: 0,
          pantryMoves: took,
        },
      });
      const kept = { date: plan.days[0]!.date, amount: 120 };
      // The packages the plan takes out of the freezer, and the rest of a pack a meal finished before its last swap.
      const packages = (ingredientId: string) => ({
        from: plan.days[0]!.date,
        stock: [{ ingredientId, amount: 300, parcel: 1, bestBefore: null }],
      });
      const swapped = (ingredientId: string) => ({
        revision: 1,
        meals: [{ id: mealId, rests: [{ ingredientId, amount: 40, unit: 'g' }] }],
      });
      const { report } = await t.prisma.mealPlan.findUniqueOrThrow({ where: { id: plan.id } });
      await t.prisma.mealPlan.update({
        where: { id: plan.id },
        data: {
          frozenKept: [{ ingredientId: food, ...kept }],
          report: { ...(report as Prisma.JsonObject), freezer: packages(food) },
          lastSwap: swapped(food),
        },
      });

      // What the bell said to take out of the freezer, to be answered there.
      const reminder = await t.prisma.notification.create({
        data: {
          profileId: profile.id,
          type: 'cooking_reminder',
          payload: {
            date: kept.date,
            dishes: [],
            foods: [{ planId: plan.id, ingredientId: food, name: 'Salmon', amount: 300 }],
          },
        },
      });

      // The curated salmon now says it is that food.
      data.edit<Row>('ingredients.json', (rows) =>
        rows.map((row) => (row.slug === 'salmon' ? { ...row, importedAs: [IMPORTED] } : row)),
      );
      const result = await updateDatabase(t.prisma, data.dir, quiet);

      expect(result).toMatchObject({ movedToSuccessors: 1, deletedIngredients: 1 });
      const tookSalmon = [{ ingredientId: salmon.id, moves: [{ unit: 'g', quantity: -50 }] }];
      expect(await t.prisma.plannedMeal.findUniqueOrThrow({ where: { id: mealId } })).toMatchObject(
        {
          pantryMoves: tookSalmon,
          keptPieces: { [salmon.id]: 0.5 },
        },
      );
      // What was eaten stays as it was written, and is an entry of salmon from here on.
      expect(
        await t.prisma.diaryEntry.findUniqueOrThrow({ where: { id: entry.id } }),
      ).toMatchObject({
        ingredientId: salmon.id,
        name: 'Salmon',
        calories: 180,
        pantryMoves: tookSalmon,
      });
      expect(await t.prisma.mealPlan.findUniqueOrThrow({ where: { id: plan.id } })).toMatchObject({
        frozenKept: [{ ingredientId: salmon.id, ...kept }],
        report: { ...(report as Prisma.JsonObject), freezer: packages(salmon.id) },
        lastSwap: swapped(salmon.id),
      });
      expect(
        (await t.prisma.notification.findUniqueOrThrow({ where: { id: reminder.id } })).payload,
      ).toMatchObject({ foods: [{ planId: plan.id, ingredientId: salmon.id, amount: 300 }] });
      expect(await t.prisma.ingredient.findUnique({ where: { slug: IMPORTED } })).toBeNull();
      expect(
        (await t.prisma.recipeIngredient.findMany({ where: { recipeId: own.id } })).map((line) => [
          line.ingredientId,
          line.quantity,
          line.unit,
        ]),
      ).toEqual([[salmon.id, 150, 'g']]);
      // Worked out again from salmon: 150 g of it, not of the food.
      expect(
        (await t.prisma.recipe.findUniqueOrThrow({ where: { id: own.id } })).caloriesPerServing,
      ).toBeCloseTo((150 * salmon.caloriesPer100) / 100, 0);
      expect(
        await t.prisma.inventoryItem.findMany({
          where: { profileId: profile.id },
          select: { ingredientId: true, quantity: true, unit: true },
        }),
      ).toEqual([{ ingredientId: salmon.id, quantity: 300, unit: 'g' }]);
      expect(
        (await t.prisma.profilePreference.findUniqueOrThrow({ where: { profileId: profile.id } }))
          .excludedIngredientIds,
      ).toEqual([salmon.id]);
      expect(
        (await t.prisma.recipeDraft.findUniqueOrThrow({ where: { id: draft.id } })).ingredientsJson,
      ).toEqual([{ slug: 'salmon', quantity: 150, unit: 'g', note: null }]);
      expect(
        await t.prisma.shoppingListItem.findMany({
          where: { listId: list.id },
          select: { ingredientId: true, name: true, totalQuantity: true },
        }),
      ).toEqual([{ ingredientId: salmon.id, name: salmon.name, totalQuantity: 150 }]);
    });

    it('stays, retired, when the curated ingredient cannot be weighed in an amount of it, not even through grams', async () => {
      const seed = editableData();
      const DRINK = 'yogurt-greek-plain-drinkable';
      // Measured in millilitres with no density, where the curated yogurt is weighed in grams and has none either.
      const data = withAnImport({
        ...rowOf(seed, 'greek-yogurt'),
        slug: DRINK,
        name: { en: 'Yogurt, Greek, plain, drinkable' },
        canonicalUnit: 'ml',
        tags: ['usda-imported'],
      });
      await updateDatabase(t.prisma, data.dir, quiet);
      const drink = await idOf(DRINK);
      const own = await anOwnRecipe(await aUser(t), {
        ingredientId: drink,
        quantity: 200,
        unit: 'ml',
      });

      data.edit<Row>('ingredients.json', (rows) =>
        rows.map((row) => (row.slug === 'greek-yogurt' ? { ...row, importedAs: [DRINK] } : row)),
      );
      const said: string[] = [];
      const result = await updateDatabase(t.prisma, data.dir, (msg) => said.push(msg));

      expect(result).toMatchObject({ movedToSuccessors: 0, retiredIngredients: 1 });
      expect(
        (await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: DRINK } })).retiredAt,
      ).not.toBeNull();
      expect(
        (await t.prisma.recipeIngredient.findFirstOrThrow({ where: { recipeId: own.id } }))
          .ingredientId,
      ).toBe(drink);
      expect(said).toContain(`"${DRINK}" stays, retired: "greek-yogurt" cannot be weighed in ml.`);
    });
  });

  describe('the friendly names the data gives', () => {
    const name = async (slug: string) =>
      t.prisma.ingredientTranslation.findUniqueOrThrow({
        where: { ingredientId_locale: { ingredientId: await idOf(slug), locale: 'pl' } },
        select: { name: true, source: true },
      });
    const dataThatNames = (names: Record<string, string>) => {
      const data = editableData();
      const write = (given: Record<string, string>) =>
        writeFileSync(
          join(data.dir, 'ingredient-overrides.json'),
          JSON.stringify(
            Object.fromEntries(Object.entries(given).map(([slug, pl]) => [slug, { name: { pl } }])),
          ),
        );
      write(names);
      return { dir: data.dir, write };
    };

    it('stand on top of those of the ingredient files, and follow the data when it changes them', async () => {
      const data = dataThatNames({ tomato: 'Pomidor gruntowy' });
      await updateDatabase(t.prisma, data.dir, quiet);
      expect(await name('tomato')).toEqual({ name: 'Pomidor gruntowy', source: 'CURATED_JSON' });

      data.write({ tomato: 'Pomidor malinowy' });
      await updateDatabase(t.prisma, data.dir, quiet);

      expect(await name('tomato')).toEqual({ name: 'Pomidor malinowy', source: 'CURATED_JSON' });
    });

    it('never take the place of a name people approved on this instance', async () => {
      const data = dataThatNames({ tomato: 'Pomidor gruntowy' });
      await updateDatabase(t.prisma, data.dir, quiet);
      await t.prisma.ingredientTranslation.update({
        where: { ingredientId_locale: { ingredientId: await idOf('tomato'), locale: 'pl' } },
        data: { name: 'Pomidor z ogrodu', source: 'MANUAL' },
      });

      await updateDatabase(t.prisma, data.dir, quiet);
      await updateDatabase(t.prisma, data.dir, quiet);

      expect(await name('tomato')).toEqual({ name: 'Pomidor z ogrodu', source: 'MANUAL' });
    });

    it('never take the place of a hint people approved with the same name', async () => {
      const data = dataThatNames({ tomato: 'Pomidor gruntowy' });
      const row = { ingredientId: await idOf('tomato'), locale: 'pl' };
      const approved = { name: 'Pomidor gruntowy', storageHint: 'Nie w lodówce.' };
      await t.prisma.ingredientTranslation.update({
        where: { ingredientId_locale: row },
        data: { ...approved, source: 'MANUAL' },
      });

      await updateDatabase(t.prisma, data.dir, quiet);

      expect(
        await t.prisma.ingredientTranslation.findUniqueOrThrow({
          where: { ingredientId_locale: row },
        }),
      ).toMatchObject({ ...approved, source: 'MANUAL' });
    });

    it("are the data's again where an earlier version stored them as this instance's", async () => {
      const data = dataThatNames({ tomato: 'Pomidor gruntowy' });
      await updateDatabase(t.prisma, data.dir, quiet);
      await t.prisma.ingredientTranslation.updateMany({
        where: { name: 'Pomidor gruntowy' },
        data: { source: 'MANUAL' },
      });

      await updateDatabase(t.prisma, data.dir, quiet);

      expect(await name('tomato')).toEqual({ name: 'Pomidor gruntowy', source: 'CURATED_JSON' });
    });
  });

  describe('the foods of an import whose file is not on this server', () => {
    /** The fixture data with an import of two foods beside it, taken into the database. */
    async function imported() {
      const data = editableData();
      const rows = JSON.parse(readFileSync(join(data.dir, 'ingredients.json'), 'utf8')) as Row[];
      const like = rows.find((row) => row.slug === 'tomato')!;
      const foods = ['kiwifruit-green-raw', 'kale-raw'].map((slug) => ({
        ...like,
        slug,
        name: { en: `${slug} of the import` },
        tags: ['usda-imported'],
      }));
      const file = join(data.dir, 'ingredients.generated.json');
      writeFileSync(file, JSON.stringify(foods));
      await updateDatabase(t.prisma, data.dir, quiet);
      return { data, file, foods };
    }
    const named = async (slug: string, locale: string) =>
      (
        await t.prisma.ingredientTranslation.findFirst({
          where: { locale, ingredient: { slug } },
          select: { name: true },
        })
      )?.name;

    it('stay as they are, used by somebody or not, with the names the instance gave them', async () => {
      const { data, file } = await imported();
      const [kiwi, kale] = [await idOf('kiwifruit-green-raw'), await idOf('kale-raw')];
      const profile = await aProfile(t, await aUser(t));
      await t.prisma.inventoryItem.create({
        data: { profileId: profile.id, ingredientId: kale, quantity: 100, unit: 'g' },
      });
      await t.prisma.ingredientTranslation.create({
        data: { ingredientId: kiwi, locale: 'pl', name: 'Kiwi zielone', source: 'MANUAL' },
      });
      // A new server: the database is the old one, the volume the import wrote its file to is new.
      rmSync(file);
      writeFileSync(
        join(data.dir, 'ingredient-overrides.json'),
        JSON.stringify({ 'kale-raw': { name: { pl: 'Jarmuż' } } }),
      );
      const said: string[] = [];

      const result = await updateDatabase(t.prisma, data.dir, (msg) => said.push(msg));

      expect(result).toMatchObject({
        deletedIngredients: 0,
        retiredIngredients: 0,
        keptImported: 2,
        deletedSlugs: [],
      });
      expect(
        await t.prisma.ingredient.findMany({
          where: { id: { in: [kiwi, kale] } },
          select: { slug: true, retiredAt: true },
          orderBy: { slug: 'asc' },
        }),
      ).toEqual([
        { slug: 'kale-raw', retiredAt: null },
        { slug: 'kiwifruit-green-raw', retiredAt: null },
      ]);
      expect(await named('kiwifruit-green-raw', 'pl')).toBe('Kiwi zielone');
      // The names of the data reach them as before.
      expect(await named('kale-raw', 'pl')).toBe('Jarmuż');
      expect(said).toContain(
        'There is no file of a food import: the 2 food(s) an import brought before stay.',
      );
    });

    it('are flagged with an allergen their name gives away, and so are the recipes made with them', async () => {
      const { data, file } = await imported();
      rmSync(file);
      const celery = await idOf('kale-raw');
      await t.prisma.ingredient.update({
        where: { id: celery },
        data: { slug: 'celery-raw', name: 'Celery, raw', allergens: [] },
      });
      const recipe = await aPrivateRecipe(t, await aUser(t));
      await t.prisma.recipeIngredient.updateMany({
        where: { recipeId: recipe.id },
        data: { ingredientId: celery },
      });

      await updateDatabase(t.prisma, data.dir, quiet);

      expect(await t.prisma.ingredient.findUniqueOrThrow({ where: { id: celery } })).toMatchObject({
        allergens: ['celery'],
      });
      expect(
        (await t.prisma.recipe.findUniqueOrThrow({ where: { id: recipe.id } })).allergens,
      ).toContain('celery');
    });

    it('go again as the data says once a file is there', async () => {
      const { data, file, foods } = await imported();
      rmSync(file);
      await updateDatabase(t.prisma, data.dir, quiet);
      writeFileSync(file, JSON.stringify(foods.slice(1)));

      const result = await updateDatabase(t.prisma, data.dir, quiet);

      expect(result).toMatchObject({
        deletedIngredients: 1,
        keptImported: 0,
        deletedSlugs: ['kiwifruit-green-raw'],
      });
      expect(await t.prisma.ingredient.count({ where: { tags: { has: 'usda-imported' } } })).toBe(
        1,
      );
    });
  });

  describe('a food an earlier import brought without what its name gives away', () => {
    const MACARONI = 'macaroni-vegetable-enriched-dry';
    const BAR = 'candies-mars-snackfood-us-snickers-bar';
    const CEREAL = 'cereals-ready-to-eat-kashi-golean';

    /** The fixture data with an import beside it, and the database as the version that took it in left it. */
    async function takenInBefore() {
      const data = editableData();
      const rows = JSON.parse(readFileSync(join(data.dir, 'ingredients.json'), 'utf8')) as Row[];
      const like = rows.find((row) => row.slug === 'tomato')!;
      const given = { allergens: [], dietCompatibility: ['balanced', 'vegetarian', 'vegan'] };
      const foods = [
        [MACARONI, 'Macaroni, vegetable, enriched, dry'],
        [BAR, 'Candies, MARS SNACKFOOD US, SNICKERS Bar'],
        [CEREAL, 'Cereals ready-to-eat, KASHI GOLEAN'],
      ].map(([slug, name]) => ({
        ...like,
        ...given,
        slug,
        name: { en: name },
        tags: ['usda-imported'],
      }));
      const file = join(data.dir, 'ingredients.generated.json');
      writeFileSync(file, JSON.stringify(foods));
      for (const { slug, name } of foods) {
        const row = await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'tomato' } });
        await t.prisma.ingredient.create({
          data: {
            ...given,
            slug,
            name: name.en!,
            tags: ['usda-imported'],
            category: row.category,
            canonicalUnit: row.canonicalUnit,
            caloriesPer100: row.caloriesPer100,
            proteinPer100: row.proteinPer100,
            fatPer100: row.fatPer100,
            carbsPer100: row.carbsPer100,
          },
        });
      }
      return { data, file };
    }
    const recipeOf = async (slug: string) => {
      const recipe = await aPrivateRecipe(t, await aUser(t));
      await t.prisma.recipeIngredient.updateMany({
        where: { recipeId: recipe.id },
        data: { ingredientId: await idOf(slug) },
      });
      return recipe.id;
    };
    const recipe = (id: string) => t.prisma.recipe.findUniqueOrThrow({ where: { id } });

    it('is flagged with it at the next update, and so is a recipe somebody made with it', async () => {
      const { data } = await takenInBefore();
      const id = await recipeOf(MACARONI);

      await updateDatabase(t.prisma, data.dir, quiet);

      expect(
        await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: MACARONI } }),
      ).toMatchObject({ allergens: ['gluten'], retiredAt: null });
      expect((await recipe(id)).allergens).toEqual(['gluten']);
    });

    it.each([
      ['with the file of its import', true],
      ['without the file of its import', false],
    ])(
      'goes where it is a product under a brand, or is retired and flagged while a recipe is made with it, %s',
      async (_with, fileThere) => {
        const { data, file } = await takenInBefore();
        const id = await recipeOf(CEREAL);
        if (!fileThere) rmSync(file);

        const result = await updateDatabase(t.prisma, data.dir, quiet);

        expect(result).toMatchObject({
          deletedIngredients: 1,
          deletedSlugs: [BAR],
          retiredIngredients: 1,
          keptImported: fileThere ? 0 : 1,
        });
        const cereal = await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: CEREAL } });
        expect(cereal.retiredAt).not.toBeNull();
        expect(cereal.allergens).toEqual(expect.arrayContaining(['dairy', 'gluten', 'nuts']));
        expect(cereal.dietCompatibility).toEqual(['balanced']);
        // The recipe goes on, with the warning, and is offered to nobody who eats no milk or no meat.
        const mine = await recipe(id);
        expect([...mine.allergens].sort()).toEqual([...cereal.allergens].sort());
        expect(mine.dietTags).not.toContain('vegan');
        expect(mine.dietTags).not.toContain('vegetarian');

        // Another update finds nothing left to do.
        expect(await updateDatabase(t.prisma, data.dir, quiet)).toMatchObject({
          deletedIngredients: 0,
          retiredIngredients: 1,
        });
      },
    );
  });

  describe('the fibre, sugars, salt and saturated fat of a diary entry written before the catalogue held them', () => {
    it('are filled in from its recipe or its ingredient, and nothing else of it or of another entry changes', async () => {
      const user = await aUser(t);
      const profile = await aProfile(t, user);
      const milk = await t.prisma.recipe.findUniqueOrThrow({ where: { slug: 'milk-porridge' } });
      const oats = await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'rolled-oats' } });
      const at = { profileId: profile.id, date: new Date('2026-11-01'), mealType: 'breakfast' };
      const figures = { calories: 999, protein: 9, fat: 9, carbs: 9 };
      const write = (data: Record<string, unknown>) =>
        t.prisma.diaryEntry.create({
          data: { ...at, ...figures, ...data } as Parameters<
            typeof t.prisma.diaryEntry.create
          >[0]['data'],
        });
      const fromRecipe = await write({
        kind: 'recipe',
        recipeId: milk.id,
        name: 'Milk porridge',
        servings: 2,
      });
      const fromIngredient = await write({
        kind: 'ingredient',
        ingredientId: oats.id,
        name: 'Rolled oats',
        quantity: 50,
        unit: 'g',
      });
      const ofOnesOwn = await write({ kind: 'meal', name: 'Lunch out', servings: 1 });
      const withThem = await write({
        kind: 'recipe',
        recipeId: milk.id,
        name: 'Milk porridge',
        servings: 1,
        fiber: 1,
        sugars: 2,
        salt: 3,
        saturatedFat: 4,
      });

      await updateDatabase(t.prisma, catalogueDirectory(), quiet);

      const entry = (id: string) => t.prisma.diaryEntry.findUniqueOrThrow({ where: { id } });
      expect(await entry(fromRecipe.id)).toMatchObject({
        ...figures,
        fiber: expect.closeTo(12, 5),
        sugars: expect.closeTo(26.2, 5),
        salt: expect.closeTo(0.52, 5),
        saturatedFat: expect.closeTo(10.94, 5),
        labelAtLeast: [],
      });
      expect(await entry(fromIngredient.id)).toMatchObject({
        ...figures,
        fiber: expect.closeTo(5, 5),
        sugars: expect.closeTo(0.5, 5),
        salt: expect.closeTo(0.01, 5),
        saturatedFat: expect.closeTo(0.6, 5),
      });
      expect(await entry(ofOnesOwn.id)).toMatchObject({
        fiber: null,
        sugars: null,
        salt: null,
        saturatedFat: null,
      });
      expect(await entry(withThem.id)).toMatchObject({
        fiber: 1,
        sugars: 2,
        salt: 3,
        saturatedFat: 4,
      });
    });
  });

  it('retires an ingredient the data dropped that only a draft names, rather than deleting it', async () => {
    const data = editableData();
    data.edit<Row>('ingredients.json', (rows) => [
      ...rows,
      {
        ...rows.find((r) => r.slug === 'tomato')!,
        slug: 'heirloom-tomato',
        name: { en: 'Heirloom tomato' },
      },
    ]);
    await updateDatabase(t.prisma, data.dir, quiet);
    await aRecipeDraft(t, {}, [{ slug: 'heirloom-tomato', quantity: 120, unit: 'g', note: null }]);

    data.edit<Row>('ingredients.json', (rows) => rows.filter((r) => r.slug !== 'heirloom-tomato'));
    const result = await updateDatabase(t.prisma, data.dir, quiet);

    expect(result).toMatchObject({ retiredIngredients: 1, deletedIngredients: 0 });
    expect(
      (await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'heirloom-tomato' } }))
        .retiredAt,
    ).not.toBeNull();
  });
});

describe('the admin "Update database" action', () => {
  let t: TestApp;
  const admin = asAdmin;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  /** Start the update over HTTP and poll its status until it ends. */
  async function runUpdate(): Promise<{
    status: string;
    result: Record<string, unknown> | null;
    error: string | null;
  }> {
    await t.http().post('/api/admin/db/update').set(admin).expect(202);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { body } = await t.http().get('/api/admin/db/update/status').set(admin).expect(200);
      if (body.status !== 'running') return body;
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error('the update did not finish');
  }

  it('is closed to a caller without the admin credentials', async () => {
    await t.http().post('/api/admin/db/update').expect(401);
  });

  it('runs to the end and leaves a pantry and its ingredient ids as they were', async () => {
    const user = await aUser(t);
    const profile = await aProfile(t, user);
    const salmon = await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'salmon' } });
    await t.prisma.inventoryItem.create({
      data: { profileId: profile.id, ingredientId: salmon.id, quantity: 250, unit: 'g' },
    });

    const state = await runUpdate();

    expect(state).toMatchObject({
      status: 'done',
      error: null,
      result: {
        deletedIngredients: 0,
        retiredIngredients: 0,
        deletedRecipes: 0,
        retiredRecipes: 0,
        repairedProfiles: 0,
      },
    });
    expect(
      await t.prisma.inventoryItem.findMany({ where: { profileId: profile.id } }),
    ).toMatchObject([{ ingredientId: salmon.id, quantity: 250 }]);
    expect((await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'salmon' } })).id).toBe(
      salmon.id,
    );
  });
});
