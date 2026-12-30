// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiProviderConfig, AiQuotaStatus, SessionUser } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { session as browserSession } from '@/lib/session';
import { aPublicConfig } from '@/testing/public-config';
import messages from '../../../../messages/en.json';
import { DangerZoneCard, EmailCard, PasswordCard } from './account-cards';
import { AiAssistantCard, AiProvidersCard } from './ai-cards';
import { WeightUnitCard } from './appearance-cards';
import { ProfileCard } from './profile-card';

const text = messages.settings;
const silence = () => new ApiClientError(0, 'NETWORK', 'Nothing answered.');

const ME: SessionUser = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'Reader@example.test',
  displayName: 'Reader',
  role: 'user',
  emailVerified: true,
  locale: 'en',
  localeChosen: true,
  theme: 'system',
  palette: 'default',
  aiMode: 'none',
  weightUnit: null,
  timeZone: null,
};
const QUOTA: AiQuotaStatus = {
  mode: 'none',
  limit: 40,
  used: 0,
  remaining: null,
  resetAt: null,
  instanceLimitReached: false,
  adminProviderConfigured: true,
  adminAccess: 'granted',
  newUntil: null,
  newAccountsLimitReached: false,
};
const PROVIDER = {
  id: 'p1',
  provider: 'openai',
  model: 'gpt-4o-mini',
  baseUrl: null,
  priority: 0,
  enabled: true,
  hasKey: true,
  keyUnreadable: false,
  dataPolicy: null,
} as unknown as AiProviderConfig;

/** What the API answers the reads of the cards with, by address. */
let answers: Record<string, unknown>;
const get = vi.spyOn(api, 'get');
const patch = vi.spyOn(api, 'patch');
const post = vi.spyOn(api, 'post');
const remove = vi.spyOn(api, 'delete');
const end = vi.spyOn(browserSession, 'end');

/** The card on an instance that sends mail unless `mail` says it does not, and what its page has read. */
const shown = (card: ReactNode, mail = true) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const config = aPublicConfig();
  client.setQueryData(['config'], { ...config, email: { ...config.email, enabled: mail } });
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <QueryClientProvider client={client}>{card}</QueryClientProvider>
    </NextIntlClientProvider>,
  );
  return client;
};
const press = async (name: string) => userEvent.click(await screen.findByRole('button', { name }));
const reads = (address: string) => get.mock.calls.filter(([path]) => path === address).length;

