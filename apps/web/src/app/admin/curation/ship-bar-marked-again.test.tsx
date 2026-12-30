// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminApi, type ShipConfigDto } from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import messages from '../../../../messages/en.json';
import { ShipBar } from './ship-bar';

const text = messages.admin.curation;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('drafts of a file marked as shipped at the second try', () => {
  it('leave nothing of the first on show', async () => {
    vi.spyOn(adminApi, 'shipConfig').mockResolvedValue({
      approvedCounts: { recipe: 1, ingredientName: 0 },
    } as ShipConfigDto);
    vi.spyOn(adminApi, 'ship').mockResolvedValue({
      mode: 'bundle',
      kind: 'recipe',
      batchId: 'b1',
      draftIds: ['d1'],
      skipped: [],
      fileName: 'recipes.json',
      content: {},
    });
    vi.spyOn(adminApi, 'shipMarkShipped')
      .mockRejectedValueOnce(new ApiClientError(0, 'NETWORK', 'Nothing answered.'))
      .mockResolvedValue({ updated: 1 });
    const onShipped = vi.fn();
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <ShipBar kind="recipe" onShipped={onShipped} listRead={0} />
      </NextIntlClientProvider>,
    );
    await userEvent.click(await screen.findByRole('button', { name: text.shipMore }));
    await userEvent.click(screen.getByRole('button', { name: text.shipModeBundle }));
    await userEvent.click(await screen.findByRole('button', { name: text.shipBundleMarkShipped }));
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);

    await userEvent.click(screen.getByRole('button', { name: text.shipBundleMarkShipped }));

    await waitFor(() => expect(onShipped).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
