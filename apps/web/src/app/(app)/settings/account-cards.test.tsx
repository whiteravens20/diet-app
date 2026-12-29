// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import messages from '../../../../messages/en.json';
import { DangerZoneCard, EmailCard, PasswordCard } from './account-cards';

function renderCard(card: ReactNode = <PasswordCard />) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={new QueryClient()}>{card}</QueryClientProvider>
    </NextIntlClientProvider>,
  );
}

async function change(current: string, next: string, repeated: string) {
  await userEvent.type(screen.getByLabelText(messages.settings.currentPassword), current);
  await userEvent.type(screen.getByLabelText(messages.settings.newPasswordLabel), next);
  await userEvent.type(screen.getByLabelText(messages.settings.repeatNewPassword), repeated);
  await userEvent.click(screen.getByRole('button', { name: messages.settings.changePassword }));
}

describe('changing the password', () => {
  afterEach(() => vi.restoreAllMocks());

  it('asks for the new password twice, and changes nothing where the two differ, which the second field says', async () => {
    const post = vi.spyOn(api, 'post');
    renderCard();

    await change('Old-Passw0rd-123', 'New-Passw0rd-456', 'New-Passw0rd-457');

    expect(post).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(messages.auth.passwordsDontMatch);
  });

  it('changes it once the two are the same, the repeat never sent', async () => {
    const post = vi.spyOn(api, 'post').mockReturnValue(new Promise(() => {}));
    renderCard();

    await change('Old-Passw0rd-123', 'New-Passw0rd-456', 'New-Passw0rd-456');

    expect(post).toHaveBeenCalledWith('/users/me/password', {
      currentPassword: 'Old-Passw0rd-123',
      newPassword: 'New-Passw0rd-456',
    });
  });
});

describe('asking for another address', () => {
  afterEach(() => vi.restoreAllMocks());

  it('leaves a form opened anew open, with the address typed in it, once the one before is answered', async () => {
    const texts = messages.settings;
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      path === '/config'
        ? (Promise.resolve({ email: { enabled: true, confirmationUnlocksAi: false } }) as never)
        : new Promise(() => {}),
    );
    let sent: () => void = () => undefined;
    vi.spyOn(api, 'post').mockReturnValue(new Promise<void>((resolve) => (sent = resolve)));
    renderCard(
      <EmailCard me={{ email: 'owner@example.test', emailVerified: true } as SessionUser} />,
    );
    const ask = async (address: string) => {
      await userEvent.click(await screen.findByRole('button', { name: texts.changeEmail }));
      await userEvent.type(screen.getByLabelText(texts.changeEmailNew), address);
    };
    await ask('mistyped@example.test');
    await userEvent.type(screen.getByLabelText(texts.currentPassword), 'Owner-Passw0rd-123');
    await userEvent.click(screen.getByRole('button', { name: texts.changeEmailSubmit }));
    await userEvent.click(screen.getByRole('button', { name: messages.common.cancel }));

    await ask('new@example.test');
    await act(async () => sent());

    expect(screen.getByLabelText(texts.changeEmailNew)).toHaveValue('new@example.test');
    expect(screen.queryByText(texts.changeEmailSent)).toBeNull();
  });

  it('says by the address whose form was put away that it could not be asked for, and nothing of it once the next is sent', async () => {
    const texts = messages.settings;
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      path === '/config'
        ? (Promise.resolve({ email: { enabled: true, confirmationUnlocksAi: false } }) as never)
        : new Promise(() => {}),
    );
    let fail: (why: Error) => void = () => undefined;
    vi.spyOn(api, 'post').mockReturnValue(
      new Promise<void>((_resolve, reject) => (fail = reject)) as never,
    );
    renderCard(
      <EmailCard me={{ email: 'owner@example.test', emailVerified: true } as SessionUser} />,
    );
    const ask = async (address: string) => {
      await userEvent.click(await screen.findByRole('button', { name: texts.changeEmail }));
      await userEvent.type(screen.getByLabelText(texts.changeEmailNew), address);
      await userEvent.type(screen.getByLabelText(texts.currentPassword), 'Owner-Passw0rd-123');
    };
    const send = () =>
      userEvent.click(screen.getByRole('button', { name: texts.changeEmailSubmit }));
    await ask('mistyped@example.test');
    await send();
    await userEvent.click(screen.getByRole('button', { name: messages.common.cancel }));

    await ask('new@example.test');
    await act(async () => fail(new Error('no connection')));
    expect(screen.getByRole('alert').textContent).toBe(
      `mistyped@example.test: ${texts.changeEmailFailed}`,
    );

    await send();
    await act(async () => fail(new Error('no connection')));
    expect(screen.getByRole('alert').textContent).toBe(texts.changeEmailFailed);
  });
});

