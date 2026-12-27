// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile, WaterDay } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { plain, spaced } from '@/testing/spaces';
import messages from '../../messages/en.json';
import { WaterCard } from './water-card';

// The chart is fetched on demand and draws nothing in a DOM without a size: a stand-in says what it was given.
vi.mock('next/dynamic', async () => {
  const { createElement } = await import('react');
  return {
    default: () => (props: { days: { day: string }[]; target: number | null; shown: string }) =>
      createElement(
        'p',
        { 'data-testid': 'water-chart' },
        `${props.days.length} days to ${props.shown}, a line at ${props.target ?? 'none'}`,
      ),
  };
});

const texts = messages.water;
const PROFILE = { id: '6f1c2b1e-7a52-4a3a-9d0e-0a1b2c3d4e5f', name: 'Me' } as Profile;
const DAY = '2026-11-07';
const LAST = {
  id: '2b9c7f0e-1d4a-4c2b-8f6e-5a4b3c2d1e0f',
  ml: 330,
  at: '2026-11-07T13:05:00.000Z',
};

const aDay = (over: Partial<WaterDay> = {}): WaterDay => ({
  day: DAY,
  ml: 500,
  target: 2000,
  entries: 2,
  last: LAST,
  days: [2100, 0, 1800, 2000, 900, 2400, 500].map((ml, at) => ({
    day: `2026-11-0${at + 1}`,
    ml,
  })),
  ...over,
});

function shown(day: WaterDay) {
  vi.spyOn(api, 'get').mockResolvedValue(day);
  const post = vi.spyOn(api, 'post');
  const remove = vi.spyOn(api, 'delete');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidated = vi.spyOn(client, 'invalidateQueries');
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <WaterCard profile={PROFILE} day={DAY} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return { post, remove, invalidated };
}

