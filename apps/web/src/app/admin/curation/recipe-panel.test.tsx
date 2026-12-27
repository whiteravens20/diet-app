// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DraftRunnerState } from '@diet-app/shared';
import {
  adminApi,
  type RecipeDraft,
  type RecipeRunnerState,
  type ShipConfigDto,
} from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import messages from '../../../../messages/en.json';
import { RecipePanel } from './recipe-panel';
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

const RUN_IDLE: RecipeRunnerState = {
  ...IDLE,
  target: null,
  complexityCounts: { simple: 0, medium: 0, complex: 0 },
  mixDrift: false,
  lastRejectReason: null,
  lastRejectKey: null,
  lastRejectHead: null,
};

beforeEach(() => {
  vi.spyOn(adminApi, 'recipeGeneratorStatus').mockResolvedValue(RUN_IDLE);
  vi.spyOn(adminApi, 'listRecipeDrafts').mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    pageSize: 20,
  });
  vi.spyOn(adminApi, 'shipConfig').mockResolvedValue({
    modes: { local: { available: true }, bundle: { available: true } },
    instanceData: {
      writable: true,
      recipeFiles: 0,
      recipes: 0,
      names: 0,
      products: 0,
      version: null,
      waiting: { recipes: 0, names: 0, products: 0 },
      unreadable: [],
    },
    approvedCounts: { recipe: 0, ingredientName: 0 },
  } as ShipConfigDto);
  vi.spyOn(adminApi, 'translationsStatus').mockResolvedValue(IDLE);
  vi.spyOn(adminApi, 'importRejections').mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const shown = async () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ReviewSignature>
        <RecipePanel />
      </ReviewSignature>
    </NextIntlClientProvider>,
  );
  const generate = screen.getByRole('button', { name: text.generateRecipes });
  await vi.waitFor(() => expect(generate).toBeEnabled());
  return {
    generate,
    diets: within(screen.getByRole('group', { name: text.runDiets })),
    meals: within(screen.getByRole('group', { name: text.runMeals })),
    fill: screen.getByRole('checkbox', { name: text.fillCoverage }),
  };
};

describe('a run of recipe drafts started from the panel', () => {
  it('leaves its section open once it is over, where what it did is read', async () => {
    vi.spyOn(adminApi, 'startRecipeGenerator').mockResolvedValue({
      ...RUN_IDLE,
      status: 'running',
      total: 5,
    });
    const { generate } = await shown();
    const section = screen.getByRole('region', { name: text.runTitle });
    await userEvent.click(within(section).getByText(text.runTitle));
    vi.mocked(adminApi.recipeGeneratorStatus).mockResolvedValue({
      ...RUN_IDLE,
      status: 'done',
      note: 'coverage-reached',
    });
    await userEvent.click(generate);

    expect(
      await within(section).findByText(text.runNotes['coverage-reached'], undefined, {
        timeout: 5000,
      }),
    ).toBeInTheDocument();
    expect(section.querySelector('details')).toHaveAttribute('open');
  });

  it('lists the drafts of the state chosen while it went on once it is over, not of the one it began with', async () => {
    const running = { ...RUN_IDLE, status: 'running', total: 5 } as const;
    vi.spyOn(adminApi, 'startRecipeGenerator').mockResolvedValue(running);
    const { generate } = await shown();
    vi.mocked(adminApi.recipeGeneratorStatus).mockResolvedValue(running);
    await userEvent.click(generate);
    const list = vi.mocked(adminApi.listRecipeDrafts);
    await userEvent.click(screen.getByRole('button', { name: text.statusApproved }));
    await vi.waitFor(() => expect(list.mock.lastCall![0]).toMatchObject({ status: 'APPROVED' }));
    const before = list.mock.calls.length;

    vi.mocked(adminApi.recipeGeneratorStatus).mockResolvedValue({ ...RUN_IDLE, status: 'done' });

    await vi.waitFor(() => expect(list.mock.calls.length).toBeGreaterThan(before), {
      timeout: 5000,
    });
    expect(list.mock.lastCall![0]).toMatchObject({ status: 'APPROVED' });
  });

  it('writes as many as were typed, the number there before taken away first', async () => {
    const start = vi.spyOn(adminApi, 'startRecipeGenerator').mockResolvedValue(RUN_IDLE);
    const { generate } = await shown();
    const count = screen.getByRole('spinbutton', { name: text.recipeCount });

    await userEvent.type(count, '{Backspace}3');
    await userEvent.click(generate);

    expect(start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ count: 3 }));
  });

  it('is not said to lack a model while how things stand is not known', async () => {
    vi.mocked(adminApi.recipeGeneratorStatus).mockRejectedValue(
      new ApiClientError(0, 'NETWORK', 'Failed to fetch'),
    );
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <ReviewSignature>
          <RecipePanel />
        </ReviewSignature>
      </NextIntlClientProvider>,
    );

    expect(await screen.findByText(messages.errors.NETWORK)).toBeInTheDocument();
    expect(screen.queryByText(text.notConfigured)).toBeNull();
    expect(screen.getByRole('button', { name: text.generateRecipes })).toBeDisabled();
  });

  it('writes for the diets, meals, cuisine and way of cooking the administrator chose', async () => {
    const start = vi.spyOn(adminApi, 'startRecipeGenerator').mockResolvedValue(RUN_IDLE);
    const { generate, diets, meals } = await shown();

    await userEvent.click(diets.getByRole('checkbox', { name: 'Keto' }));
    await userEvent.click(diets.getByRole('checkbox', { name: 'Vegan' }));
    await userEvent.click(meals.getByRole('checkbox', { name: 'Breakfast' }));
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: text.runCuisine }),
      'Middle Eastern',
    );
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: text.runCookingMethod }),
      'Pan-fried',
    );
    await userEvent.click(generate);

    expect(start).toHaveBeenCalledExactlyOnceWith({
      count: 5,
      catalogueScope: 'curated',
      dietTags: ['keto', 'vegan'],
      mealTypes: ['breakfast'],
      // In words, which the run reads as the cuisine it tags its drafts with.
      cuisine: 'middle eastern',
      cookingMethod: 'pan_fried',
    });
  });

  it('leaves the diet, the meal, the cuisine and the way of cooking to the model when none is chosen', async () => {
    const start = vi.spyOn(adminApi, 'startRecipeGenerator').mockResolvedValue(RUN_IDLE);
    const { generate } = await shown();

    await userEvent.click(generate);

    expect(start).toHaveBeenCalledExactlyOnceWith({ count: 5, catalogueScope: 'curated' });
  });

  it('fills what the catalogue lacks only while no diet or meal is chosen, since it chooses the pair itself', async () => {
    const start = vi.spyOn(adminApi, 'startRecipeGenerator').mockResolvedValue(RUN_IDLE);
    const { generate, diets, meals, fill } = await shown();

    await userEvent.click(meals.getByRole('checkbox', { name: 'Breakfast' }));
    expect(fill).toBeDisabled();
    await userEvent.click(meals.getByRole('checkbox', { name: 'Breakfast' }));
    expect(fill).toBeEnabled();

    await userEvent.click(fill);
    expect(diets.getByRole('checkbox', { name: 'Keto' })).toBeDisabled();
    expect(meals.getByRole('checkbox', { name: 'Breakfast' })).toBeDisabled();
    await userEvent.click(generate);

    expect(start).toHaveBeenCalledExactlyOnceWith({
      count: 5,
      catalogueScope: 'curated',
      fillCoverage: true,
    });
  });
});

