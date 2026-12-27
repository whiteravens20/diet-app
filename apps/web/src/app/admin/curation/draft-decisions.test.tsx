// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LocaleReview } from '@diet-app/shared';
import { adminApi, type IngredientNameDraft, type RecipeDraft } from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import messages from '../../../../messages/en.json';
import polish from '../../../../messages/pl.json';
import { IngredientPanel } from './ingredient-panel';
import { RecipeDraftRow } from './recipe-draft-row';
import { ReviewSignature, SignatureField } from './review-signature';
import { plain, spaced } from '@/testing/spaces';

const texts = messages.admin.curation;

/** English approved and Polish rejected: the decisions each language has now. */
const DECIDED: LocaleReview[] = [
  {
    locale: 'en',
    action: 'APPROVE',
    byRole: 'ADMIN',
    reviewedByLabel: 'Admin',
    reason: null,
    reviewedAt: '2026-10-26T10:00:00.000Z',
  },
  {
    locale: 'pl',
    action: 'REJECT',
    byRole: 'REVIEWER',
    reviewedByLabel: 'Ola',
    reason: 'Literówka',
    reviewedAt: '2026-10-26T10:05:00.000Z',
  },
];

const aRecipeDraft = (): RecipeDraft =>
  ({
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'greek-yogurt-with-almonds-honey',
    titles: { en: 'Greek yogurt with almonds & honey', pl: 'Jogurt grecki z migdałami i miodem' },
    descriptions: { en: 'A quick snack.', pl: 'Szybka przekąska.' },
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
    status: 'PENDING',
    source: 'AI',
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
    localeReviews: DECIDED,
    pastReviews: [],
  }) as RecipeDraft;

const anIngredientNameDraft = (): IngredientNameDraft => ({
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
  localeReviews: DECIDED,
  pastReviews: [],
});

const shown = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ReviewSignature>
        <SignatureField />
        {node}
      </ReviewSignature>
    </NextIntlClientProvider>,
  );

/** How many names each way of writing them takes on, for the panel's buttons. */
const QUEUE = {
  missing: 12,
  rejected: 5,
  pending: 231,
  unapproved: 230,
  approved: 2,
  withoutIngredient: 0,
};

const idleRunner = {
  status: 'idle',
  configured: true,
  processed: 0,
  total: 0,
  failed: 0,
  written: 0,
  skipped: 0,
  note: null,
} as never;

/** The panel of names over these drafts, with no run going. */
const panelOver = (drafts: IngredientNameDraft[], queue = QUEUE) => {
  vi.spyOn(adminApi, 'ingredientNamerStatus').mockResolvedValue(idleRunner);
  // What waits to be shipped is not looked at here: its answer does not come.
  vi.spyOn(adminApi, 'shipConfig').mockReturnValue(new Promise(() => undefined));
  const list = vi.spyOn(adminApi, 'listIngredientNameDrafts').mockResolvedValue({
    items: drafts,
    page: 1,
    pageSize: 20,
    total: drafts.length,
    totalPages: 1,
  } as never);
  shown(<IngredientPanel queue={queue} />);
  return list;
};

const signed = async (name = 'Admin') =>
  userEvent.type(screen.getByRole('textbox', { name: texts.signatureLabel }), name);

/** The approve and reject buttons of a language, as the row names them. */
const decision = (action: string, locale: string) =>
  screen.getByRole('button', { name: spaced(`${action} · ${locale}`) });

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('the decisions of a draft in the administrator’s panel', () => {
  it('cannot be taken again for a recipe in a language that has it, and can be changed', async () => {
    shown(<RecipeDraftRow draft={aRecipeDraft()} onChanged={() => undefined} />);
    await userEvent.click(screen.getByRole('button', { name: /Greek yogurt with almonds/ }));

    expect(decision(texts.approve, 'en')).toBeDisabled();
    expect(decision(texts.reject, 'en')).toBeEnabled();
    expect(decision(texts.approve, 'pl')).toBeEnabled();
    expect(decision(texts.reject, 'pl')).toBeDisabled();
  });

  it('cannot be taken again for the name of an ingredient either', async () => {
    vi.spyOn(adminApi, 'ingredientNamerStatus').mockResolvedValue(null as never);
    vi.spyOn(adminApi, 'listIngredientNameDrafts').mockResolvedValue({
      items: [anIngredientNameDraft()],
      page: 1,
      pageSize: 20,
      total: 1,
      totalPages: 1,
    } as never);

    shown(<IngredientPanel queue={QUEUE} />);

    expect(
      await screen.findByRole('button', { name: spaced(`${texts.approve} · en`) }),
    ).toBeDisabled();
    expect(decision(texts.reject, 'en')).toBeEnabled();
    expect(decision(texts.approve, 'pl')).toBeEnabled();
    expect(decision(texts.reject, 'pl')).toBeDisabled();
  });
});

