// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { aMeal, aProfile } from '@/testing/plan';
import { aPublicConfig } from '@/testing/public-config';
import messages from '../../../../messages/en.json';
import RecipesPage from './page';

const at = vi.hoisted(() => ({ address: '' }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(at.address),
  useRouter: () => ({ push: () => undefined }),
}));

const text = messages.recipes;
const PAGES = 9;
/** What the library was asked for, each time, by the parts of the query. */
const asked: Record<string, string>[] = [];

const shown = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['config'], aPublicConfig());
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>
        <RecipesPage />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  await screen.findByText(/^Dish of page 1$/);
};
const pages = () => within(screen.getByRole('navigation', { name: text.pagination.label }));

beforeEach(() => {
  at.address = '';
  asked.length = 0;
  vi.spyOn(api, 'get').mockImplementation((path: string) => {
    if (path === '/profiles') return Promise.resolve([aProfile()] as never);
    if (path === '/users/me') return Promise.resolve({ aiMode: 'none' } as never);
    if (!path.startsWith('/recipes')) return Promise.resolve([] as never);
    const query = Object.fromEntries(new URLSearchParams(path.split('?')[1]));
    asked.push(query);
    const recipe = { ...aMeal().recipe!, title: `Dish of page ${query.page}`, origin: 'own' };
    return Promise.resolve({
      items: [recipe],
      page: Number(query.page),
      pageSize: 36,
      total: PAGES * 36,
      totalPages: PAGES,
    } as never);
  });
});

describe('the pages of the recipe library', () => {
  it('are gone to by their numbers, those far from the page shown left out', async () => {
    await shown();
    const numbers = () =>
      pages()
        .getAllByRole('button')
        .map((button) => button.textContent)
        .filter((name) => /^\d+$/.test(name));
    expect(numbers()).toEqual(['1', '2', '3', '9']);

    await userEvent.click(pages().getByRole('button', { name: '9' }));
    expect(await screen.findByText('Dish of page 9')).toBeInTheDocument();
    expect(numbers()).toEqual(['1', '7', '8', '9']);
    expect(pages().getAllByText('…')).toHaveLength(1);

    await userEvent.click(pages().getByRole('button', { name: '7' }));
    expect(await screen.findByText('Dish of page 7')).toBeInTheDocument();
    expect(numbers()).toEqual(['1', '5', '6', '7', '8', '9']);
  });

  it('are gone through one by one, and no further than the first and the last', async () => {
    await shown();
    const previous = () => pages().getByRole('button', { name: text.pagination.prev });
    await userEvent.click(previous());
    expect(asked.every((query) => query.page === '1')).toBe(true);

    await userEvent.click(pages().getByRole('button', { name: text.pagination.next }));
    expect(await screen.findByText('Dish of page 2')).toBeInTheDocument();
    await userEvent.click(previous());

    expect(await screen.findByText('Dish of page 1')).toBeInTheDocument();
  });

  it('begin at the first again once the library is narrowed, by the meal and how hard a dish is', async () => {
    await shown();
    await userEvent.click(pages().getByRole('button', { name: text.pagination.next }));
    await screen.findByText('Dish of page 2');

    await userEvent.selectOptions(screen.getByRole('combobox', { name: text.mealType }), 'dinner');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: text.difficulty }), 'hard');

    await waitFor(() =>
      expect(asked.at(-1)).toMatchObject({ page: '1', mealType: 'dinner', difficulty: 'hard' }),
    );
  });
});

describe('a recipe of one’s own suggested for the library', () => {
  it('goes only at a yes, and says why where it could not go', async () => {
    at.address = 'tab=mine';
    const post = vi
      .spyOn(api, 'post')
      .mockRejectedValue(new ApiClientError(0, 'NETWORK', 'Nothing answered.'));
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await shown();
    const suggest = screen.getByRole('button', {
      name: text.submitOf.replace('{title}', 'Dish of page 1'),
    });

    await userEvent.click(suggest);
    expect(post).not.toHaveBeenCalled();

    await userEvent.click(suggest);
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(post).toHaveBeenCalledExactlyOnceWith(`/recipes/${aMeal().recipe!.id}/submit`);
  });

  it('is not deleted without a yes', async () => {
    at.address = 'tab=mine';
    const remove = vi.spyOn(api, 'delete').mockResolvedValue(undefined);
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await shown();

    await userEvent.click(
      screen.getByRole('button', { name: text.deleteOf.replace('{title}', 'Dish of page 1') }),
    );

    expect(remove).not.toHaveBeenCalled();
  });
});
