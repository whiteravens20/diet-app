// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IngredientNameReviewSlice } from '@diet-app/shared';
import { ApiClientError } from '@/lib/http';
import { reviewApi } from '@/lib/review-api';
import messages from '../../../messages/en.json';
import { ReviewQueue } from './review-queue';

const text = messages.review;

const NAME: IngredientNameReviewSlice = {
  id: '11111111-1111-4111-8111-111111111111',
  ingredientSlug: 'beef-tenderloin',
  rawDescription: 'Beef, loin, tenderloin roast, separable lean only',
  locale: 'pl',
  name: 'Polędwica wołowa',
  nameSource: 'Beef tenderloin',
  storageHint: null,
  storageHintSource: 'Keep it cold.',
  batchId: 'batch-1',
  modelUsed: null,
  status: 'PENDING',
  alreadyReviewed: false,
  alreadyReviewedAction: null,
};

const silence = () => new ApiClientError(0, 'NETWORK', 'Nothing answered.');
/** An answer that is still out when the test ends. */
const noAnswerYet = () => new Promise<never>(() => undefined);

const patch = vi.spyOn(reviewApi, 'patchIngredientNameSlice');
const approve = vi.spyOn(reviewApi, 'approveIngredientName');
const reject = vi.spyOn(reviewApi, 'rejectIngredientName');
const decided = vi.fn();

const field = (name: string) => screen.getByRole('textbox', { name });
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));

beforeEach(async () => {
  vi.clearAllMocks();
  for (const call of [patch, approve, reject]) call.mockResolvedValue(NAME);
  vi.spyOn(reviewApi, 'listIngredientNameSlices').mockResolvedValue({
    items: [NAME],
    total: 1,
    page: 1,
    pageSize: 25,
  });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ReviewQueue locale="pl" kind="ingredient-name" onDecided={decided} />
    </NextIntlClientProvider>,
  );
  await screen.findByRole('group', { name: 'Draft 1 of 1' });
});

describe('the name of an ingredient under review', () => {
  it('stands beside the English and the words of the food’s source', () => {
    const draft = within(screen.getByRole('group', { name: 'Draft 1 of 1' }));

    expect(draft.getByText('Beef tenderloin')).toBeInTheDocument();
    expect(draft.getByText('Keep it cold.')).toBeInTheDocument();
    expect(draft.getByText(/separable lean only/)).toBeInTheDocument();
    // Nothing was changed yet: there is nothing to save.
    expect(screen.getByRole('button', { name: text.save })).toBeDisabled();
  });

  it('is saved with what was changed alone, and has nothing left to save then', async () => {
    await userEvent.type(field(text.fieldStorageHint), 'Trzymaj w chłodzie.');
    await press(text.save);

    await waitFor(() =>
      expect(patch).toHaveBeenCalledExactlyOnceWith('pl', NAME.id, {
        name: undefined,
        storageHint: 'Trzymaj w chłodzie.',
      }),
    );
    await userEvent.type(field(text.fieldName), ' surowa');
    await press(text.save);
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    expect(patch).toHaveBeenLastCalledWith('pl', NAME.id, {
      name: 'Polędwica wołowa surowa',
      storageHint: undefined,
    });
    expect(decided).not.toHaveBeenCalled();
  });

  it('is approved with the text as it stands: what was changed is saved first', async () => {
    await userEvent.type(field(text.fieldName), ' surowa');
    await press(text.approve);

    await waitFor(() => expect(decided).toHaveBeenCalledOnce());
    expect(patch).toHaveBeenCalledExactlyOnceWith('pl', NAME.id, {
      name: 'Polędwica wołowa surowa',
      storageHint: undefined,
    });
    expect(approve).toHaveBeenCalledExactlyOnceWith('pl', NAME.id);
    expect(patch.mock.invocationCallOrder[0]).toBeLessThan(approve.mock.invocationCallOrder[0]!);
  });

  it('is not approved when what was changed could not be saved', async () => {
    patch.mockRejectedValue(silence());

    await userEvent.type(field(text.fieldName), ' surowa');
    await press(text.approve);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(approve).not.toHaveBeenCalled();
    expect(field(text.fieldName)).toHaveValue('Polędwica wołowa surowa');
  });

  it('is rejected with the reason that was given, and with none where there is none', async () => {
    reject.mockRejectedValueOnce(silence());
    await press(text.reject);
    expect(reject).toHaveBeenLastCalledWith('pl', NAME.id, undefined);
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);

    await userEvent.type(field(text.rejectReasonModel), 'It is the raw one.');
    await press(text.reject);

    await waitFor(() => expect(decided).toHaveBeenCalledOnce());
    expect(reject).toHaveBeenLastCalledWith('pl', NAME.id, 'It is the raw one.');
  });

  it.each([
    ['saved', patch, text.save],
    ['approved', approve, text.approve],
    ['rejected', reject, text.reject],
  ])(
    'takes no second word while it is being %s, and nothing is said any more of the try before',
    async (_what, call, name) => {
      call.mockRejectedValueOnce(silence()).mockReturnValue(noAnswerYet());
      if (call === patch) await userEvent.type(field(text.fieldName), ' surowa');
      await press(name);
      expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);

      await press(name);

      expect(call).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('alert')).toBeNull();
      // Whatever acts on the draft is off, the button that was pressed too, which keeps the focus.
      const draft = within(screen.getByRole('group', { name: 'Draft 1 of 1' }));
      const on = draft
        .getAllByRole('button')
        .filter((button) => !button.matches(':disabled, [aria-disabled="true"]'));
      expect(on.map((button) => button.textContent)).toEqual([]);
    },
  );

  it('stays, with why, when the approval did not go through', async () => {
    approve.mockRejectedValue(silence());

    await press(text.approve);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(field(text.fieldName)).toHaveValue('Polędwica wołowa');
    expect(decided).not.toHaveBeenCalled();
  });
});
