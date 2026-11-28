// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { labelLimitStart, type DietType, type LabelLimits } from '@diet-app/shared';

/** The diets whose carbohydrate is a ceiling: a profile that moves into one has two of its limits switched on. */
const CEILING_DIETS: ReadonlySet<DietType> = new Set<DietType>(['low_carb', 'keto']);

/**
 * What a profile's move from the diet `from` (null for a profile being made) to `to` switches on of its limits `limits`:
 * on a move into keto or low-carb from any other diet, fibre at its start and saturated fat at a tenth of the target
 * `targetKcal` gives (`labelLimitStart`), each where the profile set none; nothing on any other move, and the target is
 * then not worked out. Leaving such a diet switches nothing off.
 */
export function limitsSwitchedOn(
  from: DietType | null,
  to: DietType,
  limits: LabelLimits,
  targetKcal: () => number,
): Partial<LabelLimits> {
  if (!CEILING_DIETS.has(to) || (from !== null && CEILING_DIETS.has(from))) return {};
  return {
    ...(limits.fiberAtLeast === null
      ? { fiberAtLeast: labelLimitStart('fiberAtLeast', null) }
      : {}),
    ...(limits.saturatedFatAtMost === null
      ? { saturatedFatAtMost: labelLimitStart('saturatedFatAtMost', targetKcal()) }
      : {}),
  };
}
