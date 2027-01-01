// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import messages from '../../../../messages/en.json';
import ResetPasswordPage from './page';

// The router is one object from one drawing to the next, as Next.js gives it.
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams('token=a-token-from-the-mail'),
}));

async function setNew(password: string, repeated: string) {
  const { unmount } = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ResetPasswordPage />
    </NextIntlClientProvider>,
  );
  await userEvent.type(await screen.findByLabelText(messages.auth.newPasswordField), password);
  await userEvent.type(screen.getByLabelText(messages.auth.confirmPasswordField), repeated);
  await userEvent.click(screen.getByRole('button', { name: messages.auth.newPasswordSubmit }));
  return { leave: unmount };
}

describe('a new password after a reset', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    router.push.mockReset();
  });

  it('is asked for twice, and not set where the two differ, which the second field says', async () => {
    const post = vi.spyOn(api, 'post');

    await setNew('New-Passw0rd-456', 'New-Passw0rd-457');

    expect(post).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(messages.auth.passwordsDontMatch);
  });

  it("is set with the mail's token once the two are the same, the repeat never sent", async () => {
    const post = vi.spyOn(api, 'post').mockReturnValue(new Promise(() => {}));

    await setNew('New-Passw0rd-456', 'New-Passw0rd-456');

    expect(post).toHaveBeenCalledWith('/auth/password-reset/confirm', {
      token: 'a-token-from-the-mail',
      password: 'New-Passw0rd-456',
    });
  });

  it('gives the focus to the word that it is set, which takes the place of the form and its button', async () => {
    vi.spyOn(api, 'post').mockResolvedValue(undefined as never);

    await setNew('New-Passw0rd-456', 'New-Passw0rd-456');

    await waitFor(() =>
      expect(
        screen.getByRole('heading', { level: 1, name: messages.auth.newPasswordDone }),
      ).toHaveFocus(),
    );
  });

  it('leads to the sign-in a moment after it is set, and nobody who went elsewhere by then', async () => {
    vi.spyOn(api, 'post').mockResolvedValue(undefined as never);

    await setNew('New-Passw0rd-456', 'New-Passw0rd-456');
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/login'), { timeout: 3000 });
    cleanup();
    router.push.mockReset();

    const { leave } = await setNew('New-Passw0rd-456', 'New-Passw0rd-456');
    await screen.findByRole('heading', { level: 1, name: messages.auth.newPasswordDone });
    leave();
    await new Promise((passed) => setTimeout(passed, 1700));
    expect(router.push).not.toHaveBeenCalled();
  });
});