describe('deleting the account', () => {
  afterEach(() => vi.restoreAllMocks());

  it('hides the password again once the deletion is confirmed, the password sent as typed', async () => {
    const remove = vi.spyOn(api, 'delete').mockReturnValue(new Promise(() => {}));
    renderCard(<DangerZoneCard me={{ email: 'owner@example.test' } as SessionUser} />);
    await userEvent.click(screen.getByRole('button', { name: messages.settings.deleteAccount }));
    await userEvent.type(
      screen.getByLabelText(messages.settings.deleteAccountTypeEmail),
      'owner@example.test',
    );
    const password = () => screen.getByLabelText(messages.settings.deleteAccountTypePassword);
    await userEvent.type(password(), 'Owner-Passw0rd-123');
    await userEvent.click(screen.getByRole('button', { name: messages.common.showPassword }));
    expect(password()).toHaveAttribute('type', 'text');

    await userEvent.click(
      screen.getByRole('button', { name: messages.settings.deleteAccountConfirm }),
    );

    expect(remove).toHaveBeenCalledWith('/users/me', { currentPassword: 'Owner-Passw0rd-123' });
    expect(password()).toHaveAttribute('type', 'password');
    expect(password()).toHaveValue('Owner-Passw0rd-123');
  });

  it('cannot be called off once it is on its way, and can again where it did not go through', async () => {
    let fail: (why: Error) => void = () => undefined;
    vi.spyOn(api, 'delete').mockReturnValue(
      new Promise((_resolve, reject) => (fail = reject)) as never,
    );
    renderCard(<DangerZoneCard me={{ email: 'owner@example.test' } as SessionUser} />);
    const texts = messages.settings;
    await userEvent.click(screen.getByRole('button', { name: texts.deleteAccount }));
    await userEvent.type(screen.getByLabelText(texts.deleteAccountTypeEmail), 'owner@example.test');
    await userEvent.type(
      screen.getByLabelText(texts.deleteAccountTypePassword),
      'Owner-Passw0rd-123',
    );
    const cancel = () => screen.getByRole('button', { name: messages.common.cancel });
    expect(cancel()).toBeEnabled();

    await userEvent.click(screen.getByRole('button', { name: texts.deleteAccountConfirm }));
    expect(cancel()).toBeDisabled();

    await act(async () => fail(new Error('no connection')));
    expect(screen.getByRole('alert')).toHaveTextContent(texts.deleteFailed);
    expect(cancel()).toBeEnabled();
  });
});

