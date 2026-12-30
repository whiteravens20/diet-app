// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notification } from '@diet-app/shared';
import { api } from '@/lib/api';
import messages from '../../messages/en.json';
import { NotificationsBell } from './notifications-bell';

vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

const text = messages.notifications;
const aNotice = (n: number, type = 'preferences_review') =>
  ({
    id: `n${n}`,
    profileId: 'p1',
    type,
    payload: null,
    createdAt: '2026-01-05T08:00:00.000Z',
    readAt: null,
  }) as unknown as Notification;

/** The notices not read yet, as the API has them. */
let unread: Notification[];
const post = vi.spyOn(api, 'post');

const opened = async () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <NotificationsBell />
        <p>the rest of the page</p>
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  await userEvent.click(await screen.findByRole('button', { name: text.label }));
  return within(screen.getByRole('dialog', { name: text.label }));
};

beforeEach(() => {
  document.cookie = 'diet_session=1; Path=/';
  vi.spyOn(api, 'get').mockImplementation(() => Promise.resolve(unread as never));
  post.mockReset().mockImplementation((path: string) => {
    unread = path.endsWith('/read-all')
      ? []
      : unread.filter((one) => path !== `/notifications/${one.id}/read`);
    return Promise.resolve(undefined as never);
  });
});

afterEach(() => {
  document.cookie = 'diet_session=; Max-Age=0; Path=/';
});

describe('the notices the bell holds', () => {
  it('are let go one by one, or all at once', async () => {
    unread = [aNotice(1), aNotice(2), aNotice(3)];
    const bell = await opened();
    await waitFor(() => expect(bell.getAllByRole('listitem')).toHaveLength(3));

    await userEvent.click(bell.getAllByRole('button', { name: text.dismiss })[1]!);
    await waitFor(() => expect(bell.getAllByRole('listitem')).toHaveLength(2));
    expect(post).toHaveBeenCalledExactlyOnceWith('/notifications/n2/read');

    await userEvent.click(bell.getByRole('button', { name: text.markAllRead }));
    expect(await bell.findByText(text.empty)).toBeInTheDocument();
    expect(post).toHaveBeenLastCalledWith('/notifications/read-all');
    expect(bell.queryByRole('button', { name: text.markAllRead })).toBeNull();
  });

  it('are counted on it up to nine', async () => {
    unread = Array.from({ length: 12 }, (_, n) => aNotice(n));
    await opened();

    await waitFor(() =>
      expect(screen.getByRole('button', { name: text.label })).toHaveTextContent('9+'),
    );
  });

  it('are put away by Escape and by a press beside them', async () => {
    unread = [aNotice(1)];
    await opened();

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: text.label }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await userEvent.click(screen.getByText('the rest of the page'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('of a kind this version has no words for are named by it', async () => {
    unread = [aNotice(1, 'something_new')];
    const bell = await opened();

    expect(await bell.findByText('something_new')).toBeInTheDocument();
  });
});
