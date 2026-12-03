// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { kindStandingOf, kindsOfDay, kindValues } from './macro-kinds';

describe('where a macro stands by its kind', () => {
  it('judges a least and a most in the whole grams shown, and an aim not at all', () => {
    expect(kindStandingOf(119.4, 120, 'least')).toBe('under');
    expect(kindStandingOf(119.5, 120, 'least')).toBe('in');
    expect(kindStandingOf(150, 120, 'least')).toBe('in');
    expect(kindStandingOf(70.5, 70, 'most')).toBe('over');
    expect(kindStandingOf(70.4, 70, 'most')).toBe('in');
    expect(kindStandingOf(30, 70, 'most')).toBe('in');
    expect(kindStandingOf(300, 70, 'aim')).toBe('in');
  });

  it("reads carbohydrate by its diet's band before its kind, and every macro as an aim without kinds", () => {
    const kinds = { protein: 'least', fat: 'most', carbs: 'most' } as const;
    expect(kindsOfDay(kinds, { carbsFloor: null })).toEqual(kinds);
    expect(kindsOfDay(kinds, { carbsFloor: 0 })).toEqual({ ...kinds, carbs: 'aim' });
    expect(kindsOfDay(null, { carbsFloor: null })).toEqual({
      protein: 'aim',
      fat: 'aim',
      carbs: 'aim',
    });
  });

  it('gives each macro of a line its kind and where it stands by it', () => {
    expect(
      kindValues(
        { protein: 110, fat: 72, carbs: 200 },
        { protein: 120, fat: 70, carbs: 250, carbsFloor: null },
        { protein: 'least', fat: 'most', carbs: 'aim' },
      ),
    ).toEqual({
      proteinKind: 'least',
      proteinStanding: 'under',
      fatKind: 'most',
      fatStanding: 'over',
      carbsKind: 'aim',
      carbsStanding: 'in',
    });
  });
});
