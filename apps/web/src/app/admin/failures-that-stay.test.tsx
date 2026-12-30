// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminApi, type AdminProducts } from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import messages from '../../../messages/en.json';
import { MissingLanguage } from './missing-language';
import { ProductsCard } from './products-card';
import { RecipeImport } from './recipe-import';

const text = messages.admin;
const silence = () => new ApiClientError(0, 'NETWORK', 'Nothing answered.');
const nothing = () => undefined;

const shown = (card: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {card}
    </NextIntlClientProvider>,
  );
const press = async (name: string) => userEvent.click(await screen.findByRole('button', { name }));
/** Failed once, and said; then gone through, and nothing of the failure is left on show. */
const saidAndGone = async (again: () => Promise<void>, over: () => void) => {
  expect(await screen.findByText(messages.errors.NETWORK)).toBeInTheDocument();
  await again();
  await waitFor(over);
  expect(screen.queryByText(messages.errors.NETWORK)).toBeNull();
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('what the panel said of a first try that failed goes once the second went through', () => {
  it('for a run that fills a language and is stopped', async () => {
    const running = { status: 'running', configured: true, processed: 1, total: 3 };
    vi.spyOn(adminApi, 'translationsStatus').mockResolvedValue(running as never);
    const stop = vi
      .spyOn(adminApi, 'stopTranslations')
      .mockRejectedValueOnce(silence())
      .mockResolvedValue(running as never);
    shown(<MissingLanguage onWritten={nothing} />);
    const { stop: name } = text.curation;
    await press(name);

    await saidAndGone(
      () => press(name),
      () => expect(stop).toHaveBeenCalledTimes(2),
    );
  });

  it('for the recipes an import refused, once they are forgotten', async () => {
    vi.spyOn(adminApi, 'importRejections').mockResolvedValue([
      {
        id: '11111111-1111-4111-8111-111111111111',
        batchId: 'imp-0',
        title: 'Garlic rice',
        sourceUrl: null,
        reasons: ['no-licence'],
        createdAt: '2026-10-12T08:00:00.000Z',
      },
    ]);
    vi.spyOn(adminApi, 'clearImportRejections')
      .mockRejectedValueOnce(silence())
      .mockResolvedValue(undefined);
    shown(<RecipeImport onImported={nothing} />);
    const { clearKept: name } = text.curation.import;
    await press(name);

    await saidAndGone(
      () => press(name),
      () => expect(screen.queryByText('Garlic rice')).toBeNull(),
    );
  });

  it('for the products the instance accepted, once they could be read', async () => {
    const product = {
      id: '99999999-9999-4999-8999-999999999999',
      code: '5900512320359',
      name: 'Waiting bread',
      brand: null,
      pack: null,
      unit: 'g' as const,
      packAmount: null,
      servingAmount: null,
      per100: {
        calories: 245,
        protein: 8,
        fat: 3,
        carbs: 45,
        fiber: null,
        sugars: null,
        salt: null,
        saturatedFat: null,
      },
      energyWorkedOut: false,
      alcoholByVolume: null,
      doubtful: false,
      changedAt: null,
      updatedAt: '2026-11-02T09:00:00.000Z',
    };
    vi.spyOn(adminApi, 'productQueue')
      .mockResolvedValueOnce({ items: [{ ...product, sentAt: product.updatedAt }], total: 1 })
      .mockResolvedValue({ items: [], total: 0 });
    vi.spyOn(adminApi, 'acceptProduct').mockResolvedValue(undefined);
    vi.spyOn(adminApi, 'acceptedProducts')
      .mockRejectedValueOnce(silence())
      .mockResolvedValue({
        items: [{ ...product, acceptedAt: product.updatedAt, acceptedBy: 'Anna', hasAuthor: true }],
        page: 1,
        totalPages: 1,
        total: 1,
      });
    const products: AdminProducts = {
      lookups: true,
      countries: ['poland'],
      held: { imported: 10, lookedUp: 0, accepted: 1, waiting: 1, unknownCodes: 0 },
      lookupsToday: 0,
      import: {
        status: 'done',
        startedAt: '2026-11-02T02:00:00.000Z',
        finishedAt: '2026-11-02T02:02:00.000Z',
        error: null,
        reason: null,
        countries: ['poland'],
        perCountry: { poland: 10 },
        read: 10,
        leftOut: { code: 0, name: 0, figures: 0 },
        added: 10,
        changed: 0,
        removed: 0,
      },
      askedAt: null,
      askAgainAt: null,
    };
    shown(<ProductsCard products={products} onChanged={nothing} />);
    await userEvent.click(screen.getByText(text.products.acceptedTitle));
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);

    // A product taken into the base has the list read again.
    await userEvent.click(screen.getByText(text.products.queueTitle));
    await saidAndGone(
      () => press(messages.productReview.accept),
      () => expect(screen.getByText(/Anna/)).toBeInTheDocument(),
    );
  });
});
