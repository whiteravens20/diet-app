// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { aPublicConfig } from '@/testing/public-config';
import messages from '../../../../messages/en.json';
import ForgotPasswordPage from './page';

function renderPage(emailEnabled: boolean) {
  const client = new QueryClient();
  client.setQueryData(
    ['config'],
    aPublicConfig({ email: { enabled: emailEnabled, confirmationUnlocksAi: false } }),
  );
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>
        <ForgotPasswordPage />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
}

describe('ForgotPasswordPage', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows the request form where email is configured', () => {
    renderPage(true);
    expect(screen.getByRole('textbox')).toHaveAttribute('name', 'email');
    expect(screen.getByRole('button', { name: 'Send reset link' })).toBeInTheDocument();
  });

  it('gives the focus to the word that the link was sent, which takes the place of the form and its button', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue(undefined as never);
    renderPage(true);
    await userEvent.type(screen.getByRole('textbox'), 'anna@example.test');
    await userEvent.click(screen.getByRole('button', { name: messages.auth.resetSubmit }));

    await waitFor(() =>
      expect(
        screen.getByRole('heading', { level: 1, name: messages.auth.resetSent }),
      ).toHaveFocus(),
    );
    expect(post).toHaveBeenCalledWith('/auth/password-reset/request', {
      email: 'anna@example.test',
    });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('says reset is unavailable where email is not configured', () => {
    renderPage(false);
    expect(screen.getByText(messages.auth.resetUnavailable)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/login');
  });
});
