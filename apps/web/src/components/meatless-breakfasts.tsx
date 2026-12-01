// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useTranslations } from 'next-intl';
import { meatlessHolds, type DietType } from '@diet-app/shared';
import { useConfig } from '@/lib/use-config';

/**
 * Breakfasts without meat or fish: a profile's preference, or the setting of a plan the form makes, which starts from
 * it. On the vegetarian and vegan diets it is shown ticked and cannot be changed, since those diets hold neither at any
 * meal; what is kept is left as it was. On a diet whose catalogue has fewer such breakfasts than a week needs
 * (`PublicConfig.plans.meatlessBreakfasts`) it is off, cannot be changed, and says why.
 */
export function MeatlessBreakfasts({
  id,
  diet,
  checked,
  onChange,
  disabled = false,
  hint,
}: {
  id: string;
  diet: DietType;
  checked: boolean;
  onChange: (meatless: boolean) => void;
  disabled?: boolean;
  /** What the switch does where it is: the profile's preference or one plan's setting. */
  hint: string;
}) {
  const t = useTranslations('meatlessBreakfasts');
  const offered = useConfig().data?.plans.meatlessBreakfasts;
  const already = !meatlessHolds(diet, true);
  const count = offered?.byDiet[diet];
  const thin = !already && offered !== undefined && count !== undefined && count < offered.least;
  return (
    <div>
      <label className="flex items-center gap-2 text-sm">
        <input
          id={id}
          type="checkbox"
          className="h-4 w-4"
          checked={already || (checked && !thin)}
          disabled={disabled || already || thin}
          aria-describedby={`${id}-hint`}
          onChange={(e) => onChange(e.target.checked)}
        />
        {t('label')}
      </label>
      <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">
        {already ? t('already') : thin ? t('thin', { count: count!, least: offered!.least }) : hint}
      </p>
    </div>
  );
}
