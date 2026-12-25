// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../../messages/en.json';
import pl from '../../messages/pl.json';
import { MacroChart, ringFor } from './macro-chart';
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

/** Each part of the legend, as it is written. */
const items = () =>
  within(screen.getByRole('list'))
    .getAllByRole('listitem')
    .map((item) => plain(item.textContent));

afterEach(() => vi.restoreAllMocks());

describe('the size of the ring and the place of its legend', () => {
  // The words of the hole at the usual size of text, and an amount as wide as keto's range of fat.
  const at = (width: number, more: Partial<Parameters<typeof ringFor>[0]> = {}) =>
    ringFor({ width, rem: 16, words: 42, said: 115, ...more });

  it('leaves the legend what it needs beside the ring, on a card of a phone 360, 375 and 412 px wide', () => {
    for (const [width, across] of [
      [286, 136],
      [301, 152],
      [338, 170],
    ] as const) {
      const { legend, hole, band } = at(width);
      expect(legend).toBe('beside');
      expect(2 * (hole + band + 1)).toBe(across);
      // The ring, the gap, the dot and the room after it, and the amount: within the card.
      expect(across + 34 + 115).toBeLessThanOrEqual(width);
      expect(hole).toBeGreaterThanOrEqual(42);
    }
  });

  it('puts the legend under a whole ring where the ring beside it would be too small', () => {
    expect(at(250)).toEqual({ legend: 'under', hole: 58, band: 26 });
    // The same card with its text half as large again.
    expect(at(286, { rem: 24, words: 60, said: 173 })).toEqual({
      legend: 'under',
      hole: 60,
      band: 26,
    });
  });

  it('puts the legend under the ring where the words of the hole need a larger one than stands beside it', () => {
    expect(at(286, { words: 46 })).toMatchObject({ legend: 'beside', hole: 46 });
    expect(at(286, { words: 47 })).toEqual({ legend: 'under', hole: 58, band: 26 });
  });

  it('has the ring grow with the words of its hole, beside the legend too where the card has the room', () => {
    expect(at(600, { rem: 24, words: 70, said: 173 })).toEqual({
      legend: 'beside',
      hole: 70,
      band: 26,
    });
  });
});

describe("the ring of a day's macronutrients", () => {
  it('lists each part with its grams and its share of the energy, not of the weight', () => {
    shown();

    expect(items()).toEqual(['Protein150 g · 30%', 'Fat70 g · 31%', 'Carbs200 g · 39%']);
  });

  it('has its legend in one line under it where the card is wide enough for one, and beside it from a pixel less', () => {
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get');
    width.mockReturnValue(42 * 16);
    shown();
    expect(items()).toEqual(['150 gProtein · 30%', '70 gFat · 31%', '200 gCarbs · 39%']);

    cleanup();
    width.mockReturnValue(42 * 16 - 1);
    shown();
    expect(items()[0]).toBe('Protein150 g · 30%');
  });

  it("asks for a wider card for the line where the page's text is larger", () => {
    document.documentElement.style.fontSize = '32px';
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(42 * 16);
    try {
      shown();
      expect(items()[0]).toBe('Protein150 g · 30%');
    } finally {
      document.documentElement.style.fontSize = '';
    }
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

    keto('en');
    expect(items()[2]).toBe('Carbs less fibre25 g · 5%');
    cleanup();
    keto('pl');
    expect(items()[2]).toBe('Węglowodany bez błonnika25 g · 5%');
    // Where the name needs two lines, the second is "bez błonnika".
    expect(screen.getByText(/^Węglowodany/).textContent).toBe('Węglowodany bez\u00a0błonnika');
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

    lowCarb('en');
    expect(items()).toEqual([
      'Protein171 g · 30%',
      'Fat126–152 g · 50%',
      'Carbs less fibre57–114 g · 20%',
    ]);
    cleanup();
    lowCarb('pl');
    expect(items()).toEqual([
      'Białko171 g · 30%',
      'Tłuszcz126–152 g · 50%',
      'Węglowodany bez błonnika57–114 g · 20%',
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

    expect(items()[1]).toBe('Tłuszcz160–171 g · 71%');
    expect(items()[2]).toBe('Węglowodany bez błonnikado 25 g · 5%');
  });

  it('is said in the language of the page', () => {
    shown('pl');

    expect(items()[0]).toBe('Białko150 g · 30%');
  });
});
