// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { aPlan } from '@/testing/plan';
import { plain, spaced } from '@/testing/spaces';
import messages from '../../messages/en.json';
import { ApplyFavoriteSetButton } from './apply-favorite-set-button';

const text = messages.favoriteSets;
const SET = { id: '66666666-6666-4666-8666-666666666666', label: 'Weekday' };
/** Four days, of which the first is over by the day of the tests. */
const PLAN = aPlan({ startDate: '2026-01-04', durationDays: 4 });

const post = vi.spyOn(api, 'post');
const applied = vi.fn();

const opened = async (plan = PLAN) => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ApplyFavoriteSetButton plan={plan} profileId={plan.profileId} onApplied={applied} />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  await press(text.apply);
  await screen.findByRole('option', { name: SET.label });
};
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const pick = () =>
  userEvent.selectOptions(screen.getByRole('combobox', { name: text.applyPickSet }), SET.label);
const day = (name: string) => screen.getByRole('checkbox', { name: spaced(name) });
/** What was sent: the days the set goes on, and whether the other days of a cooking go with them. */
const sent = () => post.mock.calls.map(([, body]) => body);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-05T12:00:00') });
  applied.mockReset();
  post.mockReset().mockResolvedValue({ ...PLAN, effects: null, undo: null });
  vi.spyOn(api, 'get').mockResolvedValue([SET]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the days of a plan a favourite set is put on', () => {
  it('are those still to come, all of them until some are unticked', async () => {
    await opened();
    expect(
      screen.getAllByRole('checkbox').map((box) => plain(box.closest('label')!.textContent)),
    ).toEqual(['Mon, Jan 5', 'Tue, Jan 6', 'Wed, Jan 7']);
    await pick();

    await userEvent.click(day('Tue, Jan 6'));
    await press(text.applyConfirm);

    await waitFor(() => expect(applied).toHaveBeenCalledOnce());
    expect(sent()).toEqual([{ planId: PLAN.id, dayDates: ['2026-01-05', '2026-01-07'] }]);
    expect(applied.mock.calls[0]![1]).toEqual(['2026-01-05', '2026-01-07']);
    // Put on, the choice is folded.
    expect(screen.getByRole('button', { name: text.apply })).toBeInTheDocument();
  });

  it('can be ticked one by one, and all at once', async () => {
    await opened();
    for (const name of ['Mon, Jan 5', 'Tue, Jan 6', 'Wed, Jan 7']) await userEvent.click(day(name));
    await userEvent.click(day('Wed, Jan 7'));
    expect(day('Mon, Jan 5')).not.toBeChecked();
    expect(day('Wed, Jan 7')).toBeChecked();

    await press(text.applyAllDays);

    for (const box of screen.getAllByRole('checkbox')) expect(box).toBeChecked();
  });

  it('are none in a plan that is over, which it says, with nothing to press', async () => {
    await opened(aPlan({ startDate: '2025-12-20', durationDays: 7 }));

    expect(screen.getByText(text.applyNoDays)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('button', { name: text.applyConfirm })).toBeDisabled();
  });
});

describe('a favourite set to be put on days of a plan', () => {
  it('is asked for where none is picked, and so are its days', async () => {
    await opened();

    await press(text.applyConfirm);
    expect(await screen.findByRole('alert')).toHaveTextContent(text.applyPickSet);

    await pick();
    for (const box of screen.getAllByRole('checkbox')) await userEvent.click(box);
    await press(text.applyConfirm);
    expect(await screen.findByRole('alert')).toHaveTextContent(text.applyPickDays);
    expect(post).not.toHaveBeenCalled();
  });

  it('says why it could not be, stays as it was chosen, and says nothing of it once opened anew', async () => {
    post.mockRejectedValue(new ApiClientError(0, 'NETWORK', 'Nothing answered.'));
    await opened();
    await pick();

    await press(text.applyConfirm);
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.getByRole('combobox', { name: text.applyPickSet })).toHaveValue(SET.id);
    expect(applied).not.toHaveBeenCalled();

    await press(text.cancel);
    await press(text.apply);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('changes the other days of a cooking with it in a plan made for cooking ahead, unless kept to its own', async () => {
    const ahead = { ...PLAN, options: { ...PLAN.options, mealPrepFriendly: true } };
    await opened(ahead);
    expect(screen.getByText(text.applyCookingNote)).toBeInTheDocument();
    await pick();
    await press(text.applyConfirm);
    await waitFor(() => expect(post).toHaveBeenCalledOnce());
    expect(sent()[0]).toMatchObject({ together: true });

    await waitFor(() => expect(applied).toHaveBeenCalledOnce());
    await press(text.apply);
    await userEvent.click(screen.getByRole('checkbox', { name: text.applyOnlyChosen }));
    expect(screen.queryByText(text.applyCookingNote)).toBeNull();
    await press(text.applyConfirm);

    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(sent()[1]).not.toHaveProperty('together');
  });
});
