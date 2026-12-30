// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, COOKIE_SESSION } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { aPublicConfig } from '@/testing/public-config';
import messages from '../../messages/en.json';
import { AuthForm } from './auth-form';
import { TurnstileWidget } from './turnstile-widget';

const CLOUDFLARE = 'https://challenges.cloudflare.com/turnstile/v0/api.js';

type Options = Parameters<NonNullable<Window['turnstile']>['render']>[1];

/** The checks that are on the page, by their number: what each was told, and where it stands. */
let checks: Map<string, { at: HTMLElement; options: Options }>;

/** What Cloudflare's script leaves on the page. The DOM the tests run in fetches no script, so it is put there here. */
function turnstile() {
  let made = 0;
  return {
    render: (at: HTMLElement, options: Options) => {
      const id = `check-${(made += 1)}`;
      checks.set(id, { at, options });
      return id;
    },
    remove: (id: string) => void checks.delete(id),
  };
}

const scripts = () => document.querySelectorAll<HTMLScriptElement>(`script[src="${CLOUDFLARE}"]`);

/** The script arrives. */
async function arrives(): Promise<void> {
  await act(async () => {
    window.turnstile = turnstile();
    for (const script of scripts()) script.dispatchEvent(new Event('load'));
  });
}

/** What the only check on the page says. */
const theCheck = (): Options => {
  expect(checks.size).toBe(1);
  return [...checks.values()][0]!.options;
};

beforeEach(() => {
  checks = new Map();
});

afterEach(() => {
  delete window.turnstile;
  for (const script of scripts()) script.remove();
  vi.restoreAllMocks();
});

/** The check as a form of the application holds it. */
const Check = (props: ComponentProps<typeof TurnstileWidget>) => (
  <NextIntlClientProvider locale="en" messages={messages}>
    <TurnstileWidget {...props} />
  </NextIntlClientProvider>
);

describe('the check of Cloudflare Turnstile', () => {
  it('is fetched once, put where it was asked for, and hands on every token it gives', async () => {
    const onToken = vi.fn();
    const { container } = render(<Check siteKey="the-site-key" onToken={onToken} />);
    expect(scripts()).toHaveLength(1);
    expect(checks.size).toBe(0);

    await arrives();

    expect(theCheck().sitekey).toBe('the-site-key');
    expect(container.contains([...checks.values()][0]!.at)).toBe(true);
    theCheck().callback('a-token');
    expect(onToken).toHaveBeenLastCalledWith('a-token');
  });

  it.each(['expired-callback', 'error-callback'] as const)(
    'takes its token back when it is no good any more (%s)',
    async (why) => {
      const onToken = vi.fn();
      render(<Check siteKey="k" onToken={onToken} />);
      await arrives();
      theCheck().callback('a-token');

      theCheck()[why]!();

      expect(onToken).toHaveBeenLastCalledWith(null);
    },
  );

  it('stays the same check while the form around it is drawn again, and tells the newest of its listeners', async () => {
    const before = vi.fn();
    const now = vi.fn();
    const { rerender } = render(<Check siteKey="k" onToken={before} />);
    await arrives();
    const first = theCheck();

    rerender(<Check siteKey="k" onToken={now} />);

    expect(theCheck()).toBe(first);
    first.callback('a-token');
    expect(now).toHaveBeenCalledWith('a-token');
    expect(before).not.toHaveBeenCalled();
  });

  it('goes with the form, and needs no second script for the next one', async () => {
    const { unmount } = render(<Check siteKey="k" onToken={vi.fn()} />);
    await arrives();
    unmount();
    expect(checks.size).toBe(0);

    await act(async () => render(<Check siteKey="k" onToken={vi.fn()} />));

    expect(checks.size).toBe(1);
    expect(scripts()).toHaveLength(1);
  });

  it('is not put into a form that is gone by the time the script arrives', async () => {
    const { unmount } = render(<Check siteKey="k" onToken={vi.fn()} />);
    unmount();

    await arrives();

    expect(checks.size).toBe(0);
  });

  it('is one check, of the newest key, where the key changed while the script was on its way', async () => {
    const { rerender } = render(<Check siteKey="before" onToken={vi.fn()} />);
    rerender(<Check siteKey="now" onToken={vi.fn()} />);

    await arrives();

    expect(theCheck().sitekey).toBe('now');
  });

  it('is not there where the script brought nothing with it', async () => {
    render(<Check siteKey="k" onToken={vi.fn()} />);

    await act(async () => {
      for (const script of scripts()) script.dispatchEvent(new Event('load'));
    });

    expect(checks.size).toBe(0);
  });

  it('waits for the script another form is fetching already', async () => {
    const { unmount } = render(<Check siteKey="k" onToken={vi.fn()} />);
    unmount();
    render(<Check siteKey="k" onToken={vi.fn()} />);
    expect(scripts()).toHaveLength(1);

    await arrives();

    expect(checks.size).toBe(1);
  });
});

describe('a form with the check', () => {
  async function aForm(siteKey: string | null) {
    const client = new QueryClient();
    client.setQueryData(['config'], aPublicConfig({ turnstile: { enabled: true, siteKey } }));
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider client={client}>
          <AuthForm mode="login" />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    await arrives();
    await userEvent.type(screen.getByLabelText('Email'), 'holder@example.test');
    await userEvent.type(screen.getByLabelText('Password'), 'a-password');
    return screen.getByRole('button', { name: 'Sign in' });
  }

  it('is sent once the check has given its token, and with it', async () => {
    const post = vi.spyOn(api, 'post').mockReturnValue(new Promise(() => {}));
    const button = await aForm('the-site-key');
    expect(button).toBeDisabled();

    act(() => theCheck().callback('a-token'));
    await userEvent.click(button);

    expect(post).toHaveBeenCalledWith(
      '/auth/login',
      { email: 'holder@example.test', password: 'a-password', turnstileToken: 'a-token' },
      COOKIE_SESSION,
    );
  });

  it('asks for a new check after a refusal: a token is good for one request', async () => {
    const post = vi
      .spyOn(api, 'post')
      .mockRejectedValue(new ApiClientError(401, 'INVALID_CREDENTIALS', 'no'));
    const button = await aForm('the-site-key');
    const first = theCheck();
    act(() => first.callback('a-token'));

    await userEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.INVALID_CREDENTIALS);
    expect(theCheck()).not.toBe(first);
    await userEvent.click(button);
    expect(post).toHaveBeenCalledTimes(1);

    act(() => theCheck().callback('another-token'));
    await userEvent.click(button);
    expect(
      post.mock.calls.map(([, body]) => (body as { turnstileToken: string }).turnstileToken),
    ).toEqual(['a-token', 'another-token']);
  });

  it('asks for none where the instance names no key for it', async () => {
    const post = vi.spyOn(api, 'post').mockReturnValue(new Promise(() => {}));
    const button = await aForm(null);

    await userEvent.click(button);

    expect(scripts()).toHaveLength(0);
    expect(post.mock.calls[0]![1]).toEqual({
      email: 'holder@example.test',
      password: 'a-password',
    });
  });
});
