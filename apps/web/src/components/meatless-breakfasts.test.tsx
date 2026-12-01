// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import type { DietType } from '@diet-app/shared';
import { aPublicConfig } from '@/testing/public-config';
import { plain } from '@/testing/spaces';
import en from '../../messages/en.json';
import pl from '../../messages/pl.json';
import { MeatlessBreakfasts } from './meatless-breakfasts';

/** The switch for `diet`, where the catalogue has `keto` breakfasts without meat or fish for keto. */
function renderWith(diet: DietType, checked: boolean, locale: 'en' | 'pl' = 'en', keto = 22) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  const config = aPublicConfig();
  client.setQueryData(
    ['config'],
    aPublicConfig({
      plans: {
        ...config.plans,
        meatlessBreakfasts: {
          ...config.plans.meatlessBreakfasts,
          byDiet: { ...config.plans.meatlessBreakfasts.byDiet, keto },
        },
      },
    }),
  );
  const onChange = vi.fn();
  render(
    <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : pl}>
      <QueryClientProvider client={client}>
        <MeatlessBreakfasts
          id="meatless"
          diet={diet}
          checked={checked}
          onChange={onChange}
          hint="What it does here."
        />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  return { onChange, messages: locale === 'en' ? en : pl };
}

describe('the switch of breakfasts without meat or fish', () => {
  it('shows what is kept, says what it does, and tells a change', async () => {
    const { onChange } = renderWith('balanced', false);

    const box = screen.getByRole('checkbox', { name: en.meatlessBreakfasts.label });
    expect(box).not.toBeChecked();
    expect(box).toBeEnabled();
    expect(box).toHaveAccessibleDescription('What it does here.');
    await userEvent.click(box);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it.each(['vegetarian', 'vegan'] as const)(
    'is ticked and cannot be changed on the %s diet, which has neither at any meal',
    (diet) => {
      renderWith(diet, false);

      const box = screen.getByRole('checkbox', { name: en.meatlessBreakfasts.label });
      expect(box).toBeChecked();
      expect(box).toBeDisabled();
      expect(box).toHaveAccessibleDescription(en.meatlessBreakfasts.already);
    },
  );

  it('is off and cannot be changed where the diet has too few such breakfasts, and says how many', () => {
    const { messages } = renderWith('keto', true, 'pl', 4);

    // The Polish texts keep a one-letter word with the next by a no-break space, as the name and description read.
    const box = screen.getByRole('checkbox', { name: messages.meatlessBreakfasts.label });
    expect(box).not.toBeChecked();
    expect(box).toBeDisabled();
    const description = document.getElementById(box.getAttribute('aria-describedby')!);
    expect(plain(description?.textContent)).toBe(
      'Dla tej diety jest za mało śniadań bez mięsa i ryb: 4, a potrzeba co najmniej 6.',
    );
  });

  it('holds to the setting on a diet with enough of them', () => {
    renderWith('keto', true);

    const box = screen.getByRole('checkbox', { name: en.meatlessBreakfasts.label });
    expect(box).toBeChecked();
    expect(box).toBeEnabled();
  });
});