describe('the drafts of names in the administrator’s panel', () => {
  it('offer to remove, with how many, the drafts of names of ingredients the catalogue does not have, while there are any', async () => {
    panelOver([anIngredientNameDraft()], { ...QUEUE, withoutIngredient: 56 });

    expect(
      await screen.findByRole('button', {
        name: 'Remove the drafts without an ingredient in the catalogue (56)',
      }),
    ).toBeInTheDocument();
    cleanup();

    panelOver([anIngredientNameDraft()]);
    await screen.findByText('Almonds');
    expect(screen.queryByRole('button', { name: /^Remove the drafts without/ })).toBeNull();
  });

  it('are rejected all at once, with one name and one reason, so that the next run writes them again', async () => {
    const shownDrafts = [
      { ...anIngredientNameDraft(), localeReviews: [] },
      {
        ...anIngredientNameDraft(),
        id: '44444444-4444-4444-8444-444444444444',
        ingredientSlug: 'fish-salmon-atlantic-farm-raised-raw',
        localeReviews: [],
      },
    ];
    vi.spyOn(adminApi, 'ingredientNamerStatus').mockResolvedValue(null as never);
    vi.spyOn(adminApi, 'listIngredientNameDrafts').mockResolvedValue({
      items: shownDrafts,
      page: 1,
      pageSize: 20,
      total: 2,
      totalPages: 1,
    } as never);
    const reject = vi
      .spyOn(adminApi, 'rejectIngredientNameDrafts')
      .mockResolvedValue({ rejected: shownDrafts.map((draft) => draft.id), skipped: [] });

    shown(<IngredientPanel queue={QUEUE} />);
    const press = await screen.findByRole('button', { name: spaced('Reject the 2 shown') });
    await signed();
    await userEvent.type(
      screen.getByRole('textbox', { name: texts.bulkReason }),
      'Write them again.',
    );
    await userEvent.click(press);

    expect(reject).toHaveBeenCalledExactlyOnceWith(
      shownDrafts.map((draft) => draft.id),
      'Admin',
      'Write them again.',
    );
    expect(await screen.findByText('2 rejected.')).toBeInTheDocument();
  });
});

describe('the pages of the drafts of names in the administrator’s panel', () => {
  const named = (food: string): IngredientNameDraft => ({
    ...anIngredientNameDraft(),
    id: `55555555-5555-4555-8555-${food.replace(/\D/g, '').padStart(12, '0')}`,
    suggestions: { name: { en: food, pl: `${food} po polsku` } },
    localeReviews: [],
  });
  const paged = (items: IngredientNameDraft[], page: number, total: number) =>
    ({ items, page, pageSize: 25, total, totalPages: Math.ceil(total / 25) }) as never;

  it('give way to the last there is once the last draft of the last page is decided', async () => {
    let waiting = Array.from({ length: 26 }, (_, index) => named(`Food ${index + 1}`));
    panelOver([]);
    vi.mocked(adminApi.listIngredientNameDrafts).mockImplementation(async ({ page = 1 } = {}) =>
      paged(waiting.slice((page - 1) * 25, page * 25), page, waiting.length),
    );
    vi.spyOn(adminApi, 'rejectIngredientNameDrafts').mockImplementation(async (ids) => {
      waiting = waiting.filter((draft) => !ids.includes(draft.id));
      return { rejected: [...ids], skipped: [] };
    });
    await userEvent.click(screen.getByRole('button', { name: texts.statusPending }));
    await userEvent.click(screen.getByRole('button', { name: texts.statusAll }));
    await screen.findByText('Food 1');
    await userEvent.click(screen.getByRole('button', { name: texts.next }));
    await screen.findByText('Food 26');
    await signed();

    await userEvent.click(screen.getByRole('button', { name: /^Reject the/ }));

    expect(await screen.findByText('Food 25')).toBeInTheDocument();
    expect(screen.queryByText(texts.empty)).not.toBeInTheDocument();
  });

  it('show the drafts of the state chosen last, whichever answer comes last', async () => {
    panelOver([]);
    let late: (read: never) => void = () => undefined;
    vi.mocked(adminApi.listIngredientNameDrafts).mockImplementation(({ status } = {}) =>
      status === 'APPROVED'
        ? new Promise((resolve) => {
            late = resolve as (read: never) => void;
          })
        : Promise.resolve(paged([named('Food 2')], 1, 1)),
    );
    await userEvent.click(screen.getByRole('button', { name: texts.statusApproved }));
    await userEvent.click(screen.getByRole('button', { name: texts.statusRejected }));
    await screen.findByText('Food 2');

    await act(async () => late(paged([named('Food 1')], 1, 1)));

    expect(screen.getByText('Food 2')).toBeInTheDocument();
    expect(screen.queryByText('Food 1')).toBeNull();
  });
});

