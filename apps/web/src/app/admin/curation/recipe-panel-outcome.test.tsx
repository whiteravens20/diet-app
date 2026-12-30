// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminApi, type RecipeDraft, type RecipeRunnerState } from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import { PANEL_KEYS } from '@/lib/session';
import { spaced, wholeText } from '@/testing/spaces';
import messages from '../../../../messages/en.json';
import { RecipePanel } from './recipe-panel';
import { ReviewSignature, SignatureField } from './review-signature';

const text = messages.admin.curation;

const IDLE: RecipeRunnerState = {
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
  target: null,
  complexityCounts: { simple: 0, medium: 0, complex: 0 },
  mixDrift: false,
  lastRejectReason: null,
  lastRejectKey: null,
  lastRejectHead: null,
};
const RUNNING: RecipeRunnerState = {
  ...IDLE,
  status: 'running',
  processed: 2,
  total: 5,
  target: { diet: 'keto', meal: 'breakfast' },
};

const drafted = (n: number, status: RecipeDraft['status'] = 'PENDING'): RecipeDraft => ({
  id: `11111111-1111-4111-8111-00000000000${n}`,
  slug: `dish-${n}`,
  titles: { en: `Dish ${n}`, pl: `Danie ${n}` },
  descriptions: { en: '', pl: '' },
  steps: { en: ['Mix.'], pl: ['Wymieszaj.'] },
  locales: ['en', 'pl'],
  servings: 1,
  mealTypes: ['snack'],
  dietTags: [],
  prepMinutes: 5,
  cookMinutes: 0,
  difficulty: 'easy',
  cuisine: null,
  traits: null,
  complexity: 'simple',
  caloriesPerServing: 320,
  proteinPerServing: 18,
  fatPerServing: 16,
  carbsPerServing: 24,
  allergens: [],
  ingredients: [{ slug: 'greek-yogurt', quantity: 170, unit: 'g' }],
  status,
  source: 'AI_USER',
  batchId: 'batch',
  modelUsed: null,
  generatorPrompt: null,
  generationSpec: null,
  provenanceUrl: null,
  provenanceLicense: null,
  shippedAt: null,
  promotedRecipeId: null,
  createdAt: '2026-10-26T09:00:00.000Z',
  updatedAt: '2026-10-26T10:05:00.000Z',
  localeReviews: [],
  pastReviews: [],
});

const silence = () => new ApiClientError(0, 'NETWORK', 'Nothing answered.');

const status = vi.spyOn(adminApi, 'recipeGeneratorStatus');
const list = vi.spyOn(adminApi, 'listRecipeDrafts');

const shown = () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ReviewSignature>
        <SignatureField />
        <RecipePanel />
      </ReviewSignature>
    </NextIntlClientProvider>,
  );
};

const press = async (name: string) =>
  userEvent.click(await screen.findByRole('button', { name: spaced(name), hidden: true }));

beforeEach(() => {
  window.localStorage.setItem(PANEL_KEYS.reviewSignature, 'Admin');
  status.mockResolvedValue(IDLE);
  list.mockResolvedValue({ items: [drafted(1)], total: 1, page: 1, pageSize: 25 });
  // What waits to be shipped, the language that lacks and what an import refused are not looked at here.
  for (const call of ['shipConfig', 'translationsStatus', 'importRejections'] as const)
    vi.spyOn(adminApi, call).mockReturnValue(new Promise<never>(() => undefined));
});

afterEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe('the list of recipe drafts in the administrator’s panel', () => {
  it('says why it cannot be read', async () => {
    list.mockRejectedValue(silence());
    shown();

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
  });

  it('is narrowed by where the drafts are from, from the first page again', async () => {
    list.mockResolvedValue({ items: [drafted(1)], total: 60, page: 1, pageSize: 25 });
    shown();
    await press(text.next);
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })),
    );

    await press(text.source_AI_USER);

    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith({
        status: 'PENDING',
        source: 'AI_USER',
        page: 1,
        pageSize: 25,
      }),
    );
    // The second of two so named: the first is of the states.
    await userEvent.click(screen.getAllByRole('button', { name: text.source_ALL })[1]!);
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ source: undefined })),
    );
  });
});

