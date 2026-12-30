// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DraftRunnerState } from '@diet-app/shared';
import { recipesPerCall } from '../../ai/operations.js';
import { INGREDIENTS, seedCatalogue } from '../../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../../testing/database.js';
import type { ModelRequest } from '../../testing/fake-model.js';
import { anIngredientNameDraft, aRecipeDraft, asAdmin } from '../../testing/factories.js';
import { createTestApp, type TestApp } from '../../testing/test-app.js';
import { DraftService } from './draft.service.js';
import { IngredientNamerRunner } from './ingredient-namer.runner.js';
import { TranslationRunner } from './translation.runner.js';

/** The most names of one language that go into one call to a local model. */
const NAMES_PER_CALL = 20;

/** Something a test settles by hand: a model's answer waits for it. */
function gate() {
  let open: () => void = () => undefined;
  const until = new Promise<void>((done) => {
    open = done;
  });
  return { until, open };
}

/** The ingredients a call asks to be named. */
const askedToName = (request: ModelRequest): string[] => {
  const mark = 'Rewrite this object:\n';
  const from = request.prompt.slice(request.prompt.lastIndexOf(mark) + mark.length).split('\n')[0]!;
  return Object.keys(JSON.parse(from) as Record<string, string>);
};
/** A model that names everything it is asked to. */
const names = (request: ModelRequest): string =>
  JSON.stringify(
    Object.fromEntries(
      askedToName(request).map((slug) => [
        slug,
        { name: { pl: `Nazwa ${slug.replace(/-/g, ' ')}` } },
      ]),
    ),
  );

