// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { adminApi, type AdminStats, type DbUpdateState } from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import en from '../../../messages/en.json';
import { CatalogueDbCard } from './catalogue-db-card';

const IDLE: DbUpdateState = {
  status: 'idle',
  startedAt: null,
  finishedAt: null,
  stage: null,
  current: null,
  total: null,
  result: null,
  error: null,
};
const done = (keptImported: number): DbUpdateState => ({
  ...IDLE,
  status: 'done',
  result: {
    deletedRecipes: 0,
    deletedIngredients: 0,
    retiredRecipes: 0,
    retiredIngredients: 0,
    movedToSuccessors: 0,
    keptImported,
    repairedProfiles: 0,
    counts: { ingredients: 114, recipes: 364, substitutions: 63 },
    hash: 'a'.repeat(64),
    seededAt: '2026-12-26T22:02:03.489Z',
  },
});
const seed = (importFile: boolean): AdminStats['seed'] => ({
  lastSeededAt: null,
  storedHash: null,
  currentHash: 'b'.repeat(64),
  updateAvailable: true,
  files: [
    { name: 'ingredients.json', present: true, bytes: 1000 },
    { name: 'ingredients.generated.json', present: importFile, bytes: importFile ? 1000 : 0 },
  ],
});

/** The card, with an update started by its button, answered as going unless `answered` says otherwise, and run to `state`. */
async function updated(
  state: DbUpdateState,
  answered: DbUpdateState = { ...IDLE, status: 'running' },
) {
  vi.spyOn(adminApi, 'dbUpdateStatus').mockResolvedValueOnce(IDLE).mockResolvedValue(state);
  vi.spyOn(adminApi, 'startDbUpdate').mockResolvedValue(answered);
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <CatalogueDbCard seed={seed(false)} onUpdated={async () => undefined} />
    </NextIntlClientProvider>,
  );
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  await pass(0);
  fireEvent.click(screen.getByRole('button', { name: en.admin.updateDb }));
  await pass(0);
  await pass(1_500);
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the catalogue's data in the panel", () => {
  it('says what becomes of the imported foods where the file of their import is not on this server', () => {
    vi.spyOn(adminApi, 'dbUpdateStatus').mockResolvedValue(IDLE);
    const { rerender } = render(
      <NextIntlClientProvider locale="en" messages={en}>
        <CatalogueDbCard seed={seed(false)} onUpdated={async () => undefined} />
      </NextIntlClientProvider>,
    );
    expect(
      screen.getByText(/Foods an import brought before stay in the database/),
    ).toBeInTheDocument();

    rerender(
      <NextIntlClientProvider locale="en" messages={en}>
        <CatalogueDbCard seed={seed(true)} onUpdated={async () => undefined} />
      </NextIntlClientProvider>,
    );
    expect(screen.queryByText(/Foods an import brought before/)).toBeNull();
  });

  it('says after an update how many imported foods stayed without their file', async () => {
    await updated(done(254));

    expect(screen.getByRole('status')).toHaveTextContent(
      'the foods it brought before stayed in the database (254).',
    );
  });

  it('says nothing of them after an update that had their file', async () => {
    await updated(done(0));

    expect(screen.getByRole('status')).toHaveTextContent(/^Updated/);
    expect(screen.getByRole('status')).not.toHaveTextContent(/USDA/);
  });

  it('says why an update stopped at once, which its start is answered with', async () => {
    const stopped: DbUpdateState = {
      ...IDLE,
      status: 'error',
      error: 'recipes.json: it is no JSON',
    };
    await updated(stopped, stopped);

    expect(screen.getByRole('alert')).toHaveTextContent('recipes.json: it is no JSON');
  });
});