describe('the recipes users sent, rejected in one go in the administrator’s panel', () => {
  beforeEach(() => {
    list.mockResolvedValue({
      items: [drafted(1), drafted(2, 'APPROVED'), drafted(3, 'SHIPPED'), drafted(4, 'REJECTED')],
      total: 4,
      page: 1,
      pageSize: 25,
    });
  });

  it('are those still open, with the reason that was written, and it says what became of them', async () => {
    const reject = vi.spyOn(adminApi, 'rejectRecipeDrafts').mockResolvedValue({
      rejected: [drafted(1).id],
      skipped: [{ id: drafted(2).id, error: 'DRAFT_SHIPPED' }],
    });
    shown();
    // Offered beside the users' recipes alone: those a model wrote are gone through one by one.
    await screen.findByText('Dish 1');
    expect(screen.queryByRole('textbox', { name: text.bulkReason })).toBeNull();
    await press(text.source_AI_USER);

    await userEvent.type(
      await screen.findByRole('textbox', { name: text.bulkReason }),
      ' Too close to one we have. ',
    );
    await press('Reject the 2 shown');

    expect(
      await screen.findByText(wholeText('1 rejected; 1 was left as it was.')),
    ).toBeInTheDocument();
    expect(reject).toHaveBeenCalledExactlyOnceWith(
      [drafted(1).id, drafted(2).id],
      'Admin',
      'Too close to one we have.',
    );
  });

  it('stay when it did not go through, and it says why', async () => {
    vi.spyOn(adminApi, 'rejectRecipeDrafts').mockRejectedValue(silence());
    shown();
    await press(text.source_AI_USER);

    await press('Reject the 2 shown');

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.getByText('Dish 1')).toBeInTheDocument();
  });

  it('are not rejected without a signature', async () => {
    window.localStorage.clear();
    const reject = vi.spyOn(adminApi, 'rejectRecipeDrafts');
    shown();
    await press(text.source_AI_USER);

    await press('Reject the 2 shown');

    expect(screen.getByRole('alert')).toHaveTextContent(text.signatureNeeded);
    expect(reject).not.toHaveBeenCalled();
  });
});

describe('a run of recipe drafts in the administrator’s panel', () => {
  it('says how far it is and what it writes for, and can be stopped', async () => {
    status.mockResolvedValue(RUNNING);
    const stop = vi.spyOn(adminApi, 'stopRecipeGenerator').mockResolvedValue({
      ...IDLE,
      processed: 2,
      written: 2,
      complexityCounts: { simple: 1, medium: 1, complex: 0 },
    });
    shown();
    expect(await screen.findByText('Generating recipes… 2/5')).toBeInTheDocument();
    expect(screen.getByText(wholeText('Written for: Keto · Breakfast'))).toBeInTheDocument();

    await press(text.stop);

    expect(
      await screen.findByText(
        wholeText('Last run: wrote 2, skipped 0 · simple 1 · medium 1 · complex 0'),
      ),
    ).toBeInTheDocument();
    expect(stop).toHaveBeenCalledOnce();
  });

  it('goes on when it could not be stopped, and says why', async () => {
    status.mockResolvedValue(RUNNING);
    vi.spyOn(adminApi, 'stopRecipeGenerator').mockRejectedValue(silence());
    shown();

    await press(text.stop);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.getByText('Generating recipes… 2/5')).toBeInTheDocument();
  });

  it('that could not be started says why', async () => {
    vi.spyOn(adminApi, 'startRecipeGenerator').mockRejectedValue(silence());
    shown();

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: text.generateRecipes, hidden: true }),
      ).toBeEnabled(),
    );
    await press(text.generateRecipes);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
  });

  it('writes from the whole catalogue when that is chosen, imported foods too', async () => {
    const start = vi.spyOn(adminApi, 'startRecipeGenerator').mockResolvedValue(IDLE);
    shown();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: text.generateRecipes, hidden: true }),
      ).toBeEnabled(),
    );

    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: text.scopeLabel, hidden: true }),
      text.scopeAll,
    );
    await press(text.generateRecipes);

    expect(start).toHaveBeenCalledExactlyOnceWith({ count: 5, catalogueScope: 'all' });
  });

  it('that wrote nothing says what the model’s last answer was refused for, and what to try', async () => {
    status.mockResolvedValue({
      ...IDLE,
      status: 'done',
      processed: 5,
      failed: 5,
      lastRejectReason: 'unknown-slug',
      lastRejectKey: 'unicorn-steak',
      lastRejectHead: '{"recipes":[{"slug":"steak"',
    });
    shown();

    expect(
      await screen.findByText('Last batch rejected: unknown-slug (unicorn-steak)'),
    ).toBeInTheDocument();
    expect(screen.getByText('{"recipes":[{"slug":"steak"…')).toBeInTheDocument();
    expect(screen.getByText(text.rejectReasonHint)).toBeInTheDocument();
  });

  it('that wrote some says nothing of the answers that were refused on the way', async () => {
    status.mockResolvedValue({
      ...IDLE,
      status: 'done',
      processed: 5,
      written: 4,
      failed: 1,
      mixDrift: true,
      provider: 'openrouter',
      model: 'some/model',
      lastRejectReason: 'unknown-slug',
    });
    shown();

    expect(await screen.findByText(wholeText(text.mixDriftWarning))).toBeInTheDocument();
    expect(screen.getByText(wholeText('provider: openrouter · some/model'))).toBeInTheDocument();
    expect(screen.queryByText(/^Last batch rejected/)).toBeNull();
  });

  it('is not offered where no model is set up, and the panel says what to set', async () => {
    status.mockResolvedValue({ ...IDLE, configured: false });
    shown();

    expect(await screen.findByText(text.notConfigured)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: text.generateRecipes, hidden: true })).toBeDisabled();
  });
});
