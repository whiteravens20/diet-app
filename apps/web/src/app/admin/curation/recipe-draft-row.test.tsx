// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RecipeDraft } from '@diet-app/shared';
import { adminApi } from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import { PANEL_KEYS } from '@/lib/session';
import { spaced, wholeText } from '@/testing/spaces';
import messages from '../../../../messages/en.json';
import { RecipeDraftRow } from './recipe-draft-row';
import { ReviewSignature, SignatureField } from './review-signature';

const text = messages.admin.curation;

const DRAFT: RecipeDraft = {
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'yogurt-with-almonds',
  titles: { en: 'Yogurt with almonds', pl: 'Jogurt z migdałami' },
  descriptions: { en: 'A quick snack.', pl: 'Szybka przekąska.' },
  steps: { en: ['Mix.'], pl: ['Wymieszaj.'] },
  locales: ['en', 'pl'],
  servings: 1,
  mealTypes: ['snack'],
  dietTags: [],
  prepMinutes: 5,
  cookMinutes: 0,
  difficulty: 'easy',
  cuisine: 'greek',
  traits: { taste: 'sweet', form: 'porridge_dessert', starchBase: 'none' },
  complexity: 'simple',
  caloriesPerServing: 320,
  proteinPerServing: 18,
  fatPerServing: 16,
  carbsPerServing: 24,
  allergens: ['dairy'],
  ingredients: [
    { slug: 'greek-yogurt', quantity: 170, unit: 'g' },
    { slug: 'almonds', quantity: 20, unit: 'g', note: 'chopped' },
    { slug: 'honey', quantity: 10.5, unit: 'g' },
  ],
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
  localeReviews: [],
  pastReviews: [],
};

const button = (name: string) => screen.getByRole('button', { name: spaced(name) });

/** The row of a draft, opened, and what it says once the draft was changed. */
const opened = async (draft: Partial<RecipeDraft> = {}) => {
  const changed = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ReviewSignature>
        <SignatureField />
        <RecipeDraftRow draft={{ ...DRAFT, ...draft }} onChanged={changed} />
      </ReviewSignature>
    </NextIntlClientProvider>,
  );
  await userEvent.click(screen.getByRole('button', { name: /^Yogurt with almonds/ }));
  return changed;
};

/** The same, with its fields open to be changed. */
const edited = async (draft: Partial<RecipeDraft> = {}) => {
  const changed = await opened(draft);
  await userEvent.click(button(text.edit));
  return changed;
};

/** The fields of numbers in the order the editor has them: servings, minutes, then an amount of each ingredient. */
const numbers = () => screen.getAllByRole<HTMLInputElement>('spinbutton');

const write = async (field: HTMLElement, value: string) => {
  await userEvent.clear(field);
  await userEvent.type(field, value);
};

const figures = (line: string) => screen.queryByText(wholeText(line));

