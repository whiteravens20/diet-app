// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { thawPartOf, type ThawFood, type ThawParcel } from './thaw.js';

const SATURDAY = '2026-12-12';
const SUNDAY = '2026-12-13';

const parcel = (
  amount: number,
  mealType: ThawParcel['mealType'],
  rest: Partial<ThawParcel> = {},
): ThawParcel => ({
  parcel: amount,
  profileId: '00000000-0000-4000-8000-000000000001',
  amount,
  mealType,
  date: SATURDAY,
  out: false,
  ...rest,
});

const food = (
  parcels: ThawParcel[],
  rest: Pick<ThawFood, 'mealTypes' | 'later' | 'left'>,
): ThawFood => ({
  planId: '00000000-0000-4000-8000-000000000002',
  ingredientId: '00000000-0000-4000-8000-000000000003',
  name: 'Pierś z indyka',
  unit: 'g',
  parcels,
  amount: parcels.reduce((all, one) => all + one.amount, 0),
  ...rest,
});

/** What the day of `part` eats of it. */
const eaten = (part: ThawFood): number => part.amount - (part.later?.amount ?? 0) - part.left;

/** The food said in two parts, as a day note says it: what is taken out already, and what is still to take out. */
const split = (whole: ThawFood): { out: ThawFood; rest: ThawFood } => ({
  out: thawPartOf(
    whole,
    whole.parcels.filter((one) => one.out),
  ),
  rest: thawPartOf(
    whole,
    whole.parcels.filter((one) => !one.out),
  ),
});

// Four packages for a Saturday that eats 475 g at breakfast and lunch, 150 g kept for Sunday's breakfast.
const turkey = (out: (amount: number) => boolean): ThawFood =>
  food(
    [
      parcel(50, 'breakfast', { out: out(50) }),
      parcel(165, 'breakfast', { out: out(165) }),
      parcel(210, 'lunch', { out: out(210) }),
      parcel(200, 'lunch', { out: out(200) }),
    ],
    {
      mealTypes: ['breakfast', 'lunch'],
      later: { amount: 150, date: SUNDAY, mealType: 'breakfast' },
      left: 0,
    },
  );

describe('a food taken out of the freezer, said in parts', () => {
  it('says what is kept for the next day with what is still to take out, as what is out is eaten first', () => {
    const { out, rest } = split(turkey((amount) => amount === 50 || amount === 165));

    expect(out).toMatchObject({ amount: 215, mealTypes: ['breakfast'], later: null, left: 0 });
    expect(rest).toMatchObject({
      amount: 410,
      mealTypes: ['lunch'],
      later: { amount: 150, date: SUNDAY, mealType: 'breakfast' },
      left: 0,
    });
  });

  it('adds up to the food, whichever packages are out', () => {
    const wholes = [50, 165, 210, 200].flatMap((first) =>
      [50, 165, 210, 200].map((second) =>
        turkey((amount) => amount === first || amount === second),
      ),
    );
    // A package of 286 g for a lunch of 150 g, the rest not in the plan, beside two that a lunch and the next day eat.
    const withLeft = (outs: boolean[]): ThawFood =>
      food(
        [
          parcel(286, 'lunch', { out: outs[0] }),
          parcel(120, 'lunch', { out: outs[1] }),
          parcel(90, 'dinner', { out: outs[2] }),
        ],
        {
          mealTypes: ['lunch', 'dinner'],
          later: { amount: 60, date: SUNDAY, mealType: null },
          left: 136,
        },
      );
    for (const outs of [
      [true, false, false],
      [false, true, false],
      [false, false, true],
      [true, true, false],
      [false, true, true],
    ])
      wholes.push(withLeft(outs));

    for (const whole of wholes) {
      const { out, rest } = split(whole);
      expect(out.amount + rest.amount).toBe(whole.amount);
      expect(eaten(out) + eaten(rest)).toBe(eaten(whole));
      expect((out.later?.amount ?? 0) + (rest.later?.amount ?? 0)).toBe(whole.later?.amount ?? 0);
      expect(out.left + rest.left).toBe(whole.left);
      for (const part of [out, rest]) {
        expect(part.left).toBeGreaterThanOrEqual(0);
        expect(eaten(part)).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('names no meal of the day for packages it eats nothing of', () => {
    const whole = food(
      [parcel(300, 'lunch', { out: true }), parcel(200, 'breakfast', { date: SUNDAY })],
      {
        mealTypes: ['lunch'],
        later: { amount: 150, date: SUNDAY, mealType: 'breakfast' },
        left: 50,
      },
    );

    expect(split(whole).rest).toMatchObject({
      amount: 200,
      mealTypes: [],
      later: { amount: 150 },
      left: 50,
    });
  });

  it("names the meals of the day its packages are for, not the next day's meal of the same name", () => {
    // Saturday eats 100 g at breakfast and 200 g at lunch, Sunday 150 g at breakfast; 30 g are not in the plan.
    const whole = food(
      [
        parcel(100, 'breakfast', { out: true }),
        parcel(200, 'lunch'),
        parcel(180, 'breakfast', { date: SUNDAY }),
      ],
      {
        mealTypes: ['breakfast', 'lunch'],
        later: { amount: 150, date: SUNDAY, mealType: 'breakfast' },
        left: 30,
      },
    );

    expect(split(whole).rest).toMatchObject({
      amount: 380,
      mealTypes: ['lunch'],
      later: { amount: 150 },
      left: 30,
    });
  });

  it("names the day's meals for a package of the next day that the day eats, the day's own gone from the freezer", () => {
    const whole = food([parcel(300, 'breakfast'), parcel(200, 'breakfast', { date: SUNDAY })], {
      mealTypes: ['breakfast'],
      later: { amount: 150, date: SUNDAY, mealType: 'breakfast' },
      left: 50,
    });

    expect(thawPartOf(whole, [whole.parcels[1]!])).toMatchObject({
      amount: 200,
      mealTypes: ['breakfast'],
      later: null,
      left: 0,
    });
  });

  it('counts packages no longer in the freezer, and not taken out, as eaten by nobody', () => {
    // Of three packages for 400 g and 25 g kept, the 210 g one gone from the freezer: the day needs both others.
    const whole = food([parcel(50, 'breakfast'), parcel(165, 'breakfast'), parcel(210, 'lunch')], {
      mealTypes: ['breakfast', 'lunch'],
      later: { amount: 25, date: SUNDAY, mealType: 'breakfast' },
      left: 0,
    });

    expect(thawPartOf(whole, whole.parcels.slice(0, 2))).toMatchObject({
      amount: 215,
      mealTypes: ['breakfast'],
      later: null,
      left: 0,
    });
  });

  it('is the food itself with all its packages', () => {
    const whole = turkey(() => false);
    expect(thawPartOf(whole, whole.parcels)).toBe(whole);
  });
});