describe('a decision in the administrator’s panel', () => {
  const waiting = (): IngredientNameDraft => ({ ...anIngredientNameDraft(), localeReviews: [] });

  it('is not taken without a signature: the field says so and takes the focus', async () => {
    panelOver([waiting()]);
    const approve = vi.spyOn(adminApi, 'approveIngredientNameDraft');

    await userEvent.click(
      await screen.findByRole('button', { name: spaced(`${texts.approve} · pl`) }),
    );

    expect(approve).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent(texts.signatureNeeded);
    expect(screen.getByRole('textbox', { name: texts.signatureLabel })).toHaveFocus();
  });

  it('goes under the signature, which this browser remembers', async () => {
    panelOver([waiting()]);
    const approve = vi.spyOn(adminApi, 'approveIngredientNameDraft').mockResolvedValue(waiting());

    const press = await screen.findByRole('button', { name: spaced(`${texts.approve} · pl`) });
    await signed('Pavlo');
    await userEvent.click(press);

    expect(approve).toHaveBeenCalledExactlyOnceWith(waiting().id, 'pl', 'Pavlo');
    expect(window.localStorage.getItem('admin.reviewSignature')).toBe('Pavlo');
  });

  it('finds the signature kept from before, and works when the browser keeps nothing', async () => {
    window.localStorage.setItem('admin.reviewSignature', 'Ola');
    panelOver([waiting()]);
    expect(await screen.findByRole('textbox', { name: texts.signatureLabel })).toHaveValue('Ola');
    cleanup();

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    panelOver([waiting()]);
    await signed('Ania');

    expect(screen.getByRole('textbox', { name: texts.signatureLabel })).toHaveValue('Ania');
    expect(write).toHaveBeenCalled();
  });

  it('rejects with the reason written in the row, and asks for it in no window', async () => {
    panelOver([waiting()]);
    const prompt = vi.spyOn(window, 'prompt');
    const reject = vi.spyOn(adminApi, 'rejectIngredientNameDraft').mockResolvedValue(waiting());

    const press = await screen.findByRole('button', { name: spaced(`${texts.reject} · pl`) });
    await signed();
    await userEvent.type(
      screen.getByRole('textbox', { name: texts.decisionReason }),
      'Too general',
    );
    await userEvent.click(press);

    expect(reject).toHaveBeenCalledExactlyOnceWith(waiting().id, 'pl', 'Admin', 'Too general');
    expect(prompt).not.toHaveBeenCalled();
  });
});

