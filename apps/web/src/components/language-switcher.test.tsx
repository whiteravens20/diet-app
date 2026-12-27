// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { LOCALE_COOKIE } from '@/lib/locale';
import { useIsAuthenticated } from '@/lib/use-is-authenticated';
import messages from '../../messages/en.json';
import { LanguageSwitcher } from './language-switcher';

vi.mock('@/lib/use-is-authenticated', () => ({ useIsAuthenticated: vi.fn() }));

describe('the choice of a language', () => {
  const reload = vi.fn();
  const kept = vi.fn<(cookie: string) => void>();
  const patch = vi.spyOn(api, 'patch');
  const logged = vi.spyOn(console, 'error');

  beforeEach(() => {
    vi.clearAllMocks();
    patch.mockResolvedValue(undefined as never);
    logged.mockImplementation(() => undefined);
    vi.stubGlobal('location', { ...window.location, reload });
    Object.defineProperty(document, 'cookie', { configurable: true, get: () => '', set: kept });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (document as { cookie?: string }).cookie;
  });

  /** The list of languages on an English page, for somebody `signedIn` or not. */
  const languages = (signedIn: boolean) => {
    vi.mocked(useIsAuthenticated).mockReturnValue(signedIn);
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <LanguageSwitcher />
      </NextIntlClientProvider>,
    );
    return screen.getByRole('combobox', { name: messages.languageSwitcher.ariaLabel });
  };

  it('is kept by the browser and the page loaded again in it, with no request for somebody not signed in', async () => {
    const list = languages(false);

    await userEvent.selectOptions(list, 'pl');

    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(list).toHaveValue('pl');
    expect(list).toBeDisabled();
    expect(kept).toHaveBeenCalledExactlyOnceWith(
      `${LOCALE_COOKIE}=pl; Path=/; Max-Age=31536000; SameSite=Lax`,
    );
    expect(patch).not.toHaveBeenCalled();
  });

  it('is kept with the account of somebody signed in, before the page is loaded again', async () => {
    let answer!: () => void;
    patch.mockReturnValue(new Promise<void>((done) => (answer = done)) as never);

    await userEvent.selectOptions(languages(true), 'pl');

    expect(kept).toHaveBeenCalledOnce();
    expect(patch).toHaveBeenCalledExactlyOnceWith('/users/me', { locale: 'pl' });
    expect(reload).not.toHaveBeenCalled();
    answer();
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it.each([
    ['a session that ended is no error', new ApiClientError(401, 'UNAUTHORIZED', 'Ended'), 0],
    ['an answer that is one is logged', new ApiClientError(500, 'ERROR', 'Broken'), 1],
    ['so is no answer', new Error('no answer'), 1],
  ])(
    'holds in the browser where the account could not keep it: %s',
    async (_what, error, times) => {
      patch.mockRejectedValue(error);

      await userEvent.selectOptions(languages(true), 'pl');

      await waitFor(() => expect(reload).toHaveBeenCalledOnce());
      expect(kept).toHaveBeenCalledOnce();
      expect(logged).toHaveBeenCalledTimes(times);
    },
  );

  it.each(['en', 'zz'])(
    'changes nothing for the language there is, or one there is not: %s',
    (to) => {
      const list = languages(true);

      fireEvent.change(list, { target: { value: to } });

      expect(list).toHaveValue('en');
      expect(list).toBeEnabled();
      expect(kept).not.toHaveBeenCalled();
      expect(patch).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
    },
  );
});