describe('the runs of the administrator that ask a model', () => {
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
    t.model.reset();
    await resetUserData(t.prisma);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await t.prisma.ingredient.deleteMany({ where: { tags: { has: 'more-than-one-call' } } });
    await t.prisma.ingredient.updateMany({ data: { tags: [] } });
  });

  const post = (path: string, body: Record<string, unknown> = {}) =>
    t.http().post(`/api/admin/drafts/${path}`).set(asAdmin).send(body);
  /** Where the run under `path` stands once it is over. */
  const ended = async (path: string): Promise<DraftRunnerState> => {
    for (let waited = 0; waited < 200; waited += 1) {
      const { body } = await t
        .http()
        .get(`/api/admin/drafts/${path}/generate/status`)
        .set(asAdmin)
        .expect(200);
      const state = body as DraftRunnerState;
      if (state.status !== 'running') return state;
      await new Promise((tick) => setTimeout(tick, 25));
    }
    throw new Error('the run did not end');
  };
  /** Ingredients that came with an import, the first of the catalogue: those a run gives names to. */
  const imported = async (many: number): Promise<string[]> => {
    const slugs = INGREDIENTS.slice(0, many).map(({ slug }) => slug);
    await t.prisma.ingredient.updateMany({
      where: { slug: { in: slugs } },
      data: { tags: ['usda-imported'] },
    });
    return slugs;
  };
  /** One imported food more than goes into one call. */
  const moreThanOneCall = async (): Promise<string[]> => {
    const slugs = Array.from({ length: NAMES_PER_CALL + 1 }, (_, at) => {
      const letter = String.fromCharCode('a'.charCodeAt(0) + at);
      return `imported-food-${letter}`;
    });
    await t.prisma.ingredient.createMany({
      data: slugs.map((slug) => ({
        slug,
        name: `Food, imported, raw, ${slug}`,
        category: 'other' as const,
        canonicalUnit: 'g' as const,
        caloriesPer100: 100,
        proteinPer100: 1,
        fatPer100: 1,
        carbsPer100: 1,
        tags: ['usda-imported', 'more-than-one-call'],
      })),
    });
    return slugs;
  };

  describe('the one that names ingredients', () => {
    /** Started on the runner itself: the route lets five runs a minute be asked for. */
    const run = async (): Promise<DraftRunnerState> => {
      const started = await t.app
        .get(IngredientNamerRunner)
        .start({ scope: 'all-usda-missing', targetLocales: ['pl'] });
      expect(started).toBe(true);
      return ended('ingredient-names');
    };
    const written = async (): Promise<string[]> =>
      (await t.prisma.ingredientNameDraft.findMany({ select: { ingredientSlug: true } }))
        .map(({ ingredientSlug }) => ingredientSlug)
        .sort();

    it('is one at a time, stops before its next call when it is told to, and keeps what it wrote', async () => {
      const slugs = await moreThanOneCall();
      const answered = gate();
      t.model.reply({ text: names, until: answered.until });
      t.model.reply({ text: names, times: 5 });
      const spec = { scope: 'all-usda-missing', targetLocales: ['pl'] };

      await post('ingredient-names/generate', spec).expect(202);
      await t.model.received(1);
      const second = await post('ingredient-names/generate', spec);
      expect([second.status, second.body.error]).toEqual([409, 'NAMER_IN_PROGRESS']);

      const told = await post('ingredient-names/generate/stop').expect(202);
      expect(told.body).toMatchObject({ status: 'running', total: NAMES_PER_CALL + 1 });
      answered.open();

      expect(await ended('ingredient-names')).toMatchObject({
        status: 'done',
        error: 'cancelled',
        processed: NAMES_PER_CALL,
        written: NAMES_PER_CALL,
        failed: 0,
      });
      expect(t.model.requests).toHaveLength(1);
      expect(await written()).toHaveLength(NAMES_PER_CALL);

      // The next run takes on what this one left.
      expect(await run()).toMatchObject({ status: 'done', error: null, total: 1, written: 1 });
      expect(await written()).toEqual([...slugs].sort());
    });

    it('names everything where nobody stops it, in as many calls as it takes', async () => {
      const slugs = await moreThanOneCall();
      t.model.reply({ text: names, times: 5 });

      expect(await run()).toMatchObject({ error: null, written: slugs.length, failed: 0 });

      expect(t.model.requests.map((request) => askedToName(request).length)).toEqual([
        NAMES_PER_CALL,
        1,
      ]);
    });

    it('asks again when an answer was cut off or did not come', async () => {
      const [slug] = await imported(1);
      t.model.reply({ text: `{"${slug}": {"name": {"pl": "Naz`, truncated: true });
      t.model.reply({ status: 500, text: 'out of memory' });
      t.model.reply({ text: names });

      expect(await run()).toMatchObject({ status: 'done', written: 1, failed: 0 });

      expect(t.model.requests).toHaveLength(3);
      expect(await written()).toEqual([slug]);
    });

    it('counts as failed what was never answered, and writes nothing', async () => {
      await imported(2);
      t.model.reply({ status: 500, text: 'out of memory', times: 3 });

      expect(await run()).toMatchObject({ status: 'done', total: 2, written: 0, failed: 2 });
      expect(await written()).toEqual([]);
    });

    it('leaves an ingredient that was given a proposal while the model wrote, and says so', async () => {
      const [first, second] = await imported(2);
      const answered = gate();
      t.model.reply({ text: names, until: answered.until });

      const running = run();
      await t.model.received(1);
      const theirs = await anIngredientNameDraft(t, { ingredientSlug: first! });
      answered.open();

      expect(await running).toMatchObject({
        status: 'done',
        total: 2,
        processed: 2,
        written: 1,
        skipped: 1,
        failed: 0,
        note: 'left-as-they-are',
      });
      const drafts = await t.prisma.ingredientNameDraft.findMany({
        where: { ingredientSlug: first },
      });
      expect(drafts.map(({ id }) => id)).toEqual([theirs.id]);
      expect(await written()).toEqual([first, second].sort());
    });

    it('goes on when one name cannot be stored, and counts that one as failed', async () => {
      const [first, second] = await imported(2);
      t.model.reply({ text: names });
      vi.spyOn(t.app.get(DraftService), 'addIngredientName').mockRejectedValueOnce(
        new Error('the connection was closed'),
      );

      expect(await run()).toMatchObject({
        status: 'done',
        error: null,
        total: 2,
        processed: 2,
        written: 1,
        failed: 1,
      });
      expect([first, second]).toContain((await written())[0]);
      expect(await written()).toHaveLength(1);
    });
  });

  describe('the one that writes recipes', () => {
    it('is one at a time, and stops before its next call when it is told to', async () => {
      const perCall = recipesPerCall(1);
      const spec = { count: perCall * 2, targetLocales: ['en'] };
      const answered = gate();
      t.model.reply({ text: 'I would rather not.', until: answered.until });

      await post('recipes/generate', spec).expect(202);
      await t.model.received(1);
      const second = await post('recipes/generate', spec);
      expect([second.status, second.body.error]).toEqual([409, 'RECIPE_GEN_IN_PROGRESS']);

      const told = await post('recipes/generate/stop').expect(202);
      expect(told.body).toMatchObject({ status: 'running', total: perCall * 2 });
      answered.open();

      // The answer was no use, and it is not asked for again, nor is the call after it made.
      expect(await ended('recipes')).toMatchObject({
        status: 'done',
        error: 'cancelled',
        written: 0,
      });
      expect(t.model.requests).toHaveLength(1);
      expect(await t.prisma.recipeDraft.count()).toBe(0);
    });
  });

  describe('the one that fills a language', () => {
    it('goes on when the text of one draft cannot be stored, and counts that one as failed', async () => {
      const inEnglish = {
        locales: ['en'],
        titles: { en: 'Oat bowl' },
        descriptions: { en: 'Oats with a banana.' },
        steps: { en: ['Warm the drink.', 'Stir in the oats and the banana.'] },
      };
      const lost = await aRecipeDraft(t, inEnglish);
      const kept = await aRecipeDraft(t, inEnglish);
      t.model.reply({
        text: JSON.stringify({
          title: 'Owsianka',
          description: 'Płatki z bananem.',
          steps: ['Podgrzej napój.', 'Wmieszaj płatki i banana.'],
        }),
        times: 2,
      });
      vi.spyOn(t.app.get(DraftService), 'addRecipeLanguage').mockRejectedValueOnce(
        new Error('the connection was closed'),
      );

      expect(await t.app.get(TranslationRunner).start({ locale: 'pl', limit: 25 })).toBe(true);

      expect(await ended('translations')).toMatchObject({
        status: 'done',
        error: null,
        total: 2,
        processed: 2,
        written: 1,
        failed: 1,
      });
      const locales = async (id: string) =>
        (await t.prisma.recipeDraft.findUniqueOrThrow({ where: { id } })).locales;
      expect(await locales(lost.id)).toEqual(['en']);
      expect(await locales(kept.id)).toEqual(['en', 'pl']);
    });
  });
});