describe('writing names again in the administrator’s panel', () => {
  const waiting = (over: Partial<IngredientNameDraft> = {}): IngredientNameDraft => ({
    ...anIngredientNameDraft(),
    localeReviews: [],
    ...over,
  });
  const running = { ...(idleRunner as object), status: 'running', total: 1 } as never;

  it('offers three runs with how many each takes on, and asks with the number first', async () => {
    panelOver([]);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const start = vi.spyOn(adminApi, 'startIngredientNamer').mockResolvedValue(running);
    const again = vi.spyOn(adminApi, 'regenerateIngredientNames').mockResolvedValue(running);
    await signed();

    await userEvent.click(
      await screen.findByRole('button', { name: spaced('Generate the missing · 12') }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: spaced('Generate the rejected again · 5') }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: spaced('Generate the unapproved again · 230') }),
    );

    expect(confirm.mock.calls.map(([question]) => plain(question))).toEqual([
      expect.stringContaining('names for 12 ingredients'),
      expect.stringContaining('in place of 5 rejected ones'),
      expect.stringContaining('in place of 230 that wait'),
    ]);
    expect(start).not.toHaveBeenCalled();
    expect(again).not.toHaveBeenCalled();
  });

  it('starts each run for what it says', async () => {
    panelOver([]);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const start = vi.spyOn(adminApi, 'startIngredientNamer').mockResolvedValue(idleRunner);
    const again = vi.spyOn(adminApi, 'regenerateIngredientNames').mockResolvedValue(idleRunner);
    await signed();
    await userEvent.type(screen.getByRole('textbox', { name: texts.bulkReason }), 'Too literal');

    await userEvent.click(
      await screen.findByRole('button', { name: spaced('Generate the missing', { start: true }) }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: spaced('Generate the rejected', { start: true }) }),
    );
    await userEvent.click(
      await screen.findByRole('button', {
        name: spaced('Generate the unapproved', { start: true }),
      }),
    );

    expect(start.mock.calls.map(([spec]) => spec)).toEqual([
      { scope: 'all-usda-missing' },
      { scope: 'rejected' },
    ]);
    expect(again).toHaveBeenCalledExactlyOnceWith({
      scope: 'unapproved',
      reviewedByLabel: 'Admin',
      reason: 'Too literal',
    });
  });

  it('wants a signature for the unapproved: they are rejected under it', async () => {
    panelOver([]);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const again = vi.spyOn(adminApi, 'regenerateIngredientNames');

    await userEvent.click(
      await screen.findByRole('button', {
        name: spaced('Generate the unapproved', { start: true }),
      }),
    );

    expect(confirm).not.toHaveBeenCalled();
    expect(again).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent(texts.signatureNeeded);
  });

  it('has nothing to press where there is nothing to write', async () => {
    panelOver([], {
      missing: 0,
      rejected: 0,
      pending: 0,
      unapproved: 0,
      approved: 0,
      withoutIngredient: 0,
    });

    expect(
      await screen.findByRole('button', { name: spaced('Generate the missing', { start: true }) }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: spaced('Generate the rejected', { start: true }) }),
    ).toBeDisabled();
    expect(
      screen.getByRole('button', { name: spaced('Generate the unapproved', { start: true }) }),
    ).toBeDisabled();
  });

  it('writes a row that waits anew with its reason, asking nothing when no person touched it', async () => {
    panelOver([waiting()]);
    const confirm = vi.spyOn(window, 'confirm');
    const again = vi.spyOn(adminApi, 'regenerateIngredientNames').mockResolvedValue(idleRunner);
    const press = await screen.findByRole('button', { name: texts.regenerate });
    await signed();
    await userEvent.type(
      screen.getByRole('textbox', { name: texts.decisionReason }),
      'Too general',
    );

    await userEvent.click(press);

    expect(confirm).not.toHaveBeenCalled();
    expect(again).toHaveBeenCalledExactlyOnceWith({
      scope: 'named',
      ids: [waiting().id],
      reviewedByLabel: 'Admin',
      reason: 'Too general',
    });
  });

  it.each([
    ['changed by hand', { edited: true }],
    [
      'approved in a language',
      {
        localeReviews: [
          {
            locale: 'en',
            action: 'APPROVE',
            byRole: 'ADMIN',
            reviewedByLabel: 'Admin',
            reason: null,
            reviewedAt: '2026-10-26T10:00:00.000Z',
          },
        ],
      },
    ],
  ] as [string, Partial<IngredientNameDraft>][])(
    'asks before writing anew a row %s, and leaves it when told no',
    async (_what, over) => {
      panelOver([waiting(over)]);
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      const again = vi.spyOn(adminApi, 'regenerateIngredientNames');
      const press = await screen.findByRole('button', { name: texts.regenerate });
      await signed();

      await userEvent.click(press);

      expect(confirm).toHaveBeenCalledExactlyOnceWith(texts.regenerateTouchedConfirm);
      expect(again).not.toHaveBeenCalled();
    },
  );

  it('says of a row that a person changed it', async () => {
    panelOver([waiting({ edited: true })]);

    expect(await screen.findByText(texts.editedMark)).toBeInTheDocument();
  });

  it('writes a rejected row anew by its ingredient, with no signature: nothing is rejected', async () => {
    panelOver([waiting({ status: 'REJECTED' })]);
    const start = vi.spyOn(adminApi, 'startIngredientNamer').mockResolvedValue(idleRunner);

    await userEvent.click(await screen.findByRole('button', { name: texts.regenerate }));

    expect(start).toHaveBeenCalledExactlyOnceWith({
      scope: 'specific-slugs',
      slugs: ['nuts-almonds-whole-raw'],
    });
    expect(screen.queryByRole('textbox', { name: texts.decisionReason })).toBeNull();
  });

  it.each(['APPROVED', 'SHIPPED'] as const)(
    'offers nothing of the kind for a row %s',
    async (status) => {
      panelOver([waiting({ status })]);

      await screen.findByText('Migdały');
      expect(screen.queryByRole('button', { name: texts.regenerate })).toBeNull();
    },
  );

  it('shows a replaced row as history, with nothing to press in it', async () => {
    panelOver([waiting({ status: 'REJECTED', replaced: true })]);

    expect(await screen.findByText(texts.replacedMark)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: texts.regenerate })).toBeNull();
    expect(screen.queryByRole('button', { name: spaced(`${texts.approve} · pl`) })).toBeNull();
    expect(screen.queryByRole('button', { name: texts.deleteAction })).toBeNull();
  });

  it('lists the names of the state chosen while a run went on once it is over, not of the one it began with', async () => {
    const status = vi.spyOn(adminApi, 'ingredientNamerStatus').mockResolvedValue(running);
    vi.spyOn(adminApi, 'shipConfig').mockReturnValue(new Promise(() => undefined));
    const list = vi.spyOn(adminApi, 'listIngredientNameDrafts').mockResolvedValue({
      items: [waiting()],
      page: 1,
      pageSize: 20,
      total: 1,
      totalPages: 1,
    } as never);
    shown(<IngredientPanel queue={QUEUE} />);
    await screen.findByRole('button', { name: texts.regenerate });
    await userEvent.click(screen.getByRole('button', { name: texts.statusApproved }));
    await waitFor(() => expect(list.mock.lastCall![0]).toMatchObject({ status: 'APPROVED' }));
    const before = list.mock.calls.length;

    status.mockResolvedValue(idleRunner);

    await waitFor(() => expect(list.mock.calls.length).toBeGreaterThan(before), { timeout: 3000 });
    expect(list.mock.lastCall![0]).toMatchObject({ status: 'APPROVED' });
  });

  it('offers no new run while one is going, and follows one that was going when it opened', async () => {
    const status = vi
      .spyOn(adminApi, 'ingredientNamerStatus')
      .mockResolvedValueOnce(running)
      .mockResolvedValue(idleRunner);
    vi.spyOn(adminApi, 'shipConfig').mockReturnValue(new Promise(() => undefined));
    vi.spyOn(adminApi, 'listIngredientNameDrafts').mockResolvedValue({
      items: [waiting()],
      page: 1,
      pageSize: 20,
      total: 1,
      totalPages: 1,
    } as never);

    shown(<IngredientPanel queue={QUEUE} />);

    expect(await screen.findByRole('button', { name: texts.regenerate })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: spaced('Generate the missing', { start: true }) }),
    ).toBeDisabled();
    await waitFor(() => expect(status.mock.calls.length).toBeGreaterThan(1), { timeout: 3000 });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: texts.regenerate })).toBeEnabled(),
    );
  });
});

