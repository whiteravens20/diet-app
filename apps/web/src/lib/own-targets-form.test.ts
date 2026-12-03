// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import en from '../../messages/en.json';
import pl from '../../messages/pl.json';
import {
  OWN_TARGETS_REFUSED,
  gramsIn,
  gramsRefusalOf,
  kindsIn,
  ownTargetsFault,
  ownTargetsProblem,
  proteinPerKgIn,
  splitIn,
} from './own-targets-form';

/** A form of the custom diet that holds its split, or none of its fields while they are fetched. */
function formOf(split: { protein: number; fat: number; carbs: number } | null): FormData {
  const fields = new FormData();
  fields.set('dietType', 'custom');
  if (split) {
    fields.set('customWay', 'split');
    fields.set('splitProtein', String(split.protein));
    fields.set('splitFat', String(split.fat));
    fields.set('splitCarbs', String(split.carbs));
  }
  return fields;
}

describe("what a form holds of the custom diet's targets", () => {
  it('says the fields are still on their way where the form holds none, not a fault of figures nobody typed', () => {
    expect(ownTargetsFault(formOf(null))).toBe('loading');
    expect(ownTargetsProblem(formOf(null))).toBe('loading');
  });

  it('finds nothing wrong with a split that adds up, and the sum of one that does not', () => {
    expect(ownTargetsFault(formOf({ protein: 30, fat: 30, carbs: 40 }))).toBeNull();
    expect(ownTargetsFault(formOf({ protein: 30, fat: 30, carbs: 30 }))).toBe('sum');
  });

  it('asks nothing of a form of another diet, whose fields are not there', () => {
    const fields = new FormData();
    fields.set('dietType', 'balanced');
    expect(ownTargetsProblem(fields)).toBeNull();
  });

  it('has words in both languages for every refusal', () => {
    for (const key of Object.values(OWN_TARGETS_REFUSED)) {
      expect(en.profile).toHaveProperty(key);
      expect(pl.profile).toHaveProperty(key);
    }
  });
});

describe('what a form holds of grams that stand', () => {
  const GRAMS = { protein: 150, fat: 70, carbs: 220 };
  /** A form of `dietType` that shows the choice of the way of its targets, with grams or the diet's way chosen. */
  function chosen(way: 'grams' | 'diet', dietType = 'custom'): FormData {
    const fields = new FormData();
    fields.set('dietType', dietType);
    fields.set('targetsWay', way);
    if (way === 'grams') {
      fields.set('macroGramsProtein', String(GRAMS.protein));
      fields.set('macroGramsFat', String(GRAMS.fat));
      fields.set('macroGramsCarbs', String(GRAMS.carbs));
    }
    return fields;
  }

  it('reads the grams where they are chosen, none where the diet sets the targets, and the kept where nothing is asked', () => {
    expect(gramsIn(chosen('grams'), null)).toEqual(GRAMS);
    expect(gramsIn(chosen('diet'), GRAMS)).toBeNull();
    expect(gramsIn(new FormData(), GRAMS)).toEqual(GRAMS);
  });

  it("keeps the custom diet's split and protein per kilogram as they are while grams are chosen, and asks nothing of them", () => {
    const split = { protein: 30, fat: 30, carbs: 40 };

    expect(splitIn(chosen('grams'), split)).toEqual(split);
    expect(proteinPerKgIn(chosen('grams'), 1.6)).toBe(1.6);
    expect(ownTargetsProblem(chosen('grams'))).toBeNull();
  });

  it('says each bound the API named for refused grams, and nothing of any other refusal', () => {
    expect(
      gramsRefusalOf({
        issues: [
          { path: 'macroGrams.protein', code: 'too_big', maximum: 240 },
          { path: 'macroGrams.fat', code: 'too_small', minimum: 36 },
          { path: 'macroGrams', code: 'too_small', minimum: 1200 },
        ],
      }),
    ).toEqual([
      { key: 'gramsProteinMost', values: { grams: 240 } },
      { key: 'gramsFatLeast', values: { grams: 36 } },
      { key: 'gramsEnergyLeast', values: { kcal: 1200 } },
    ]);
    expect(
      gramsRefusalOf({ issues: [{ path: 'macroGrams.protein', code: 'too_small', minimum: 64 }] }),
    ).toEqual([{ key: 'gramsProteinLeast', values: { grams: 64 } }]);
    expect(gramsRefusalOf({ issues: [{ path: 'name', code: 'too_small', minimum: 1 }] })).toEqual(
      [],
    );
    expect(gramsRefusalOf(new Error('nothing to say'))).toEqual([]);
  });
});

describe('what a form holds of the kinds of the macros', () => {
  const form = (fields: Record<string, string>) => {
    const f = new FormData();
    for (const [name, value] of Object.entries(fields)) f.set(name, value);
    return f;
  };

  it('reads the three lists, and nothing where all of them are aims', () => {
    expect(
      kindsIn(form({ kindProtein: 'least', kindFat: 'aim', kindCarbs: 'most' }), null),
    ).toEqual({ protein: 'least', fat: 'aim', carbs: 'most' });
    const kept = { protein: 'least', fat: 'most', carbs: 'most' } as const;
    expect(
      kindsIn(form({ kindProtein: 'aim', kindFat: 'aim', kindCarbs: 'aim' }), kept),
    ).toBeNull();
  });

  it("keeps what the profile holds of a macro without its list: carbohydrate under a diet's band", () => {
    const kept = { protein: 'least', fat: 'aim', carbs: 'most' } as const;
    expect(kindsIn(form({ kindProtein: 'aim', kindFat: 'most' }), kept)).toEqual({
      protein: 'aim',
      fat: 'most',
      carbs: 'most',
    });
  });
});
