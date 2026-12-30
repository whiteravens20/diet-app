// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminApi, type RecipeDraft } from '@/lib/admin-api';
import { wholeText } from '@/testing/spaces';
import messages from '../../../../messages/en.json';
import { RecipeDraftRow } from './recipe-draft-row';
import { ReviewSignature } from './review-signature';

const text = messages.admin.curation;

// The fields the row reads.
const DRAFT = {
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'yogurt-with-almonds',
  titles: { en: 'Yogurt with almonds' },
  descriptions: { en: 'A quick snack.' },
  steps: { en: ['Mix.'] },
  locales: ['en'],
  servings: 1,
  prepMinutes: 5,
  cookMinutes: 0,
  cuisine: null,
  traits: null,
  complexity: 'simple',
  caloriesPerServing: 320,
  proteinPerServing: 18,
  fatPerServing: 16,
  carbsPerServing: 24,
  allergens: ['dairy'],
  ingredients: [
    { slug: 'greek-yogurt', quantity: 170, unit: 'g' },
    { slug: 'almonds', quantity: 20, unit: 'g' },
  ],
  status: 'PENDING',
  source: 'AI',
  localeReviews: [],
  pastReviews: [],
} as unknown as RecipeDraft;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a recipe draft looked at before it is saved', () => {
  it('shows the allergens it would have, as it shows the figures', async () => {
    // The catalogue has come to say of the almonds that they are nuts since the draft was written.
    vi.spyOn(adminApi, 'patchRecipeDraft').mockResolvedValue({
      ...DRAFT,
      caloriesPerServing: 335,
      allergens: ['dairy', 'nuts'],
    });
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <ReviewSignature>
          <RecipeDraftRow draft={DRAFT} onChanged={() => undefined} />
        </ReviewSignature>
      </NextIntlClientProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: /^Yogurt with almonds/ }));
    await userEvent.click(screen.getByRole('button', { name: text.edit }));

    await userEvent.click(screen.getByRole('button', { name: text.recompute }));

    expect(await screen.findByText(wholeText('335 kcal · P 18g · F 16g · C 24g'))).toBeVisible();
    expect(screen.getByText('Allergens: Dairy, Nuts')).toBeVisible();
  });

  it('names the field of each number for those who do not see where it stands', async () => {
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <ReviewSignature>
          <RecipeDraftRow draft={DRAFT} onChanged={() => undefined} />
        </ReviewSignature>
      </NextIntlClientProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: /^Yogurt with almonds/ }));
    await userEvent.click(screen.getByRole('button', { name: text.edit }));

    for (const field of screen.getAllByRole('spinbutton')) expect(field).toHaveAccessibleName();
  });
});
