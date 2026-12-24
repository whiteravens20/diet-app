// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import type { DietType } from '@diet-app/shared';
import { offeredBreakfasts, type BreakfastChoice } from '@/lib/breakfasts';
import { aPublicConfig } from '@/testing/public-config';
import { plain } from '@/testing/spaces';
import en from '../../messages/en.json';
import pl from '../../messages/pl.json';
import { BreakfastChoices } from './breakfast-choices';

/** The instance's configuration, with so many breakfasts for keto that keep to each rule. */
const config = ({ meatless = 22, sweet = 11 } = {}) => {
  const { plans } = aPublicConfig();
  return aPublicConfig({
    plans: {
      ...plans,
      meatlessBreakfasts: {
        ...plans.meatlessBreakfasts,
        byDiet: { ...plans.meatlessBreakfasts.byDiet, keto: meatless },
      },
      sweetBreakfasts: {
        ...plans.sweetBreakfasts,
        byDiet: { ...plans.sweetBreakfasts.byDiet, keto: sweet },
      },
    },
  });
};

/** The two boxes for `diet`, holding `value`; answers the texts and what each change says. */
function renderWith(
  diet: DietType,
  value: Partial<BreakfastChoice> = {},
  {
    locale = 'en' as 'en' | 'pl',
    keto = {} as Parameters<typeof config>[0],
    sweetForAll = true,
  } = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  client.setQueryData(['config'], config(keto));
  const onChange = vi.fn();
  const messages = locale === 'en' ? en : pl;
  render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <QueryClientProvider client={client}>
        <BreakfastChoices
          id="breakfasts"
          diet={diet}
          value={{ meatlessBreakfasts: false, sweetBreakfasts: false, ...value }}
          onChange={onChange}
          hints={{ meatless: 'What the first does.', sweet: 'What the second does.' }}
          sweetForAll={sweetForAll}
        />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  const box = (name: string) => screen.getByRole('checkbox', { name });
  return {
    onChange,
    messages,
    meatless: box(messages.meatlessBreakfasts.label),
    sweet: box(messages.sweetBreakfasts.label),
  };
}

describe('the switches of breakfasts', () => {
  it('show what is kept, say what they do, and tell each change alone', async () => {
    const { onChange, meatless, sweet } = renderWith('balanced');

    expect(meatless).not.toBeChecked();
    expect(meatless).toHaveAccessibleDescription('What the first does.');
    expect(sweet).not.toBeChecked();
    expect(sweet).toHaveAccessibleDescription('What the second does.');
    await userEvent.click(meatless);
    expect(onChange).toHaveBeenLastCalledWith({ meatlessBreakfasts: true });
    await userEvent.click(sweet);
    expect(onChange).toHaveBeenLastCalledWith({ sweetBreakfasts: true });
  });

  it.each(['vegetarian', 'vegan'] as const)(
    'hold the first ticked and fixed on the %s diet, which has neither meat nor fish at any meal, and leave the second free',
    (diet) => {
      const { meatless, sweet } = renderWith(diet);

      expect(meatless).toBeChecked();
      expect(meatless).toBeDisabled();
      expect(meatless).toHaveAccessibleDescription(en.meatlessBreakfasts.already);
      expect(sweet).toBeEnabled();
      expect(sweet).not.toBeChecked();
    },
  );

  it('hold the first ticked and fixed while breakfasts are sweet, and say why', () => {
    const { meatless, sweet } = renderWith('balanced', { sweetBreakfasts: true });

    expect(sweet).toBeChecked();
    expect(sweet).toBeEnabled();
    expect(meatless).toBeChecked();
    expect(meatless).toBeDisabled();
    expect(meatless).toHaveAccessibleDescription(en.meatlessBreakfasts.sweetAlready);
  });

  it('leave the first free where it holds for another plan whose breakfasts are not sweet', () => {
    const { meatless } = renderWith('balanced', { sweetBreakfasts: true }, { sweetForAll: false });

    expect(meatless).not.toBeChecked();
    expect(meatless).toBeEnabled();
    expect(meatless).toHaveAccessibleDescription('What the first does.');
  });

  it('are each off and fixed on a diet with too few of its breakfasts, and say how many', () => {
    const { meatless, sweet } = renderWith(
      'keto',
      { meatlessBreakfasts: true, sweetBreakfasts: true },
      { locale: 'pl', keto: { meatless: 4, sweet: 1 } },
    );
    // The Polish texts keep a one-letter word with the next by a no-break space.
    const said = (box: HTMLElement) =>
      plain(document.getElementById(box.getAttribute('aria-describedby')!)?.textContent);

    expect(meatless).not.toBeChecked();
    expect(meatless).toBeDisabled();
    expect(said(meatless)).toBe(
      'Dla tej diety jest za mało śniadań bez mięsa i ryb: 4, a potrzeba co najmniej 6.',
    );
    expect(sweet).not.toBeChecked();
    expect(sweet).toBeDisabled();
    expect(said(sweet)).toBe(
      'Dla tej diety jest za mało słodkich śniadań: 1, a potrzeba co najmniej 6.',
    );
  });

  it('hold to what is kept on a diet with enough of them', () => {
    const { meatless, sweet } = renderWith('keto', { meatlessBreakfasts: true });

    expect(meatless).toBeChecked();
    expect(meatless).toBeEnabled();
    expect(sweet).toBeEnabled();
  });
});

describe('what a plan may ask of its breakfasts', () => {
  const both = { meatlessBreakfasts: true, sweetBreakfasts: true };

  it('is what the form holds, but for what the diet has too few of', () => {
    expect(offeredBreakfasts(both, 'keto', config().plans)).toEqual(both);
    expect(offeredBreakfasts(both, 'keto', config({ sweet: 5 }).plans)).toEqual({
      ...both,
      sweetBreakfasts: false,
    });
    expect(offeredBreakfasts(both, 'keto', config({ meatless: 5 }).plans)).toEqual({
      ...both,
      meatlessBreakfasts: false,
    });
  });

  it('is what the form holds before the instance said what it has', () => {
    expect(offeredBreakfasts(both, 'keto', undefined)).toEqual(both);
  });
});
