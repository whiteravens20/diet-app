// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../../../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../../../testing/database.js';
import { aRecipeDraft, anIngredientNameDraft, asAdmin } from '../../../testing/factories.js';
import { createTestApp, type TestApp } from '../../../testing/test-app.js';
import { PACKAGE_VERSION } from '../../../app-config/package-version.js';
import { InstanceFilesService } from './instance-files.service.js';

describe('restoring what an instance added to its catalogue', () => {
  let t: TestApp;
  let dir: string;

  beforeAll(async () => {
    t = await createTestApp();
    dir = process.env.INSTANCE_DATA_DIR!;
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  /** What only this instance added: as on a new server, the database has none of it. */
  const forget = async () => {
    await t.prisma.recipe.deleteMany({ where: { origin: 'curated' } });
    await t.prisma.ingredientTranslation.deleteMany({ where: { source: 'MANUAL' } });
  };

  beforeEach(async () => {
    await resetUserData(t.prisma);
    await forget();
    rmSync(join(dir, 'recipes'), { recursive: true, force: true });
    rmSync(join(dir, 'products.json'), { force: true });
    await t.prisma.product.deleteMany();
    rmSync(join(dir, 'ingredient-overrides.json'), { force: true });
    rmSync(join(dir, 'manifest.json'), { force: true });
  });

  const ship = (kind: 'recipe' | 'ingredient-name') =>
    t.http().post('/api/admin/drafts/ship').set(asAdmin).send({ kind, mode: 'local' }).expect(201);
  const restore = () => t.http().post('/api/admin/drafts/ship/restore').set(asAdmin).expect(200);
  const curated = () =>
    t.prisma.recipe.findMany({
      where: { origin: 'curated' },
      include: { translations: true, ingredients: true },
      orderBy: { slug: 'asc' },
    });
  /** A row as a ship writes one, made of ingredients no recipe of the test catalogue combines. */
  const aRow = (over: Record<string, unknown> = {}) => ({
    slug: 'tomato-rice',
    title: { en: 'Tomato rice', pl: 'Ryż z pomidorami' },
    description: { en: 'Rice with tomatoes.', pl: 'Ryż z pomidorami.' },
    servings: 2,
    mealTypes: ['lunch'],
    prepMinutes: 5,
    cookMinutes: 20,
    difficulty: 'easy',
    ingredients: [
      { slug: 'white-rice', quantity: 150, unit: 'g', note: null },
      { slug: 'tomato', quantity: 300, unit: 'g', note: 'ripe' },
    ],
    steps: {
      en: ['Cook the rice.', 'Stir in the tomatoes.'],
      pl: ['Ugotuj ryż.', 'Dodaj pomidory.'],
    },
    ...over,
  });
  const aBatch = (name: string, rows: unknown) => {
    mkdirSync(join(dir, 'recipes'), { recursive: true });
    writeFileSync(
      join(dir, 'recipes', name),
      typeof rows === 'string' ? rows : JSON.stringify(rows),
    );
  };

  it('brings back into a database that has none of it what local ships wrote', async () => {
    const draft = await aRecipeDraft(t, { status: 'APPROVED' });
    await anIngredientNameDraft(t, {
      status: 'APPROVED',
      suggestions: { name: { pl: 'Filet z kurczaka' } },
    });
    await ship('recipe');
    await ship('ingredient-name');
    const [shipped] = await curated();
    await forget();

    const res = await restore();

    expect(res.body).toEqual({
      recipes: { added: 1, rewritten: 0, skipped: [] },
      names: { applied: 1, skippedSlugs: [], refused: [] },
      products: { added: 0, skipped: 0 },
      unreadable: [],
    });
    const [restored] = await curated();
    expect(restored).toMatchObject({
      slug: draft.slug,
      title: 'Oat bowl',
      origin: 'curated',
      fingerprint: shipped!.fingerprint,
      caloriesPerServing: shipped!.caloriesPerServing,
      allergens: shipped!.allergens,
    });
    expect(restored!.ingredients).toHaveLength(3);
    expect(restored!.translations.map((row) => [row.locale, row.title, row.source]).sort()).toEqual(
      [
        ['en', 'Oat bowl', 'MANUAL'],
        ['pl', 'Owsianka', 'MANUAL'],
      ],
    );
    expect(
      await t.prisma.ingredientTranslation.findMany({
        where: { source: 'MANUAL' },
        select: { locale: true, name: true },
      }),
    ).toEqual([{ locale: 'pl', name: 'Filet z kurczaka' }]);
  });

  it('brings back where a recipe is from: the address when it is one of the web, and the licence either way', async () => {
    aBatch('ship-1.json', [
      aRow({ source: { url: 'https://recipes.example/tomato-rice', license: 'CC BY 4.0' } }),
      aRow({
        slug: 'tomato-rice-again',
        title: { en: 'Tomato rice, again' },
        description: { en: 'Rice with more tomatoes.' },
        steps: { en: ['Cook it.'] },
        servings: 3,
        source: { url: 'javascript:alert(1)', license: 'CC0' },
      }),
    ]);

    await restore();

    expect(
      (await curated()).map((recipe) => [recipe.slug, recipe.sourceUrl, recipe.sourceLicense]),
    ).toEqual([
      ['tomato-rice', 'https://recipes.example/tomato-rice', 'CC BY 4.0'],
      ['tomato-rice-again', null, 'CC0'],
    ]);
  });

  it('gives a recipe of a file from before traits those its lines and title suggest, and keeps one the file says', async () => {
    aBatch('older.json', [
      aRow(),
      aRow({
        slug: 'banana-rice',
        title: { en: 'Rice with a banana', pl: 'Ryż z bananem' },
        form: 'plate',
        ingredients: [
          { slug: 'white-rice', quantity: 150, unit: 'g', note: null },
          { slug: 'banana', quantity: 240, unit: 'g', note: null },
        ],
      }),
    ]);

    await restore();

    expect(
      (await curated()).map(({ slug, taste, form, starchBase }) => [slug, taste, form, starchBase]),
    ).toEqual([
      // Read from its title it would be a porridge or a dessert.
      ['banana-rice', 'sweet', 'plate', 'rice'],
      ['tomato-rice', 'savoury', 'plate', 'rice'],
    ]);
  });

  it('can be run again: a recipe the library has is written over from its file and keeps its id', async () => {
    await aRecipeDraft(t, { status: 'APPROVED' });
    const shipping = await ship('recipe');
    const [before] = await curated();
    // The operator corrects the file by hand.
    const path = join(dir, shipping.body.sidecarPaths[0] as string);
    const rows = JSON.parse(readFileSync(path, 'utf8'));
    rows[0].title.en = 'Oat bowl with banana';
    writeFileSync(path, JSON.stringify(rows));

    const res = await restore();

    expect(res.body.recipes).toEqual({ added: 0, rewritten: 1, skipped: [] });
    const [after] = await curated();
    expect(after).toMatchObject({ id: before!.id, title: 'Oat bowl with banana' });
    expect(after!.ingredients).toHaveLength(3);
    expect((await restore()).body.recipes).toEqual({ added: 0, rewritten: 1, skipped: [] });
    expect(await curated()).toHaveLength(1);
  });

  it('leaves out a recipe that breaks a rule or would take the place of one of the catalogue, and says which file it is in', async () => {
    aBatch('ship-2026-01-01.json', [
      aRow(),
      aRow({ slug: 'marked-rice', title: { en: 'Rice <script>alert(1)</script>', pl: 'Ryż' } }),
      aRow({
        slug: 'milk-porridge',
        title: { en: 'Porridge of my own', pl: 'Moja owsianka' },
        servings: 3,
      }),
      aRow({
        slug: 'unknown-rice',
        title: { en: 'Rice with nothing', pl: 'Ryż z niczym' },
        ingredients: [{ slug: 'no-such-ingredient', quantity: 10, unit: 'g', note: null }],
      }),
      'not a recipe',
    ]);
    const seeded = await t.prisma.recipe.findUniqueOrThrow({ where: { slug: 'milk-porridge' } });

    const res = await restore();

    expect(res.body.recipes).toEqual({
      added: 1,
      rewritten: 0,
      skipped: [
        {
          file: 'recipes/ship-2026-01-01.json',
          slug: 'marked-rice',
          reasons: ['invalid-draft: titles.en: markup'],
        },
        {
          file: 'recipes/ship-2026-01-01.json',
          slug: 'milk-porridge',
          reasons: ['slug-taken: milk-porridge'],
        },
        {
          file: 'recipes/ship-2026-01-01.json',
          slug: 'unknown-rice',
          reasons: ['unknown-slug-at-ship: no-such-ingredient'],
        },
        {
          file: 'recipes/ship-2026-01-01.json',
          slug: '[4]',
          reasons: [expect.stringMatching(/^invalid-draft: /)],
        },
      ],
    });
    expect((await curated()).map((recipe) => recipe.slug)).toEqual(['tomato-rice']);
    expect(await t.prisma.recipe.findUniqueOrThrow({ where: { slug: 'milk-porridge' } })).toEqual(
      seeded,
    );
  });

  it('takes the later of two files that hold the same slug', async () => {
    aBatch('ship-2026-01-01.json', [aRow({ servings: 2 })]);
    aBatch('ship-2026-02-01.json', [aRow({ servings: 4 })]);

    const res = await restore();

    expect(res.body.recipes).toEqual({ added: 1, rewritten: 1, skipped: [] });
    expect((await curated())[0]).toMatchObject({ slug: 'tomato-rice', servings: 4 });
  });

  it('reports a file it cannot read, and restores the rest', async () => {
    aBatch('ship-2026-01-01.json', '{ not json');
    aBatch('ship-2026-02-01.json', { slug: 'a-single-recipe' });
    aBatch('ship-2026-03-01.json', [aRow()]);
    writeFileSync(join(dir, 'ingredient-overrides.json'), JSON.stringify(['not', 'names']));

    const res = await restore();

    expect(res.body.unreadable).toEqual([
      { file: 'recipes/ship-2026-01-01.json', reason: 'not-json' },
      { file: 'recipes/ship-2026-02-01.json', reason: 'not-a-batch' },
      { file: 'ingredient-overrides.json', reason: 'not-an-override-file' },
    ]);
    expect(res.body.recipes.added).toBe(1);
  });

  it('holds the names of the file to the rules for names', async () => {
    writeFileSync(
      join(dir, 'ingredient-overrides.json'),
      JSON.stringify({
        tomato: { name: { pl: 'Pomidor malinowy' } },
        salmon: { name: { pl: '<b>Łosoś</b>' } },
        'no-such-ingredient': { name: { pl: 'Nic' } },
      }),
    );

    const res = await restore();

    expect(res.body.names).toEqual({
      applied: 1,
      skippedSlugs: ['no-such-ingredient'],
      refused: [{ slug: 'salmon', reason: 'invalid-draft: name.pl: markup' }],
    });
    expect(
      await t.prisma.ingredientTranslation.findMany({
        where: { source: 'MANUAL' },
        select: { name: true },
      }),
    ).toEqual([{ name: 'Pomidor malinowy' }]);
  });

  it('does nothing where there is nothing to restore', async () => {
    expect((await restore()).body).toEqual({
      recipes: { added: 0, rewritten: 0, skipped: [] },
      names: { applied: 0, skippedSlugs: [], refused: [] },
      products: { added: 0, skipped: 0 },
      unreadable: [],
    });
  });

  it('takes what people added to the base back in, leaving a code an import brought', async () => {
    const product = (code: string, name: string) => ({
      code,
      name,
      brand: null,
      pack: null,
      unit: 'g',
      packAmount: null,
      servingAmount: null,
      per100: {
        calories: 240,
        protein: 1,
        fat: 1,
        carbs: 58,
        fiber: null,
        sugars: null,
        salt: null,
        saturatedFat: null,
      },
      acceptedAt: '2026-10-01T10:00:00.000Z',
    });
    await t.prisma.product.create({
      data: {
        code: '4001724819806',
        name: 'Z importu',
        searchText: 'z importu',
        unit: 'g',
        calories: 100,
        origin: 'imported',
      },
    });
    writeFileSync(
      join(dir, 'products.json'),
      JSON.stringify({
        license: 'ODbL-1.0',
        products: [
          product('5900512320359', 'Konfitura'),
          product('4001724819806', 'Tego kodu nie bierze'),
        ],
      }),
    );

    const answer = (await restore()).body;

    expect(answer.products).toEqual({ added: 1, skipped: 1 });
    expect(
      await t.prisma.product.findUniqueOrThrow({ where: { code: '5900512320359' } }),
    ).toMatchObject({ origin: 'accepted', authorId: null, name: 'Konfitura' });
    expect(
      await t.prisma.product.findUniqueOrThrow({ where: { code: '4001724819806' } }),
    ).toMatchObject({ origin: 'imported', name: 'Z importu' });
  });

  it('takes back the alcohol a product said, and knows none of one from a file written before products said it', async () => {
    const product = (code: string, name: string) => ({
      code,
      name,
      brand: null,
      pack: null,
      unit: 'ml',
      packAmount: null,
      servingAmount: null,
      per100: {
        calories: 222,
        protein: 0,
        fat: 0,
        carbs: 0,
        fiber: null,
        sugars: null,
        salt: null,
        saturatedFat: null,
      },
      acceptedAt: '2026-10-01T10:00:00.000Z',
    });
    writeFileSync(
      join(dir, 'products.json'),
      JSON.stringify({
        license: 'ODbL-1.0',
        products: [
          { ...product('5900512320359', 'Wódka żytnia'), alcoholByVolume: 40 },
          product('4001724819806', 'Wódka z dawnego pliku'),
        ],
      }),
    );

    expect((await restore()).body.products).toEqual({ added: 2, skipped: 0 });
    const held = (code: string) => t.prisma.product.findUniqueOrThrow({ where: { code } });
    expect((await held('5900512320359')).alcoholByVolume).toBe(40);
    expect((await held('4001724819806')).alcoholByVolume).toBeNull();
  });

  it('tells the panel what the directory holds and whether a ship can still write there', async () => {
    const config = () => t.http().get('/api/admin/drafts/ship/config').set(asAdmin).expect(200);
    expect((await config()).body.instanceData).toEqual({
      writable: true,
      recipeFiles: 0,
      recipes: 0,
      names: 0,
      products: 0,
      version: null,
      waiting: { recipes: 0, names: 0, products: 0 },
      unreadable: [],
    });

    aBatch('ship-2026-01-01.json', [aRow(), aRow({ slug: 'another-rice' })]);
    writeFileSync(
      join(dir, 'ingredient-overrides.json'),
      JSON.stringify({ tomato: { name: { pl: 'Pomidor malinowy' } } }),
    );

    expect((await config()).body.instanceData).toEqual({
      writable: true,
      recipeFiles: 1,
      recipes: 2,
      names: 1,
      products: 0,
      version: null,
      // None of it is in the database yet: it is to be restored.
      waiting: { recipes: 2, names: 1, products: 0 },
      unreadable: [],
    });
  });

  describe("the instance's files, written from its database", () => {
    const read = (path: string): unknown => JSON.parse(readFileSync(join(dir, path), 'utf8'));
    const recipeFiles = () => readdirSync(join(dir, 'recipes')).sort();

    it('are written after a local ship: the library by slug with its lines in order, the names the instance gave, and the version', async () => {
      const draft = await aRecipeDraft(t, { status: 'APPROVED' }, [
        { slug: 'banana', quantity: 120, unit: 'g', note: 'sliced' },
        { slug: 'rolled-oats', quantity: 60, unit: 'g', note: null },
        { slug: 'oat-drink', quantity: 200, unit: 'ml', note: null },
      ]);
      await anIngredientNameDraft(t, {
        status: 'APPROVED',
        suggestions: { name: { pl: 'Filet z kurczaka' } },
      });

      const shipped = await ship('recipe');
      await ship('ingredient-name');

      expect(shipped.body.sidecarPaths).toEqual([
        'recipes/library.json',
        'ingredient-overrides.json',
        'products.json',
        'manifest.json',
      ]);
      expect(recipeFiles()).toEqual(['library.json']);
      const [row] = read('recipes/library.json') as Record<string, unknown>[];
      expect(row).toMatchObject({
        slug: draft.slug,
        title: { en: 'Oat bowl', pl: 'Owsianka' },
        ingredients: [
          { slug: 'banana', quantity: 120, unit: 'g', note: 'sliced' },
          { slug: 'rolled-oats', quantity: 60, unit: 'g' },
          { slug: 'oat-drink', quantity: 200, unit: 'ml' },
        ],
      });
      expect(row).not.toHaveProperty('dietTags');
      expect(read('ingredient-overrides.json')).toEqual({
        'chicken-breast': { name: { pl: 'Filet z kurczaka' } },
      });
      expect(read('manifest.json')).toEqual({
        app: 'diet-app',
        version: PACKAGE_VERSION,
        recipes: 1,
        names: 1,
        products: 0,
      });
    });

    it('take over a file of the earlier layout once its recipes are in the library, and remove it', async () => {
      aBatch('ship-2026-01-01.json', [aRow()]);

      await restore();

      expect(recipeFiles()).toEqual(['library.json']);
      expect((read('recipes/library.json') as { slug: string }[]).map((row) => row.slug)).toEqual([
        'tomato-rice',
      ]);
    });

    /** The catalogue update of the panel, to its end. */
    const update = async () => {
      await t.http().post('/api/admin/db/update').set(asAdmin).expect(202);
      for (let waited = 0; waited < 200; waited += 1) {
        const state = await t.http().get('/api/admin/db/update/status').set(asAdmin).expect(200);
        if (state.body.status !== 'running') return state.body as { status: string };
        await new Promise((tick) => setTimeout(tick, 50));
      }
      throw new Error('the update still runs');
    };
    const slugs = () => (read('recipes/library.json') as { slug: string }[]).map((row) => row.slug);
    const waiting = async () =>
      (await t.http().get('/api/admin/drafts/ship/config').set(asAdmin).expect(200)).body
        .instanceData.waiting as unknown;
    const aProduct = (code: string) => ({
      code,
      name: 'Twaróg półtłusty',
      brand: 'Mleczarnia',
      pack: '200 g',
      unit: 'g',
      packAmount: 200,
      servingAmount: null,
      per100: {
        calories: 133,
        protein: 18,
        fat: 5,
        carbs: 3.7,
        fiber: null,
        sugars: null,
        salt: null,
        saturatedFat: null,
      },
      alcoholByVolume: null,
      acceptedAt: null,
    });
    /** The files of another server, as its application wrote them. */
    const filesOfAnotherServer = () => {
      aBatch('library.json', [aRow()]);
      writeFileSync(
        join(dir, 'ingredient-overrides.json'),
        JSON.stringify({ tomato: { name: { pl: 'Pomidor malinowy' } } }),
      );
      writeFileSync(
        join(dir, 'products.json'),
        JSON.stringify({ license: 'ODbL-1.0', products: [aProduct('5900512320359')] }),
      );
      writeFileSync(
        join(dir, 'manifest.json'),
        JSON.stringify({
          app: 'diet-app',
          version: PACKAGE_VERSION,
          recipes: 1,
          names: 1,
          products: 1,
        }),
      );
    };

    it('go through the move to a new server: the update that comes before the restore leaves all of them as they are', async () => {
      filesOfAnotherServer();

      expect(await update()).toMatchObject({ status: 'done' });

      expect(slugs()).toEqual(['tomato-rice']);
      expect(read('ingredient-overrides.json')).toEqual({
        tomato: { name: { pl: 'Pomidor malinowy' } },
      });
      expect(read('products.json')).toMatchObject({ products: [{ code: '5900512320359' }] });
      expect(read('manifest.json')).toMatchObject({ recipes: 1, names: 1, products: 1 });
      expect(await waiting()).toEqual({ recipes: 1, names: 1, products: 1 });

      const res = await restore();

      expect(res.body).toMatchObject({
        recipes: { added: 1, skipped: [] },
        names: { applied: 1 },
        products: { added: 1, skipped: 0 },
      });
      expect((await curated()).map((recipe) => recipe.slug)).toEqual(['tomato-rice']);
      expect(await waiting()).toEqual({ recipes: 0, names: 0, products: 0 });
    });

    /** The Polish name the catalogue's data gives the tomato, in the database as an update stores it. */
    const theDataNamesTheTomato = async (name: string) => {
      const { id } = await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'tomato' } });
      const ofTheData = { name, storageHint: null, source: 'CURATED_JSON' as const };
      await t.prisma.ingredientTranslation.upsert({
        where: { ingredientId_locale: { ingredientId: id, locale: 'pl' } },
        create: { ingredientId: id, locale: 'pl', ...ofTheData },
        update: ofTheData,
      });
    };

    it('leave out a name the catalogue gives as it is, and nothing waits for it', async () => {
      filesOfAnotherServer();
      await theDataNamesTheTomato('Pomidor malinowy');
      expect(await waiting()).toMatchObject({ recipes: 1, names: 0 });

      await t.app.get(InstanceFilesService).write();

      expect(read('ingredient-overrides.json')).toEqual({});
      expect(slugs()).toEqual(['tomato-rice']);
    });

    it('keep the name another server gave where the data of this one names the ingredient too', async () => {
      filesOfAnotherServer();
      await theDataNamesTheTomato('Pomidor z danych');

      await t.app.get(InstanceFilesService).write();

      expect(read('ingredient-overrides.json')).toEqual({
        tomato: { name: { pl: 'Pomidor malinowy' } },
      });
      expect(await waiting()).toMatchObject({ names: 1 });
    });

    it('take in what the instance adds beside what waits there', async () => {
      filesOfAnotherServer();
      const draft = await aRecipeDraft(t, { status: 'APPROVED' });

      const shipped = await ship('recipe');

      expect(shipped.body.sidecarError).toBeUndefined();
      expect(slugs()).toEqual([draft.slug, 'tomato-rice'].sort());
      expect(await waiting()).toEqual({ recipes: 1, names: 1, products: 1 });
    });

    it('keep what a restore had to leave out, and a later restore takes it in once the catalogue has what it lacked', async () => {
      const lacking = aRow({
        slug: 'kiwi-rice',
        title: { en: 'Kiwi rice' },
        description: { en: 'Rice with kiwi.' },
        steps: { en: ['Cook the rice.', 'Add the kiwi.'] },
        ingredients: [
          { slug: 'white-rice', quantity: 150, unit: 'g' },
          { slug: 'kiwi-imported', quantity: 80, unit: 'g' },
        ],
      });
      aBatch('library.json', [aRow(), lacking]);
      writeFileSync(
        join(dir, 'ingredient-overrides.json'),
        JSON.stringify({ 'kiwi-imported': { name: { pl: 'Kiwi z importu' } } }),
      );

      const first = await restore();

      expect(first.body).toMatchObject({
        recipes: { added: 1, skipped: [{ slug: 'kiwi-rice' }] },
        names: { applied: 0, skippedSlugs: ['kiwi-imported'] },
      });
      expect(slugs()).toEqual(['kiwi-rice', 'tomato-rice']);
      expect(await waiting()).toEqual({ recipes: 1, names: 1, products: 0 });

      const tomato = await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'tomato' } });
      await t.prisma.ingredient.create({
        data: { ...tomato, id: randomUUID(), slug: 'kiwi-imported', name: 'Kiwi, imported' },
      });
      try {
        const second = await restore();

        expect(second.body).toMatchObject({
          recipes: { added: 1, rewritten: 1, skipped: [] },
          names: { applied: 1, skippedSlugs: [] },
        });
        expect(await waiting()).toEqual({ recipes: 0, names: 0, products: 0 });
      } finally {
        await forget();
        await t.prisma.ingredient.delete({ where: { slug: 'kiwi-imported' } });
      }
    });

    it('lose the product the instance withdraws, and no other', async () => {
      filesOfAnotherServer();
      await restore();
      aBatch('library.json', []);
      const files = read('products.json') as { products: unknown[] };
      files.products.push(aProduct('4001724819806'));
      writeFileSync(join(dir, 'products.json'), JSON.stringify(files));
      const { id } = await t.prisma.product.findUniqueOrThrow({ where: { code: '5900512320359' } });

      await t
        .http()
        .post(`/api/admin/products/accepted/${id}/withdraw`)
        .set(asAdmin)
        .send({ reason: 'The figures are those of another product.' })
        .expect(204);

      expect(
        (read('products.json') as { products: { code: string }[] }).products.map((row) => row.code),
      ).toEqual(['4001724819806']);
    });

    it('leave a recipe out once a shared recipe is made the same way, whatever slug the two have', async () => {
      aBatch('library.json', [aRow()]);
      await restore();
      aBatch('library.json', [aRow({ slug: 'tomato-rice-of-old' })]);

      const draft = await aRecipeDraft(t, { status: 'APPROVED' });
      await ship('recipe');

      expect(slugs()).toEqual([draft.slug, 'tomato-rice'].sort());
    });

    it('are not written while one of them cannot be read, so that nothing in it is lost', async () => {
      aBatch('library.json', '[{"slug":"tomato-rice",');
      await aRecipeDraft(t, { status: 'APPROVED' });

      const shipped = await ship('recipe');

      expect(shipped.body).toMatchObject({ sidecarPaths: [], sidecarError: 'files-unreadable' });
      expect(readFileSync(join(dir, 'recipes/library.json'), 'utf8')).toBe(
        '[{"slug":"tomato-rice",',
      );
      expect(existsSync(join(dir, 'manifest.json'))).toBe(false);
      const config = await t.http().get('/api/admin/drafts/ship/config').set(asAdmin).expect(200);
      expect(config.body.instanceData.unreadable).toEqual(['recipes/library.json']);

      aBatch('library.json', [aRow()]);
      await restore();

      expect(slugs()).toHaveLength(2);
    });

    it('are written by one process after another: the last to write says what the database says then', async () => {
      aBatch('library.json', [aRow()]);
      await restore();
      const files = t.app.get(InstanceFilesService);
      let written: Promise<unknown> | undefined;

      await t.prisma.$transaction(async (another) => {
        // Another process is at the files, and has not finished when this one is asked to write them.
        await another.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('instance-files'))`;
        written = files.write();
        await new Promise((tick) => setTimeout(tick, 300));
        await t.prisma.recipe.updateMany({
          where: { slug: 'tomato-rice' },
          data: { servings: 3 },
        });
      });
      await written;

      expect(read('recipes/library.json')).toMatchObject([{ slug: 'tomato-rice', servings: 3 }]);
    });

    it('are not restored when a newer version of the application wrote them', async () => {
      aBatch('library.json', [aRow()]);
      writeFileSync(
        join(dir, 'manifest.json'),
        JSON.stringify({ app: 'diet-app', version: '999.0.0', recipes: 1, names: 0 }),
      );

      const res = await t.http().post('/api/admin/drafts/ship/restore').set(asAdmin).expect(409);

      expect(res.body).toMatchObject({
        error: 'INSTANCE_DATA_NEWER',
        details: { files: '999.0.0', app: PACKAGE_VERSION },
      });
      expect(await curated()).toEqual([]);
    });

    it('are written again after an update of the catalogue', async () => {
      aBatch('ship-2026-01-01.json', [aRow()]);
      await restore();
      rmSync(join(dir, 'manifest.json'));

      await update();

      expect(read('manifest.json')).toMatchObject({ version: PACKAGE_VERSION, recipes: 1 });
    });
  });
});