describe('the pages of the recipe drafts in the panel', () => {
  const drafted = (title: string) =>
    ({
      id: `11111111-1111-4111-8111-${title.replace(/\D/g, '').padStart(12, '0')}`,
      slug: title,
      titles: { en: title, pl: title },
      descriptions: { en: '', pl: '' },
      steps: { en: ['Mix.'], pl: ['Wymieszaj.'] },
      locales: ['en', 'pl'],
      servings: 1,
      mealTypes: ['snack'],
      dietTags: [],
      allergens: [],
      ingredients: [],
      complexity: 'simple',
      status: 'PENDING',
      source: 'AI_USER',
      localeReviews: [],
      pastReviews: [],
    }) as unknown as RecipeDraft;
  const paged = (items: RecipeDraft[], page: number, total: number) =>
    ({ items, page, pageSize: 25, total }) as never;

  it('give way to the last there is once the last draft of the last page is decided', async () => {
    let waiting = 26;
    vi.mocked(adminApi.listRecipeDrafts).mockImplementation(async ({ page = 1 } = {}) =>
      paged(
        page <= Math.ceil(waiting / 25) ? [drafted(`Dish of page ${page}`)] : [],
        page,
        waiting,
      ),
    );
    vi.spyOn(adminApi, 'rejectRecipeDrafts').mockImplementation(async (ids) => {
      waiting -= 1;
      return { rejected: [...ids], skipped: [] };
    });
    window.localStorage.clear();
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <ReviewSignature>
          <SignatureField />
          <RecipePanel />
        </ReviewSignature>
      </NextIntlClientProvider>,
    );
    await userEvent.type(screen.getByRole('textbox', { name: text.signatureLabel }), 'Admin');
    await userEvent.click(screen.getByRole('button', { name: text.source_AI_USER }));
    await screen.findByText('Dish of page 1');
    await userEvent.click(screen.getByRole('button', { name: text.next }));
    await screen.findByText('Dish of page 2');

    await userEvent.click(screen.getByRole('button', { name: /^Reject the/ }));

    expect(await screen.findByText('Dish of page 1')).toBeInTheDocument();
    expect(screen.queryByText(text.empty)).toBeNull();
    window.localStorage.clear();
  });

  it('show the drafts of the state chosen last, whichever answer comes last', async () => {
    await shown();
    let late: (read: never) => void = () => undefined;
    vi.mocked(adminApi.listRecipeDrafts).mockImplementation(({ status } = {}) =>
      status === 'APPROVED'
        ? new Promise((resolve) => {
            late = resolve as (read: never) => void;
          })
        : Promise.resolve(paged([drafted('Dish 2')], 1, 1)),
    );
    await userEvent.click(screen.getByRole('button', { name: text.statusApproved }));
    await userEvent.click(screen.getByRole('button', { name: text.statusRejected }));
    await screen.findByText('Dish 2');

    await act(async () => late(paged([drafted('Dish 1')], 1, 1)));

    expect(screen.getByText('Dish 2')).toBeInTheDocument();
    expect(screen.queryByText('Dish 1')).toBeNull();
  });
});
