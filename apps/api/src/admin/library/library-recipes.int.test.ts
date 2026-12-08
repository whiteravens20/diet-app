// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recipeFacts } from '../../engine/recipe-facts.js';
import { catalogueDirectory, seedCatalogue } from '../../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../../testing/database.js';
import {
  aPlan,
  aPrivateRecipe,
  aProfile,
  aRecipeDraft,
  aUser,
  as,
  asAdmin,
} from '../../testing/factories.js';
import { createTestApp, type TestApp } from '../../testing/test-app.js';
import { InstanceFilesService } from '../drafts/ship/instance-files.service.js';
import { shipRecipeDraftLocal } from '../drafts/ship/local-mode.js';
import { updateDatabase } from '../seed/seeder.js';

type Line = { slug: string; quantity: number; unit: 'g' | 'ml' | 'piece'; note: string | null };

const OATS: Line[] = [
  { slug: 'rolled-oats', quantity: 60, unit: 'g', note: null },
  { slug: 'oat-drink', quantity: 200, unit: 'ml', note: null },
  { slug: 'banana', quantity: 120, unit: 'g', note: null },
];
const WITH_MILK: Line[] = [
  { slug: 'rolled-oats', quantity: 60, unit: 'g', note: null },
  { slug: 'whole-milk', quantity: 200, unit: 'ml', note: null },
  { slug: 'banana', quantity: 120, unit: 'g', note: null },
];
const RICE: Line[] = [
  { slug: 'chicken-breast', quantity: 140, unit: 'g', note: null },
  { slug: 'white-rice', quantity: 70, unit: 'g', note: null },
  { slug: 'broccoli', quantity: 90, unit: 'g', note: null },
];