describe("the water of a profile's day", () => {
  beforeEach(() => {
    process.env.TZ = 'Europe/Warsaw';
  });
  afterEach(() => vi.restoreAllMocks());

  it('says once that the card can be turned off in the profile, and not again in this browser once that is closed', async () => {
    window.localStorage.removeItem('water-card-note-closed');
    shown(aDay());

    const profile = await screen.findByRole('link', { name: 'in the profile' });
    expect(profile).toHaveAttribute('href', '/profile');
    await userEvent.click(screen.getByRole('button', { name: messages.common.close }));
    expect(screen.queryByRole('link', { name: 'in the profile' })).toBeNull();

    cleanup();
    shown(aDay());
    await screen.findByText(/of 2 L$/);
    expect(screen.queryByRole('link', { name: 'in the profile' })).toBeNull();
    window.localStorage.removeItem('water-card-note-closed');
  });

  it('says what was drunk against the target, and how far that goes', async () => {
    shown(aDay());

    const total = await screen.findByText(/of 2 L$/);
    expect(plain(total.textContent)).toBe('0.5 L of 2 L');
    // Read out as it changes: what a press of an amount came to.
    expect(total).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByRole('progressbar', { name: texts.title })).toHaveAttribute(
      'aria-valuenow',
      '500',
    );
    expect(api.get).toHaveBeenCalledWith(`/water?profileId=${PROFILE.id}&day=${DAY}`);
  });

  it('adds 200, 250 or 330 ml at a press, and says the day as the API answers it', async () => {
    const { post } = shown(aDay());
    post.mockResolvedValue(aDay({ ml: 830, entries: 3 }));

    for (const ml of [200, 250, 330]) {
      await userEvent.click(await screen.findByRole('button', { name: spaced(`+${ml} ml`) }));
      expect(post).toHaveBeenLastCalledWith('/water', { profileId: PROFILE.id, day: DAY, ml });
    }
    expect(plain((await screen.findByText(/^0\.83 L/)).textContent)).toBe('0.83 L of 2 L');
  });

  it('stands its three amounts as one group of tonal buttons, joined in a row where they fit', async () => {
    shown(aDay());
    const amounts = await Promise.all(
      [200, 250, 330].map((ml) => screen.findByRole('button', { name: spaced(`+${ml} ml`) })),
    );

    // Tonal, beside the card's one action, and one row of a container that knows its width.
    for (const amount of amounts) expect(amount).toHaveClass('bg-primary/15', '@[16rem]:flex-1');
    expect(amounts[0]!.parentElement).toBe(amounts[2]!.parentElement);
    expect(amounts[0]!.parentElement!.parentElement).toHaveClass('@container');
  });

  it("reads the bell again once water is added, the day's reminder read by the API, and not once water is removed", async () => {
    const { post, remove, invalidated } = shown(aDay());
    post.mockResolvedValue(aDay({ ml: 830, entries: 3 }));
    remove.mockResolvedValue(aDay({ ml: 170, entries: 1 }));
    const bell = () =>
      invalidated.mock.calls.filter(
        ([filters]) => filters?.queryKey?.[0] === 'notifications-unread',
      );

    await userEvent.click(await screen.findByRole('button', { name: spaced('+250 ml') }));
    await waitFor(() => expect(bell()).toHaveLength(1));

    await userEvent.click(await screen.findByRole('button', { name: /^Remove the last entry/ }));
    await waitFor(() => expect(remove).toHaveBeenCalled());
    expect(bell()).toHaveLength(1);
  });

  it('comes to its card once the day is shown, where a page was opened at the card', async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    shown(aDay());
    await screen.findByText(/of 2 L$/);
    expect(scroll).not.toHaveBeenCalled();
    cleanup();

    // A reminder of water links to the card of its profile.
    window.history.replaceState(null, '', `/dashboard#water-${PROFILE.id}`);
    try {
      shown(aDay());
      await screen.findByText(/of 2 L$/);
      await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
      expect(scroll.mock.contexts[0]).toHaveAttribute('id', `water-${PROFILE.id}`);
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('adds an amount of its own, and nothing that is no amount', async () => {
    const { post } = shown(aDay());
    post.mockResolvedValueOnce(aDay({ ml: 620, entries: 3 }));
    const add = await screen.findByRole('button', { name: texts.add });
    const field = screen.getByRole('spinbutton', { name: (name) => name.startsWith(texts.own) });

    expect(add).toBeDisabled();
    await userEvent.type(field, '120');
    await userEvent.click(add);
    expect(post).toHaveBeenLastCalledWith('/water', { profileId: PROFILE.id, day: DAY, ml: 120 });
  });

  it('says why an amount of its own cannot be added: a whole number of millilitres from 1 to 5000', async () => {
    const { post } = shown(aDay());
    const add = await screen.findByRole('button', { name: texts.add });
    const field = screen.getByRole('spinbutton', { name: (name) => name.startsWith(texts.own) });
    const said = 'A whole number of millilitres, from 1 to 5000.';

    for (const wrong of ['0', '-5', '5001', '250.5']) {
      await userEvent.clear(field);
      await userEvent.type(field, wrong);
      // The figure keeps to its word by a no-break space, which `toHaveTextContent` would fold into a plain one.
      expect(screen.getByRole('alert').textContent).toBe(said);
      expect(field).toHaveAccessibleDescription(said);
      expect(field).toBeInvalid();
      expect(add).toBeDisabled();
    }
    await userEvent.clear(field);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await userEvent.type(field, '5000');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(add).toBeEnabled();
    expect(post).not.toHaveBeenCalled();
  });

  it('removes the last entry at a press, naming its amount and time, with no window to confirm', async () => {
    const { remove } = shown(aDay());
    remove.mockResolvedValueOnce(aDay({ ml: 170, entries: 1, last: null }));

    const button = await screen.findByRole('button', { name: /^Remove the last entry/ });
    // One run of words, which a narrow card wraps as a line of text: the entry is not a column of its own beside it.
    expect(button.querySelectorAll(':scope > span')).toHaveLength(1);
    expect(plain(button.textContent)).toBe('Remove the last entry (330 ml · 2:05 PM)');
    await userEvent.click(button);
    expect(remove).toHaveBeenCalledWith(`/water/${LAST.id}`);
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull());
  });

  it('offers no entry to remove on a day that holds none', async () => {
    shown(aDay({ ml: 0, entries: 0, last: null }));

    await screen.findByText(/of 2 L$/);
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
  });

  it('says the seven days in words, each that reached the target as reached, and how many did', async () => {
    shown(aDay());

    expect(await screen.findByText('On target: 3 of 7 days')).toBeInTheDocument();
    expect(screen.getByTestId('water-chart')).toHaveTextContent(`7 days to ${DAY}, a line at 2000`);
    const days = within(screen.getByRole('list', { name: /^Water of the 7\sdays/ }));
    expect(days.getAllByRole('listitem').map((day) => plain(day.textContent))).toEqual([
      'Sun, Nov 1: 2.1 L, target reached',
      'Mon, Nov 2: 0 L',
      'Tue, Nov 3: 1.8 L',
      'Wed, Nov 4: 2 L, target reached',
      'Thu, Nov 5: 0.9 L',
      'Fri, Nov 6: 2.4 L, target reached',
      'Sat, Nov 7: 0.5 L',
    ]);
  });

  it('draws no chart for a week with water on fewer than two days, a line in its place, and keeps its buttons', async () => {
    // Water on one day of the seven: today's.
    shown(aDay({ days: aDay().days.map((d) => ({ ...d, ml: d.day === DAY ? 500 : 0 })) }));

    expect(await screen.findByText(texts.chartLater)).toBeInTheDocument();
    expect(screen.queryByTestId('water-chart')).not.toBeInTheDocument();
    expect(screen.queryByText(/^On target:/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^\+200/ })).toBeInTheDocument();
  });

  it('draws the chart from the second day with water on', async () => {
    shown(aDay({ days: aDay().days.map((d, at) => ({ ...d, ml: at < 5 ? 0 : 400 })) }));

    expect(await screen.findByTestId('water-chart')).toBeInTheDocument();
    expect(screen.queryByText(texts.chartLater)).not.toBeInTheDocument();
  });

  it('says only what was drunk where the profile names no target', async () => {
    shown(aDay({ target: null, ml: 1250 }));

    expect(plain((await screen.findByText(/drunk$/)).textContent)).toBe('1.25 L drunk');
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByText(/^On target/)).toBeNull();
  });
});

