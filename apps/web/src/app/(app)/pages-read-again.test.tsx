// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ComponentType } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { aMeal, aPlan, aProfile } from '@/testing/plan';
import { aPublicConfig } from '@/testing/public-config';
import messages from '../../../messages/en.json';
import FavoritesPage from './favorites/page';
import InventoryPage from './inventory/page';
import ProductsPage from './products/page';
import ProfilePage from './profile/page';
import EditOwnRecipePage from './recipes/[id]/edit/page';
import RecipesPage from './recipes/page';
import SettingsPage from './settings/page';
import ShoppingListsPage from './shopping-lists/page';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: 'r1' }),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  usePathname: () => '/',
}));

const NOTHING = { items: [], page: 1, pageSize: 20, total: 0, totalPages: 0 };
/** What an account that has little is answered, by the start of the address: the longest that fits. */
const ANSWERS: Record<string, unknown> = {
  '/': [],
  '/favorites': [],
  '/ingredients': [],
  '/inventory': [],
  '/meal-plans': {
    ...NOTHING,
    items: [{ ...aPlan(), days: undefined }],
    total: 1,
    totalPages: 1,
  },
  '/products/additions': { additions: [] },
  '/products/own': { items: [] },
  '/profiles': [aProfile()],
  '/recipes': NOTHING,
  '/recipes/r1': { ...aMeal().recipe!, id: 'r1', origin: 'own' },
  '/shopping-lists': [],
  '/users/me': {
    id: 'u1',
    email: 'reader@example.test',
    displayName: 'Reader',
    emailVerified: true,
    aiMode: 'none',
    weightUnit: null,
  },
  '/users/me/second-factor': { enabled: false },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a page that could not read what it shows', () => {
  it.each<[page: string, address: string, ComponentType]>([
    ['the pantry', '/profiles', InventoryPage],
    ['the pantry', '/inventory?', InventoryPage],
    ['the favourites', '/profiles', FavoritesPage],
    ['the favourites', '/favorites?', FavoritesPage],
    ['the shopping lists', '/profiles', ShoppingListsPage],
    ['the shopping lists', '/meal-plans?', ShoppingListsPage],
    ['the shopping lists', '/shopping-lists?', ShoppingListsPage],
    ['the profile', '/profiles', ProfilePage],
    ['the recipes', '/recipes', RecipesPage],
    ['one’s own products', '/products/own', ProductsPage],
    ['the settings', '/users/me', SettingsPage],
    ['a recipe to be changed', '/ingredients?', EditOwnRecipePage],
  ])('says why, of %s, and reads it again when asked (%s)', async (_page, address, Page) => {
    let silent = true;
    const asked = vi.spyOn(api, 'get').mockImplementation((path: string) => {
      if (silent && (path === address || path.startsWith(address)))
        return Promise.reject(new ApiClientError(0, 'NETWORK', 'Nothing answered.'));
      const known = Object.keys(ANSWERS)
        .filter((start) => path.startsWith(start))
        .sort((a, b) => b.length - a.length)[0]!;
      return Promise.resolve(ANSWERS[known] as never);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(
      ['config'],
      aPublicConfig({ products: { offered: true, lookups: false, alcohol: true } }),
    );
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider client={client}>
          <Page />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    const before = asked.mock.calls.filter(([path]) => path.startsWith(address)).length;

    silent = false;
    await userEvent.click(screen.getByRole('button', { name: messages.common.retry }));

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(asked.mock.calls.filter(([path]) => path.startsWith(address)).length).toBeGreaterThan(
      before,
    );
    expect(screen.queryByRole('button', { name: messages.common.retry })).toBeNull();
  });
});
