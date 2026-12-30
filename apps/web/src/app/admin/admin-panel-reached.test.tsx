// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DIET_TYPES, MEAL_SLOTS_BY_COUNT } from '@diet-app/shared/constants';
import { adminApi, type AdminStats } from '@/lib/admin-api';
import { ApiClientError } from '@/lib/http';
import messages from '../../../messages/en.json';
import { AdminPanel } from './admin-panel';

const text = messages.admin;
const unreached = new ApiClientError(0, 'NETWORK', 'Failed to fetch');

/** What the overview is drawn from, with nothing of note in it. */
const each = <Value,>(value: Value) =>
  Object.fromEntries(DIET_TYPES.map((diet) => [diet, value])) as Record<string, Value>;
const perMeal = each(Object.fromEntries(MEAL_SLOTS_BY_COUNT[5]!.map((meal) => [meal, 0])));
const STATS = {
  counts: { ingredients: 419, recipes: 183, recipesBase: 171, recipesOwn: 12, substitutions: 8 },
  coverage: perMeal,
  coverageWaiting: perMeal,
  coverageTarget: 20,
  macros: {
    outOfReach: 0.1,
    diets: each({ target: { protein: 0.3, fat: 0.3, carbs: 0.4 }, reached: null }),
  },
  seed: {
    lastSeededAt: null,
    storedHash: null,
    currentHash: 'a'.repeat(64),
    updateAvailable: false,
    files: [],
  },
} as unknown as AdminStats;

const open = () =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <AdminPanel />
    </NextIntlClientProvider>,
  );
const session = (signedIn: boolean) =>
  vi.spyOn(adminApi, 'session').mockResolvedValue({ signedIn, secondFactor: false } as never);

beforeEach(() => {
  vi.spyOn(adminApi, 'status').mockResolvedValue({ enabled: true } as never);
  // The parts of the panel read more once it is open, which is not looked at here.
  for (const read of ['overview', 'retiredIngredients', 'products', 'health'] as const)
    vi.spyOn(adminApi, read).mockReturnValue(new Promise(() => undefined) as never);
});
afterEach(() => vi.restoreAllMocks());

describe('the panel, where the API gives no answer', () => {
  it('says so with the reason, and asks again when told to', async () => {
    let answer!: (status: Awaited<ReturnType<typeof adminApi.status>>) => void;
    vi.mocked(adminApi.status)
      .mockRejectedValueOnce(unreached)
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    session(false);
    open();
    expect(await screen.findByText(text.unreachable)).toBeInTheDocument();
    expect(screen.getByText(messages.errors.NETWORK)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: text.retry }));

    // While it asks, nothing is said to be out of reach.
    expect(screen.queryByText(text.unreachable)).toBeNull();
    await act(async () => answer({ enabled: true } as never));
    expect(await screen.findByLabelText(text.adminPassword)).toBeInTheDocument();
    expect(screen.queryByText(text.unreachable)).toBeNull();
  });
});

describe('the panel, where its first figures cannot be read', () => {
  it('asks for the sign-in of a session that has just ended, with no word of a failure', async () => {
    session(true);
    vi.spyOn(adminApi, 'stats').mockRejectedValue(
      new ApiClientError(401, 'INVALID_ADMIN_SESSION', 'The admin session has ended.'),
    );
    open();

    expect(await screen.findByLabelText(text.adminPassword)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says why over the sign-in where it was no matter of the session', async () => {
    session(true);
    vi.spyOn(adminApi, 'stats').mockRejectedValue(unreached);
    open();

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.getByLabelText(text.adminPassword)).toBeInTheDocument();
  });
});

describe("the panel's sign-in", () => {
  const signIn = async () => {
    session(false);
    open();
    await userEvent.type(await screen.findByLabelText(text.adminPassword), 'a-long-admin-password');
    await userEvent.click(screen.getByRole('button', { name: text.signIn }));
  };

  it('opens the panel with the figures, the session told to nobody but the API', async () => {
    vi.spyOn(adminApi, 'stats').mockResolvedValue(STATS);
    const signed = vi.spyOn(adminApi, 'signIn').mockResolvedValue(undefined);

    await signIn();

    expect(await screen.findByRole('tab', { name: text.tabs.overview })).toBeInTheDocument();
    expect(signed).toHaveBeenCalledWith('admin', 'a-long-admin-password', undefined);
  });

  it('says for how long it is held up after wrong passwords, and not that the password is wrong', async () => {
    const heldUp = new ApiClientError(429, 'TOO_MANY_ATTEMPTS', 'Wait.', undefined, 30);
    vi.spyOn(adminApi, 'signIn').mockRejectedValue(heldUp);

    await signIn();

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/30/));
    expect(screen.queryByText(text.invalidCreds)).toBeNull();
  });
});
