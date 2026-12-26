// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import type { DiaryPlanMeal, MealType } from '@diet-app/shared';
import { mealAt, todaysMeals } from './todays-meals';

/** A meal of a plan by its time of day, which is its id too. */
const meal = (mealType: MealType, eaten = false): DiaryPlanMeal =>
  ({ id: mealType, mealType, name: mealType, eaten }) as DiaryPlanMeal;

/** The meals of a day of five, those named eaten. */
const day = (...eaten: MealType[]) =>
  (['breakfast', 'second_breakfast', 'lunch', 'snack', 'dinner'] as const).map((slot) =>
    meal(slot, eaten.includes(slot)),
  );

/** What a day of these meals has next at an hour: its meal, with a mark where its time has gone by. */
const nextAt = (hour: number, meals: DiaryPlanMeal[]) => {
  const { next, late } = todaysMeals(meals, hour);
  return next && `${next.id}${late ? ' late' : ''}`;
};

describe("a day's meals on the dashboard", () => {
  it('follow the clock as the window that writes a meal down does', () => {
    const slots = [0, 9, 10, 11, 12, 14, 15, 17, 18, 23].map((hour) => mealAt(hour));

    expect(slots).toEqual([
      'breakfast',
      'breakfast',
      'second_breakfast',
      'second_breakfast',
      'lunch',
      'lunch',
      'snack',
      'snack',
      'dinner',
      'dinner',
    ]);
  });

  it('give next the first not eaten of this time of the day and those after it', () => {
    expect(nextAt(7, day())).toBe('breakfast');
    expect(nextAt(7, day('breakfast'))).toBe('second_breakfast');
    // Lunch eaten early leaves the snack; a breakfast not marked does not hold the noon up.
    expect(nextAt(13, day('lunch'))).toBe('snack');
    expect(nextAt(13, day())).toBe('lunch');
    expect(nextAt(19, day())).toBe('dinner');
  });

  it('give the last left of those before once this time of the day and those after it are eaten, and say its time has gone by', () => {
    expect(nextAt(20, day('dinner'))).toBe('snack late');
    expect(nextAt(20, day('dinner', 'snack', 'lunch'))).toBe('second_breakfast late');
  });

  it('give nothing next once all are eaten, and every meal among the others', () => {
    const eaten = day('breakfast', 'second_breakfast', 'lunch', 'snack', 'dinner');

    expect(todaysMeals(eaten, 12)).toEqual({ next: null, late: false, others: eaten });
    expect(todaysMeals([], 12)).toEqual({ next: null, late: false, others: [] });
  });

  it('keep the others in the order of the day, whatever order they come in', () => {
    const { next, others } = todaysMeals([...day('breakfast')].reverse(), 12);

    expect(next?.id).toBe('lunch');
    expect(others.map(({ id }) => id)).toEqual([
      'breakfast',
      'second_breakfast',
      'snack',
      'dinner',
    ]);
  });

  it('hold two meals of one time of the day apart', () => {
    const own = { ...meal('lunch'), id: 'own' };
    const { next, others } = todaysMeals([meal('lunch', true), own, meal('dinner')], 13);

    expect(next?.id).toBe('own');
    expect(others.map(({ id }) => id)).toEqual(['lunch', 'dinner']);
  });
});
