// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { aPublicConfig } from '@/testing/public-config';
import messages from '../../../../messages/en.json';
import ConfirmEmailChangePage from './page';

const address = vi.hoisted(() => ({ query: 'token=a-token-from-the-mail' }));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(address.query),
}));

function open(query = 'token=a-token-from-the-mail') {
  address.query = query;
  const client = new QueryClient();
  client.setQueryData(['config'], aPublicConfig());
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>
        <ConfirmEmailChangePage />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
}

describe('the link that confirms a new address', () => {
  afterEach(() => vi.restoreAllMocks());

  it('waits for the answer, and gives the focus to what came of it, so that a screen reader says it', async () => {
    let answer = (): void => undefined;
    const post = vi.spyOn(api, 'post').mockReturnValue(
      new Promise((resolve) => {
        answer = () => resolve(undefined as never);
      }),
    );
    open();
    expect(
      screen.getByRole('heading', { level: 1, name: messages.auth.changeEmailTitle }),
    ).not.toHaveFocus();

    answer();

    await waitFor(() =>
      expect(
        screen.getByRole('heading', { level: 1, name: messages.auth.changeEmailSuccess }),
      ).toHaveFocus(),
    );
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/auth/confirm-email-change', {
      token: 'a-token-from-the-mail',
    });
  });

  it('says so where the link is no good', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new Error('gone'));
    open();

    await waitFor(() =>
      expect(
        screen.getByRole('heading', { level: 1, name: messages.auth.changeEmailFailed }),
      ).toHaveFocus(),
    );
    expect(screen.getByText(messages.auth.changeEmailFailedBody)).toBeInTheDocument();
  });

  it('asks nothing of the server without the code of the mail', () => {
    const post = vi.spyOn(api, 'post');
    open('');

    expect(
      screen.getByRole('heading', { level: 1, name: messages.auth.missingTokenTitle }),
    ).toBeVisible();
    expect(post).not.toHaveBeenCalled();
  });
});
