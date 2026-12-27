// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { OwnProductBody, PART_SLACK } from './product.js';

/** What is wrong with a product of one's own that has `per100` on its label: the figure each problem is about, and what it says. */
const problems = (per100: Partial<OwnProductBody['per100']>) => {
  const read = OwnProductBody.safeParse({
    name: 'Oats',
    unit: 'g',
    per100: { calories: 0, ...per100 },
  });
  return (read.error?.issues ?? []).map(({ path, message }) => [path.join('.'), message]);
};

const TOO_MUCH = ['per100.carbs', 'Protein, fat and carbohydrates come to at most 105 g in 100.'];
const SUGARS = ['per100.sugars', 'Sugars are a part of the carbohydrates.'];
const SATURATED = ['per100.saturatedFat', 'Saturated fat is a part of the fat.'];

describe('the figures of a product of one’s own', () => {
  it.each([
    ['all three known', { protein: 35, fat: 35, carbs: 35 }, { protein: 35, fat: 35, carbs: 35.1 }],
    ['protein not known', { fat: 50, carbs: 55 }, { fat: 50, carbs: 55.1 }],
    ['fat not known', { protein: 50, carbs: 55 }, { protein: 50, carbs: 55.1 }],
    ['carbohydrates not known', { protein: 50, fat: 55 }, { protein: 50, fat: 55.1 }],
  ])(
    'come to 100 g and what a label rounds, and to no more: %s',
    (_which, most, over: Partial<OwnProductBody['per100']>) => {
      expect(problems(most)).toEqual([]);
      expect(problems(over)).toEqual([TOO_MUCH]);
    },
  );

  it.each([
    ['sugars of the carbohydrates', 'sugars', 'carbs', SUGARS],
    ['saturated fat of the fat', 'saturatedFat', 'fat', SATURATED],
  ] as const)('hold a part to its whole, where both are known: %s', (_which, part, whole, said) => {
    expect(problems({ [part]: 10 + PART_SLACK, [whole]: 10 })).toEqual([]);
    expect(problems({ [part]: 10 + PART_SLACK + 0.1, [whole]: 10 })).toEqual([said]);
    expect(problems({ [part]: 10, [whole]: null })).toEqual([]);
    expect(problems({ [part]: null, [whole]: 10 })).toEqual([]);
  });

  it('are told everything that is wrong with them at once', () => {
    expect(problems({ protein: 40, fat: 30, carbs: 40, sugars: 41, saturatedFat: 31 })).toEqual([
      TOO_MUCH,
      SUGARS,
      SATURATED,
    ]);
  });
});
