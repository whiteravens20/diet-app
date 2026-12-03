// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  KCAL_PER_GRAM,
  MacroGrams,
  MacroKinds,
  MacroSplit,
  WeekKinds,
  type DietType,
  type Macros,
} from '@diet-app/shared';
import { heldProtein, ownSplit, proteinKcalOf, sharesOf, wholePercent } from '../engine/index.js';

/** The split a row keeps as JSON, as the contract has it; null where the row keeps none, or keeps something that is no split. */
export function storedSplit(kept: unknown): MacroSplit | null {
  return MacroSplit.safeParse(kept).data ?? null;
}

/**
 * The protein a plan made by the custom diet's protein per kilogram keeps
 * beside its split, in grams a day: each of its days aims at these grams, fat
 * at the split's share and carbohydrate at the rest (`ownSplit`). Null for any
 * other plan, whose JSON holds the split alone.
 */
export function storedProteinGrams(kept: unknown): number | null {
  const grams = (kept as { proteinGrams?: unknown } | null | undefined)?.proteinGrams;
  return typeof grams === 'number' && Number.isFinite(grams) && grams > 0 ? grams : null;
}

/**
 * What a plan of the custom diet keeps of the split it aims at: the split in whole per cent and, for one made by
 * protein per kilogram, the grams of protein a day each of its days aims at (`storedProteinGrams`).
 */
export type OwnPlanSplit = MacroSplit & { proteinGrams?: number };

/**
 * What a plan of a named diet keeps where its profile's protein was held for the body (`heldProtein`): the grams of
 * protein a day each of its days aims at, the rest of each day in the diet's own ratio (`namedSplit`). Not a split in
 * whole per cent: a cut keto split has more fat than one typed may (`SPLIT_SHARE_LIMITS`).
 */
export type NamedPlanSplit = { proteinGrams: number };

/**
 * What a plan made for a profile's grams that stand keeps (`Profile.macroGrams`), on any diet: the grams as they were
 * then, which every day of the plan aims at, carbohydrate taking the difference of a day of another energy
 * (`gramsOnDay`).
 */
type GramsPlanSplit = { grams: Macros };

/** What a plan keeps of the split it aims at; null where it keeps none, the split of its diet. Clients never read it. */
export type PlanSplit = OwnPlanSplit | NamedPlanSplit | GramsPlanSplit;

/** The grams that stand a profile keeps (`Profile.macroGrams`), as its JSON holds them; null where it keeps none. */
export function storedMacroGrams(kept: unknown): Macros | null {
  return MacroGrams.safeParse(kept).data ?? null;
}

/** The kinds of the macros a profile keeps (`Profile.macroKinds`), or null for aims alone or a stored value it cannot read. */
export function storedMacroKinds(kept: unknown): MacroKinds | null {
  return MacroKinds.safeParse(kept).data ?? null;
}

/** The week a profile keeps (`Profile.weekKinds`), or null for a week of usual days or a stored value it cannot read. */
export function storedWeekKinds(kept: unknown): WeekKinds | null {
  return WeekKinds.safeParse(kept).data ?? null;
}

/** The grams a plan made for grams that stand keeps (`GramsPlanSplit`); null for any other plan. */
export function storedPlanGrams(kept: unknown): Macros | null {
  return storedMacroGrams((kept as { grams?: unknown } | null | undefined)?.grams);
}

/** The split a plan keeps, with the protein of one that keeps grams of it; null where it keeps none. */
export function storedPlanSplit(kept: unknown): PlanSplit | null {
  const grams = storedPlanGrams(kept);
  if (grams) return { grams };
  const split = storedSplit(kept);
  const proteinGrams = storedProteinGrams(kept);
  if (!split) return proteinGrams === null ? null : { proteinGrams };
  return proteinGrams === null ? split : { ...split, proteinGrams };
}

/** The shares of the split a plan of the custom diet keeps; null for any other, which keeps no shares. */
export function ownSharesOf(split: PlanSplit | null | undefined): Macros | null {
  return split && 'protein' in split ? sharesOf(split) : null;
}

/**
 * What a plan of a named diet keeps for this profile at its base `target` (`NamedPlanSplit`): the grams of protein of
 * the diet's share held for the body, where they were held; null where the diet's share stands. `maintenance` tells a
 * target under it, a loss.
 */
export function heldSplitOf(
  dietType: DietType,
  profile: { age: number; weightKg: number; heightCm: number },
  target: number,
  maintenance: number,
): NamedPlanSplit | null {
  if (dietType === 'custom') return null;
  const held = heldProtein(dietType, target, { ...profile, losing: target < maintenance });
  return held.held ? { proteinGrams: Math.round(held.grams) } : null;
}

/**
 * The split a plan of the custom diet takes of this profile at its base `target`: the profile's own, and where the
 * profile sets its protein per kilogram, the grams of the body's weight now and the split they come to. Null where the
 * profile says no split.
 */
export function customSplitOf(
  profile: { customMacroSplit: unknown; customProteinPerKg: number | null; weightKg: number },
  target: number,
): OwnPlanSplit | null {
  const split = storedSplit(profile.customMacroSplit);
  if (!split) return null;
  if (profile.customProteinPerKg == null) return split;
  const proteinKcal = proteinKcalOf(profile.customProteinPerKg, profile.weightKg);
  return {
    ...(wholePercent(ownSplit(sharesOf(split)!, proteinKcal, target).shares) as MacroSplit),
    proteinGrams: proteinKcal / KCAL_PER_GRAM.protein,
  };
}

/**
 * The split a plan on [dietType] aims at for this profile at its [base]: the profile's grams that stand where it keeps
 * them, on any diet (`GramsPlanSplit`); else the profile's own on the custom diet (`customSplitOf`); on a named diet the
 * grams of protein its share comes to, held for the body, where they were held (`heldSplitOf`). Null where the diet's
 * share stands, and on the custom diet of a profile that says no split, which a plan refuses.
 */
export function planSplitOf(
  dietType: DietType,
  profile: {
    customMacroSplit: unknown;
    customProteinPerKg: number | null;
    weightKg: number;
    age: number;
    heightCm: number;
    macroGrams: unknown;
  },
  base: { target: number; maintenance: number },
): PlanSplit | null {
  const grams = storedMacroGrams(profile.macroGrams);
  if (grams) return { grams };
  if (dietType !== 'custom') return heldSplitOf(dietType, profile, base.target, base.maintenance);
  return customSplitOf(profile, base.target);
}
