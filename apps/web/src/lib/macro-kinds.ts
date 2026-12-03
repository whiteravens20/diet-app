// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { MacroKinds } from '@diet-app/shared';
import { carbsBandOf } from './carbs-band';

/** The kind one macro is judged by (`MacroKinds`): an aim, a least or a most. */
export type MacroKind = MacroKinds[keyof MacroKinds];

/**
 * Where an amount of a macro stands against its target as its kind judges it, in the whole grams it is shown in: a
 * least under it, a most over it, else in. An aim is judged by none of them: it reads as an amount of its target.
 */
export type KindStanding = 'over' | 'under' | 'in';

export function kindStandingOf(amount: number, target: number, kind: MacroKind): KindStanding {
  const grams = Math.round(amount);
  const aim = Math.round(target);
  if (kind === 'least' && grams < aim) return 'under';
  if (kind === 'most' && grams > aim) return 'over';
  return 'in';
}

/**
 * The kind each macro of a day reads by: as the profile keeps them, an aim where it keeps none, and carbohydrate by
 * its diet's band where the diet holds one (keto, low-carb with the diet's targets), which rules it before any kind.
 */
export function kindsOfDay(
  kinds: MacroKinds | null | undefined,
  target: { carbsFloor: number | null },
): MacroKinds {
  return {
    protein: kinds?.protein ?? 'aim',
    fat: kinds?.fat ?? 'aim',
    carbs: carbsBandOf(target) === 'none' ? (kinds?.carbs ?? 'aim') : 'aim',
  };
}

/**
 * The values a message that says a day's macros against its targets takes for their kinds: each macro's kind and where
 * it stands by it (`proteinKind`, `proteinStanding`, …). `held` holds carbohydrate as the day counts it.
 */
export function kindValues(
  held: { protein: number; fat: number; carbs: number },
  target: { protein: number; fat: number; carbs: number; carbsFloor: number | null },
  kinds: MacroKinds | null | undefined,
): {
  proteinKind: MacroKind;
  proteinStanding: KindStanding;
  fatKind: MacroKind;
  fatStanding: KindStanding;
  carbsKind: MacroKind;
  carbsStanding: KindStanding;
} {
  const of = kindsOfDay(kinds, target);
  return {
    proteinKind: of.protein,
    proteinStanding: kindStandingOf(held.protein, target.protein, of.protein),
    fatKind: of.fat,
    fatStanding: kindStandingOf(held.fat, target.fat, of.fat),
    carbsKind: of.carbs,
    carbsStanding: kindStandingOf(held.carbs, target.carbs, of.carbs),
  };
}
