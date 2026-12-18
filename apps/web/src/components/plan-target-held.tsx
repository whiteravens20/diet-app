// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useTranslations } from 'next-intl';
import type { PerKgSplit } from '@/lib/own-split';
import { heldRuns } from '@/lib/held-runs';

/**
 * What a plan made to a target of its own says where protein per kilogram goes
 * past a limit of a split at that target: the plan holds protein at the limit,
 * as many grams a day as that leaves.
 */
export function PlanTargetHeld({
  kcal,
  perKg,
  at,
}: {
  kcal: number;
  perKg: number;
  at: PerKgSplit;
}) {
  const t = useTranslations('profile');
  return (
    <p className="text-xs text-warning">
      {heldRuns(t('perKgHeldAtPlan', { kcal, perKg, grams: Math.round(at.keptGrams) }))}
    </p>
  );
}
