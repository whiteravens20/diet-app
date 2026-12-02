// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { MacroSplit } from '@diet-app/shared';

/*
 * What a form reads of the custom diet's targets that `OwnTargetsFields` holds in it, and what it says when it does
 * not send them: light enough for every page with such a form, which loads the fields themselves only once they are
 * shown.
 */

/** The split a profile that goes to the custom diet begins with: the balanced diet's. */
export const A_FIRST_SPLIT: MacroSplit = { protein: 25, fat: 30, carbs: 45 };

/** The custom diet's targets as a profile keeps them: the split in whole per cent, and protein per kilogram where protein is set so. */
export interface OwnTargets {
  customMacroSplit: MacroSplit;
  customProteinPerKg: number | null;
}

/**
 * What is wrong with the targets `OwnTargetsFields` hold in a form, or null
 * where nothing is: the fields not in the form yet (they are fetched when
 * first shown), three shares that do not add up to a hundred, grams whose
 * shares go past a limit of a split, or protein per kilogram that does not
 * fit the target and the weight.
 */
export function ownTargetsFault(fields: FormData): 'loading' | 'sum' | 'limits' | 'perKg' | null {
  if (fields.get('splitProtein') === null) return 'loading';
  if (fields.get('customSplitHeld') === 'yes') return 'perKg';
  if (fields.get('customSplitOff') === 'yes') return 'limits';
  const { protein, fat, carbs } = ownTargetsOf(fields).customMacroSplit;
  return protein + fat + carbs === 100 ? null : 'sum';
}

/** The same for a form whose diet is a field of its own: nothing is wrong on every diet but the custom one. */
export function ownTargetsProblem(fields: FormData): 'loading' | 'sum' | 'limits' | 'perKg' | null {
  return fields.get('dietType') === 'custom' ? ownTargetsFault(fields) : null;
}

/** The targets `OwnTargetsFields` hold in a form, whichever way they were typed in. */
export function ownTargetsOf(fields: FormData): OwnTargets {
  return {
    customMacroSplit: {
      protein: Number(fields.get('splitProtein')),
      fat: Number(fields.get('splitFat')),
      carbs: Number(fields.get('splitCarbs')),
    },
    customProteinPerKg:
      fields.get('customWay') === 'perKg' ? Number(fields.get('customProteinPerKg')) : null,
  };
}

/** The split a form holds for the custom diet; `kept` (the one a profile has for when it goes back) on every other. */
export function splitIn(fields: FormData, kept: MacroSplit | null): MacroSplit | null {
  return fields.get('dietType') === 'custom' ? ownTargetsOf(fields).customMacroSplit : kept;
}

/** What a form says when it does not send the custom diet's targets, by what is wrong with them (`ownTargetsFault`). */
export const OWN_TARGETS_REFUSED = {
  loading: 'ownTargetsLoading',
  sum: 'splitSumRefused',
  limits: 'splitLimitsRefused',
  perKg: 'perKgRefused',
} as const;

/** The custom diet's protein per kilogram a form holds, null for the way of the split; `kept` on every other diet. */
export function proteinPerKgIn(fields: FormData, kept: number | null): number | null {
  return fields.get('dietType') === 'custom' ? ownTargetsOf(fields).customProteinPerKg : kept;
}
