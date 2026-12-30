// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminApi, type InstanceSettingsDto } from '@/lib/admin-api';
import * as clipboard from '@/lib/clipboard';
import { ApiClientError } from '@/lib/http';
import { plain } from '@/testing/spaces';
import messages from '../../../messages/en.json';
import { ReviewerConfigCard } from './reviewer-config-card';

const text = messages.admin.reviewer;
const settings = (reviewerEnabled: boolean, reviewerPasswordSet: boolean): InstanceSettingsDto => ({
  reviewerEnabled,
  reviewerPasswordSet,
  updatedAt: '2026-11-10T12:00:00.000Z',
});

/** The card over what the instance has, and what it is told to change. */
async function shown(now: InstanceSettingsDto) {
  vi.spyOn(adminApi, 'instanceSettings').mockResolvedValue(now);
  const patch = vi.spyOn(adminApi, 'patchInstanceSettings');
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ReviewerConfigCard />
    </NextIntlClientProvider>,
  );
  await screen.findByText(text.statusLabel);
  return patch;
}
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));

describe("the reviewers' page, switched on and off", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('says it is on only with a password, and has an address to hand on only then', async () => {
    const patch = await shown(settings(false, false));
    expect(screen.getByText(text.statusDisabled)).toBeInTheDocument();
    patch.mockResolvedValue(settings(true, false));

    await press(text.enable);

    expect(patch).toHaveBeenCalledWith({ reviewerEnabled: true });
    expect(await screen.findByText(text.statusEnabledNoPassword)).toBeInTheDocument();
    expect(screen.queryByText(`${window.location.origin}/review`)).toBeNull();
  });

  it('is switched off for everybody at a press, and says so', async () => {
    const patch = await shown(settings(true, true));
    expect(screen.getByText(text.statusEnabled)).toBeInTheDocument();
    patch.mockResolvedValue(settings(false, true));

    await press(text.disable);

    expect(patch).toHaveBeenCalledWith({ reviewerEnabled: false });
    expect(await screen.findByText(text.statusDisabled)).toBeInTheDocument();
    expect(screen.queryByText(text.shareTitle)).toBeNull();
  });

  it('stays as it was, with why, where the change was refused', async () => {
    const patch = await shown(settings(true, true));
    patch.mockRejectedValue(new ApiClientError(0, 'NETWORK', 'Failed to fetch'));

    await press(text.disable);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.getByText(text.statusEnabled)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: text.disable })).toBeEnabled();
  });

  it('is not switched again while the answer is out, and nothing is said any more of the try before', async () => {
    const patch = await shown(settings(true, true));
    patch.mockRejectedValueOnce(new ApiClientError(0, 'NETWORK', 'Failed to fetch'));
    await press(text.disable);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    let answer!: (now: InstanceSettingsDto) => void;
    patch.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));

    await press(text.disable);

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: text.disable })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await act(async () => answer(settings(false, true)));
    expect(screen.getByRole('button', { name: text.enable })).not.toHaveAttribute('aria-disabled');
  });

  it('has its address copied at a press, and says so for a moment', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const copy = vi.spyOn(clipboard, 'copyText').mockResolvedValue(true);
    await shown(settings(true, true));

    await press(text.copy);

    expect(copy).toHaveBeenCalledWith(`${window.location.origin}/review`);
    expect(await screen.findByRole('button', { name: text.copied })).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(1600));
    expect(screen.getByRole('button', { name: text.copy })).toBeInTheDocument();
  });

  it('is not said to be copied where the browser gives no clipboard: the address stands there to be copied by hand', async () => {
    vi.spyOn(clipboard, 'copyText').mockResolvedValue(false);
    await shown(settings(true, true));

    await press(text.copy);

    expect(screen.queryByRole('button', { name: text.copied })).toBeNull();
    expect(screen.getByText(`${window.location.origin}/review`)).toBeInTheDocument();
  });
});

describe('the password of the reviewers', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is taken away at a press, after which nobody can sign in', async () => {
    const patch = await shown(settings(true, true));
    patch.mockResolvedValue(settings(true, false));

    await press(text.clearPassword);

    expect(patch).toHaveBeenCalledWith({ reviewerPassword: '' });
    expect(await screen.findByText(text.statusEnabledNoPassword)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: text.clearPassword })).toBeNull();
  });

  it.each([
    ['too short a one, by how long it has to be', 400, 'VALIDATION_FAILED', text.passwordLength],
    ['anything else, by its reason', 0, 'NETWORK', messages.errors.NETWORK],
  ])('stays in its fields when it is refused: %s', async (_what, status, code, said) => {
    const patch = await shown(settings(true, true));
    patch.mockRejectedValue(new ApiClientError(status, code, 'no'));
    const fields = [text.rotatePassword, text.repeatPassword].map((label) =>
      screen.getByLabelText(label),
    );
    for (const field of fields) await userEvent.type(field, 'Reviewer-Passw0rd-1');

    await press(text.savePassword);

    expect(await screen.findByRole('alert')).toHaveTextContent(plain(said));
    for (const field of fields) expect(field).toHaveValue('Reviewer-Passw0rd-1');
  });
});
