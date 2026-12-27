// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MealPlan } from '@diet-app/shared';
import messages from '../../../../messages/en.json';
import type { PlanWords } from './plan-export';
import { PlanPrintSheet } from './plan-print';

const words: PlanWords = {
  head: ['Date', 'Meal', 'Dish', 'Servings', 'kcal', 'Protein', 'Fat', 'Carbohydrate', 'Eaten'],
  meal: () => 'Breakfast',
  ownMeal: 'A meal of my own',
  topping: ({ ingredient }) => ingredient.name,
  yes: 'Yes',
  no: 'No',
  skipped: 'Skipped',
};

/** A plan of a day with a porridge of 230 kcal, and a slice of rye bread of 166 kcal beside it. */
const plan = {
  startDate: '2026-01-05',
  joint: null,
  averageDailyNutrition: { calories: 396, protein: 13, fat: 5, carbs: 71 },
  averageDailyLabel: { fiber: null, sugars: null, salt: null, saturatedFat: null },
  days: [
    {
      id: 'monday',
      date: '2026-01-05',
      skipped: false,
      calorieTarget: 400,
      dayNutrition: { calories: 396, protein: 13, fat: 5, carbs: 71 },
      meals: [
        {
          id: 'breakfast',
          mealType: 'breakfast',
          recipe: { title: 'Oat porridge' },
          customName: null,
          servings: 1,
          quantityScale: 1,
          eatenAt: null,
          ingredients: [
            {
              ingredientId: 'oats',
              name: 'Rolled oats',
              quantity: 60,
              unit: 'g',
              display: { quantity: 60, unit: 'g' },
              note: null,
            },
          ],
          nutrition: { calories: 230, protein: 8, fat: 4, carbs: 40 },
          topping: {
            key: 'rye_bread',
            ingredient: {
              ingredientId: 'bread',
              name: 'Rye bread',
              quantity: 64,
              unit: 'g',
              display: { quantity: 64, unit: 'g' },
              note: null,
            },
            nutrition: { calories: 166, protein: 5, fat: 1, carbs: 31 },
          },
        },
      ],
    },
  ],
} as unknown as MealPlan;

describe('the printed sheet of a plan', () => {
  beforeEach(() => {
    vi.spyOn(window, 'print').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("says what is put beside a dish, in its amount: the day's energy counts it", () => {
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <PlanPrintSheet plan={plan} dietLabel="Low-carb" words={words} onDone={() => undefined} />
      </NextIntlClientProvider>,
    );

    const monday = screen.getByRole('heading', { level: 2 }).closest('section')!;
    expect(monday).toHaveTextContent('396 of 400 kcal');
    expect(within(monday).getByText('Oat porridge')).toBeVisible();
    expect(monday).toHaveTextContent('Rolled oats 60 g');
    expect(monday).toHaveTextContent('On the side: Rye bread, 64 g, 166 kcal');
  });
});
