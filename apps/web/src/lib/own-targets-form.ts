// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { MacroGrams, MacroKinds, MacroSplit } from '@diet-app/shared';

/*
 * What a form reads of the custom diet's targets that `OwnTargetsFields` holds in it, and what it says when it does
 * not send them: light enough for every page with such a form, which loads the fields themselves only once they are
 * shown.
 */

/**
 * Whether a form sets the profile's macro targets by grams that stand (the choice `targetsWay` of the diet's fields):
 * the custom diet's split and its protein per kilogram then stay as the profile keeps them.
 */
function gramsChosen(fields: FormData): boolean {
  return fields.get('targetsWay') === 'grams';
}

/**
 * The grams that stand a form holds: null where it sets the targets another way, `kept` where it shows no choice of
 * the way. A field the browser holds no whole number in is read as nothing, which the API refuses with its bound.
 */
export function gramsIn(fields: FormData, kept: MacroGrams | null): MacroGrams | null {
  const way = fields.get('targetsWay');
  if (way === null) return kept;
  if (way !== 'grams') return null;
  const part = (name: string) => Number(fields.get(name) ?? Number.NaN);
  return {
    protein: part('macroGramsProtein'),
    fat: part('macroGramsFat'),
    carbs: part('macroGramsCarbs'),
  };
}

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
  if (gramsChosen(fields)) return null;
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
  if (gramsChosen(fields)) return kept;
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
  if (gramsChosen(fields)) return kept;
  return fields.get('dietType') === 'custom' ? ownTargetsOf(fields).customProteinPerKg : kept;
}

/** A bound the API named for grams that stand it refused, as the form says it (`gramsRefusalOf`). */
export interface GramsRefusal {
  key: 'gramsProteinLeast' | 'gramsProteinMost' | 'gramsFatLeast' | 'gramsEnergyLeast';
  values: { grams?: number; kcal?: number };
}

/**
 * What the API said of grams that stand it refused (`VALIDATION_FAILED` with issues at `macroGrams`), as the bounds
 * the form words: the least or the most of protein, the least of fat, in grams at this weight and these grams, or the
 * least energy in kcal. Empty for any other refusal.
 */
export function gramsRefusalOf(error: unknown): GramsRefusal[] {
  const issues = (error as { issues?: unknown } | null)?.issues;
  if (!Array.isArray(issues)) return [];
  const said: GramsRefusal[] = [];
  for (const issue of issues as {
    path?: unknown;
    code?: unknown;
    minimum?: unknown;
    maximum?: unknown;
  }[]) {
    const least = Number(issue.minimum);
    const most = Number(issue.maximum);
    if (issue.path === 'macroGrams.protein' && issue.code === 'too_small')
      said.push({ key: 'gramsProteinLeast', values: { grams: least } });
    else if (issue.path === 'macroGrams.protein' && issue.code === 'too_big')
      said.push({ key: 'gramsProteinMost', values: { grams: most } });
    else if (issue.path === 'macroGrams.fat' && issue.code === 'too_small')
      said.push({ key: 'gramsFatLeast', values: { grams: least } });
    else if (issue.path === 'macroGrams' && issue.code === 'too_small')
      said.push({ key: 'gramsEnergyLeast', values: { kcal: least } });
  }
  return said;
}

/** The fields of the form that hold the kinds (`kindsIn`). */
export const KIND_FIELDS = {
  protein: 'kindProtein',
  fat: 'kindFat',
  carbs: 'kindCarbs',
} as const satisfies Record<keyof MacroKinds, string>;

/**
 * The kinds the lists of the form hold (`MacroKindsFields` of the profile's fields): a macro without its list
 * (carbohydrate under a diet's band) keeps what `kept` holds of it. None where every macro is an aim.
 */
export function kindsIn(f: FormData, kept: MacroKinds | null): MacroKinds | null {
  const of = <M extends keyof MacroKinds>(macro: M): MacroKinds[M] => {
    const field = f.get(KIND_FIELDS[macro]);
    return field === null ? (kept?.[macro] ?? 'aim') : (String(field) as MacroKinds[M]);
  };
  const kinds: MacroKinds = { protein: of('protein'), fat: of('fat'), carbs: of('carbs') };
  return kinds.protein === 'aim' && kinds.fat === 'aim' && kinds.carbs === 'aim' ? null : kinds;
}
