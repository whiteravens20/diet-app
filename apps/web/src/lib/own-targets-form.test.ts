// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import en from '../../messages/en.json';
import pl from '../../messages/pl.json';
import { OWN_TARGETS_REFUSED, ownTargetsFault, ownTargetsProblem } from './own-targets-form';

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
