// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it, vi } from 'vitest';
import { platesBefore, type StoredEventMeal } from './day-events.js';

const OIL = { toppingKey: 'olive_oil', toppingAmount: 20, plate: null };
const BARE = { toppingKey: null, toppingAmount: null, plate: null };

/** A meal a change moved from the portion `scale`, with what stood on its plate before where it moved that too. */
const moved = (mealId: string, scale: number, side?: StoredEventMeal['side']): StoredEventMeal => {
  const state = {
    recipeId: 'r',
    customName: null,
    servings: scale,
    scale,
    calories: 500,
    eaten: false,
    leftover: false,
  };
  return {
    mealId,
    mealType: 'lunch',
    before: state,
    after: { ...state, scale: scale / 2 },
    ...(side ? { side } : {}),
  };
};

/** The plates to put back for `restore`, where the plan's last change moved these meals, a list for each day. */
const platesFor = (
  days: StoredEventMeal[][],
  restore: { mealId: string; scale: number }[],
): ReturnType<typeof platesBefore> => {
  const findMany = vi.fn().mockResolvedValue(days.map((meals) => ({ changes: { meals } })));
  return platesBefore({ planDayEvent: { findMany } } as never, 'plan', 7, restore);
};

describe('what goes back on the plates as a sizing is taken back', () => {
  it('is what stood there before, on every meal of the day whose plate it moved', async () => {
    const day = [moved('a', 1), moved('b', 1.2, BARE), moved('c', 1, OIL)];

    // One meal kept its portion and changed its plate alone: it is not among the portions sent.
    expect(
      await platesFor(
        [day],
        [
          { mealId: 'a', scale: 1 },
          { mealId: 'b', scale: 1.2 },
        ],
      ),
    ).toEqual([
      { mealId: 'b', side: BARE },
      { mealId: 'c', side: OIL },
    ]);
  });

  it('leaves alone a day the change moved besides, whose portions stay as they were sized', async () => {
    expect(
      await platesFor([[moved('a', 1, BARE)], [moved('z', 1, OIL)]], [{ mealId: 'a', scale: 1 }]),
    ).toEqual([{ mealId: 'a', side: BARE }]);
  });

  it('is nothing where the portions sent are not those of before the last change', async () => {
    expect(await platesFor([[moved('a', 1, BARE)]], [{ mealId: 'a', scale: 0.8 }])).toEqual([]);
    expect(await platesFor([[moved('a', 1, BARE)]], [{ mealId: 'other', scale: 1 }])).toEqual([]);
    expect(await platesFor([], [{ mealId: 'a', scale: 1 }])).toEqual([]);
  });
});