describe('the allergens of a recipe draft in the administrator’s panel', () => {
  it('have their names in the language of the panel, and one it has no name for is shown as it came', () => {
    render(
      <NextIntlClientProvider locale="pl" messages={polish}>
        <ReviewSignature>
          <RecipeDraftRow
            draft={{ ...aRecipeDraft(), allergens: ['eggs', 'mustard', 'lupin'] }}
            onChanged={() => undefined}
          />
        </ReviewSignature>
      </NextIntlClientProvider>,
    );

    expect(screen.getByText('Alergeny: Jaja, Gorczyca, lupin')).toBeInTheDocument();
  });
});

describe('the text of a recipe draft in the administrator’s editor', () => {
  it('names the title and the description of each language by their labels', async () => {
    shown(<RecipeDraftRow draft={aRecipeDraft()} onChanged={() => undefined} />);
    await userEvent.click(screen.getByRole('button', { name: /Greek yogurt with almonds/ }));
    await userEvent.click(screen.getByRole('button', { name: texts.edit }));

    for (const [locale, title, description] of [
      ['en', 'Greek yogurt with almonds & honey', 'A quick snack.'],
      ['pl', 'Jogurt grecki z migdałami i miodem', 'Szybka przekąska.'],
    ]) {
      expect(
        screen.getByRole('textbox', { name: spaced(`${texts.titleLabel} · ${locale}`) }),
      ).toHaveValue(title);
      expect(
        screen.getByRole('textbox', { name: spaced(`${texts.descriptionLabel} · ${locale}`) }),
      ).toHaveValue(description);
    }
  });
});

