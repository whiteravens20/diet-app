// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { DAY_TONE, mealsInOrder, toneOfRecipe } from './day-tone';

describe('the colours of a time of day', () => {
  it("are a recipe's by the first meal of the day it is for, in whatever order its meals come", () => {
    expect(toneOfRecipe(['dinner', 'lunch'])).toBe(DAY_TONE.lunch);
    expect(toneOfRecipe(['snack', 'second_breakfast'])).toBe(DAY_TONE.breakfast);
    expect(toneOfRecipe(['dinner'])).toBe(DAY_TONE.dinner);
    // A recipe that names no meal is drawn as a dinner's.
    expect(toneOfRecipe([])).toBe(DAY_TONE.dinner);
  });

  it('name the meals of a recipe in the order of the day', () => {
    expect(mealsInOrder(['dinner', 'breakfast', 'snack'])).toEqual([
      'breakfast',
      'snack',
      'dinner',
    ]);
  });
});