describe("the recipes of the instance's own library", () => {
  let t: TestApp;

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
    // What an earlier test shipped into the library.
    await t.prisma.recipe.deleteMany({ where: { origin: { in: ['ai', 'curated'] } } });
  });

  /** An approved draft shipped into this instance: a recipe of the library's own. */
  const aShippedRecipe = async (
    overrides: Parameters<typeof aRecipeDraft>[1] = {},
    lines: Line[] = OATS,
  ) => {
    const draft = await aRecipeDraft(t, { status: 'APPROVED', ...overrides }, lines);
    const outcome = await shipRecipeDraftLocal(t.prisma, draft.id);
    if (!outcome.ok) throw new Error(`Did not ship: ${outcome.reasons.join('; ')}`);
    return t.prisma.recipe.findUniqueOrThrow({
      where: { id: outcome.draft.promotedRecipeId! },
      include: { translations: true, ingredients: { orderBy: { position: 'asc' } } },
    });
  };
  const list = (query = '') =>
    t.http().get(`/api/admin/library/recipes${query}`).set(asAdmin).expect(200);
  const edit = (id: string, body: object, dryRun = false) =>
    t
      .http()
      .patch(`/api/admin/library/recipes/${id}${dryRun ? '?dryRun=true' : ''}`)
      .set(asAdmin)
      .send(body);
  const reread = (id: string) =>
    t.prisma.recipe.findUniqueOrThrow({
      where: { id },
      include: {
        translations: true,
        ingredients: { orderBy: { position: 'asc' }, include: { ingredient: true } },
      },
    });
  const libraryFile = (): { slug: string; title: Record<string, string>; cuisine?: string }[] => {
    const path = join(process.env.INSTANCE_DATA_DIR!, 'recipes', 'library.json');
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : [];
  };
  /** What the engine makes of `lines` for one serving. */
  const factsOf = async (lines: Line[]) => {
    const rows = await t.prisma.ingredient.findMany({
      where: { slug: { in: lines.map((line) => line.slug) } },
    });
    return recipeFacts(
      lines.map((line) => ({ ...line, ingredient: rows.find((row) => row.slug === line.slug)! })),
      1,
    );
  };

  it('is for the administrator alone', async () => {
    const recipe = await aShippedRecipe();

    await t.http().get('/api/admin/library/recipes').expect(401);
    await t
      .http()
      .patch(`/api/admin/library/recipes/${recipe.id}`)
      .send({ cuisine: 'greek' })
      .expect(401);

    expect((await reread(recipe.id)).cuisine).toBeNull();
  });

  it('lists the recipes shipped into the library, newest first, and finds one by a word of any title or of its slug', async () => {
    const user = await aUser(t);
    await aPrivateRecipe(t, user);
    const oats = await aShippedRecipe();
    const rice = await aShippedRecipe(
      { titles: { en: 'Rice dinner', pl: 'Obiad z ryżem' }, mealTypes: ['dinner'] },
      RICE,
    );

    const all = (await list()).body;
    expect(all.total).toBe(2);
    expect(all.items.map((item: { id: string }) => item.id)).toEqual([rice.id, oats.id]);
    expect(all.items[1]).toMatchObject({
      slug: oats.slug,
      locales: ['en', 'pl'],
      titles: { en: 'Oat bowl', pl: 'Owsianka' },
      steps: { pl: ['Podgrzej napój.', 'Wmieszaj płatki i banana.'] },
      ingredients: OATS,
      caloriesPerServing: oats.caloriesPerServing,
      cuisine: null,
      source: null,
      plans: 0,
    });

    const found = async (q: string) =>
      (await list(`?q=${encodeURIComponent(q)}`)).body.items.map((item: { id: string }) => item.id);
    expect(await found('owsian')).toEqual([oats.id]);
    expect(await found('RICE')).toEqual([rice.id]);
    // By its letters alone: without the marks of Polish, in capitals.
    expect(await found('OBIAD Z RYZEM')).toEqual([rice.id]);
    expect(await found('%')).toEqual([]);
    expect(await found(rice.slug!)).toEqual([rice.id]);
    expect(await found('nothing like it')).toEqual([]);
  });

  it("refuses a recipe of the catalogue's data by name and knows no other that is not the library's own", async () => {
    const user = await aUser(t);
    const own = await aPrivateRecipe(t, user);
    const seed = await t.prisma.recipe.findUniqueOrThrow({ where: { slug: 'milk-porridge' } });

    const fromData = await edit(seed.id, { cuisine: 'polish' }).expect(409);
    expect(fromData.body.error).toBe('LIBRARY_RECIPE_FROM_DATA');
    await t.http().get(`/api/admin/library/recipes/${seed.id}`).set(asAdmin).expect(409);
    for (const id of [own.id, '6f1c1d36-58a7-4d55-9a83-3d0d4b8e0a11']) {
      const res = await t.http().get(`/api/admin/library/recipes/${id}`).set(asAdmin).expect(404);
      expect(res.body.error).toBe('LIBRARY_RECIPE_NOT_FOUND');
      await edit(id, { cuisine: 'polish' }).expect(404);
    }

    expect((await reread(seed.id)).cuisine).toBe(seed.cuisine);
  });

  it("changes the cuisine and the traits at once, and writes the instance's files again", async () => {
    const recipe = await aShippedRecipe();

    const tagged = await edit(recipe.id, { cuisine: 'greek' }).expect(200);
    expect(tagged.body).toMatchObject({ recipe: { cuisine: 'greek' }, filesError: null });
    expect(libraryFile().find((row) => row.slug === recipe.slug)?.cuisine).toBe('greek');

    const traited = await edit(recipe.id, { traits: { taste: 'savoury' } }).expect(200);
    // One trait set on a recipe that had none gives the other two as its food and title suggest.
    expect(traited.body.recipe.traits).toMatchObject({ taste: 'savoury' });
    const after = await reread(recipe.id);
    expect(after).toMatchObject({ cuisine: 'greek', taste: 'savoury' });
    expect(after.form).not.toBeNull();
    expect(after.starchBase).not.toBeNull();
    expect(after.caloriesPerServing).toBe(recipe.caloriesPerServing);
  });

  it('changes the text of each language on its own, and the figures stay', async () => {
    const recipe = await aShippedRecipe();

    await edit(recipe.id, {
      titles: { pl: 'Owsianka z bananem' },
      steps: { en: ['Warm the drink, then stir everything in.'] },
    }).expect(200);

    const after = await reread(recipe.id);
    expect(after.title).toBe('Oat bowl');
    expect(after.steps).toEqual(['Warm the drink, then stir everything in.']);
    const text = Object.fromEntries(after.translations.map((row) => [row.locale, row]));
    expect(text.pl).toMatchObject({ title: 'Owsianka z bananem', source: 'MANUAL' });
    expect(text.en).toMatchObject({ steps: ['Warm the drink, then stir everything in.'] });
    expect(after.caloriesPerServing).toBe(recipe.caloriesPerServing);
    expect(libraryFile().find((row) => row.slug === recipe.slug)?.title).toEqual({
      en: 'Oat bowl',
      pl: 'Owsianka z bananem',
    });
  });

  it('works the figures, allergens and diets out from changed lines, in place: a plan that holds the recipe reads them, its eaten meal too', async () => {
    const recipe = await aShippedRecipe();
    const user = await aUser(t);
    const profile = await aProfile(t, user);
    const plan = await aPlan(t, user, profile);
    const meal = await t.prisma.plannedMeal.findFirstOrThrow({
      where: { day: { planId: plan.id }, mealType: 'breakfast', source: 'CATALOGUE' },
    });
    await t.prisma.plannedMeal.update({
      where: { id: meal.id },
      data: { recipeId: recipe.id, eatenAt: new Date('2026-01-05T08:00:00Z') },
    });
    expect((await list()).body.items[0].plans).toBe(1);

    const res = await edit(recipe.id, { ingredients: WITH_MILK }).expect(200);

    const facts = await factsOf(WITH_MILK);
    expect(res.body.recipe).toMatchObject({
      id: recipe.id,
      caloriesPerServing: facts.perServing.calories,
      ingredients: WITH_MILK,
      plans: 1,
    });
    const after = await reread(recipe.id);
    expect(after.caloriesPerServing).toBe(facts.perServing.calories);
    expect(after.caloriesPerServing).not.toBe(recipe.caloriesPerServing);
    expect(after.allergens).toContain('dairy');
    expect(recipe.dietTags).toContain('vegan');
    expect(after.dietTags).not.toContain('vegan');
    expect(after.fingerprint).not.toBe(recipe.fingerprint);
    expect(after.ingredients.map((line) => line.ingredient.slug)).toEqual(
      WITH_MILK.map((line) => line.slug),
    );

    const read = (await t.http().get(`/api/meal-plans/${plan.id}`).set(as(user)).expect(200)).body;
    const shown = read.days
      .flatMap((day: { meals: { id: string }[] }) => day.meals)
      .find((one: { id: string }) => one.id === meal.id);
    expect(shown.recipe.id).toBe(recipe.id);
    expect(shown.nutrition.calories).toBe(
      Math.round(facts.perServing.calories * meal.servings * meal.quantityScale),
    );
  });

  it('with dryRun answers the recipe as the change would leave it, and stores nothing', async () => {
    const recipe = await aShippedRecipe();
    await t.app.get(InstanceFilesService).write();
    const file = libraryFile();

    const res = await edit(recipe.id, { ingredients: WITH_MILK, cuisine: 'greek' }, true).expect(
      200,
    );

    const facts = await factsOf(WITH_MILK);
    expect(res.body.recipe).toMatchObject({
      caloriesPerServing: facts.perServing.calories,
      cuisine: 'greek',
      ingredients: WITH_MILK,
    });
    expect(res.body.recipe.allergens).toContain('dairy');
    const after = await reread(recipe.id);
    expect(after).toMatchObject({
      caloriesPerServing: recipe.caloriesPerServing,
      cuisine: null,
      fingerprint: recipe.fingerprint,
      updatedAt: recipe.updatedAt,
    });
    expect(after.ingredients.map((line) => line.ingredient.slug)).toEqual(
      OATS.map((line) => line.slug),
    );
    expect(libraryFile()).toEqual(file);
  });

  it('takes no figures, allergens or diets from the request', async () => {
    const recipe = await aShippedRecipe();

    await edit(recipe.id, {
      caloriesPerServing: 1,
      allergens: [],
      dietTags: ['keto'],
      cuisine: 'polish',
    }).expect(200);

    const after = await reread(recipe.id);
    expect(after).toMatchObject({
      cuisine: 'polish',
      caloriesPerServing: recipe.caloriesPerServing,
      allergens: recipe.allergens,
      dietTags: recipe.dietTags,
    });
  });

  describe('refuses a change, and the recipe stays as it was,', () => {
    it('that breaks the rules of every recipe, naming each problem', async () => {
      const recipe = await aShippedRecipe();

      const res = await edit(recipe.id, { steps: { pl: ['  '] }, servings: 0 }).expect(400);

      expect(res.body.error).toBe('VALIDATION_FAILED');
      const rules = await edit(recipe.id, { steps: { pl: ['  '] } }).expect(400);
      expect(rules.body).toMatchObject({
        error: 'LIBRARY_RECIPE_INVALID',
        details: {
          problems: [expect.objectContaining({ path: 'steps.pl', rule: 'missing-locale' })],
        },
      });
      expect(
        (await reread(recipe.id)).translations.find((row) => row.locale === 'pl')?.steps,
      ).toEqual(['Podgrzej napój.', 'Wmieszaj płatki i banana.']);
    });

    it("that gives it another recipe's title, or another's making, or a food the catalogue lacks", async () => {
      const oats = await aShippedRecipe();
      const rice = await aShippedRecipe(
        { titles: { en: 'Rice dinner', pl: 'Obiad z ryżem' } },
        RICE,
      );

      const title = await edit(rice.id, { titles: { en: 'oat BOWL' } }).expect(409);
      expect(title.body).toMatchObject({
        error: 'LIBRARY_RECIPE_REFUSED',
        details: { reasons: ['title-taken: oat BOWL'] },
      });
      const making = await edit(rice.id, { ingredients: OATS }).expect(409);
      expect(making.body.details.reasons).toEqual([`same-making-as: ${oats.slug}`]);
      const unknown = await edit(rice.id, {
        ingredients: [{ slug: 'no-such-food', quantity: 10, unit: 'g' }],
      }).expect(409);
      expect(unknown.body.details.reasons).toEqual(['unknown-slug-at-ship: no-such-food']);

      const after = await reread(rice.id);
      expect(after).toMatchObject({ title: 'Rice dinner', fingerprint: rice.fingerprint });
    });

    it('while an update of the catalogue runs; a dry run is still answered', async () => {
      const recipe = await aShippedRecipe();

      await t.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('catalogue-update'))`;
        const busy = await edit(recipe.id, { cuisine: 'greek' });
        expect(busy.status).toBe(409);
        expect(busy.body.error).toBe('UPDATE_IN_PROGRESS');
        const dry = await edit(recipe.id, { cuisine: 'greek' }, true);
        expect(dry.status).toBe(200);
      });

      expect((await reread(recipe.id)).cuisine).toBeNull();
    });
  });

  it('keeps an edit through an update of the catalogue, and a restore of the files reads it back', async () => {
    const recipe = await aShippedRecipe();
    await edit(recipe.id, { titles: { en: 'Oat bowl with a banana' }, cuisine: 'greek' }).expect(
      200,
    );

    await updateDatabase(t.prisma, catalogueDirectory(), () => undefined);
    expect(await reread(recipe.id)).toMatchObject({
      origin: 'curated',
      title: 'Oat bowl with a banana',
      cuisine: 'greek',
    });

    const restored = await t.http().post('/api/admin/drafts/ship/restore').set(asAdmin).expect(200);
    expect(restored.body.recipes).toMatchObject({ rewritten: 1, skipped: [] });
    expect(await reread(recipe.id)).toMatchObject({
      title: 'Oat bowl with a banana',
      cuisine: 'greek',
    });
  });
});
