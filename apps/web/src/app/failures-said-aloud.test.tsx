// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminApi } from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import { reviewApi } from '@/lib/review-api';
import messages from '../../messages/en.json';
import { AdminPanel } from './admin/admin-panel';
import { UsdaImportCard } from './admin/usda-import-card';
import { ReviewQueue } from './review/review-queue';
import { ReviewSurface } from './review/review-surface';

const unreached = () => Promise.reject(new ApiClientError(0, 'NETWORK', 'Failed to fetch'));

vi.mock('@/lib/use-config', () => ({ useConfig: () => ({ data: undefined }) }));

describe('a failure a page of the administrator or a reviewer comes to', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each<[string, () => ReactElement, RegExp]>([
    [
      'a run of the import of foods that ended in one',
      () => {
        vi.spyOn(adminApi, 'usdaImportStatus').mockResolvedValue({
          status: 'error',
          errorReason: 'key_refused',
          error: 'FDC API 403 on page 1',
        } as never);
        return <UsdaImportCard onFinished={() => Promise.resolve()} />;
      },
      /^The food database refused the key\./,
    ],
    [
      'the panel cannot be reached',
      () => {
        vi.spyOn(adminApi, 'status').mockImplementation(unreached);
        return <AdminPanel />;
      },
      new RegExp(messages.admin.unreachable),
    ],
    [
      "the reviewer's page cannot be reached",
      () => {
        vi.spyOn(reviewApi, 'status').mockImplementation(unreached);
        return <ReviewSurface />;
      },
      new RegExp(messages.review.unreachable),
    ],
    [
      'the queue of a reviewer cannot be read',
      () => {
        vi.spyOn(reviewApi, 'listRecipeSlices').mockImplementation(unreached);
        return <ReviewQueue locale="pl" kind="recipe" />;
      },
      new RegExp(messages.errors.NETWORK),
    ],
  ])('is said aloud: %s', async (_what, page, said) => {
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        {page()}
      </NextIntlClientProvider>,
    );

    const failure = await screen.findByText(said);

    expect(failure.closest('[role="alert"], [role="status"]')).not.toBeNull();
  });
});
