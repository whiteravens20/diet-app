// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DiaryDay, Profile } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import messages from '../../messages/en.json';
import { TodayCard } from './today-card';
import { plain, wholeLine } from '@/testing/spaces';

// The diary's window is fetched on the press: a stand-in says what went wrong, writes one meal of one's own when it is
// sent and can be closed.
vi.mock('next/dynamic', async () => {
  const { createElement } = await import('react');
  return {
    default:
      () =>
      (props: {
        meal: string;
        error: string | null;
        onSubmit: (entry: object) => void;
        onClose: () => void;
      }) =>
        createElement(
          'div',
          { role: 'dialog', 'aria-label': 'The diary window' },
          props.error && createElement('p', { role: 'alert' }, props.error),
          createElement('button', { type: 'button', onClick: props.onClose }, 'Close it'),
          createElement(
            'button',
            {
              type: 'button',
              onClick: () =>
                props.onSubmit({
                  kind: 'meal',
                  mealType: props.meal,
                  name: 'Soup',
                  servings: 1,
                  nutrition: { calories: 300 },
                }),
            },
            'Write it',
          ),
        ),
  };
});

const texts = messages.diary;
const profile = { id: '6f1c2b1e-7a52-4a3a-9d0e-0a1b2c3d4e5f', name: 'Me' } as Profile;

const aDay = (): DiaryDay =>
  ({
    profileId: profile.id,
    date: '2026-11-19',
    target: {
      calories: 2000,
      protein: 125,
      fat: 67,
      carbs: 225,
      carbsFloor: null,
      from: 'profile',
    },
    plan: null,
    entries: [],
    eaten: { calories: 750, protein: 34, fat: 19, carbs: 109 },
    estimated: false,
  }) as unknown as DiaryDay;

