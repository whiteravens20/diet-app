// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { CalorieCalculation } from '@diet-app/shared';
import { PROTEIN_PER_KG } from '@diet-app/shared/constants';

/** The values of the notice of grams that stand whose protein the weight now takes past the bounds a profile may set. */
export function gramsProteinOutsideValues(grams: NonNullable<CalorieCalculation['grams']>): {
  perKg: number;
  side: 'over' | 'under';
  least: number;
  most: number;
} {
  return {
    perKg: grams.proteinPerKg,
    side: grams.proteinOutside === 'over' ? 'over' : 'under',
    least: PROTEIN_PER_KG.min,
    most: PROTEIN_PER_KG.max,
  };
}