beforeEach(() => {
  vi.clearAllMocks();
  answers = {
    '/users/me/second-factor': { enabled: false },
    '/ai/quota': QUOTA,
    '/ai/providers': [PROVIDER],
  };
  get.mockImplementation((path: string) => Promise.resolve(answers[path]) as never);
  end.mockReturnValue();
  for (const change of [patch, post, remove])
    change.mockRejectedValue(new Error('no change was expected'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the name of an account', () => {
  const typed = async (name: string) => {
    const field = screen.getByRole('textbox', { name: text.displayName });
    await userEvent.clear(field);
    if (name) await userEvent.type(field, name);
    await press(text.saveProfile);
  };

  it('is saved without the spaces around it, and the page is told', async () => {
    patch.mockResolvedValue(ME);
    const saved = vi.fn();
    shown(<ProfileCard me={ME} onSaved={saved} />);

    await typed('  Anna  ');

    expect(await screen.findByRole('status')).toHaveTextContent(text.profileSaved);
    expect(patch).toHaveBeenCalledExactlyOnceWith('/users/me', { displayName: 'Anna' });
    expect(saved).toHaveBeenCalledOnce();
  });

  it('is not sent where it is as it was, or nothing but spaces', async () => {
    shown(<ProfileCard me={ME} onSaved={() => undefined} />);

    await typed('Reader ');
    await typed('   ');

    expect(patch).not.toHaveBeenCalled();
  });

  it('is said not to have been saved, with why', async () => {
    patch.mockRejectedValue(silence());
    shown(<ProfileCard me={ME} onSaved={() => undefined} />);

    await typed('Anna');

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.getByRole('textbox', { name: text.displayName })).toHaveValue('Anna');
  });
});

describe('the unit body weights are in', () => {
  const pressed = () =>
    screen
      .getAllByRole('button')
      .filter((button) => button.getAttribute('aria-pressed') === 'true')
      .map((button) => button.textContent);

  it('is the one of the region until another is chosen, and that one from then on', async () => {
    patch.mockResolvedValue(ME);
    const saved = vi.fn();
    shown(<WeightUnitCard me={ME} onSaved={saved} />);
    expect(pressed()).toEqual([text.weightUnitByRegion]);

    await press(text.weightUnitLb);

    await waitFor(() => expect(saved).toHaveBeenCalledOnce());
    expect(patch).toHaveBeenCalledExactlyOnceWith('/users/me', { weightUnit: 'lb' });
    expect(pressed()).toEqual([text.weightUnitLb]);
  });

  it('goes back to the region’s', async () => {
    patch.mockResolvedValue(ME);
    shown(<WeightUnitCard me={{ ...ME, weightUnit: 'kg' }} onSaved={() => undefined} />);

    await press(text.weightUnitByRegion);

    expect(patch).toHaveBeenCalledExactlyOnceWith('/users/me', { weightUnit: null });
    expect(pressed()).toEqual([text.weightUnitByRegion]);
  });

  it('is as it was where the choice could not be kept, with why', async () => {
    patch.mockRejectedValue(silence());
    const saved = vi.fn();
    shown(<WeightUnitCard me={{ ...ME, weightUnit: 'kg' }} onSaved={saved} />);

    await press(text.weightUnitLb);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(pressed()).toEqual([text.weightUnitKg]);
    expect(saved).not.toHaveBeenCalled();
  });
});

describe('the model an account’s recipes and plans are asked of', () => {
  const mode = (name: string) => screen.findByRole('radio', { name: new RegExp(`^${name}`) });

  it('is chosen once, with the account and what is left of its requests read again', async () => {
    patch.mockResolvedValue({ ...ME, aiMode: 'admin' });
    const client = shown(<AiAssistantCard me={ME} />);
    client.setQueryData(['session'], ME);
    const operators = await mode(text.aiModeAdmin);
    const before = reads('/ai/quota');

    await userEvent.click(await mode(text.aiModeNone));
    expect(patch).not.toHaveBeenCalled();

    await userEvent.click(operators);
    expect(await screen.findByText(text.aiModeSaved)).toHaveAttribute('role', 'status');
    expect(patch).toHaveBeenCalledExactlyOnceWith('/users/me', { aiMode: 'admin' });
    await waitFor(() => expect(reads('/ai/quota')).toBeGreaterThan(before));
    expect(client.getQueryState(['session'])?.isInvalidated).toBe(true);
  });

  it('is said to be chosen for a moment', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    patch.mockResolvedValue({ ...ME, aiMode: 'admin' });
    shown(<AiAssistantCard me={ME} />);

    await userEvent.click(await mode(text.aiModeAdmin));
    expect(await screen.findByText(text.aiModeSaved)).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(2100));

    expect(screen.queryByText(text.aiModeSaved)).toBeNull();
  });

  it('is said not to have been chosen, with why, until it is', async () => {
    patch.mockRejectedValueOnce(silence()).mockResolvedValue({ ...ME, aiMode: 'admin' });
    shown(<AiAssistantCard me={ME} />);

    await userEvent.click(await mode(text.aiModeAdmin));

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(await mode(text.aiModeNone)).toBeChecked();

    await userEvent.click(await mode(text.aiModeAdmin));
    expect(await screen.findByText(text.aiModeSaved)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('can be one’s own only once a provider of one’s own is saved and on', async () => {
    answers['/ai/providers'] = [{ ...PROVIDER, enabled: false }];
    shown(<AiAssistantCard me={ME} />);

    expect(await screen.findByText(text.aiModeByokUnavailable)).toBeInTheDocument();
    expect(await mode(text.aiModeByok)).toBeDisabled();
  });

  it('is asked what it is set to again once a provider of one’s own is removed, the last one changing it', async () => {
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    remove.mockResolvedValue(undefined);
    const client = shown(<AiProvidersCard />);
    client.setQueryData(['session'], ME);
    client.setQueryData(['ai-quota'], QUOTA);

    await press(text.aiDelete);
    expect(remove).not.toHaveBeenCalled();

    answers['/ai/providers'] = [];
    await press(text.aiDelete);
    expect(await screen.findByText(text.aiNoProviders)).toBeInTheDocument();
    expect(remove).toHaveBeenCalledExactlyOnceWith(`/ai/providers/${PROVIDER.id}`);
    for (const read of ['session', 'ai-quota'])
      expect([read, client.getQueryState([read])?.isInvalidated]).toEqual([read, true]);
  });

  it('is picked from the models the provider named, once a test came through', async () => {
    answers['/ai/providers'] = [];
    post.mockResolvedValue({ ok: true, models: ['gpt-5', 'gpt-5-mini'], error: null });
    const put = vi.spyOn(api, 'put').mockResolvedValue(PROVIDER);
    shown(<AiProvidersCard />);
    await press(text.aiAddProvider);
    await userEvent.type(screen.getByLabelText(text.aiApiKey), 'sk-a-key-of-the-test');
    await press(text.aiTestConnection);

    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: text.aiPickModel }),
      'gpt-5-mini',
    );
    await press(text.aiSave);

    await waitFor(() =>
      expect(put).toHaveBeenCalledExactlyOnceWith(
        '/ai/providers',
        expect.objectContaining({
          provider: 'openai',
          model: 'gpt-5-mini',
          apiKey: 'sk-a-key-of-the-test',
        }),
      ),
    );
  });

  it.each([
    ['model', text.aiModel],
    ['address', text.aiOllamaUrl],
  ])('has nothing more said of its test once the %s tested is another', async (_what, label) => {
    answers['/ai/providers'] = [];
    post.mockResolvedValue({ ok: false, models: [], error: 'no such model' });
    shown(<AiProvidersCard />);
    await press(text.aiAddProvider);
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: text.aiProvider }),
      'ollama',
    );
    await userEvent.type(screen.getByLabelText(text.aiModel), 'llama3.1:8');
    await userEvent.type(screen.getByLabelText(text.aiOllamaUrl), 'http://192.0.2.7:1143');
    await press(text.aiTestConnection);
    expect(await screen.findByText(/no such model/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(label), '4');

    expect(screen.queryByText(/no such model/)).toBeNull();
  });

  it('is asked of a server of one’s own at the address typed, with no key', async () => {
    answers['/ai/providers'] = [];
    const put = vi.spyOn(api, 'put').mockResolvedValue(PROVIDER);
    shown(<AiProvidersCard />);
    await press(text.aiAddProvider);
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: text.aiProvider }),
      'ollama',
    );
    await userEvent.type(screen.getByLabelText(text.aiModel), 'llama3.1:8b');
    await userEvent.type(screen.getByLabelText(text.aiOllamaUrl), 'http://192.0.2.7:11434');
    expect(screen.queryByLabelText(text.aiApiKey)).toBeNull();
    await press(text.aiSave);

    await waitFor(() =>
      expect(put).toHaveBeenCalledExactlyOnceWith(
        '/ai/providers',
        expect.objectContaining({
          provider: 'ollama',
          baseUrl: 'http://192.0.2.7:11434',
          apiKey: undefined,
        }),
      ),
    );
  });
});