describe('an edit of a draft in the administrator’s panel that was refused', () => {
  it.each([
    [
      'a recipe',
      'patchRecipeDraft',
      <RecipeDraftRow key="recipe" draft={aRecipeDraft()} onChanged={() => undefined} />,
    ],
    ['the name of an ingredient', 'patchIngredientNameDraft', null],
  ] as const)('takes its refusal with it once it is put aside (%s)', async (_of, patch, row) => {
    vi.spyOn(adminApi, patch).mockRejectedValue(
      new ApiClientError(0, 'NETWORK', 'Nothing answered.'),
    );
    if (row) shown(row);
    else panelOver([anIngredientNameDraft()]);
    if (row)
      await userEvent.click(screen.getByRole('button', { name: /Greek yogurt with almonds/ }));
    await userEvent.click(await screen.findByRole('button', { name: texts.edit }));
    await userEvent.click(screen.getByRole('button', { name: texts.save }));
    expect(await screen.findByText(messages.errors.NETWORK)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: texts.cancel }));

    expect(screen.queryByText(messages.errors.NETWORK)).toBeNull();
  });
});

describe('a draft a reviewer corrected while the administrator’s list was open', () => {
  /** A name nobody has decided on yet. */
  const waiting = (polish = 'Migdały'): IngredientNameDraft => ({
    ...anIngredientNameDraft(),
    suggestions: { name: { en: 'Almonds', pl: polish } },
    localeReviews: [],
  });

  it('is edited from the names its row shows, not from those the list was first read with', async () => {
    const list = panelOver([waiting()]);
    vi.spyOn(adminApi, 'approveIngredientNameDraft').mockResolvedValue(waiting());
    const patch = vi.spyOn(adminApi, 'patchIngredientNameDraft').mockResolvedValue(waiting());
    await signed();
    await screen.findByText('Almonds');
    // Another decision has the list read again, with the reviewer's word in it.
    list.mockResolvedValue({
      items: [waiting('Migdały całe')],
      page: 1,
      pageSize: 20,
      total: 1,
      totalPages: 1,
    } as never);
    await userEvent.click(decision(texts.approve, 'en'));
    await screen.findByText('Migdały całe');

    await userEvent.click(screen.getByRole('button', { name: texts.edit }));
    await userEvent.click(screen.getByRole('button', { name: texts.save }));

    expect(patch).toHaveBeenCalledExactlyOnceWith(waiting().id, {
      name: { en: 'Almonds', pl: 'Migdały całe' },
    });
  });

  it('is edited from the text of the recipe as it is now, and keeps what is being typed when it is read again', async () => {
    const row = (draft: RecipeDraft) => (
      <NextIntlClientProvider locale="en" messages={messages}>
        <ReviewSignature>
          <RecipeDraftRow draft={draft} onChanged={() => undefined} />
        </ReviewSignature>
      </NextIntlClientProvider>
    );
    const corrected = (title: string): RecipeDraft => ({
      ...aRecipeDraft(),
      titles: { ...aRecipeDraft().titles, pl: title },
    });
    const { rerender } = render(row(aRecipeDraft()));
    await userEvent.click(screen.getByRole('button', { name: /Greek yogurt with almonds/ }));
    rerender(row(corrected('Jogurt z prażonymi migdałami')));
    await userEvent.click(screen.getByRole('button', { name: texts.edit }));
    const title = screen.getByRole('textbox', { name: spaced(`${texts.titleLabel} · pl`) });
    expect(title).toHaveValue('Jogurt z prażonymi migdałami');

    await userEvent.type(title, ' i miodem');
    rerender(row(corrected('Jogurt z migdałami')));

    expect(title).toHaveValue('Jogurt z prażonymi migdałami i miodem');
  });
});

