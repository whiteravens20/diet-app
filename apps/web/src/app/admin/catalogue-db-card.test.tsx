// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { adminApi, type AdminStats, type DbUpdateState } from '@/lib/admin-api';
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

/** The card, with an update started by its button and run to `state`. */
async function updated(state: DbUpdateState) {
  vi.spyOn(adminApi, 'dbUpdateStatus').mockResolvedValueOnce(IDLE).mockResolvedValue(state);
  vi.spyOn(adminApi, 'startDbUpdate').mockResolvedValue({ ...IDLE, status: 'running' });
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <CatalogueDbCard seed={seed(false)} onUpdated={async () => undefined} />
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: en.admin.updateDb }));
  await act(() => vi.advanceTimersByTimeAsync(1_500));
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

  it('says after an update how many imported foods stayed as they were', async () => {
    await updated(done(254));

    expect(screen.getByRole('status')).toHaveTextContent(
      'the foods it brought before stayed as they are (254).',
    );
  });

  it('says nothing of them after an update that had their file', async () => {
    await updated(done(0));

    expect(screen.getByRole('status')).toHaveTextContent(/^Updated/);
    expect(screen.getByRole('status')).not.toHaveTextContent(/USDA/);
  });
});
