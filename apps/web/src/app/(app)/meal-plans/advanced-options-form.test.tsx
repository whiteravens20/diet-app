// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { PLAN_RELAXATIONS } from '@diet-app/shared';
import { ApiClientError } from '@/lib/http';
import messages from '../../../../messages/en.json';
import { AdvancedOptions } from './advanced-options';

/** The options of a plan of two days without favourites or sets, `over` them. */
const options = (over: Partial<ComponentProps<typeof AdvancedOptions>> = {}) => (
  <NextIntlClientProvider locale="en" messages={messages}>
    <AdvancedOptions
      dates={['2026-01-05', '2026-01-06']}
      defaultMealCount={3}
      favorites={[]}
      sets={[]}
      defaultMaxRepeats={null}
      value={{ days: {} }}
      onChange={() => {}}
      {...over}
    />
  </NextIntlClientProvider>
);

describe("the plan form's advanced options", () => {
  it('say beside each limit that may give way where that limit is set', () => {
    render(options({ dates: [] }));

    for (const kind of PLAN_RELAXATIONS) {
      expect(
        screen.getByRole('checkbox', { name: messages.mealPlans.limit[kind] }),
      ).toHaveAccessibleDescription(messages.mealPlans.advanced.limitWhere[kind]);
    }
  });

  it('say why favourites could not be read, and not that there is none for a meal', () => {
    const lock = { days: { '2026-01-05': { lockSlot: 'lunch' as const } } };
    const { rerender } = render(options({ value: lock }));
    expect(screen.getByText(messages.mealPlans.advanced.noFavoritesForLock)).toBeInTheDocument();

    const unread = {
      isError: true,
      error: new ApiClientError(0, 'NETWORK', 'Failed to fetch'),
      data: undefined,
      isPlaceholderData: false,
      refetch: vi.fn(),
    };
    rerender(options({ value: lock, reads: [unread] }));

    expect(screen.getByRole('alert', { hidden: true })).toHaveTextContent(messages.errors.NETWORK);
    expect(screen.queryByText(messages.mealPlans.advanced.noFavoritesForLock)).toBeNull();
  });

  it('show a meal pinned to a day while the day has it, and pinned again once the plan has it back', () => {
    const salad = { id: 'salad', title: 'Salad', mealTypes: ['snack'] };
    const value = {
      days: { '2026-01-05': { lockSlot: 'snack' as const, lockRecipeId: salad.id } },
    };
    const four = options({ defaultMealCount: 4, favorites: [salad], value });
    const { rerender } = render(four);
    const texts = messages.mealPlans.advanced;
    const pinned = () => screen.getAllByLabelText(texts.lockSlot)[0]!;
    expect(pinned()).toHaveValue('snack');
    expect(screen.getByLabelText(texts.lockRecipe)).toHaveValue(salad.id);

    rerender(options({ defaultMealCount: 3, favorites: [salad], value }));

    expect(pinned()).toHaveValue('');
    expect(screen.queryByLabelText(texts.lockRecipe)).toBeNull();

    rerender(four);
    expect(pinned()).toHaveValue('snack');
    expect(screen.getByLabelText(texts.lockRecipe)).toHaveValue(salad.id);
  });

  it("hold each day's own target to the least this body may type, as the plan's own target is", () => {
    render(options({ leastTarget: 1123 }));

    const fields = screen.getAllByLabelText(messages.mealPlans.advanced.calories);
    expect(fields).toHaveLength(2);
    for (const field of fields) {
      expect(field).toHaveAttribute('min', '1123');
      expect(field).toHaveAttribute('max', '6000');
    }
  });
});
