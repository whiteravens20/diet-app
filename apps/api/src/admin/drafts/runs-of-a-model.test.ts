// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompletionOptions } from '../../ai/provider.interface.js';
import type { AnthropicProvider } from '../../ai/providers/anthropic.provider.js';
import type { OllamaProvider } from '../../ai/providers/ollama.provider.js';
import type { OpenAiProvider } from '../../ai/providers/openai.provider.js';
import type { OpenRouterProvider } from '../../ai/providers/openrouter.provider.js';
import type { Env } from '../../config/env.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { CatalogueCoverageService } from '../../catalogue/catalogue-coverage.service.js';
import { AdminModelService } from './admin-model.service.js';
import type { DraftService } from './draft.service.js';
import { IngredientNamerRunner } from './ingredient-namer.runner.js';
import { RecipeGeneratorRunner } from './recipe-generator.runner.js';
import { TranslationRunner } from './translation.runner.js';

/** Longer than any run here takes with every answer refused and the wait of a provider that limits requests. */
const LONG_ENOUGH_MS = 20_000;

/** What the operator set, with a key for every provider: a run may use the one of its own provider alone. */
const settings = {
  AI_DEFAULT_PROVIDER: 'ollama',
  AI_DEFAULT_MODEL: 'a-model',
  AI_ADMIN_DATA_POLICY: 'zdr',
  OPENAI_API_KEY: 'key of OpenAI',
  ANTHROPIC_API_KEY: 'key of Anthropic',
  OPENROUTER_API_KEY: 'key of OpenRouter',
  OLLAMA_BASE_URL: 'http://ollama.example:11434',
};

/** The row a run keeps of itself: what it wrote last is what whoever asks is told. */
function aRunRow({ taken = false } = {}) {
  let state: unknown;
  return {
    $executeRaw: (_sql: TemplateStringsArray, _name: string, begun: string) => {
      if (taken) return Promise.resolve(0);
      state = JSON.parse(begun);
      return Promise.resolve(1);
    },
    $queryRaw: (sql: TemplateStringsArray, written: string) => {
      if (sql[0]!.includes('UPDATE')) {
        state = JSON.parse(written);
        return Promise.resolve([{ stopRequested: false }]);
      }
      return Promise.resolve(state ? [{ state, heartbeatAt: new Date(), silent: false }] : []);
    },
    jobState: {
      upsert: ({ create }: { create: { state: unknown } }) => {
        state = create.state;
        return Promise.resolve();
      },
    },
  };
}

/** One of each thing a run writes for or about. */
const rows = () => ({
  ingredient: {
    findMany: vi.fn(() =>
      Promise.resolve([
        {
          id: 'i1',
          slug: 'oats',
          name: 'Oats, raw',
          category: 'grain',
          canonicalUnit: 'gram',
          allergens: [],
          dietCompatibility: [],
          translations: [],
        },
      ]),
    ),
  },
  ingredientNameDraft: { findMany: () => Promise.resolve([]) },
  recipe: { findMany: () => Promise.resolve([]) },
  recipeDraft: {
    findMany: vi.fn((asked: { where?: { NOT?: unknown } }) =>
      Promise.resolve(
        // Asked for the drafts that lack a language, and not for the recipes there are.
        asked.where?.NOT
          ? [
              {
                id: 'd1',
                slug: 'oat-bowl',
                titles: { en: 'Oat bowl' },
                descriptions: { en: 'Oats with a banana.' },
                steps: { en: ['Stir.'] },
                locales: ['en'],
              },
            ]
          : [],
      ),
    ),
  },
});

/** Every provider there is, each answering what no run can use. */
const answer = (_messages: unknown, _options: CompletionOptions) =>
  Promise.resolve({
    text: 'I would rather not.',
    promptTokens: 1,
    outputTokens: 1,
    truncated: false,
  });
const providers = () => ({
  openai: { kind: 'openai', chat: vi.fn(answer) },
  anthropic: { kind: 'anthropic', chat: vi.fn(answer) },
  openrouter: { kind: 'openrouter', chat: vi.fn(answer) },
  ollama: { kind: 'ollama', chat: vi.fn(answer) },
});

type Rows = ReturnType<typeof rows>;
type Providers = ReturnType<typeof providers>;
interface Given {
  set?: Partial<typeof settings>;
  row?: ReturnType<typeof aRunRow>;
  has?: Rows;
  models?: Providers;
}

/**
 * What the three runs are made of, how each is started for one thing, what of that thing its question names, and how
 * it ends where no answer was of use.
 */
