// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../messages/en.json';
import pl from '../../messages/pl.json';
import { MacroChart } from './macro-chart';
import { plain } from '@/testing/spaces';

const shown = (locale: 'en' | 'pl' = 'en') =>
  render(
    <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : pl}>
      <MacroChart
        grams={{ protein: 150, fat: 70, carbs: 200 }}
        kcal={2030}
        carbsLessFibre={false}
      />
    </NextIntlClientProvider>,
  );

describe("the ring of a day's macronutrients", () => {
  it('lists each part with its grams and its share of the energy, not of the weight', () => {
    shown();

    const items = within(screen.getByRole('list'))
      .getAllByRole('listitem')
      .map((item) => plain(item.textContent));
    expect(items).toEqual(['150 gProtein · 30%', '70 gFat · 31%', '200 gCarbs · 39%']);
  });

  it("says the day's calories in its middle", () => {
    shown();

    expect(screen.getByText('2030')).toBeInTheDocument();
  });

  it('names the carbohydrate of a diet that holds it less its fibre to its band so, in both languages', () => {
    const keto = (locale: 'en' | 'pl') =>
      render(
        <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : pl}>
          <MacroChart grams={{ protein: 125, fat: 160, carbs: 25 }} kcal={2000} carbsLessFibre />
        </NextIntlClientProvider>,
      );
    const carbs = () =>
      plain(within(screen.getByRole('list')).getAllByRole('listitem')[2]!.textContent);

    keto('en');
    expect(carbs()).toBe('25 gCarbs less fibre · 5%');
    cleanup();
    keto('pl');
    expect(carbs()).toBe('25 gWęglowodany bez błonnika · 5%');
  });

  it("says on low-carb carbohydrate as the diet's band and fat as the range the band leaves, the ring at the ceiling", () => {
    const lowCarb = (locale: 'en' | 'pl') =>
      render(
        <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : pl}>
          <MacroChart
            grams={{ protein: 171, fat: 126, carbs: 114, carbsFloor: 57, fatCeiling: 152 }}
            kcal={2280}
            carbsLessFibre
          />
        </NextIntlClientProvider>,
      );
    const items = () =>
      within(screen.getByRole('list'))
        .getAllByRole('listitem')
        .map((item) => plain(item.textContent));

    lowCarb('en');
    expect(items()).toEqual([
      '171 gProtein · 30%',
      '126–152 gFat · 50%',
      '57–114 gCarbs less fibre · 20%',
    ]);
    cleanup();
    lowCarb('pl');
    expect(items()).toEqual([
      '171 gBiałko · 30%',
      '126–152 gTłuszcz · 50%',
      '57–114 gWęglowodany bez błonnika · 20%',
    ]);
  });

  it('says on keto carbohydrate as its ceiling, its floor being none, and fat as the range down to no carbohydrate', () => {
    render(
      <NextIntlClientProvider locale="pl" messages={pl}>
        <MacroChart
          grams={{ protein: 125, fat: 160, carbs: 25, carbsFloor: 0, fatCeiling: 171 }}
          kcal={2000}
          carbsLessFibre
        />
      </NextIntlClientProvider>,
    );

    const items = within(screen.getByRole('list'))
      .getAllByRole('listitem')
      .map((item) => plain(item.textContent));
    expect(items[1]).toBe('160–171 gTłuszcz · 71%');
    expect(items[2]).toBe('do 25 gWęglowodany bez błonnika · 5%');
  });

  it('is said in the language of the page', () => {
    shown('pl');

    expect(within(screen.getByRole('list')).getAllByRole('listitem')[0]).toHaveTextContent(
      /150\sg\s*Białko · 30%/,
    );
  });
});
