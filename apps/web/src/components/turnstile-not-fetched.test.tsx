// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import { aPublicConfig } from '@/testing/public-config';
import messages from '../../messages/en.json';
import { AuthForm } from './auth-form';

/** The script of Cloudflare's check, as it stands in the page. */
const scripts = () => document.querySelectorAll<HTMLScriptElement>('script[src*="turnstile"]');

const signingIn = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(
    ['config'],
    aPublicConfig({ turnstile: { enabled: true, siteKey: 'site-key' } }),
  );
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>
        <AuthForm mode="login" />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
};

afterEach(() => {
  scripts().forEach((script) => script.remove());
});

describe('signing in where the script of the check cannot be fetched', () => {
  it('says that it cannot, where the button would stay off without a word', async () => {
    signingIn();
    await waitFor(() => expect(scripts()).toHaveLength(1));

    fireEvent.error(scripts()[0]!);

    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('fetches it again for the next form', async () => {
    const { unmount } = signingIn();
    await waitFor(() => expect(scripts()).toHaveLength(1));
    const failed = scripts()[0]!;
    fireEvent.error(failed);
    unmount();

    signingIn();

    await waitFor(() => expect([...scripts()].some((script) => script !== failed)).toBe(true));
  });
});
