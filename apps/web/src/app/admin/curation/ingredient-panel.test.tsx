// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DraftRunnerState } from '@diet-app/shared';
import { adminApi, type AdminOverview, type IngredientNameDraft } from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import { PANEL_KEYS } from '@/lib/session';
import { spaced, wholeText } from '@/testing/spaces';
import messages from '../../../../messages/en.json';
import { IngredientPanel } from './ingredient-panel';
import { ReviewSignature, SignatureField } from './review-signature';

const text = messages.admin.curation;

const IDLE: DraftRunnerState = {
  status: 'idle',
  startedAt: null,
  finishedAt: null,
  processed: 0,
  total: 0,
  failed: 0,
  written: 0,
  provider: null,
  model: null,
  batchId: null,
  error: null,
  skipped: 0,
  note: null,
  configured: true,
};

const RUNNING: DraftRunnerState = { ...IDLE, status: 'running', processed: 3, total: 12 };

const QUEUE: AdminOverview['names'] = {
  missing: 12,
  rejected: 0,
  pending: 1,
  unapproved: 1,
  approved: 0,
  withoutIngredient: 0,
};

const DRAFT: IngredientNameDraft = {
  id: '22222222-2222-4222-8222-222222222222',
  ingredientId: '33333333-3333-4333-8333-333333333333',
  ingredientSlug: 'nuts-almonds-whole-raw',
  rawDescription: 'Nuts, almonds, whole, raw',
  suggestions: { name: { en: 'Almonds', pl: 'Migdały' } },
  locales: ['en', 'pl'],
  status: 'PENDING',
  source: 'AI',
  batchId: 'batch',
  modelUsed: null,
  generatorPrompt: null,
  shippedAt: null,
  createdAt: '2026-10-26T09:00:00.000Z',
  updatedAt: '2026-10-26T10:05:00.000Z',
  edited: false,
  replaced: false,
  localeReviews: [],
  pastReviews: [],
};

const silence = () => new ApiClientError(0, 'NETWORK', 'Nothing answered.');

const status = vi.spyOn(adminApi, 'ingredientNamerStatus');
const list = vi.spyOn(adminApi, 'listIngredientNameDrafts');

const shown = (queue: AdminOverview['names'] | null = QUEUE) => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ReviewSignature>
        <SignatureField />
        <IngredientPanel queue={queue} />
      </ReviewSignature>
    </NextIntlClientProvider>,
  );
};

const press = async (name: string) =>
  userEvent.click(await screen.findByRole('button', { name: spaced(name) }));

beforeEach(() => {
  window.localStorage.setItem(PANEL_KEYS.reviewSignature, 'Admin');
  status.mockResolvedValue(IDLE);
  list.mockResolvedValue({ items: [DRAFT], total: 1, page: 1, pageSize: 25 });
  // What waits to be shipped is not looked at here: its answer does not come.
  vi.spyOn(adminApi, 'shipConfig').mockReturnValue(new Promise(() => undefined));
});

afterEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe('the list of drafts of names in the administrator’s panel', () => {
  it('says why it cannot be read', async () => {
    list.mockRejectedValue(silence());
    shown();

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
  });

  it('says that there are none in the state chosen', async () => {
    shown();
    await screen.findByText('Almonds');
    list.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 25 });

    await press(text.statusApproved);

    expect(await screen.findByText(text.empty)).toBeInTheDocument();
    expect(list).toHaveBeenLastCalledWith({ status: 'APPROVED', page: 1, pageSize: 25 });
    await press(text.statusAll);
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith({ status: undefined, page: 1, pageSize: 25 }),
    );
  });

  it('goes a page on, and starts from the first in another state', async () => {
    list.mockResolvedValue({ items: [DRAFT], total: 60, page: 1, pageSize: 25 });
    shown();
    expect(await screen.findByText(wholeText('Showing 1-25 of 60'))).toBeInTheDocument();

    await press(text.next);
    await press(text.next);
    expect(await screen.findByText(wholeText('Showing 51-60 of 60'))).toBeInTheDocument();
    expect(list).toHaveBeenLastCalledWith({ status: 'PENDING', page: 3, pageSize: 25 });
    await press(text.prev);
    expect(await screen.findByText(wholeText('Showing 26-50 of 60'))).toBeInTheDocument();

    await press(text.statusRejected);
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith({ status: 'REJECTED', page: 1, pageSize: 25 }),
    );
  });

  it('keeps the drafts on show when those shown could not be rejected, and says why', async () => {
    vi.spyOn(adminApi, 'rejectIngredientNameDrafts').mockRejectedValue(silence());
    shown();

    await press('Reject the 1 shown');

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.getByText('Almonds')).toBeInTheDocument();
  });
});

