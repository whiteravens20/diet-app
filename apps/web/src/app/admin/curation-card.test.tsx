// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminApi, type AdminOverview } from '@/lib/admin-api';
import { spaced } from '@/testing/spaces';
import messages from '../../../messages/en.json';
import { CurationCard } from './curation-card';
import type { Kind } from './curation/shared';

const text = messages.admin.curation;

/** What waits in each queue. The names a run may take on, and those without an ingredient, are no part of it. */
const WAITING: AdminOverview = {
  names: {
    missing: 900,
    rejected: 5,
    pending: 230,
    unapproved: 229,
    approved: 2,
    withoutIngredient: 0,
  },
  recipes: { pending: 3, approved: 4 },
  mirror: { state: 'off', failure: null, checkedAt: null, pushedAt: null, copy: null },
};

const NONE = { items: [], total: 0, page: 1, pageSize: 25 };

/** The same function from one render to the next, as the panel gives it: a new one has the lists read again. */
const queueChanged = () => undefined;

/** The card as the panel holds it: a tab pressed is the tab on show. */
function Panel({ first, overview }: { first: Kind; overview: AdminOverview | null }) {
  const [kind, setKind] = useState(first);
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <CurationCard
        kind={kind}
        onKindChange={setKind}
        overview={overview}
        onQueueChanged={queueChanged}
      />
    </NextIntlClientProvider>
  );
}

const tab = (name: string) => screen.getByRole('button', { name: spaced(name) });

describe('the queue of drafts in the administrator’s panel', () => {
  const names = vi.spyOn(adminApi, 'listIngredientNameDrafts');
  const recipes = vi.spyOn(adminApi, 'listRecipeDrafts');

  beforeEach(() => {
    names.mockResolvedValue(NONE);
    recipes.mockResolvedValue(NONE);
    // How the runs stand and what waits to be shipped is not looked at here: the answers do not come.
    for (const call of [
      'ingredientNamerStatus',
      'recipeGeneratorStatus',
      'translationsStatus',
      'importRejections',
      'shipConfig',
    ] as const)
      vi.spyOn(adminApi, call).mockReturnValue(new Promise<never>(() => undefined));
  });

  afterEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it('says how many wait of each kind, to the eye and to a screen reader', () => {
    render(<Panel first="ingredient-names" overview={WAITING} />);

    // Names that wait, that were rejected with none in their place, and that were approved and not shipped.
    expect(tab(`${text.kindIngredients}, 237 wait`)).toHaveAttribute('aria-pressed', 'true');
    expect(tab(`${text.kindRecipes}, 7 wait`)).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows no count until it is read, and none where nothing waits', () => {
    const { unmount } = render(<Panel first="recipes" overview={null} />);
    expect(tab(text.kindIngredients)).toBeInTheDocument();
    expect(tab(text.kindRecipes)).toHaveAttribute('aria-pressed', 'true');
    unmount();

    render(
      <Panel first="recipes" overview={{ ...WAITING, recipes: { pending: 0, approved: 0 } }} />,
    );
    expect(tab(text.kindRecipes)).toBeInTheDocument();
  });

  it('reads the drafts of a kind once it is opened, and no sooner', async () => {
    render(<Panel first="ingredient-names" overview={WAITING} />);
    await waitFor(() => expect(names).toHaveBeenCalledOnce());
    expect(recipes).not.toHaveBeenCalled();

    await userEvent.click(tab(`${text.kindRecipes}, 7 wait`));

    await waitFor(() => expect(recipes).toHaveBeenCalledOnce());
    expect(await screen.findByText(text.emptyRecipes)).toBeVisible();
    expect(screen.getByText(text.empty)).not.toBeVisible();
  });

  it('has each list as it was left, its state chosen, on coming back to it', async () => {
    render(<Panel first="ingredient-names" overview={WAITING} />);
    await userEvent.click(screen.getByRole('button', { name: text.statusRejected }));
    await waitFor(() =>
      expect(names).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'REJECTED' })),
    );

    await userEvent.click(tab(`${text.kindRecipes}, 7 wait`));
    await waitFor(() =>
      expect(recipes).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'PENDING' })),
    );
    await userEvent.click(tab(`${text.kindIngredients}, 237 wait`));

    expect(names).toHaveBeenCalledTimes(2);
    expect(names).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'REJECTED' }));
  });

  it('has one signature for both kinds, and says of each what is done with it', async () => {
    render(<Panel first="ingredient-names" overview={WAITING} />);
    const signature = screen.getByRole('textbox', { name: text.signatureLabel });
    await userEvent.type(signature, 'Admin');
    expect(screen.getByText(text.explain)).toBeInTheDocument();

    await userEvent.click(tab(`${text.kindRecipes}, 7 wait`));

    expect(screen.getByText(text.explainRecipes)).toBeInTheDocument();
    expect(screen.queryByText(text.explain)).toBeNull();
    expect(screen.getByRole('textbox', { name: text.signatureLabel })).toHaveValue('Admin');
    expect(within(document.body).getAllByLabelText(text.signatureLabel)).toHaveLength(1);
  });
});