describe('the steps of a recipe draft in the administrator’s editor', () => {
  it('change in one language alone, and open again as the draft kept them', async () => {
    const kept: RecipeDraft = {
      ...aRecipeDraft(),
      steps: { en: ['Mix.'], pl: ['Posyp migdałami.', 'Podaj.'] },
    };
    const patch = vi.spyOn(adminApi, 'patchRecipeDraft').mockResolvedValue(kept);
    shown(<RecipeDraftRow draft={aRecipeDraft()} onChanged={() => undefined} />);
    await userEvent.click(screen.getByRole('button', { name: /Greek yogurt with almonds/ }));
    await userEvent.click(screen.getByRole('button', { name: texts.edit }));
    const stepsOf = (locale: string) =>
      within(screen.getByRole('group', { name: spaced(`${texts.stepsLabel} · ${locale}`) }));

    const polish = stepsOf('pl');
    await userEvent.click(polish.getByRole('button', { name: 'Add a step' }));
    await userEvent.type(polish.getByRole('textbox', { name: 'Step 2' }), 'Posyp migdałami.');
    await userEvent.click(polish.getByRole('button', { name: 'Move step 2 up' }));
    await userEvent.click(polish.getByRole('button', { name: 'Add a step' }));
    await userEvent.type(polish.getByRole('textbox', { name: 'Step 3' }), 'Podaj.');
    await userEvent.click(polish.getByRole('button', { name: 'Remove step 2' }));
    // One added and left empty is no step: the draft keeps the others.
    await userEvent.click(polish.getByRole('button', { name: 'Add a step' }));
    expect(
      stepsOf('en')
        .getAllByRole('textbox')
        .map((field) => (field as HTMLTextAreaElement).value),
    ).toEqual(['Mix.']);
    await userEvent.click(screen.getByRole('button', { name: texts.save }));

    expect(patch).toHaveBeenCalledExactlyOnceWith(
      aRecipeDraft().id,
      expect.objectContaining({
        steps: { en: ['Mix.'], pl: ['Posyp migdałami.', 'Podaj.', ''] },
      }),
      false,
    );
    await userEvent.click(await screen.findByRole('button', { name: texts.edit }));
    expect(
      stepsOf('pl')
        .getAllByRole('textbox')
        .map((field) => (field as HTMLTextAreaElement).value),
    ).toEqual(['Posyp migdałami.', 'Podaj.']);
  });
});

