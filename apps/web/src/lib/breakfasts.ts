// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { DietType, ProfilePreferences, PublicConfig } from '@diet-app/shared';

/** What a profile prefers of its breakfasts and a plan asks of them: without meat or fish, or sweet. */
export type BreakfastChoice = Pick<ProfilePreferences, 'meatlessBreakfasts' | 'sweetBreakfasts'>;

/**
 * How many breakfasts that keep to a rule the catalogue has for a diet, where that is fewer than a week needs and the
 * rule is not offered; null where there are enough, or before the instance said.
 */
export function tooFewBreakfasts(
  offered: PublicConfig['plans']['sweetBreakfasts'] | undefined,
  diet: DietType,
): number | null {
  const count = offered?.byDiet[diet];
  return offered && count !== undefined && count < offered.least ? count : null;
}

/** What a plan on `diet` may ask of its breakfasts, of what the form holds: a rule the diet is not offered is left out. */
export function offeredBreakfasts(
  choice: BreakfastChoice,
  diet: DietType,
  plans: PublicConfig['plans'] | undefined,
): BreakfastChoice {
  return {
    meatlessBreakfasts:
      choice.meatlessBreakfasts && tooFewBreakfasts(plans?.meatlessBreakfasts, diet) === null,
    sweetBreakfasts:
      choice.sweetBreakfasts && tooFewBreakfasts(plans?.sweetBreakfasts, diet) === null,
  };
}
