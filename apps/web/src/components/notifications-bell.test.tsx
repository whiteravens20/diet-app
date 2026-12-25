// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Notification } from '@diet-app/shared';
import messages from '../../messages/en.json';
import pl from '../../messages/pl.json';
import { api } from '@/lib/api';
import { ApiClientError, localDate } from '@/lib/http';
import { plain, spaced } from '@/testing/spaces';
import { NotificationsBell, useNotificationText } from './notifications-bell';

// A link goes nowhere in the DOM of the tests: it says only that it was followed.
vi.mock('next/link', () => ({
  default: ({ onClick, ...rest }: ComponentProps<'a'>) => (
    <a
      {...rest}
      onClick={(event) => {
        event.preventDefault();
        onClick?.(event);
      }}
    />
  ),
}));

const PROFILE = '6f1c2b1e-7a52-4a3a-9d0e-0a1b2c3d4e5f';
const PLAN = '11111111-1111-4111-8111-111111111111';

function tree() {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={new QueryClient()}>
        <NotificationsBell />
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
}

describe('NotificationsBell', () => {
  let root: Root | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    document.body.innerHTML = '';
    document.cookie = 'diet_session=; Max-Age=0; Path=/';
    vi.restoreAllMocks();
  });

  it('hydrates without a mismatch when a session is stored', async () => {
    vi.spyOn(api, 'get').mockResolvedValue([]);
    // The server knows of no session, so it renders the signed-out markup.
    const container = document.createElement('div');
    container.innerHTML = renderToString(tree());
    document.body.append(container);
    document.cookie = 'diet_session=1; Path=/';

    const onRecoverableError = vi.fn();
    await act(async () => {
      root = hydrateRoot(container, tree(), { onRecoverableError });
    });

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument();
  });

  it('renders nothing and does not poll when signed out', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue([]);
    await act(async () => {
      render(tree());
    });

    expect(screen.queryByRole('button', { name: 'Notifications' })).not.toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
  });

  it('says why where the notifications could not be read, and that there are none only where there are none', async () => {
    document.cookie = 'diet_session=1; Path=/';
    const get = vi
      .spyOn(api, 'get')
      .mockRejectedValue(new ApiClientError(0, 'NETWORK', 'Failed to fetch'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider client={client}>
          <NotificationsBell />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications' }));

    expect(await screen.findByText(messages.errors.NETWORK)).toBeInTheDocument();
    expect(screen.queryByText(messages.notifications.empty)).toBeNull();

    get.mockResolvedValue([]);
    await act(() => client.invalidateQueries());
    expect(await screen.findByText(messages.notifications.empty)).toBeInTheDocument();
    expect(screen.queryByText(messages.errors.NETWORK)).toBeNull();
  });

  describe('what it says of the reminders that keep the hours of the account', () => {
    const said = (
      type: string,
      payload: unknown,
      texts: typeof messages = messages,
      locale = 'en',
    ) => {
      const { result } = renderHook(() => useNotificationText(), {
        wrapper: ({ children }) => (
          <NextIntlClientProvider locale={locale} messages={texts}>
            {children}
          </NextIntlClientProvider>
        ),
      });
      return plain(result.current({ id: 'n', type, payload } as unknown as Notification));
    };
    const cooking = {
      date: '2026-11-10',
      dishes: [
        {
          planId: PLAN,
          plannedMealId: PLAN,
          dish: 'Porridge',
          alsoDate: '2026-11-11',
          alsoMealType: 'breakfast',
        },
        {
          planId: PLAN,
          plannedMealId: PLAN,
          dish: 'Stew',
          alsoDate: '2026-11-11',
          alsoMealType: 'lunch',
        },
        {
          planId: PLAN,
          plannedMealId: PLAN,
          dish: 'Chicken with rice',
          alsoDate: '2026-11-10',
          alsoMealType: 'dinner',
        },
      ],
    };

    it('names the dishes cooked ahead tomorrow, by what else they cover', () => {
      expect(said('cooking_reminder', cooking)).toBe(
        'Tomorrow you cook ahead: Porridge and Stew, also for the day after; Chicken with rice, also for dinner.',
      );
      expect(said('cooking_reminder', cooking, pl as typeof messages, 'pl')).toBe(
        'Jutro gotujesz na zapas: Porridge i Stew, też na pojutrze; Chicken with rice, też na kolację.',
      );
    });

    it('says what to take out of the freezer for tomorrow, alone or after the dishes cooked ahead', () => {
      const thaw = [
        {
          planId: PLAN,
          plannedMealId: PLAN,
          mealType: 'lunch',
          name: 'Chicken breast',
          amount: 150,
          unit: 'g',
        },
        {
          planId: PLAN,
          plannedMealId: null,
          mealType: null,
          name: 'Salmon',
          amount: 120,
          unit: 'g',
        },
      ];
      expect(said('cooking_reminder', { date: '2026-11-10', dishes: [], thaw })).toBe(
        'Take out of the freezer tonight for tomorrow: Chicken breast, a portion of 150 g for lunch; Salmon, a portion of 120 g.',
      );
      expect(
        said(
          'cooking_reminder',
          { date: '2026-11-10', dishes: [], thaw },
          pl as typeof messages,
          'pl',
        ),
      ).toBe(
        'Wyjmij dziś z zamrażarki na jutro: Chicken breast, porcja 150 g na obiad; Salmon, porcja 120 g.',
      );
      expect(said('cooking_reminder', { ...cooking, thaw: thaw.slice(1) })).toBe(
        'Tomorrow you cook ahead: Porridge and Stew, also for the day after; Chicken with rice, also for dinner. Take out of the freezer tonight for tomorrow: Salmon, a portion of 120 g.',
      );
    });

    it('says what to take out of the freezer food by food: the packages, the meals that eat them and what is kept for the next day', () => {
      // The live Saturday of 2026-12-12: four packages of turkey for breakfast and lunch, the rest for Sunday's breakfast.
      const parcel = (amount: number, number: number, mealType: string) => ({
        parcel: number,
        profileId: PROFILE,
        amount,
        mealType,
        date: '2026-12-12',
        out: false,
      });
      const foods = [
        {
          planId: PLAN,
          ingredientId: PLAN,
          name: 'Turkey breast',
          unit: 'g',
          parcels: [
            parcel(210, 1, 'lunch'),
            parcel(200, 2, 'lunch'),
            parcel(50, 3, 'breakfast'),
            parcel(165, 4, 'breakfast'),
          ],
          amount: 625,
          mealTypes: ['breakfast', 'lunch'],
          later: { amount: 150, date: '2026-12-13', mealType: 'breakfast' },
          left: 0,
        },
      ];
      const reminder = { date: '2026-12-12', dishes: [], thaw: [], foods };
      expect(said('cooking_reminder', reminder)).toBe(
        'Take out of the freezer tonight for tomorrow: Turkey breast, 4 packages (210, 200, 50, and 165 g), 625 g in all: for breakfast and lunch, and 150 g are kept for breakfast on Sunday.',
      );
      expect(said('cooking_reminder', reminder, pl as typeof messages, 'pl')).toBe(
        'Wyjmij dziś z zamrażarki na jutro: Turkey breast, 4 paczki (210, 200, 50 i 165 g), razem 625 g: na śniadanie i obiad, a 150 g na śniadanie w niedzielę.',
      );
      // One package, which the day does not eat whole, of a plan's food eaten by nobody of the profile the next day.
      const one = {
        ...foods[0]!,
        parcels: [{ ...parcel(286, 7, 'lunch') }],
        amount: 286,
        mealTypes: ['lunch'],
        later: null,
        left: 136,
      };
      expect(
        said('cooking_reminder', { ...reminder, foods: [one] }, pl as typeof messages, 'pl'),
      ).toBe(
        'Wyjmij dziś z zamrażarki na jutro: Turkey breast, paczka 286 g: na obiad; 136 g poza planem.',
      );
    });

    it('says that the diary holds nothing today, and names the day of a reminder read after it', () => {
      expect(said('diary_reminder', { day: localDate() })).toBe(
        'Nothing is in the diary today yet: write down what was eaten.',
      );
      expect(said('diary_reminder', { day: '2026-11-09' })).toBe(
        'Nothing is in the diary for November 9: write down what was eaten.',
      );
    });

    it('says what the day drank against its target, and names the day of a reminder read after it', () => {
      expect(said('water_reminder', { day: localDate(), ml: 600, target: 2000 })).toBe(
        'Water today: 0.6 L of 2 L.',
      );
      expect(said('water_reminder', { day: '2026-11-09', ml: 600, target: 2000 })).toBe(
        'Water on November 9: 0.6 L of 2 L.',
      );
    });
  });

  it('takes an amount of water at a press on its reminder, says so, and lets the reminder go', async () => {
    document.cookie = 'diet_session=1; Path=/';
    const reminder = {
      id: '0b1c2d3e-4f50-4617-8293-a4b5c6d7e8f9',
      profileId: PROFILE,
      type: 'water_reminder',
      payload: { day: '2026-11-09', ml: 600, target: 2000 },
      readAt: null,
      createdAt: '2026-11-09T12:00:00.000Z',
    };
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      Promise.resolve((path === '/profiles' ? [{ id: PROFILE, name: 'Me' }] : [reminder]) as never),
    );
    const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
    await act(async () => {
      render(tree());
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications' }));

    await userEvent.click(await screen.findByRole('button', { name: spaced('+330 ml') }));
    expect(post).toHaveBeenCalledWith('/water', { profileId: PROFILE, day: '2026-11-09', ml: 330 });
    expect(plain((await screen.findByText(/^Added/)).textContent)).toBe('Added 330 ml · Me');
    await vi.waitFor(
      () => expect(post).toHaveBeenCalledWith(`/notifications/${reminder.id}/read`),
      { timeout: 6000 },
    );
  });

  it('answers a reminder of what tomorrow takes out of the freezer at a press: every package it names taken out, or nothing', async () => {
    document.cookie = 'diet_session=1; Path=/';
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const reminder = {
      id: '0b1c2d3e-4f50-4617-8293-a4b5c6d7e8f9',
      profileId: PROFILE,
      type: 'cooking_reminder',
      payload: {
        date: tomorrow,
        dishes: [],
        thaw: [],
        foods: [
          {
            planId: PLAN,
            ingredientId: PLAN,
            name: 'Turkey breast',
            unit: 'g',
            parcels: [
              {
                parcel: 4,
                profileId: PROFILE,
                amount: 165,
                mealType: 'breakfast',
                date: tomorrow,
                out: false,
              },
            ],
            amount: 165,
            mealTypes: ['breakfast'],
            later: null,
            left: 15,
          },
        ],
      },
      readAt: null,
      createdAt: '2026-11-09T12:00:00.000Z',
    };
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      Promise.resolve((path === '/profiles' ? [{ id: PROFILE, name: 'Me' }] : [reminder]) as never),
    );
    const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
    await act(async () => {
      render(tree());
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications' }));
    // Choosing opens the day before the meal in its plan, whose note holds the window.
    expect(
      (await screen.findByRole('link', { name: 'Choose packages' })).getAttribute('href'),
    ).toContain(`plan=${PLAN}`);

    await userEvent.click(await screen.findByRole('button', { name: 'Taken out' }));
    expect(post).toHaveBeenCalledWith(`/profiles/${PROFILE}/thaw`, {
      answer: 'taken',
      date: tomorrow,
      taken: [{ planId: PLAN, ingredientId: PLAN, parcel: 4, profileId: PROFILE, amount: 165 }],
    });
    expect(plain((await screen.findByText(/^Saved/)).textContent)).toBe(
      "Saved: taken out. You can undo it until the meal's day in the plan's note of the day.",
    );
    await vi.waitFor(
      () => expect(post).toHaveBeenCalledWith(`/notifications/${reminder.id}/read`),
      { timeout: 6000 },
    );
  });

  it('answers a reminder of what tomorrow takes out of the freezer with nothing taken out', async () => {
    document.cookie = 'diet_session=1; Path=/';
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const reminder = {
      id: '0b1c2d3e-4f50-4617-8293-a4b5c6d7e8f9',
      profileId: PROFILE,
      type: 'cooking_reminder',
      payload: {
        date: tomorrow,
        dishes: [],
        thaw: [],
        foods: [
          {
            planId: PLAN,
            ingredientId: PLAN,
            name: 'Turkey breast',
            unit: 'g',
            parcels: [
              {
                parcel: 4,
                profileId: PROFILE,
                amount: 165,
                mealType: 'breakfast',
                date: tomorrow,
                out: false,
              },
            ],
            amount: 165,
            mealTypes: ['breakfast'],
            later: null,
            left: 0,
          },
        ],
      },
      readAt: null,
      createdAt: '2026-11-09T12:00:00.000Z',
    };
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      Promise.resolve((path === '/profiles' ? [{ id: PROFILE, name: 'Me' }] : [reminder]) as never),
    );
    const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
    await act(async () => {
      render(tree());
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications' }));

    await userEvent.click(await screen.findByRole('button', { name: 'Taking nothing out' }));
    expect(post).toHaveBeenCalledWith(`/profiles/${PROFILE}/thaw`, {
      answer: 'none',
      date: tomorrow,
    });
    expect(plain((await screen.findByText(/^Saved/)).textContent)).toBe(
      'Saved: nothing taken out.',
    );
  });

  it("leads from a reminder of water to the profile's water card on the dashboard, and reads it", async () => {
    document.cookie = 'diet_session=1; Path=/';
    const reminder = {
      id: '0b1c2d3e-4f50-4617-8293-a4b5c6d7e8f9',
      profileId: PROFILE,
      type: 'water_reminder',
      payload: { day: '2026-11-09', ml: 600, target: 2000 },
      readAt: null,
      createdAt: '2026-11-09T12:00:00.000Z',
    };
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      Promise.resolve((path === '/profiles' ? [{ id: PROFILE, name: 'Me' }] : [reminder]) as never),
    );
    const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
    await act(async () => {
      render(tree());
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications' }));

    const go = await screen.findByRole('link', { name: messages.notifications.waterGo });
    expect(go).toHaveAttribute('href', `/dashboard?profile=${PROFILE}#water-${PROFILE}`);
    await userEvent.click(go);
    expect(post).toHaveBeenCalledWith(`/notifications/${reminder.id}/read`);
    expect(screen.queryByRole('dialog', { name: 'Notifications' })).not.toBeInTheDocument();
  });

  it('leads from a reminder to write the day down to that day in the diary, and reads it', async () => {
    document.cookie = 'diet_session=1; Path=/';
    const reminder = {
      id: '0b1c2d3e-4f50-4617-8293-a4b5c6d7e8f9',
      profileId: PROFILE,
      type: 'diary_reminder',
      payload: { day: '2026-11-09' },
      readAt: null,
      createdAt: '2026-11-09T19:00:00.000Z',
    };
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      Promise.resolve((path === '/profiles' ? [{ id: PROFILE, name: 'Me' }] : [reminder]) as never),
    );
    const post = vi.spyOn(api, 'post').mockResolvedValue({} as never);
    await act(async () => {
      render(tree());
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications' }));

    const go = await screen.findByRole('link', { name: messages.notifications.openDiary });
    expect(go).toHaveAttribute('href', `/diary?profile=${PROFILE}&date=2026-11-09`);
    await userEvent.click(go);
    expect(post).toHaveBeenCalledWith(`/notifications/${reminder.id}/read`);
    expect(screen.queryByRole('dialog', { name: 'Notifications' })).not.toBeInTheDocument();
  });

  it('says why a press on a reminder of water added nothing, and keeps its amounts', async () => {
    document.cookie = 'diet_session=1; Path=/';
    const reminder = {
      id: '0b1c2d3e-4f50-4617-8293-a4b5c6d7e8f9',
      profileId: PROFILE,
      type: 'water_reminder',
      payload: { day: '2026-11-09', ml: 600, target: 2000 },
      readAt: null,
      createdAt: '2026-11-09T12:00:00.000Z',
    };
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      Promise.resolve((path === '/profiles' ? [{ id: PROFILE, name: 'Me' }] : [reminder]) as never),
    );
    const post = vi.spyOn(api, 'post').mockRejectedValue(new Error('offline'));
    await act(async () => {
      render(tree());
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications' }));

    await userEvent.click(await screen.findByRole('button', { name: spaced('+330 ml') }));
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.water.errAdd);
    expect(screen.getByRole('button', { name: spaced('+330 ml') })).toBeEnabled();
    expect(post).not.toHaveBeenCalledWith(`/notifications/${reminder.id}/read`);
  });

  describe('what it says of a product of the account', () => {
    const said = (
      type: string,
      payload: { name: string; reason: string | null; replacedBy: string | null },
      texts: typeof messages = messages,
      locale = 'en',
    ): string => {
      const { result } = renderHook(() => useNotificationText(), {
        wrapper: ({ children }) => (
          <NextIntlClientProvider locale={locale} messages={texts}>
            {children}
          </NextIntlClientProvider>
        ),
      });
      return result.current({ id: 'n', type, payload } as unknown as Notification);
    };
    const notice = { name: 'Chleb', reason: null, replacedBy: null };

    it('names it when it was accepted', () => {
      expect(said('product_accepted', notice)).toContain('“Chleb”');
    });

    it('gives the reason when it was turned down or withdrawn', () => {
      for (const type of ['product_rejected', 'product_withdrawn']) {
        const text = said(type, { ...notice, reason: 'Wrong figures.' });
        expect(text).toContain('“Chleb”');
        expect(text).toContain('Wrong figures.');
      }
    });

    it('says what took its place when it gave way, in both languages', () => {
      const instead = { ...notice, replacedBy: 'open_food_facts' };
      expect(said('product_replaced', instead)).toContain('Open Food Facts');
      expect(said('product_replaced', { ...notice, replacedBy: 'instance' })).toContain(
        'The base of this instance',
      );
      expect(said('product_replaced', instead, pl as typeof messages, 'pl')).toContain(
        'Open Food Facts',
      );
    });
  });
});