describe("an update of the catalogue's data that is going", () => {
  const RUNNING: DbUpdateState = { ...IDLE, status: 'running', stage: 'ingredients' };
  const POLLED_EVERY = 1_000;

  /** The card opened while an update goes on, which stands at each of `then` in turn, a question apart. */
  async function following(...then: DbUpdateState[]) {
    const status = vi.spyOn(adminApi, 'dbUpdateStatus').mockResolvedValueOnce(RUNNING);
    for (const state of then) status.mockResolvedValueOnce(state);
    const onUpdated = vi.fn(async () => undefined);
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <CatalogueDbCard seed={seed(true)} onUpdated={onUpdated} />
      </NextIntlClientProvider>,
    );
    await act(() => vi.advanceTimersByTimeAsync(0));
    const ask = (times = 1) => act(() => vi.advanceTimersByTimeAsync(times * POLLED_EVERY));
    return { status, onUpdated, ask };
  }

  it.each([
    ['counts what is done of the whole', { current: 3, total: 8 }, '3 / 8 (38%)', '38'],
    ['takes what it is not told for none', { current: null, total: 10 }, '0 / 10 (0%)', '0'],
    ['goes no further than its end', { current: 12, total: 10 }, '12 / 10 (100%)', '100'],
  ])('%s', async (_what, counts, said, percent) => {
    const { ask } = await following({ ...RUNNING, ...counts });
    await ask();

    expect(screen.getByText(said)).toBeInTheDocument();
    const bar = screen.getByRole('progressbar', { name: en.admin.stages.ingredientsStage });
    expect(bar).toHaveAttribute('aria-valuenow', percent);
    expect(bar.firstElementChild).toHaveStyle({ width: `${percent}%` });
  });

  it.each([null, 0])(
    'says the stage alone where it does not say of how much: %s',
    async (total) => {
      const { ask } = await following({ ...RUNNING, stage: null, current: 5, total });
      await ask();

      const bar = screen.getByRole('progressbar', { name: en.admin.stages.working });
      expect(bar).not.toHaveAttribute('aria-valuenow');
      expect(screen.queryByText(/\d+ \/ \d+/)).toBeNull();
    },
  );

  it('says a stage it has no words for as the server named it', async () => {
    const { ask } = await following({ ...RUNNING, stage: 'a-later-stage' });
    await ask();

    expect(screen.getByText('a-later-stage')).toBeInTheDocument();
  });

  it('goes on being followed when one question gets no answer, which it says until the next one does', async () => {
    const { status, onUpdated, ask } = await following();
    status
      .mockRejectedValueOnce(new ApiClientError(0, 'NETWORK', 'Failed to fetch'))
      .mockResolvedValueOnce(RUNNING)
      .mockResolvedValueOnce(done(0));

    await ask();
    expect(screen.getByRole('alert')).toHaveTextContent(en.errors.NETWORK);
    await ask();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: en.admin.updating })).toBeDisabled();
    await ask();

    expect(screen.getByRole('status')).toHaveTextContent(/^Updated/);
    expect(onUpdated).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: en.admin.updateDb })).toBeEnabled();
  });

  it('is asked about until it ends, and then says what it did and has the panel read again', async () => {
    const { status, onUpdated, ask } = await following(RUNNING, done(0));

    await ask();
    expect(onUpdated).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
    await ask();

    expect(screen.getByRole('status')).toHaveTextContent(/^Updated/);
    expect(onUpdated).toHaveBeenCalledOnce();
    expect(screen.queryByRole('progressbar')).toBeNull();
    await ask(3);
    expect(status).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['with the reason of the server', 'Database locked', 'Database locked'],
    ['with words of its own where the server gives none', null, en.admin.updateFailed],
  ])('says that it failed, %s, and asks no more', async (_how, error, said) => {
    const { status, onUpdated, ask } = await following({ ...RUNNING, status: 'error', error });

    await ask(3);

    expect(screen.getByRole('alert')).toHaveTextContent(said);
    expect(onUpdated).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['done, with nothing said of what it did', { ...IDLE, status: 'done' }],
    ['none, as after a restart of the server', IDLE],
  ] satisfies [string, DbUpdateState][])(
    'is followed no more once there is none: %s',
    async (_how, state) => {
      const { status, onUpdated, ask } = await following(state);

      await ask(3);

      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(onUpdated).not.toHaveBeenCalled();
      expect(status).toHaveBeenCalledTimes(2);
    },
  );
});
