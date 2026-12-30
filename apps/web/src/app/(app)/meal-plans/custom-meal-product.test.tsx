// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '@diet-app/shared';
import { api } from '@/lib/api';
import { aPublicConfig } from '@/testing/public-config';
import { spaced, wholeText } from '@/testing/spaces';
import messages from '../../../../messages/en.json';
import { CustomMealModal } from './custom-meal-modal';

const text = messages.mealPlans;
const diary = messages.diary;

const MILK: Product = {
  id: '77777777-7777-4777-8777-777777777777',
  code: '5900512320359',
  source: 'open_food_facts',
  name: 'Milk 3.2%',
  brand: 'Dairy',
  pack: '1 l',
  unit: 'ml',
  packAmount: 1000,
  servingAmount: 250,
  per100: {
    calories: 60,
    protein: 3.2,
    fat: 3.2,
    carbs: 4.7,
    fiber: null,
    sugars: 4.7,
    salt: 0.1,
    saturatedFat: 2.1,
  },
  energyWorkedOut: false,
  alcoholByVolume: null,
  doubtful: false,
  correction: false,
  changedAt: '2026-08-28T14:32:51.000Z',
};
const without = (...figures: ('calories' | 'protein')[]): Product => ({
  ...MILK,
  per100: { ...MILK.per100, ...Object.fromEntries(figures.map((figure) => [figure, null])) },
});

const submitted = vi.fn();

/** The window on an instance with products, a search in it finding `found`. */
const opened = async (found: Product) => {
  vi.spyOn(api, 'get').mockImplementation((path: string) =>
    Promise.resolve(
      (path.startsWith('/products?') ? { items: [found], total: 1, more: false } : []) as never,
    ),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(
    ['config'],
    aPublicConfig({ products: { offered: true, lookups: false, alcohol: true } }),
  );
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>
        <CustomMealModal
          date="2026-01-05"
          meals={[]}
          onClose={() => undefined}
          onSubmit={submitted}
        />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  await userEvent.click(screen.getByRole('radio', { name: diary.kindProduct }));
  expect(screen.getByText(diary.pickProductFirst)).toBeInTheDocument();
  expect(submit()).toBeDisabled();
  await userEvent.type(screen.getByRole('searchbox'), 'milk');
  await userEvent.click(await screen.findByRole('button', { name: /^Milk 3\.2%/ }));
};
const submit = () => screen.getByRole('button', { name: text.customSubmit });
const amount = () => screen.getByRole('spinbutton', { name: spaced(`${diary.quantity} (ml)`) });
const sum = (line: string) => screen.getByText(wholeText(spaced(line)));

beforeEach(() => {
  submitted.mockReset();
});

describe('a product eaten as a meal of a day', () => {
  it('begins at a serving of it, adds up what the amount holds, and goes as that much of it', async () => {
    await opened(MILK);
    expect(amount()).toHaveValue(250);
    expect(
      sum('The meal adds to the day: 150 kcal · protein 8 g · fat 8 g · carbs 12 g.'),
    ).toBeInTheDocument();

    await userEvent.clear(amount());
    expect(screen.getByText(text.customTotalPendingChosen)).toBeInTheDocument();
    await userEvent.type(amount(), '500');
    expect(
      sum('The meal adds to the day: 300 kcal · protein 16 g · fat 16 g · carbs 24 g.'),
    ).toBeInTheDocument();
    await userEvent.click(submit());

    await waitFor(() => expect(submitted).toHaveBeenCalledOnce());
    expect(submitted.mock.calls[0]![0]).toMatchObject({
      mealType: 'lunch',
      of: { kind: 'product', productId: MILK.id, quantity: 500 },
    });
  });

  it('says that the rest is estimated where its label does not give it all', async () => {
    await opened(without('protein'));

    expect(
      sum(
        "The meal adds to the day: 150 kcal. The macronutrients left out are estimated from the day's target.",
      ),
    ).toBeInTheDocument();
    expect(submit()).toBeEnabled();
  });

  it('cannot be added where its label gives no energy, and is typed by its name instead', async () => {
    await opened(without('calories'));
    expect(screen.getByText(diary.productNoFiguresShort)).toBeInTheDocument();
    expect(submit()).toBeDisabled();

    await userEvent.click(screen.getByRole('button', { name: diary.productAsOwn }));

    expect(screen.getByRole('radio', { name: text.customKindTyped })).toBeChecked();
    expect(screen.getByRole('textbox', { name: text.customName })).toHaveValue('Milk 3.2%');
  });

  it('gives way to another one looked for, and is there again on coming back from another kind', async () => {
    await opened(MILK);
    await userEvent.clear(amount());
    await userEvent.type(amount(), '500');

    // Its amount is of what it was typed for: it begins at a serving again.
    await userEvent.click(screen.getByRole('radio', { name: diary.kindRecipe }));
    await userEvent.click(screen.getByRole('radio', { name: diary.kindProduct }));
    expect(amount()).toHaveValue(250);

    await userEvent.click(screen.getByRole('button', { name: diary.changePick }));
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
    expect(screen.getByText(diary.pickProductFirst)).toBeInTheDocument();
  });
});