describe('a password changed', () => {
  it('is said to be, and then every session ends, this one too', async () => {
    post.mockResolvedValue(undefined);
    shown(<PasswordCard />);
    for (const [label, value] of [
      [text.currentPassword, 'the old password'],
      [text.newPasswordLabel, 'a new long password'],
      [text.repeatNewPassword, 'a new long password'],
    ] as const)
      await userEvent.type(screen.getByLabelText(label), value);

    await press(text.changePassword);

    expect(await screen.findByText(text.passwordChanged)).toHaveAttribute('role', 'status');
    // Not at once: the reader reads that it worked first.
    expect(end).not.toHaveBeenCalled();
    await waitFor(() => expect(end).toHaveBeenCalledExactlyOnceWith('/login'), { timeout: 4000 });
  });

  it('is said not to be, with why, and nobody is signed out', async () => {
    post.mockRejectedValue(silence());
    shown(<PasswordCard />);
    for (const label of [text.currentPassword, text.newPasswordLabel, text.repeatNewPassword])
      await userEvent.type(screen.getByLabelText(label), 'the same password');

    await press(text.changePassword);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(end).not.toHaveBeenCalled();
  });
});

describe('the address of an account', () => {
  it('is changed by a link sent to the new one, which the card then says', async () => {
    post.mockResolvedValue(undefined);
    shown(<EmailCard me={ME} />);
    await press(text.changeEmail);
    await userEvent.type(screen.getByLabelText(text.changeEmailNew), ' new@example.test ');
    await userEvent.type(screen.getByLabelText(text.currentPassword), 'my password');

    await press(text.changeEmailSubmit);

    expect(await screen.findByRole('status')).toHaveTextContent(text.changeEmailSent);
    expect(post).toHaveBeenCalledExactlyOnceWith('/users/me/email', {
      newEmail: 'new@example.test',
      currentPassword: 'my password',
    });
    expect(screen.queryByLabelText(text.changeEmailNew)).toBeNull();
  });

  it('cannot be changed on an instance that sends no mail', async () => {
    shown(<EmailCard me={{ ...ME, emailVerified: false }} />, false);

    expect(await screen.findByText(text.changeEmailDisabled)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('gets its link to confirm it again, once', async () => {
    post.mockRejectedValueOnce(silence()).mockResolvedValue(undefined);
    shown(<EmailCard me={{ ...ME, emailVerified: false }} />);

    await press(text.resendVerification);
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);

    await press(text.resendVerification);
    expect(await screen.findByRole('status')).toHaveTextContent(text.resendVerificationSent);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: text.resendVerification })).toBeNull();
    expect(post).toHaveBeenLastCalledWith('/users/me/email/resend-verification');
  });
});

