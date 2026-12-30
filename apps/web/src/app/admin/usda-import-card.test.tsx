// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminApi, type UsdaImportRunnerState } from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import { wholeText } from '@/testing/spaces';
import messages from '../../../messages/en.json';
import { UsdaImportCard } from './usda-import-card';

const idle: UsdaImportRunnerState = {
  status: 'idle',
  startedAt: null,
  finishedAt: null,
  page: null,
  totalPages: null,
  kept: 0,
  skipped: 0,
  excluded: 0,
  refused: 0,
  dataTypes: null,
  demoKey: false,
  result: null,
  error: null,
  errorReason: null,
  retryAfterSeconds: null,
  file: null,
};

/** The card as the panel shows it after a run that ended in `state`. */
async function renderAfter(state: Partial<UsdaImportRunnerState>) {
  vi.spyOn(adminApi, 'usdaImportStatus').mockResolvedValue({ ...idle, ...state });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <UsdaImportCard onFinished={() => Promise.resolve()} />
    </NextIntlClientProvider>,
  );
  // The state arrives after the first render.
  await screen.findByRole('button', { name: messages.admin.usda.runImport });
}

const failed = (
  errorReason: UsdaImportRunnerState['errorReason'],
  more: Partial<UsdaImportRunnerState> = {},
) => renderAfter({ status: 'error', error: 'FDC API 429 on page 1', errorReason, ...more });

describe('the food import card', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('says when the imported foods were written by an older importer, and not when by this one', async () => {
    await renderAfter({ file: { writtenAt: '2026-06-12T08:00:00.000Z', current: false } });
    expect(
      await screen.findByText(
        /^The imported foods were written by an older version of the importer \(/,
      ),
    ).toBeInTheDocument();

    vi.restoreAllMocks();
    document.body.innerHTML = '';
    await renderAfter({ file: { writtenAt: '2026-10-30T08:00:00.000Z', current: true } });
    expect(screen.queryByText(/older version of the importer/)).not.toBeInTheDocument();
  });

  it('goes on being followed when one question gets no answer, and offers the sets of the run', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const running = {
      ...idle,
      status: 'running',
      page: 2,
      totalPages: 9,
      dataTypes: 'Foundation,SR Legacy',
    } as const;
    vi.spyOn(adminApi, 'usdaImportStatus')
      .mockResolvedValueOnce(running)
      .mockRejectedValueOnce(new ApiClientError(0, 'NETWORK', 'Failed to fetch'))
      .mockResolvedValue({ ...running, status: 'error', errorReason: 'key_refused' });
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <UsdaImportCard onFinished={() => Promise.resolve()} />
      </NextIntlClientProvider>,
    );
    expect(await screen.findByRole('button', { name: messages.admin.usda.running })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: messages.admin.usda.dataSets })).toHaveValue(
      'Foundation,SR Legacy',
    );

    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(screen.getByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    await act(() => vi.advanceTimersByTimeAsync(1500));

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/^The food database refused the key\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: messages.admin.usda.runImport })).toBeEnabled();
  });

  it('says when to try again once the key has had its requests, and what allows more', async () => {
    await failed('over_limit', { retryAfterSeconds: 649 });

    expect(
      await screen.findByText(
        'The food database takes no more requests for this key right now. Try again in about 11 minutes, or set FDC_API_KEY in .env: a free key of your own allows far more.',
      ),
    ).toBeInTheDocument();
    // What the source said stays readable as detail.
    expect(screen.getByText('FDC API 429 on page 1')).toBeInTheDocument();
  });

  it('gives a long wait in hours', async () => {
    // What the source asks once the key has had its requests for the day.
    await failed('over_limit', { retryAfterSeconds: 17_300 });

    expect(
      await screen.findByText(/Try again in about 5 hours, or set FDC_API_KEY/),
    ).toBeInTheDocument();
  });

  it('gives a wait of up to an hour and a half in minutes', async () => {
    await failed('over_limit', { retryAfterSeconds: 5400 });

    expect(
      await screen.findByText(/Try again in about 90 minutes, or set FDC_API_KEY/),
    ).toBeInTheDocument();
  });

  it('says to try again later when the source named no wait', async () => {
    await failed('over_limit');

    expect(await screen.findByText(/Try again later, or set FDC_API_KEY/)).toBeInTheDocument();
  });

  it('says what to do about a key the source refuses', async () => {
    await failed('key_refused', { error: 'FDC API 403 on page 1' });

    expect(
      await screen.findByText(
        'The food database refused the key. Check FDC_API_KEY in .env, then restart the API.',
      ),
    ).toBeInTheDocument();
  });

  it('says nothing was changed when the source cannot be reached', async () => {
    await failed('unavailable', { error: 'FDC API did not answer on page 1: fetch failed' });

    expect(
      await screen.findByText(
        'The food database failed or did not answer. Nothing was changed; try again later.',
      ),
    ).toBeInTheDocument();
  });

  it('says how to let the API write when its data directory is closed to it', async () => {
    await failed('not_writable', { error: 'Cannot write to /app/data' });

    expect(
      await screen.findByText(
        /make it writable for the user the container runs as \(chown 1000 data\)/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Cannot write to /app/data')).toBeInTheDocument();
  });

  it("shows the API's own words for a failure nobody foresaw", async () => {
    await failed('failed', { error: 'Unexpected end of JSON input' });

    expect(
      await screen.findByText('Import failed: Unexpected end of JSON input'),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/Unexpected end of JSON input/)).toHaveLength(1);
  });

  it('lists the foods a finished run left out, a food the source lists twice included', async () => {
    const complaints = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await renderAfter({
      status: 'done',
      kept: 310,
      result: {
        kept: 310,
        skipped: 4,
        excluded: 21,
        refused: 3,
        refusals: [
          { name: 'Beans, snap, green, raw', reason: 'no value for carbohydrate' },
          { name: 'Beans, snap, green, raw', reason: 'no energy' },
          {
            name: 'Wine, table, red',
            reason: '85 kcal stated, 11.6 kcal from its protein, fat and carbohydrate',
          },
        ],
        totalPages: 2,
        outFile: '/app/data/ingredients.generated.json',
        dataTypes: 'Foundation',
        demoKey: true,
      },
    });

    expect(
      await screen.findByText(
        wholeText(
          'Done. Wrote 310 ingredients · 4 listed twice · excluded 21 by category or brand.',
        ),
      ),
    ).toHaveAttribute('role', 'status');
    await userEvent.click(screen.getByText(/^3 foods were left out/));
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Beans, snap, green, raw: no value for carbohydrate',
      'Beans, snap, green, raw: no energy',
      'Wine, table, red: 85 kcal stated, 11.6 kcal from its protein, fat and carbohydrate',
    ]);
    expect(complaints).not.toHaveBeenCalled();
  });
});
