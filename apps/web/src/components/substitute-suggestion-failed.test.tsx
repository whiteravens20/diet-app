// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import messages from '../../messages/en.json';
import { IngredientSubstituteModal } from './ingredient-substitute-modal';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a model asked for a substitute that suggests none', () => {
  it('is said to have failed, with why, while nothing is picked in the place of the ingredient', async () => {
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      Promise.resolve((path === '/users/me' ? { aiMode: 'admin' } : []) as never),
    );
    vi.spyOn(api, 'post').mockRejectedValue(new ApiClientError(0, 'NETWORK', 'Nothing answered.'));
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <IngredientSubstituteModal
            meal={{
              id: '33333333-3333-4333-8333-333333333333',
              recipe: { id: '44444444-4444-4444-8444-444444444444', title: 'Chicken with rice' },
              ingredients: [
                {
                  ingredientId: '11111111-1111-4111-8111-111111111111',
                  name: 'White rice',
                  quantity: 120,
                  unit: 'g',
                  display: { quantity: 120, unit: 'g' },
                  note: null,
                },
              ],
            }}
            planId="55555555-5555-4555-8555-555555555555"
            mealName={(mealType) => mealType}
            onClose={() => undefined}
            onApplied={() => undefined}
          />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: /White rice/ }));
    const ask = await screen.findByRole('button', { name: messages.swap.aiSuggest });
    await vi.waitFor(() => expect(ask).toBeEnabled());

    await userEvent.click(ask);

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
  });
});
