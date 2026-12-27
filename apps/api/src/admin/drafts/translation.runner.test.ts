// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AdminModelService } from './admin-model.service.js';
import type { DraftService } from './draft.service.js';
import { TranslationRunner } from './translation.runner.js';

/** The wait a provider that limits how often it is asked needs before the next text. */
const WAIT_MS = 3500;

const text = {
  description: 'Oats with a banana.',
  steps: ['Warm the drink.', 'Stir in the oats.'],
};
const draft = (id: string) => ({
  id,
  slug: `oat-bowl-${id}`,
  titles: { en: 'Oat bowl' },
  descriptions: { en: text.description },
  steps: { en: text.steps },
  locales: ['en'],
});
const recipe = (id: string) => ({
  id,
  slug: `oat-bowl-${id}`,
  title: 'Oat bowl',
  ...text,
  ingredients: [],
});

describe('a run that fills a language, of a provider that refuses', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['draft that waits', { drafts: [draft('1'), draft('2')], recipes: [] }],
    ['recipe of the library', { drafts: [], recipes: [recipe('1'), recipe('2')] }],
  ])('waits before the next %s as it does after one it wrote', async (_what, held) => {
    const ask = vi.fn(() => Promise.reject(new Error('429 Too Many Requests')));
    const runner = new TranslationRunner(
      {
        $executeRaw: () => Promise.resolve(1),
        $queryRaw: () => Promise.resolve([{ stopRequested: false }]),
        recipeDraft: { findMany: () => Promise.resolve(held.drafts) },
        recipe: { findMany: () => Promise.resolve(held.recipes) },
      } as unknown as PrismaService,
      {
        configured: true,
        provider: 'openrouter',
        model: 'a-model',
        tuning: { temperature: 0.2, batchSize: 20, interBatchDelayMs: WAIT_MS },
        ask,
      } as unknown as AdminModelService,
      {} as DraftService,
    );
    await runner.start({ locale: 'pl', limit: 10 });

    // The first is asked for twice, and the second not before the wait is over.
    await vi.advanceTimersByTimeAsync(WAIT_MS - 500);
    expect(ask).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ask).toHaveBeenCalledTimes(4);
  });
});