describe('an amount of water still on its way when another card takes the place', () => {
  const OTHER = { id: '7f1c2b1e-7a52-4a3a-9d0e-0a1b2c3d4e5f', name: 'Olek' } as Profile;
  const BEFORE = '2026-11-06';
  const said = () => plain(screen.getByText(/of 2 L$/).textContent);

  /** The card of a day on which half a litre was drunk, with an amount added to it that waits for its answer. */
  async function withAnAmountOnItsWay() {
    const drunk: Record<string, number> = {
      [`${PROFILE.id} ${DAY}`]: 500,
      [`${PROFILE.id} ${BEFORE}`]: 2400,
      [`${OTHER.id} ${DAY}`]: 1800,
    };
    vi.spyOn(api, 'get').mockImplementation((path: string) => {
      const asked = new URLSearchParams(path.split('?')[1]);
      const ml = drunk[`${asked.get('profileId')} ${asked.get('day')}`]!;
      return Promise.resolve(aDay({ day: asked.get('day')!, ml }) as never);
    });
    let answer: (day: WaterDay) => void = () => undefined;
    vi.spyOn(api, 'post').mockReturnValue(
      new Promise<WaterDay>((resolve) => (answer = resolve)) as never,
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
    });
    const card = (profile: Profile, day: string) => (
      <QueryClientProvider client={client}>
        <NextIntlClientProvider locale="en" messages={messages}>
          <WaterCard profile={profile} day={day} />
        </NextIntlClientProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(card(PROFILE, DAY));
    await waitFor(() => expect(said()).toBe('0.5 L of 2 L'));
    await userEvent.click(screen.getByRole('button', { name: spaced('+250 ml') }));
    return {
      goesTo: (profile: Profile, day: string) => rerender(card(profile, day)),
      isAnswered: () => act(async () => answer(aDay({ ml: 750 }))),
    };
  }

  afterEach(() => vi.restoreAllMocks());

  it.each([
    ['another day', PROFILE, BEFORE, '2.4 L of 2 L'],
    ['another person', OTHER, DAY, '1.8 L of 2 L'],
  ])('is not kept as the water of %s', async (_what, profile, day, theirs) => {
    const { goesTo, isAnswered } = await withAnAmountOnItsWay();

    goesTo(profile, day);
    await waitFor(() => expect(said()).toBe(theirs));
    await isAnswered();
    expect(said()).toBe(theirs);

    // The day it was added to has it.
    goesTo(PROFILE, DAY);
    await waitFor(() => expect(said()).toBe('0.75 L of 2 L'));
  });
});

describe('the water card, when the day cannot be read', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('says why and offers to read it again, instead of waiting for ever', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new ApiClientError(0, 'NETWORK', 'Failed to fetch'));
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <NextIntlClientProvider locale="en" messages={messages}>
          <WaterCard profile={PROFILE} day={DAY} />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.getByRole('button', { name: messages.common.retry })).toBeInTheDocument();
  });
});