describe('a run of names in the administrator’s panel', () => {
  it('says how far it is, and can be stopped', async () => {
    status.mockResolvedValue(RUNNING);
    const stop = vi
      .spyOn(adminApi, 'stopIngredientNamer')
      .mockResolvedValue({ ...IDLE, processed: 3, written: 2, failed: 1 });
    shown();
    expect(await screen.findByText('Generating… 3/12')).toBeInTheDocument();

    await press(text.stop);

    expect(await screen.findByText('Last run: 2 written, 1 failed')).toBeInTheDocument();
    expect(stop).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: text.stop })).toBeNull();
  });

  it('goes on when it could not be stopped, and says why', async () => {
    status.mockResolvedValue(RUNNING);
    vi.spyOn(adminApi, 'stopIngredientNamer').mockRejectedValue(silence());
    shown();

    await press(text.stop);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.getByRole('button', { name: text.stop })).toBeEnabled();
  });

  it('that could not be started says why, and can be started again', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const start = vi
      .spyOn(adminApi, 'startIngredientNamer')
      .mockRejectedValueOnce(silence())
      .mockResolvedValue(RUNNING);
    shown();

    await press('Generate the missing · 12');
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);

    await press('Generate the missing · 12');
    expect(await screen.findByText('Generating… 3/12')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('says which model writes, and why it had nothing to do', async () => {
    status.mockResolvedValue({
      ...IDLE,
      provider: 'openrouter',
      model: 'some/model',
      note: 'all-have-drafts',
      skipped: 419,
    });
    shown();

    expect(
      await screen.findByText(wholeText('provider: openrouter · some/model')),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        wholeText('Nothing to name: all 419 imported ingredients already have a draft.'),
      ),
    ).toBeInTheDocument();
  });

  it('is not offered where no model is set up, and the panel says what to set', async () => {
    status.mockResolvedValue({ ...IDLE, configured: false });
    shown();

    expect(await screen.findByText(text.notConfigured)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: spaced('Generate the missing · 12') }),
    ).toBeDisabled();
  });

  it('is not offered while how many names it would take is not known', async () => {
    shown(null);
    await screen.findByText('Almonds');

    for (const name of [
      'Generate the missing · 0',
      'Generate the rejected again · 0',
      'Generate the unapproved again · 0',
    ])
      expect(screen.getByRole('button', { name: spaced(name) })).toBeDisabled();
  });
});

describe('a draft of a name in the administrator’s panel', () => {
  it('is saved with the name as it was corrected, in one language, and closes', async () => {
    const patch = vi.spyOn(adminApi, 'patchIngredientNameDraft').mockResolvedValue(DRAFT);
    shown();
    await press(text.edit);
    const polish = screen.getByRole('textbox', { name: spaced(`${text.suggested} · pl`) });

    await userEvent.type(polish, ' całe');
    await press(text.save);

    await waitFor(() => expect(screen.queryByRole('button', { name: text.save })).toBeNull());
    expect(patch).toHaveBeenCalledExactlyOnceWith(DRAFT.id, {
      name: { en: 'Almonds', pl: 'Migdały całe' },
    });
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('stays open with what was typed when it could not be saved, and is as it was once put aside', async () => {
    vi.spyOn(adminApi, 'patchIngredientNameDraft').mockRejectedValue(silence());
    shown();
    await press(text.edit);
    const polish = () => screen.getByRole('textbox', { name: spaced(`${text.suggested} · pl`) });
    await userEvent.type(polish(), ' całe');

    await press(text.save);
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(polish()).toHaveValue('Migdały całe');

    await press(text.cancel);
    await press(text.edit);
    expect(polish()).toHaveValue('Migdały');
  });

  it('is deleted only at a yes', async () => {
    const remove = vi.spyOn(adminApi, 'deleteIngredientNameDraft').mockResolvedValue();
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    shown();

    await press(text.deleteAction);
    expect(ask).toHaveBeenLastCalledWith(text.deleteConfirm);
    expect(remove).not.toHaveBeenCalled();

    await press(text.deleteAction);
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(remove).toHaveBeenCalledExactlyOnceWith(DRAFT.id);
  });
});