describe('the traits of a recipe draft in the administrator’s panel', () => {
  it('read as proposed where the draft has none, and a change of one sends that one alone', async () => {
    const patch = vi.spyOn(adminApi, 'patchRecipeDraft').mockResolvedValue(aRecipeDraft());
    shown(<RecipeDraftRow draft={aRecipeDraft()} onChanged={() => undefined} />);
    await userEvent.click(screen.getByRole('button', { name: /Greek yogurt with almonds/ }));

    // Each says which trait it is, and that it is the proposal.
    const proposed = (pattern: string, key: string) =>
      pattern.replace(`{${key}}`, texts.traitProposed);
    const taste = screen.getByRole('combobox', { name: texts.traitTaste });
    expect(taste).toHaveDisplayValue(proposed(texts.tasteOf, 'taste'));
    expect(screen.getByRole('combobox', { name: texts.traitForm })).toHaveDisplayValue(
      proposed(texts.formOf, 'form'),
    );
    expect(screen.getByRole('combobox', { name: texts.traitStarchBase })).toHaveDisplayValue(
      proposed(texts.starchBaseOf, 'base'),
    );
    await userEvent.selectOptions(taste, 'sweet');

    expect(patch).toHaveBeenCalledExactlyOnceWith(
      aRecipeDraft().id,
      { traits: { taste: 'sweet' } },
      false,
    );
  });

  it('show those it has, with no proposal left to choose', async () => {
    shown(
      <RecipeDraftRow
        draft={{
          ...aRecipeDraft(),
          traits: { taste: 'sweet', form: 'porridge_dessert', starchBase: 'none' },
        }}
        onChanged={() => undefined}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /Greek yogurt with almonds/ }));

    const form = screen.getByRole('combobox', { name: texts.traitForm });
    expect(form).toHaveValue('porridge_dessert');
    expect(
      [...form.querySelectorAll('option')].map((option) => option.getAttribute('value')),
    ).not.toContain('');
  });
});

describe('a recipe a user made, approved, in the administrator’s panel', () => {
  it('says before the press why it cannot go into the library, and offers no press', async () => {
    const draft = {
      ...aRecipeDraft(),
      source: 'AI_USER',
      status: 'APPROVED',
      localeReviews: [],
      libraryBlock: 'unknown-slug-at-ship: nuts-almonds-whole-raw',
    } as RecipeDraft;

    shown(<RecipeDraftRow draft={draft} onChanged={() => undefined} />);
    await userEvent.click(screen.getByRole('button', { name: /Greek yogurt with almonds/ }));

    expect(screen.getByRole('button', { name: texts.promoteButton })).toBeDisabled();
    expect(
      screen.getByText(
        `${messages.errors.DRAFT_NOT_SHIPPABLE} uses an ingredient the catalogue no longer has: nuts-almonds-whole-raw`,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(texts.promoteBlockedHint)).toBeInTheDocument();
  });

  it('goes into the library at a press when nothing stands in the way', async () => {
    const draft = {
      ...aRecipeDraft(),
      source: 'AI_USER',
      status: 'APPROVED',
      localeReviews: [],
      libraryBlock: null,
    } as RecipeDraft;

    shown(<RecipeDraftRow draft={draft} onChanged={() => undefined} />);
    await userEvent.click(screen.getByRole('button', { name: /Greek yogurt with almonds/ }));

    expect(screen.getByRole('button', { name: texts.promoteButton })).toBeEnabled();
    expect(screen.queryByText(texts.promoteBlockedHint)).toBeNull();
  });
});

describe('a shipped draft in the administrator’s panel', () => {
  const shipped = {
    ...aRecipeDraft(),
    status: 'SHIPPED',
    shippedAt: '2026-12-07T09:00:00.000Z',
    promotedRecipeId: '44444444-4444-4444-8444-444444444444',
  } as RecipeDraft;

  it('opens the recipe it became, where the recipe is changed, and edits nothing itself', async () => {
    const open = vi.fn();
    shown(<RecipeDraftRow draft={shipped} onChanged={() => undefined} onOpenRecipe={open} />);
    await userEvent.click(screen.getByRole('button', { name: /Greek yogurt with almonds/ }));

    expect(screen.getByText(texts.shippedHint)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: texts.edit })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: texts.openRecipe }));
    expect(open).toHaveBeenCalledWith('44444444-4444-4444-8444-444444444444');
  });

  it('offers no recipe to open when it shipped as a file', async () => {
    shown(
      <RecipeDraftRow
        draft={{ ...shipped, promotedRecipeId: null }}
        onChanged={() => undefined}
        onOpenRecipe={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: /Greek yogurt with almonds/ }));

    expect(screen.queryByRole('button', { name: texts.openRecipe })).toBeNull();
    expect(screen.queryByText(texts.shippedHint)).toBeNull();
  });
});