function shown(answer: DiaryDay | Error) {
  const get = vi.spyOn(api, 'get').mockImplementation((path: string) =>
    // What eating an entry takes off the pantry: nothing here.
    path.endsWith('/pantry')
      ? Promise.resolve({ offer: [], taken: [] } as never)
      : answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve(answer as never),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>
        <TodayCard profile={profile} />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  return { get, client };
}

describe("today's card on the dashboard", () => {
  afterEach(() => vi.restoreAllMocks());

  it('says what was eaten today against the target, and leads to the diary of the day', async () => {
    const { get } = shown(aDay());

    expect(await screen.findByText(wholeLine('750 of 2000 kcal'))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: texts.openDiary })).toHaveAttribute(
      'href',
      `/diary?profile=${profile.id}`,
    );
    expect(get.mock.calls[0]![0]).toMatch(
      new RegExp(`^/diary/day\\?profileId=${profile.id}&date=`),
    );
  });

  it('says what was eaten of each macronutrient against its target in small print', async () => {
    shown(aDay());
    await screen.findByText(wholeLine('750 of 2000 kcal'));

    const said = screen.getAllByRole('definition').map((one) => plain(one.textContent ?? ''));
    expect(screen.getAllByRole('term').map((one) => one.textContent)).toEqual([
      messages.macrosLine.protein,
      messages.macrosLine.fat,
      messages.macrosLine.carbs,
    ]);
    expect(said).toEqual(['34 of 125 g', '19 of 67 g', '109 of 225 g'].map(plain));
  });

  it("says a diet's band on a line of its own, the carbohydrate as the diet counts it, in a warning's colour only over it", async () => {
    const low = aDay();
    shown({
      ...low,
      target: { ...low.target, carbs: 102, carbsFloor: 51 },
      eatenCountedCarbs: 40,
    } as DiaryDay);
    const under = await screen.findByText(wholeLine('Carbs less fibre: below the range 51–102 g'));

    expect(under).not.toHaveClass('text-warning');
    expect(screen.getAllByRole('definition').map((one) => plain(one.textContent ?? ''))).toContain(
      plain('40 g'),
    );
  });

  it("says over a diet's band in a warning's colour", async () => {
    const low = aDay();
    shown({
      ...low,
      target: { ...low.target, carbs: 102, carbsFloor: 51 },
      eatenCountedCarbs: 108,
    } as DiaryDay);

    expect(
      await screen.findByText(wholeLine('Carbs less fibre: above the range 51–102 g')),
    ).toHaveClass('text-warning');
  });

  it("opens the diary's window over the dashboard, and writes what it is given for today", async () => {
    shown(aDay());
    const posted = vi.spyOn(api, 'post').mockResolvedValue({} as never);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: texts.addTitle }));
    await user.click(screen.getByRole('button', { name: 'Write it' }));

    expect(posted).toHaveBeenCalledWith('/diary/entries', {
      kind: 'meal',
      mealType: 'breakfast',
      name: 'Soup',
      servings: 1,
      nutrition: { calories: 300 },
      profileId: profile.id,
      date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    // Written, the window goes.
    expect(await screen.findByRole('button', { name: texts.addTitle })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens the window without what went wrong the time before', async () => {
    shown(aDay());
    vi.spyOn(api, 'post').mockRejectedValue(new ApiClientError(0, 'NETWORK', 'Failed to fetch'));
    const add = await screen.findByRole('button', { name: texts.addTitle });
    await userEvent.click(add);
    await userEvent.click(screen.getByRole('button', { name: 'Write it' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);

    await userEvent.click(screen.getByRole('button', { name: 'Close it' }));
    await userEvent.click(add);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('leaves the window opened anew open once the entry before is written', async () => {
    shown(aDay());
    let written: (entry: unknown) => void = () => undefined;
    vi.spyOn(api, 'post').mockReturnValue(new Promise((resolve) => (written = resolve)) as never);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: texts.addTitle }));
    await user.click(screen.getByRole('button', { name: 'Write it' }));
    await user.click(screen.getByRole('button', { name: 'Close it' }));
    await user.click(screen.getByRole('button', { name: texts.addTitle }));
    await act(async () => written({ kind: 'meal', planChange: null }));

    expect(screen.getByRole('dialog', { name: 'The diary window' })).toBeInTheDocument();
  });

  it('says on the card, and not in the window opened since, why the entry before was not written', async () => {
    shown(aDay());
    let refuse: (why: Error) => void = () => undefined;
    const post = vi
      .spyOn(api, 'post')
      .mockReturnValue(new Promise((_, reject) => (refuse = reject)) as never);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: texts.addTitle }));
    await user.click(screen.getByRole('button', { name: 'Write it' }));
    await user.click(screen.getByRole('button', { name: 'Close it' }));
    await user.click(screen.getByRole('button', { name: texts.addTitle }));
    await act(async () => refuse(new ApiClientError(0, 'NETWORK', 'Failed to fetch')));

    const said = screen.getByRole('alert');
    expect(said).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.getByRole('dialog', { name: 'The diary window' })).not.toContainElement(said);

    // It goes as the next entry is sent.
    post.mockReturnValue(new Promise(() => undefined) as never);
    await user.click(screen.getByRole('button', { name: 'Write it' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it("reads the bell again once an entry is written, the day's reminder read by the API", async () => {
    const { client } = shown(aDay());
    const invalidated = vi.spyOn(client, 'invalidateQueries');
    vi.spyOn(api, 'post').mockResolvedValue({ kind: 'meal', planChange: null } as never);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: texts.addTitle }));
    await user.click(screen.getByRole('button', { name: 'Write it' }));

    await vi.waitFor(() =>
      expect(
        invalidated.mock.calls.filter(
          ([filters]) => filters?.queryKey?.[0] === 'notifications-unread',
        ),
      ).toHaveLength(1),
    );
  });

  it.each([
    ['an ingredient', 'ingredient', true],
    ['a recipe', 'recipe', true],
    ["a meal of one's own", 'meal', false],
  ])(
    'asks, once %s is written, what eating it takes off the pantry where that is something',
    async (_what, kind, asked) => {
      const { get } = shown(aDay());
      const entry = '55555555-5555-4555-8555-555555555559';
      vi.spyOn(api, 'post').mockResolvedValue({ id: entry, kind, planChange: null } as never);
      const user = userEvent.setup();

      await user.click(await screen.findByRole('button', { name: texts.addTitle }));
      await user.click(screen.getByRole('button', { name: 'Write it' }));

      await screen.findByRole('button', { name: texts.addTitle });
      if (asked)
        await vi.waitFor(() => expect(get).toHaveBeenCalledWith(`/diary/entries/${entry}/pantry`));
      else expect(get).not.toHaveBeenCalledWith(`/diary/entries/${entry}/pantry`);
    },
  );

  it("says in a word that the plan's day was sized again where what it writes moved it", async () => {
    shown(aDay());
    vi.spyOn(api, 'post').mockResolvedValue({
      planChange: {
        plan: { id: 'p', days: [] },
        rebalance: { changes: [{ mealId: 'm', before: 1, after: 0.8 }] },
      },
    } as never);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: texts.addTitle }));
    await user.click(screen.getByRole('button', { name: 'Write it' }));

    expect(await screen.findByText(messages.mealPlans.rebalanceTitle)).toBeInTheDocument();
  });

  it('says why where the day cannot be read, and still offers to add to it', async () => {
    shown(new ApiClientError(503, 'UNAVAILABLE', 'down'));

    expect(await screen.findByRole('button', { name: messages.common.retry })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: texts.addTitle })).toBeInTheDocument();
  });
});