describe('what changes or ends an account that signs in in two steps', () => {
  afterEach(() => vi.restoreAllMocks());

  const twoStepOn = () =>
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      path === '/users/me/second-factor'
        ? Promise.resolve({
            enabled: true,
            since: '2026-12-01T10:00:00.000Z',
            recoveryCodesLeft: 10,
          })
        : new Promise(() => {}),
    );

  it('asks a code of the second step beside the password, and sends it with a new password', async () => {
    twoStepOn();
    const post = vi.spyOn(api, 'post').mockReturnValue(new Promise(() => {}));
    renderCard();

    await userEvent.type(await screen.findByLabelText(messages.secondFactor.code), '123456');
    await change('Old-Passw0rd-123', 'New-Passw0rd-456', 'New-Passw0rd-456');

    expect(post).toHaveBeenCalledWith('/users/me/password', {
      currentPassword: 'Old-Passw0rd-123',
      newPassword: 'New-Passw0rd-456',
      code: '123456',
    });
  });

  it('takes a recovery code in its place, for a new address', async () => {
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      path === '/users/me/second-factor'
        ? Promise.resolve({ enabled: true, since: null, recoveryCodesLeft: 3 })
        : path === '/config'
          ? Promise.resolve({ email: { enabled: true, confirmationUnlocksAi: false } })
          : new Promise(() => {}),
    );
    const post = vi.spyOn(api, 'post').mockReturnValue(new Promise(() => {}));
    renderCard(
      <EmailCard me={{ email: 'owner@example.test', emailVerified: true } as SessionUser} />,
    );

    await userEvent.click(
      await screen.findByRole('button', { name: messages.settings.changeEmail }),
    );
    await userEvent.type(
      screen.getByLabelText(messages.settings.changeEmailNew),
      'new@example.test',
    );
    await userEvent.type(
      screen.getByLabelText(messages.settings.currentPassword),
      'Owner-Passw0rd-123',
    );
    await userEvent.click(
      screen.getByRole('button', { name: messages.secondFactor.useRecoveryCode }),
    );
    await userEvent.type(screen.getByLabelText(messages.secondFactor.recoveryCode), 'ABCD-EFGH');
    await userEvent.click(
      screen.getByRole('button', { name: messages.settings.changeEmailSubmit }),
    );

    expect(post).toHaveBeenCalledWith('/users/me/email', {
      newEmail: 'new@example.test',
      currentPassword: 'Owner-Passw0rd-123',
      code: 'ABCD-EFGH',
    });
  });

  it('ends the account only once the code is given too, and sends it with the password', async () => {
    twoStepOn();
    const remove = vi.spyOn(api, 'delete').mockReturnValue(new Promise(() => {}));
    renderCard(<DangerZoneCard me={{ email: 'owner@example.test' } as SessionUser} />);
    await userEvent.click(screen.getByRole('button', { name: messages.settings.deleteAccount }));
    await userEvent.type(
      screen.getByLabelText(messages.settings.deleteAccountTypeEmail),
      'owner@example.test',
    );
    await userEvent.type(
      screen.getByLabelText(messages.settings.deleteAccountTypePassword),
      'Owner-Passw0rd-123',
    );
    const confirm = screen.getByRole('button', { name: messages.settings.deleteAccountConfirm });
    expect(confirm).toBeDisabled();

    await userEvent.type(await screen.findByLabelText(messages.secondFactor.code), '654321');
    await userEvent.click(confirm);

    expect(remove).toHaveBeenCalledWith('/users/me', {
      currentPassword: 'Owner-Passw0rd-123',
      code: '654321',
    });
  });

  it('shows the field once a refusal asks for the code, where the state of two-step sign-in did not come', async () => {
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      path === '/users/me/second-factor'
        ? Promise.reject(new ApiClientError(0, 'NETWORK', 'Nothing answered.'))
        : new Promise(() => {}),
    );
    const post = vi
      .spyOn(api, 'post')
      .mockRejectedValueOnce(
        new ApiClientError(401, 'SECOND_FACTOR_CODE_REQUIRED', 'A code is required as well.'),
      )
      .mockReturnValue(new Promise(() => {}));
    renderCard();

    await change('Old-Passw0rd-123', 'New-Passw0rd-456', 'New-Passw0rd-456');
    expect(post).toHaveBeenCalledWith('/users/me/password', {
      currentPassword: 'Old-Passw0rd-123',
      newPassword: 'New-Passw0rd-456',
    });

    await userEvent.type(await screen.findByLabelText(messages.secondFactor.code), '123456');
    await userEvent.click(screen.getByRole('button', { name: messages.settings.changePassword }));

    expect(post).toHaveBeenLastCalledWith('/users/me/password', {
      currentPassword: 'Old-Passw0rd-123',
      newPassword: 'New-Passw0rd-456',
      code: '123456',
    });
  });

  it('asks the code for the removal too once it is refused without one, two-step sign-in switched on since the state came', async () => {
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      path === '/users/me/second-factor'
        ? Promise.resolve({ enabled: false, since: null, recoveryCodesLeft: 0 })
        : new Promise(() => {}),
    );
    const remove = vi
      .spyOn(api, 'delete')
      .mockRejectedValueOnce(
        new ApiClientError(401, 'SECOND_FACTOR_CODE_REQUIRED', 'A code is required as well.'),
      )
      .mockReturnValue(new Promise(() => {}));
    renderCard(<DangerZoneCard me={{ email: 'owner@example.test' } as SessionUser} />);
    await userEvent.click(screen.getByRole('button', { name: messages.settings.deleteAccount }));
    await userEvent.type(
      screen.getByLabelText(messages.settings.deleteAccountTypeEmail),
      'owner@example.test',
    );
    await userEvent.type(
      screen.getByLabelText(messages.settings.deleteAccountTypePassword),
      'Owner-Passw0rd-123',
    );
    expect(screen.queryByLabelText(messages.secondFactor.code)).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: messages.settings.deleteAccountConfirm }),
    );
    expect(remove).toHaveBeenCalledWith('/users/me', { currentPassword: 'Owner-Passw0rd-123' });

    const confirm = screen.getByRole('button', { name: messages.settings.deleteAccountConfirm });
    const code = await screen.findByLabelText(messages.secondFactor.code);
    // Pressed a moment ago and off until there is a code: it keeps the keyboard's place meanwhile.
    expect(confirm).toHaveAttribute('aria-disabled', 'true');
    await userEvent.type(code, '654321');
    await userEvent.click(confirm);

    expect(remove).toHaveBeenLastCalledWith('/users/me', {
      currentPassword: 'Owner-Passw0rd-123',
      code: '654321',
    });
  });
});