function made({ set = settings, row = aRunRow(), has = rows(), models = providers() }: Given) {
  const prisma = { ...row, ...has } as unknown as PrismaService;
  const config = {
    get: (name: keyof typeof settings) => set[name],
  } as unknown as ConfigService<Env, true>;
  const adapters = [
    models.openai as unknown as OpenAiProvider,
    models.anthropic as unknown as AnthropicProvider,
    models.openrouter as unknown as OpenRouterProvider,
    models.ollama as unknown as OllamaProvider,
  ] as const;
  return { prisma, config, adapters };
}
const RUNS = {
  names: (given: Given) => {
    const { prisma, config, adapters } = made(given);
    const run = new IngredientNamerRunner(prisma, config, ...adapters, {} as DraftService);
    return {
      about: 'Oats, raw',
      withNoneOfUse: { error: null, failed: 1 },
      start: () => run.start({ scope: 'all-usda-missing', targetLocales: ['pl'] }),
      state: () => run.getState(),
    };
  },
  recipes: (given: Given) => {
    const { prisma, config, adapters } = made(given);
    const run = new RecipeGeneratorRunner(
      prisma,
      config,
      {} as CatalogueCoverageService,
      ...adapters,
    );
    return {
      about: 'Oats, raw',
      withNoneOfUse: { error: 'batch rejected on every retry' },
      start: () => run.start({ count: 1, targetLocales: ['en'], fillCoverage: false }),
      state: () => run.getState(),
    };
  },
  'a language': (given: Given) => {
    const { prisma, config, adapters } = made(given);
    const run = new TranslationRunner(
      prisma,
      new AdminModelService(config, ...adapters),
      {} as DraftService,
    );
    return {
      about: 'Oat bowl',
      withNoneOfUse: { error: null, failed: 1 },
      start: () => run.start({ locale: 'pl', limit: 5 }),
      state: () => run.getState(),
    };
  },
};
const asked = (models: Providers): string[] =>
  Object.values(models)
    .filter(({ chat }) => chat.mock.calls.length > 0)
    .map(({ kind }) => kind);

describe.each(Object.entries(RUNS))('a run of the administrator that writes %s', (_what, aRun) => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['provider', { AI_DEFAULT_MODEL: 'a-model' }],
    ['model', { AI_DEFAULT_PROVIDER: 'ollama' }],
  ])('says so where the operator named no %s, and asks nobody', async (_missing, set) => {
    const models = providers();
    const run = aRun({ set, models });

    expect(await run.start()).toBe(true);
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_MS);

    expect(await run.state()).toMatchObject({
      status: 'error',
      error: 'AI_DEFAULT_PROVIDER / AI_DEFAULT_MODEL not configured',
      startedAt: null,
      finishedAt: expect.any(String) as string,
      batchId: null,
      written: 0,
    });
    expect(asked(models)).toEqual([]);
  });

  it.each([
    ['openai', settings.OPENAI_API_KEY, undefined],
    ['anthropic', settings.ANTHROPIC_API_KEY, undefined],
    ['openrouter', settings.OPENROUTER_API_KEY, undefined],
    ['ollama', undefined, settings.OLLAMA_BASE_URL],
  ] as const)(
    'asks %s where that is the provider, with its own key and nobody else',
    async (provider, apiKey, baseUrl) => {
      const models = providers();
      const run = aRun({ set: { ...settings, AI_DEFAULT_PROVIDER: provider }, models });

      expect(await run.start()).toBe(true);
      await vi.advanceTimersByTimeAsync(LONG_ENOUGH_MS);

      expect(await run.state()).toMatchObject({
        status: 'done',
        provider,
        model: 'a-model',
        written: 0,
        ...run.withNoneOfUse,
      });
      expect(asked(models)).toEqual([provider]);
      for (const [messages, options] of models[provider].chat.mock.calls) {
        expect(messages).toEqual([
          { role: 'user', content: expect.stringContaining(run.about) as string },
        ]);
        expect(options).toMatchObject({
          model: 'a-model',
          apiKey,
          baseUrl,
          json: true,
          dataPolicy: 'zdr',
        });
      }
    },
  );

  it('ends with what went wrong when what it writes for cannot be read, and can be started again', async () => {
    const has = rows();
    const models = providers();
    has.ingredient.findMany.mockRejectedValue(new Error('the database went away'));
    has.recipeDraft.findMany.mockRejectedValue(new Error('the database went away'));
    const run = aRun({ has, models });

    expect(await run.start()).toBe(true);
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_MS);

    expect(await run.state()).toMatchObject({
      status: 'error',
      error: 'the database went away',
      finishedAt: expect.any(String) as string,
    });
    expect(asked(models)).toEqual([]);

    // Back as they were made: the database answers again.
    has.ingredient.findMany.mockReset();
    has.recipeDraft.findMany.mockReset();
    expect(await run.start()).toBe(true);
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_MS);
    expect(await run.state()).toMatchObject({ status: 'done' });
    expect(asked(models)).toEqual(['ollama']);
  });

  it('is not begun while another process of the API runs it, and asks nobody', async () => {
    const models = providers();
    const run = aRun({ row: aRunRow({ taken: true }), models });

    expect(await run.start()).toBe(false);
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_MS);

    expect(asked(models)).toEqual([]);
  });

  it('is not begun twice, and the one that goes on goes on', async () => {
    const models = providers();
    const run = aRun({ models });

    expect(await run.start()).toBe(true);
    const { batchId } = await run.state();
    expect(await run.start()).toBe(false);
    await vi.advanceTimersByTimeAsync(LONG_ENOUGH_MS);

    expect(await run.state()).toMatchObject({ status: 'done', batchId });
  });
});