beforeEach(() => {
  window.localStorage.setItem(PANEL_KEYS.reviewSignature, 'Admin');
});

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('a recipe draft read in the administrator’s panel', () => {
  it('is called by the name it has, where a user wrote it in another language than English', () => {
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <ReviewSignature>
          <RecipeDraftRow
            draft={{
              ...DRAFT,
              source: 'AI_USER',
              locales: ['pl'],
              titles: { pl: 'Jogurt z migdałami' },
              descriptions: { pl: 'Szybka przekąska.' },
              steps: { pl: ['Wymieszaj.'] },
            }}
            onChanged={vi.fn()}
          />
        </ReviewSignature>
      </NextIntlClientProvider>,
    );

    const name = screen.getByText('Jogurt z migdałami');
    expect(name).toHaveAttribute('lang', 'pl');
    // A single letter does not end a line: it stays with the word after it.
    expect(name.textContent).toBe('Jogurt z\u00a0migdałami');
    expect(screen.getByText('Szybka przekąska.')).toHaveAttribute('lang', 'pl');
  });

  it('says whether it is open to somebody who does not see it', async () => {
    await opened();
    const head = screen.getByRole('button', { name: /^Yogurt with almonds/, expanded: true });

    await userEvent.click(head);

    expect(head).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Mix.')).toBeNull();
  });

  it('says each amount as numbers are written in the language of the panel, with its note', async () => {
    await opened();

    expect(screen.getAllByRole('listitem').map((line) => line.textContent)).toEqual(
      expect.arrayContaining([
        'greek-yogurt — 170 g',
        'almonds — 20 g (chopped)',
        'honey — 10.5 g',
      ]),
    );
  });

  it('says where a recipe taken in from elsewhere is from and under which licence, with no link to press', async () => {
    await opened({
      provenanceUrl: 'https://recipes.example.org/yogurt',
      provenanceLicense: 'CC-BY-4.0',
    });

    expect(
      screen.getByText(
        wholeText('Taken in from https://recipes.example.org/yogurt · licence: CC-BY-4.0'),
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('a recipe draft changed in the administrator’s panel', () => {
  it('is looked at with the new figures before it is saved', async () => {
    const patch = vi
      .spyOn(adminApi, 'patchRecipeDraft')
      .mockResolvedValue({ ...DRAFT, caloriesPerServing: 415, proteinPerServing: 21 });
    const changed = await edited();

    await write(numbers()[4]!, '35');
    await userEvent.click(button(text.recompute));

    expect(await screen.findByText(wholeText('415 kcal · P 21g · F 16g · C 24g'))).toBeVisible();
    // A look alone: the draft is asked for as it would be, and the list is not read again.
    expect(patch).toHaveBeenCalledExactlyOnceWith(
      DRAFT.id,
      expect.objectContaining({
        ingredients: [
          { slug: 'greek-yogurt', quantity: 170, unit: 'g' },
          { slug: 'almonds', quantity: 35, unit: 'g', note: 'chopped' },
          { slug: 'honey', quantity: 10.5, unit: 'g' },
        ],
      }),
      true,
    );
    expect(changed).not.toHaveBeenCalled();
  });

  it('says why it cannot be looked at, keeps what was typed, and says no more of it once it can', async () => {
    vi.spyOn(adminApi, 'patchRecipeDraft')
      .mockRejectedValueOnce(
        new ApiClientError(400, 'DRAFT_INVALID', 'No.', undefined, undefined, {
          problems: [{ path: 'cookMinutes', rule: 'time-out-of-range' }],
        }),
      )
      .mockResolvedValue({ ...DRAFT, caloriesPerServing: 325 });
    await edited();

    await write(numbers()[2]!, '900');
    await userEvent.click(button(text.recompute));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not saved. Cooking time: must be a whole number of minutes from 0 to 480',
    );
    expect(numbers()[2]).toHaveValue(900);
    expect(figures('320 kcal · P 18g · F 16g · C 24g')).toBeVisible();

    await write(numbers()[2]!, '90');
    await userEvent.click(button(text.recompute));
    expect(await screen.findByText(wholeText('325 kcal · P 18g · F 16g · C 24g'))).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is saved whole, with every field that was changed, and the list is read again', async () => {
    const patch = vi.spyOn(adminApi, 'patchRecipeDraft').mockResolvedValue(DRAFT);
    const changed = await edited();

    await write(
      screen.getByRole('textbox', { name: spaced(`${text.descriptionLabel} · pl`) }),
      'Przekąska na szybko.',
    );
    const [servings, preparing, cooking, yogurt] = numbers();
    await write(servings!, '2');
    await write(preparing!, '7');
    await write(cooking!, '3');
    await write(yogurt!, '180.5');
    await userEvent.click(button(text.save));

    await waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(patch).toHaveBeenCalledExactlyOnceWith(
      DRAFT.id,
      {
        titles: DRAFT.titles,
        descriptions: { en: 'A quick snack.', pl: 'Przekąska na szybko.' },
        steps: DRAFT.steps,
        servings: 2,
        prepMinutes: 7,
        cookMinutes: 3,
        ingredients: [
          { slug: 'greek-yogurt', quantity: 180.5, unit: 'g' },
          ...DRAFT.ingredients.slice(1),
        ],
      },
      false,
    );
    expect(screen.queryByRole('button', { name: text.save })).toBeNull();
  });

  it('is as it was once the changes are put aside, its figures too', async () => {
    vi.spyOn(adminApi, 'patchRecipeDraft').mockResolvedValue({ ...DRAFT, caloriesPerServing: 640 });
    const changed = await edited();
    await write(numbers()[3]!, '340');
    await userEvent.click(button(text.recompute));
    await screen.findByText(wholeText('640 kcal · P 18g · F 16g · C 24g'));

    await userEvent.click(button(text.cancel));

    expect(figures('320 kcal · P 18g · F 16g · C 24g')).toBeVisible();
    await userEvent.click(button(text.edit));
    expect(numbers()[3]).toHaveValue(170);
    expect(changed).not.toHaveBeenCalled();
  });
});

describe('a draft of a recipe a user made, in the administrator’s panel', () => {
  it('takes changes of its text alone: its numbers are locked and are not sent', async () => {
    const patch = vi.spyOn(adminApi, 'patchRecipeDraft').mockResolvedValue(DRAFT);
    await edited({ source: 'AI_USER' });

    for (const field of numbers()) expect(field).toBeDisabled();
    expect(button(text.recompute)).toBeDisabled();
    await write(
      screen.getByRole('textbox', { name: spaced(`${text.titleLabel} · en`) }),
      'Yogurt, almonds and honey',
    );
    await userEvent.click(button(text.save));

    expect(patch).toHaveBeenCalledExactlyOnceWith(
      DRAFT.id,
      {
        titles: { en: 'Yogurt, almonds and honey', pl: 'Jogurt z migdałami' },
        descriptions: DRAFT.descriptions,
        steps: DRAFT.steps,
      },
      false,
    );
  });
});

describe('a decision on a recipe draft in the administrator’s panel', () => {
  it('approves it in one language, under the signature', async () => {
    const approve = vi.spyOn(adminApi, 'approveRecipeDraft').mockResolvedValue(DRAFT);
    const changed = await opened();

    await userEvent.click(button(`${text.approve} · pl`));

    await waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(approve).toHaveBeenCalledExactlyOnceWith(DRAFT.id, 'pl', 'Admin');
  });

  it('rejects it in one language with the reason that was written, which goes once it was taken', async () => {
    const reject = vi.spyOn(adminApi, 'rejectRecipeDraft').mockResolvedValue(DRAFT);
    await opened();
    const reason = screen.getByRole('textbox', { name: text.rejectReason });

    await userEvent.type(reason, '  Too little protein. ');
    await userEvent.click(button(`${text.reject} · en`));

    await waitFor(() => expect(reason).toHaveValue(''));
    expect(reject).toHaveBeenCalledExactlyOnceWith(DRAFT.id, 'en', 'Admin', 'Too little protein.');
  });

  it('keeps the reason when the rejection did not go through, and says why', async () => {
    vi.spyOn(adminApi, 'rejectRecipeDraft').mockRejectedValue(
      new ApiClientError(0, 'NETWORK', 'Nothing answered.'),
    );
    const changed = await opened();
    const reason = screen.getByRole('textbox', { name: text.rejectReason });

    await userEvent.type(reason, 'Too little protein.');
    await userEvent.click(button(`${text.reject} · en`));

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(reason).toHaveValue('Too little protein.');
    expect(changed).not.toHaveBeenCalled();
  });

  it('needs no reason, and sends none where none was written', async () => {
    const reject = vi.spyOn(adminApi, 'rejectRecipeDraft').mockResolvedValue(DRAFT);
    await opened();

    await userEvent.click(button(`${text.reject} · pl`));

    expect(reject).toHaveBeenCalledExactlyOnceWith(DRAFT.id, 'pl', 'Admin', undefined);
  });

  it('is not taken without a signature', async () => {
    window.localStorage.clear();
    const approve = vi.spyOn(adminApi, 'approveRecipeDraft');
    const reject = vi.spyOn(adminApi, 'rejectRecipeDraft');
    await opened();

    await userEvent.click(button(`${text.approve} · en`));
    await userEvent.click(button(`${text.reject} · en`));

    expect(screen.getByRole('alert')).toHaveTextContent(text.signatureNeeded);
    expect(approve).not.toHaveBeenCalled();
    expect(reject).not.toHaveBeenCalled();
  });
});

describe('what cannot be taken back on a recipe draft in the administrator’s panel', () => {
  const READY: Partial<RecipeDraft> = { source: 'AI_USER', status: 'APPROVED', libraryBlock: null };

  it.each([
    ['deleting it', text.deleteAction, text.deleteConfirm, 'deleteRecipeDraft', {}],
    [
      'putting it into the library',
      text.promoteButton,
      text.promoteConfirm,
      'promoteRecipeDraft',
      READY,
    ],
  ] as const)(
    'asks before %s, and does it only at a yes',
    async (_what, name, question, call, draft) => {
      const done = vi.spyOn(adminApi, call).mockResolvedValue(DRAFT as never);
      const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
      const changed = await opened(draft);

      await userEvent.click(button(name));
      expect(ask).toHaveBeenLastCalledWith(question);
      expect(done).not.toHaveBeenCalled();

      await userEvent.click(button(name));
      await waitFor(() => expect(changed).toHaveBeenCalledOnce());
      expect(done).toHaveBeenCalledExactlyOnceWith(DRAFT.id);
    },
  );
});

describe('what a recipe draft is filed under, in the administrator’s panel', () => {
  it('is its slug, changed alone and only for another', async () => {
    const patch = vi.spyOn(adminApi, 'patchRecipeDraft').mockResolvedValue(DRAFT);
    const ask = vi.spyOn(window, 'prompt');
    await opened();

    // Put aside, left empty and left as it was: nothing to change.
    for (const answer of [null, '  ', DRAFT.slug]) {
      ask.mockReturnValueOnce(answer);
      await userEvent.click(button(text.changeSlug));
    }
    expect(ask).toHaveBeenLastCalledWith(text.slugPrompt, DRAFT.slug);
    expect(patch).not.toHaveBeenCalled();

    ask.mockReturnValueOnce(' yogurt-almonds-honey ');
    await userEvent.click(button(text.changeSlug));
    expect(patch).toHaveBeenCalledExactlyOnceWith(
      DRAFT.id,
      { slug: 'yogurt-almonds-honey' },
      false,
    );
  });

  it.each([
    ['another cuisine', text.cuisine, 'italian', { cuisine: 'italian' }],
    ['no cuisine', text.cuisine, '', { cuisine: null }],
    ['another form', text.traitForm, 'soup', { traits: { form: 'soup' } }],
    ['another base', text.traitStarchBase, 'rice', { traits: { starchBase: 'rice' } }],
  ] as const)('is %s, which goes alone', async (_what, list, value, sent) => {
    const patch = vi.spyOn(adminApi, 'patchRecipeDraft').mockResolvedValue(DRAFT);
    const changed = await opened();

    await userEvent.selectOptions(screen.getByRole('combobox', { name: list }), value);

    await waitFor(() => expect(changed).toHaveBeenCalledOnce());
    expect(patch).toHaveBeenCalledExactlyOnceWith(DRAFT.id, sent, false);
  });
});
