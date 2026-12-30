// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ConfigService } from '@nestjs/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { ImportFailure, runImport, type ImportResult } from './importer.js';
import { UsdaImportRunner } from './runner.js';

vi.mock('./importer.js', async (original) => ({
  ...(await original<typeof import('./importer.js')>()),
  runImport: vi.fn(),
  importedFoods: () => null,
}));

const RESULT = {
  kept: 3,
  skipped: 2,
  excluded: 1,
  refused: 1,
  totalPages: 2,
} as ImportResult;

/** The row the run keeps of itself; `taken` where another process of the API runs an import. */
function aRunRow(taken: boolean) {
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
  } as unknown as PrismaService;
}

describe('an import of foods, as a job in the background', () => {
  const importing = vi.mocked(runImport);

  beforeEach(() => {
    importing.mockReset();
  });

  const aRunner = ({
    set = {},
    taken = false,
  }: { set?: Partial<Record<'FDC_API_KEY' | 'FDC_DATA_TYPES', string>>; taken?: boolean } = {}) =>
    new UsdaImportRunner(
      { get: (name: keyof typeof set) => set[name] } as unknown as ConfigService<Env, true>,
      aRunRow(taken),
    );
  const over = (runner: UsdaImportRunner) =>
    vi.waitFor(async () => {
      const state = await runner.getState();
      expect(state.status).not.toBe('running');
      return state;
    });

  /** What a run that has brought nothing yet says of itself. */
  const NOTHING_YET = {
    page: null,
    totalPages: null,
    kept: 0,
    skipped: 0,
    excluded: 0,
    refused: 0,
    result: null,
    error: null,
    errorReason: null,
    retryAfterSeconds: null,
  };

  it('has brought nothing before it ever ran, nor at its start, where the operator set nothing', async () => {
    importing.mockReturnValue(new Promise(() => undefined));
    const runner = aRunner();

    expect(await runner.getState()).toEqual({
      ...NOTHING_YET,
      status: 'idle',
      startedAt: null,
      finishedAt: null,
      dataTypes: null,
      demoKey: false,
      file: null,
    });

    await runner.start();
    expect(await runner.getState()).toEqual({
      ...NOTHING_YET,
      status: 'running',
      startedAt: expect.any(String) as string,
      finishedAt: null,
      dataTypes: 'Foundation',
      demoKey: true,
      file: null,
    });
  });

  it('says how far it is while it goes, and what it brought once it is done', async () => {
    let finish: (result: ImportResult) => void = () => undefined;
    importing.mockImplementation(({ onProgress }) => {
      onProgress?.({ page: 1, totalPages: 2, kept: 1, skipped: 1, excluded: 0, refused: 0 });
      return new Promise((done) => {
        finish = done;
      });
    });
    const runner = aRunner({ set: { FDC_API_KEY: 'a-key', FDC_DATA_TYPES: 'Foundation' } });

    expect(await runner.start()).toBe(true);
    expect(await runner.getState()).toMatchObject({
      status: 'running',
      page: 1,
      totalPages: 2,
      kept: 1,
      dataTypes: 'Foundation',
      demoKey: false,
      result: null,
    });
    finish(RESULT);

    expect(await over(runner)).toMatchObject({
      status: 'done',
      finishedAt: expect.any(String) as string,
      kept: 3,
      refused: 1,
      result: RESULT,
      error: null,
    });
  });

  it.each([
    ['names the kinds of data of this run', 'Foundation,SR Legacy', 'Foundation,SR Legacy'],
    ['takes those the operator set where the run names none', undefined, 'SR Legacy'],
  ])('%s', async (_what, asked, taken) => {
    importing.mockResolvedValue(RESULT);
    const runner = aRunner({ set: { FDC_DATA_TYPES: 'SR Legacy' } });

    await runner.start(asked);
    await over(runner);

    expect(importing).toHaveBeenCalledOnce();
    expect(importing.mock.calls[0]![0]).toMatchObject({ dataTypes: taken, apiKey: 'DEMO_KEY' });
    // The panel says that the key everybody shares is a slow one.
    expect((await runner.getState()).demoKey).toBe(true);
  });

  it('says why it failed and how long to wait, where the source said so, and can be started again', async () => {
    importing.mockRejectedValueOnce(new ImportFailure('Too many requests.', 'over_limit', 90));
    const runner = aRunner();

    await runner.start();
    expect(await over(runner)).toMatchObject({
      status: 'error',
      error: 'Too many requests.',
      errorReason: 'over_limit',
      retryAfterSeconds: 90,
      result: null,
    });

    importing.mockResolvedValue(RESULT);
    expect(await runner.start()).toBe(true);
    expect(await over(runner)).toMatchObject({ status: 'done', error: null, errorReason: null });
  });

  it.each([
    ['that it failed where nobody knows why', new Error('the disk is full'), 'failed'],
    [
      'why it failed where the source said no time to wait',
      new ImportFailure('The source is down.', 'unavailable'),
      'unavailable',
    ],
  ])('says %s', async (_what, failure, errorReason) => {
    importing.mockRejectedValueOnce(failure);
    const runner = aRunner();

    await runner.start();

    expect(await over(runner)).toMatchObject({
      status: 'error',
      error: failure.message,
      errorReason,
      retryAfterSeconds: null,
    });
  });

  it('is one at a time, in this process and in any other', async () => {
    importing.mockReturnValue(new Promise(() => undefined));
    const runner = aRunner();

    expect(await runner.start()).toBe(true);
    expect(await runner.start()).toBe(false);
    expect(await aRunner({ taken: true }).start()).toBe(false);
    expect(importing).toHaveBeenCalledOnce();
  });
});