describe('an account deleted', () => {
  const filled = async (email = ME.email.toLowerCase()) => {
    await press(text.deleteAccount);
    await userEvent.type(screen.getByLabelText(text.deleteAccountTypeEmail), email);
    await userEvent.type(screen.getByLabelText(text.deleteAccountTypePassword), 'my password');
  };

  it('is gone with its session, once its own address and the password are typed', async () => {
    remove.mockResolvedValue(undefined);
    shown(<DangerZoneCard me={ME} />);
    await filled('someone@example.test');
    expect(screen.getByRole('button', { name: text.deleteAccountConfirm })).toBeDisabled();

    // The address is the same in any case of its letters.
    const address = screen.getByLabelText(text.deleteAccountTypeEmail);
    await userEvent.clear(address);
    await userEvent.type(address, ' reader@EXAMPLE.test');
    await press(text.deleteAccountConfirm);

    await waitFor(() => expect(end).toHaveBeenCalledExactlyOnceWith('/'));
    expect(remove).toHaveBeenCalledExactlyOnceWith('/users/me', {
      currentPassword: 'my password',
    });
  });

  it('is not, once that is called off, and nothing typed is left behind', async () => {
    remove.mockRejectedValue(silence());
    answers['/users/me/second-factor'] = { enabled: true };
    shown(<DangerZoneCard me={ME} />);
    await filled();
    const code = await screen.findByLabelText(messages.secondFactor.code);
    await userEvent.type(code, '123456');
    await press(text.deleteAccountConfirm);
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    // A code is good for one request: the next one is typed anew.
    await userEvent.clear(code);
    await userEvent.type(code, '654321');

    await press(messages.common.cancel);
    await press(text.deleteAccount);

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText(text.deleteAccountTypeEmail)).toHaveValue('');
    expect(screen.getByLabelText(text.deleteAccountTypePassword)).toHaveValue('');
    expect(screen.getByLabelText(messages.secondFactor.code)).toHaveValue('');
    expect(end).not.toHaveBeenCalled();
  });
});
