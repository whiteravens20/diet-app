// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import type { MealPlanDay, PlannedMeal } from '@diet-app/shared';
import messages from '../../../../messages/en.json';
import { DayOffTargetDialog } from './day-off-target-dialog';

const aMeal = (over: Partial<PlannedMeal> = {}) =>
  ({
    id: '11111111-1111-4111-8111-111111111111',
    mealType: 'lunch',
    recipe: { id: '22222222-2222-4222-8222-222222222222', title: 'Lentil stew' },
    source: 'CATALOGUE',
    eatenAt: null,
    leftover: null,
    portionHeld: false,
    ...over,
  }) as PlannedMeal;

const aDay = (over: Partial<MealPlanDay> = {}) =>
  ({
    id: '33333333-3333-4333-8333-333333333333',
    date: '2026-01-05',
    calorieTarget: 2000,
    calorieDelta: 400,
    offTarget: 'over',
    resizes: false,
    diary: null,
    meals: [aMeal()],
    ...over,
  }) as MealPlanDay;

function shown(day: MealPlanDay) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <DayOffTargetDialog
        ways={{ day, spreads: false, listed: false }}
        busy={false}
        onResize={() => {}}
        onSpread={() => {}}
        onClose={() => {}}
      />
    </NextIntlClientProvider>,
  );
}

describe('a day off its target', () => {
  it('keeps sizing it again off where its locked portions leave nothing to move, and says why', () => {
    shown(aDay({ meals: [aMeal({ portionHeld: true })] }));

    const resize = screen.getByRole('button', { name: messages.mealPlans.resizeDay });
    expect(resize).toBeDisabled();
    expect(resize).toHaveAccessibleDescription(messages.dayHistory.heldOff);
  });

  it('offers sizing it again where that moves a meal, and says nothing of locks it has none of', () => {
    shown(aDay({ resizes: true }));

    expect(screen.getByRole('button', { name: messages.mealPlans.resizeDay })).toBeEnabled();
    expect(screen.queryByText(messages.dayHistory.heldOff)).toBeNull();
  });
});
