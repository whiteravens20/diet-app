// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { NO_LABEL_LIMITS, type LabelTotals } from '@diet-app/shared';
import { describe, expect, it } from 'vitest';
import {
  averageLabel,
  fromStoredLabel,
  labelNotes,
  labelOfAmount,
  roundLabel,
  scaleLabel,
  sumLabels,
  toStoredLabel,
  UNKNOWN_LABEL,
} from './label-totals.js';

const known = (grams: number) => ({ grams, atLeast: false });
const atLeast = (grams: number) => ({ grams, atLeast: true });

describe('fibre, sugars, salt and saturated fat as sums', () => {
  it('works out an amount of an ingredient from its figures in 100 units, and leaves out what it lacks', () => {
    expect(
      labelOfAmount(
        { fiberPer100: 2.6, sugarsPer100: 12.2, saltPer100: 0, saturatedFatPer100: null },
        150,
      ),
    ).toEqual({ fiber: known(3.9), sugars: known(18.3), salt: known(0), saturatedFat: null });
  });

  it('adds up the known parts, and marks a sum of which a part is not known as at least that much', () => {
    const banana = labelOfAmount(
      { fiberPer100: 2.6, sugarsPer100: 12.2, saltPer100: 0, saturatedFatPer100: null },
      100,
    );
    const lentils = labelOfAmount(
      { fiberPer100: 10.7, sugarsPer100: null, saltPer100: 0.02, saturatedFatPer100: undefined },
      100,
    );
    expect(roundLabel(sumLabels([banana, lentils]))).toEqual({
      fiber: known(13.3),
      sugars: atLeast(12.2),
      salt: known(0),
      saturatedFat: null,
    });
  });

  it('keeps a part that is itself at least so much as at least so much in the sum', () => {
    const recipe: LabelTotals = { ...UNKNOWN_LABEL, fiber: atLeast(4) };
    const apple: LabelTotals = { ...UNKNOWN_LABEL, fiber: known(4.3) };
    expect(sumLabels([recipe, apple]).fiber).toEqual(atLeast(8.3));
  });

  it('knows nothing of a figure no part knows, and that there is nothing in no parts at all', () => {
    expect(sumLabels([UNKNOWN_LABEL, UNKNOWN_LABEL])).toEqual(UNKNOWN_LABEL);
    expect(sumLabels([])).toEqual({
      fiber: known(0),
      sugars: known(0),
      salt: known(0),
      saturatedFat: known(0),
    });
  });

  it('scales every figure and keeps what it knows of it', () => {
    const serving: LabelTotals = {
      fiber: atLeast(2),
      sugars: known(5),
      salt: null,
      saturatedFat: known(1),
    };
    expect(scaleLabel(serving, 1.5)).toEqual({
      fiber: atLeast(3),
      sugars: known(7.5),
      salt: null,
      saturatedFat: known(1.5),
    });
  });

  it('keeps what a diary entry holds as four numbers and the names of those that are only a part', () => {
    const totals: LabelTotals = {
      fiber: atLeast(6.4),
      sugars: known(3),
      salt: null,
      saturatedFat: known(0.2),
    };
    const stored = toStoredLabel(totals);
    expect(stored).toEqual({
      fiber: 6.4,
      sugars: 3,
      salt: null,
      saturatedFat: 0.2,
      labelAtLeast: ['fiber'],
    });
    expect(fromStoredLabel(stored)).toEqual(totals);
  });
});

describe('the notes of the limits a day crossed', () => {
  const limits = { saltAtMost: 5, fiberAtLeast: 25, saturatedFatAtMost: 20, sugarsAtMost: 90 };

  it('notes more than a most, a part of the day already being more', () => {
    const day: LabelTotals = {
      fiber: known(30),
      sugars: atLeast(91),
      salt: known(6.2),
      saturatedFat: known(20),
    };
    expect(labelNotes(day, limits)).toEqual([
      { nutrient: 'sugars', kind: 'atMost', limit: 90, figure: atLeast(91) },
      { nutrient: 'salt', kind: 'atMost', limit: 5, figure: known(6.2) },
    ]);
  });

  it('notes less than a least only where every part of the day is known', () => {
    expect(labelNotes({ ...UNKNOWN_LABEL, fiber: known(18) }, limits)).toEqual([
      { nutrient: 'fiber', kind: 'atLeast', limit: 25, figure: known(18) },
    ]);
    expect(labelNotes({ ...UNKNOWN_LABEL, fiber: atLeast(18) }, limits)).toEqual([]);
  });

  it('says nothing of a limit that is not set, or of a figure nothing of which is known', () => {
    const day: LabelTotals = {
      fiber: known(5),
      sugars: known(200),
      salt: null,
      saturatedFat: known(50),
    };
    expect(labelNotes(day, NO_LABEL_LIMITS)).toEqual([]);
    expect(labelNotes({ ...day, sugars: null, saturatedFat: null, fiber: null }, limits)).toEqual(
      [],
    );
  });
});

describe('what a day of a plan holds on average', () => {
  const day = (
    fiber: number | null,
    saturatedFat: number | null,
    atLeast = false,
  ): LabelTotals => ({
    fiber: fiber === null ? null : { grams: fiber, atLeast },
    sugars: null,
    salt: null,
    saturatedFat: saturatedFat === null ? null : { grams: saturatedFat, atLeast },
  });

  it('is the days not skipped, each counted once, to a tenth of a gram', () => {
    expect(
      averageLabel([
        { skipped: false, label: day(20, 18) },
        { skipped: false, label: day(25, 22) },
        { skipped: true, label: day(90, 90) },
        { skipped: false, label: day(16, 21) },
      ]),
    ).toEqual({
      fiber: { grams: 20.3, atLeast: false },
      sugars: null,
      salt: null,
      saturatedFat: { grams: 20.3, atLeast: false },
    });
  });

  it('is at least what the known days give over every day, where a day gives no figure or only at least one', () => {
    const average = averageLabel([
      { skipped: false, label: day(20, 18) },
      { skipped: false, label: day(null, 22, true) },
    ]);
    // 20 g of fibre known over two days.
    expect(average.fiber).toEqual({ grams: 10, atLeast: true });
    expect(average.saturatedFat).toEqual({ grams: 20, atLeast: true });
  });

  it('knows nothing of a plan whose every day is skipped', () => {
    expect(averageLabel([{ skipped: true, label: day(20, 18) }])).toEqual({
      fiber: null,
      sugars: null,
      salt: null,
      saturatedFat: null,
    });
  });
});
