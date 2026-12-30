// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '@/lib/http';
import { reviewApi } from '@/lib/review-api';
import messages from '../../../messages/en.json';
import { ReviewSurface } from './review-surface';

vi.mock('@/lib/use-config', () => ({
  useConfig: () => ({ data: { products: { offered: false, lookups: false } } }),
}));

const text = messages.review;
const SESSION = { session: { label: 'Anna', issuedAt: '2026-10-12T08:00:00.000Z' } };

const silence = () => new ApiClientError(0, 'NETWORK', 'Nothing answered.');
/** An answer that is still out when the test ends. */
const noAnswerYet = () => new Promise<never>(() => undefined);

const status = vi.spyOn(reviewApi, 'status');
const session = vi.spyOn(reviewApi, 'session');
const login = vi.spyOn(reviewApi, 'login');
const logout = vi.spyOn(reviewApi, 'logout');

const shown = () =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ReviewSurface />
    </NextIntlClientProvider>,
  );

const nameField = () => screen.getByRole('textbox', { name: text.loginLabel });
const passwordField = () => screen.getByLabelText(text.loginPassword);
/** The form with a name and a password written in it. */
const filled = async () => {
  shown();
  await screen.findByRole('textbox', { name: text.loginLabel });
  await userEvent.type(nameField(), 'Anna');
  await userEvent.type(passwordField(), 'correct horse');
  return screen.getByRole('button', { name: text.login });
};

beforeEach(() => {
  vi.clearAllMocks();
  status.mockResolvedValue({ enabled: true, passwordSet: true, locales: ['pl'] });
  session.mockResolvedValue({ session: null });
  const none = { items: [], total: 0, page: 1, pageSize: 25 };
  vi.spyOn(reviewApi, 'listRecipeSlices').mockResolvedValue(none);
  vi.spyOn(reviewApi, 'listIngredientNameSlices').mockResolvedValue(none);
});

describe('the reviewer’s page of a reviewer who is not signed in', () => {
  it.each([
    ['reviews are switched off', { enabled: false, passwordSet: true }],
    ['no password is set for them', { enabled: true, passwordSet: false }],
  ])('offers no form where %s', async (_what, state) => {
    status.mockResolvedValue({ ...state, locales: ['pl'] });
    shown();

    expect(await screen.findByText(text.disabledTitle)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('says that nothing answered, and tries again when asked to', async () => {
    status.mockRejectedValueOnce(silence());
    shown();
    expect(await screen.findByText(text.unreachable)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: text.retry }));

    expect(await screen.findByRole('textbox', { name: text.loginLabel })).toBeInTheDocument();
    expect(screen.queryByText(text.unreachable)).toBeNull();
  });

  it.each([
    ['a name', passwordField, nameField],
    ['a password', nameField, passwordField],
  ])('cannot be sent without %s', async (_missing, given, left) => {
    shown();
    const send = await screen.findByRole('button', { name: text.login });
    expect(send).toBeDisabled();

    await userEvent.type(given(), 'Anna{Enter}');
    expect(send).toBeDisabled();
    // Whatever sends the form past its button is held to the same.
    fireEvent.submit(send.closest('form')!);
    expect(login).not.toHaveBeenCalled();

    await userEvent.type(left(), 'correct horse');
    expect(send).toBeEnabled();
  });

  it('is sent by the page and not by the browser, which would write the password into the address', async () => {
    login.mockReturnValue(noAnswerYet());
    const send = await filled();

    // False where the browser was told to leave the form alone.
    expect(fireEvent.submit(send.closest('form')!)).toBe(false);
    expect(login).toHaveBeenCalledOnce();
  });

  it('is not sent again while the answer is out, and takes back what was said of the try before', async () => {
    login.mockRejectedValueOnce(silence()).mockReturnValue(noAnswerYet());
    await userEvent.click(await filled());
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: text.login }));

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: text.loginSubmitting })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('lets them in under the name they gave', async () => {
    login.mockImplementation(async () => {
      session.mockResolvedValue(SESSION);
      return SESSION.session as never;
    });
    const send = await filled();

    await userEvent.click(send);

    expect(await screen.findByText('Anna')).toBeInTheDocument();
    expect(login).toHaveBeenCalledExactlyOnceWith({ password: 'correct horse', label: 'Anna' });
    expect(screen.queryByRole('button', { name: text.login })).toBeNull();
  });

  it.each([
    [
      'the password was wrong',
      new ApiClientError(401, 'INVALID_REVIEWER_PASSWORD', 'No.'),
      text.loginBadPassword,
    ],
    ['nothing answered', silence(), messages.errors.NETWORK],
  ])('says that %s, and keeps what was typed', async (_what, refusal, said) => {
    login.mockRejectedValue(refusal);
    const send = await filled();

    await userEvent.click(send);

    expect(await screen.findByRole('alert')).toHaveTextContent(said);
    expect(nameField()).toHaveValue('Anna');
    expect(passwordField()).toHaveValue('correct horse');
    expect(screen.getByRole('button', { name: text.login })).toBeEnabled();
  });
});

describe('the reviewer’s page of a reviewer who is signed in', () => {
  it.each([
    ['', () => Promise.resolve({ ok: true } as never)],
    [', though the sign-out itself was not answered', () => Promise.reject(silence())],
  ])('goes back to the form once they sign out%s', async (_what, answer) => {
    session.mockResolvedValueOnce(SESSION);
    logout.mockImplementation(answer);
    shown();

    await userEvent.click(await screen.findByRole('button', { name: text.logout }));

    expect(await screen.findByRole('textbox', { name: text.loginLabel })).toBeInTheDocument();
    expect(logout).toHaveBeenCalledOnce();
    expect(screen.queryByText('Anna')).toBeNull();
  });

  it('says so where the instance has no language to review', async () => {
    session.mockResolvedValue(SESSION);
    status.mockResolvedValue({ enabled: true, passwordSet: true, locales: [] });
    shown();

    expect(await screen.findByText(text.noLocales)).toBeInTheDocument();
  });

  it('has the drafts of the language they chose, and how many of them wait', async () => {
    session.mockResolvedValue(SESSION);
    status.mockResolvedValue({ enabled: true, passwordSet: true, locales: ['pl', 'en'] });
    shown();
    await screen.findByText('Anna');
    await waitFor(() =>
      expect(reviewApi.listRecipeSlices).toHaveBeenCalledWith('pl', { page: 1, pageSize: 25 }),
    );

    await userEvent.click(screen.getByRole('button', { name: text.locales.en }));

    await waitFor(() =>
      expect(reviewApi.listRecipeSlices).toHaveBeenCalledWith('en', { page: 1, pageSize: 25 }),
    );
    expect(reviewApi.listRecipeSlices).toHaveBeenCalledWith('en', { pageSize: 1 });
    expect(screen.getByRole('button', { name: text.locales.en })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // And back from the names to the recipes.
    await userEvent.click(screen.getByRole('button', { name: text.kindIngredientName }));
    await userEvent.click(screen.getByRole('button', { name: text.kindRecipe }));
    expect(screen.getByRole('button', { name: text.kindRecipe })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });
});
