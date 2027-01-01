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

  it('says so as well where a content blocker answers with an empty file, which loads', async () => {
    signingIn();
    await waitFor(() => expect(scripts()).toHaveLength(1));
    const empty = scripts()[0]!;

    fireEvent.load(empty);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.auth.checkNotLoaded);
    // Asked for again, it is fetched anew: the empty one says nothing more.
    fireEvent.click(screen.getByRole('button', { name: messages.common.retry }));
    await waitFor(() => expect([...scripts()].some((script) => script !== empty)).toBe(true));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the keyboard at the check when it is asked for again, whatever comes of it', async () => {
    signingIn();
    await waitFor(() => expect(scripts()).toHaveLength(1));
    const first = scripts()[0]!;
    fireEvent.error(first);
    const retry = await screen.findByRole('button', { name: messages.common.retry });
    const check = screen.getByRole('alert').parentElement!;
    retry.focus();

    fireEvent.click(retry);

    await waitFor(() => expect([...scripts()].some((script) => script !== first)).toBe(true));
    expect(retry).not.toBeInTheDocument();
    expect(check).toHaveFocus();
    fireEvent.error(scripts()[0]!);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(check).toHaveFocus();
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
