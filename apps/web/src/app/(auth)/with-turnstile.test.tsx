// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { session } from '@/lib/session';
import { aPublicConfig } from '@/testing/public-config';
import messages from '../../../messages/en.json';
import ForgotPasswordPage from './forgot-password/page';
import LoginPage from './login/page';
import RegisterPage from './register/page';

const text = messages.auth;
const solved = vi.hoisted(() => ({ times: 0 }));
// The check itself is Cloudflare's: here a button that passes it, with another token each time it is drawn anew.
vi.mock('@/components/turnstile-widget', () => ({
  TurnstileWidget: ({
    siteKey,
    onToken,
  }: {
    siteKey: string;
    onToken: (token: string) => void;
  }) => (
    <button type="button" onClick={() => onToken(`token-${(solved.times += 1)}`)}>
      check of {siteKey}
    </button>
  ),
}));

const post = vi.spyOn(api, 'post');
const load = vi.spyOn(session, 'load');

const shown = (page: ReactNode, turnstile = true) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(
    ['config'],
    aPublicConfig({
      turnstile: { enabled: turnstile, siteKey: turnstile ? 'site-key' : null },
      email: { enabled: true, confirmationUnlocksAi: false },
    }),
  );
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>{page}</QueryClientProvider>
    </NextIntlClientProvider>,
  );
};

beforeEach(() => {
  solved.times = 0;
  load.mockReset().mockReturnValue();
  vi.spyOn(session, 'begin').mockReturnValue();
  vi.spyOn(session, 'exists').mockReturnValue(false);
  post
    .mockReset()
    .mockRejectedValueOnce(new ApiClientError(503, 'SERVER_BUSY', 'The server is busy.'))
    .mockResolvedValue({ user: {}, tokens: {}, sessionId: 's1' });
});

const FORMS: [string, ReactNode, Record<string, string>, submit: string, address: string][] = [
  [
    'signing in',
    <LoginPage key="p" />,
    { [text.email]: 'alex@example.test', [text.password]: 'Long-Enough-Passw0rd' },
    text.signInButton,
    '/auth/login',
  ],
  [
    'making an account',
    <RegisterPage key="p" />,
    {
      [text.name]: 'Alex',
      [text.email]: 'alex@example.test',
      [text.password]: 'Long-Enough-Passw0rd',
      [text.repeatPassword]: 'Long-Enough-Passw0rd',
    },
    text.createAccountButton,
    '/auth/register',
  ],
  [
    'asking for a new password',
    <ForgotPasswordPage key="p" />,
    { [text.email]: 'alex@example.test' },
    text.resetSubmit,
    '/auth/password-reset/request',
  ],
];

describe('a form on an instance that asks whether a person fills it in', () => {
  it.each(FORMS)(
    'waits for the check, sends its token, and asks for another after a refusal: %s',
    async (_what, page, fields, submit, address) => {
      shown(page);
      for (const [label, value] of Object.entries(fields))
        await userEvent.type(screen.getByLabelText(label), value);
      const send = screen.getByRole('button', { name: submit });
      expect(send).toBeDisabled();

      await userEvent.click(screen.getByRole('button', { name: 'check of site-key' }));
      await userEvent.click(send);

      expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.SERVER_BUSY);
      expect(post).toHaveBeenCalledOnce();
      expect(post.mock.calls[0]![0]).toBe(address);
      expect(post.mock.calls[0]![1]).toMatchObject({
        email: 'alex@example.test',
        turnstileToken: 'token-1',
      });
      // A token is good for one request: a press before another check sends nothing.
      await userEvent.click(screen.getByRole('button', { name: submit }));
      expect(post).toHaveBeenCalledOnce();

      await userEvent.click(screen.getByRole('button', { name: 'check of site-key' }));
      await userEvent.click(screen.getByRole('button', { name: submit }));

      await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
      expect(post.mock.calls[1]![1]).toMatchObject({ turnstileToken: 'token-2' });
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    },
  );

  it.each(FORMS)(
    'sends the very same request when pressed again after no answer, which the API may have carried out: %s',
    async (_what, page, fields, submit) => {
      post.mockReset();
      post
        .mockRejectedValueOnce(new ApiClientError(0, 'NETWORK', 'Nothing answered.'))
        .mockResolvedValue({ user: {}, tokens: {}, sessionId: 's1' });
      shown(page);
      for (const [label, value] of Object.entries(fields))
        await userEvent.type(screen.getByLabelText(label), value);
      await userEvent.click(screen.getByRole('button', { name: 'check of site-key' }));
      await userEvent.click(screen.getByRole('button', { name: submit }));
      expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);

      await userEvent.click(screen.getByRole('button', { name: submit }));

      await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
      expect(post.mock.calls[1]).toEqual(post.mock.calls[0]);
      expect(post.mock.calls[1]![1]).toMatchObject({ turnstileToken: 'token-1' });
    },
  );

  it('sends no token where the instance asks for no check', async () => {
    shown(<LoginPage />, false);
    await userEvent.type(screen.getByLabelText(text.email), 'alex@example.test');
    await userEvent.type(screen.getByLabelText(text.password), 'Long-Enough-Passw0rd');

    await userEvent.click(screen.getByRole('button', { name: text.signInButton }));

    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(post.mock.calls[0]![1]).not.toHaveProperty('turnstileToken');
    expect(screen.queryByRole('button', { name: /^check of/ })).toBeNull();
  });
});
