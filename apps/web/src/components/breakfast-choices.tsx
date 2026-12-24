// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useTranslations } from 'next-intl';
import { meatFreeDiet, type DietType } from '@diet-app/shared';
import { tooFewBreakfasts, type BreakfastChoice } from '@/lib/breakfasts';
import { useConfig } from '@/lib/use-config';

/**
 * What the breakfasts are held to, a profile's preference or the setting of a plan the form makes, which starts from
 * it: none ticked, any; without meat or fish; or sweet, which have neither.
 *
 * So where the plan's diet, or its sweet breakfasts, hold no meat or fish already, the first box is shown ticked and
 * cannot be changed, and what is kept of it is left as it was. A box is off, cannot be changed, and says why on a diet
 * whose catalogue has fewer such breakfasts than a week needs (`PublicConfig.plans`).
 */
export function BreakfastChoices({
  id,
  diet,
  value,
  onChange,
  disabled = false,
  hints,
  sweetForAll = true,
}: {
  id: string;
  diet: DietType;
  value: BreakfastChoice;
  onChange: (change: Partial<BreakfastChoice>) => void;
  disabled?: boolean;
  /** What each box does where it is: the profile's preference, or one plan's setting. */
  hints: { meatless: string; sweet: string };
  /**
   * Whether every plan the first box holds for has sweet breakfasts where this one does. Of two plans made together it
   * may be one of them alone, and the box still says something of the other.
   */
  sweetForAll?: boolean;
}) {
  const tMeatless = useTranslations('meatlessBreakfasts');
  const tSweet = useTranslations('sweetBreakfasts');
  const plans = useConfig().data?.plans;
  const fewSweet = tooFewBreakfasts(plans?.sweetBreakfasts, diet);
  const sweet = value.sweetBreakfasts && fewSweet === null;
  const without = meatFreeDiet(diet)
    ? tMeatless('already')
    : sweet && sweetForAll
      ? tMeatless('sweetAlready')
      : null;
  const fewMeatless = without === null ? tooFewBreakfasts(plans?.meatlessBreakfasts, diet) : null;
  return (
    <div className="space-y-3">
      <Choice
        id={`${id}-meatless`}
        label={tMeatless('label')}
        checked={without !== null || (value.meatlessBreakfasts && fewMeatless === null)}
        disabled={disabled || without !== null || fewMeatless !== null}
        onChange={(meatlessBreakfasts) => onChange({ meatlessBreakfasts })}
        hint={
          without ??
          (fewMeatless !== null
            ? tMeatless('thin', { count: fewMeatless, least: plans!.meatlessBreakfasts.least })
            : hints.meatless)
        }
      />
      <Choice
        id={`${id}-sweet`}
        label={tSweet('label')}
        checked={sweet}
        disabled={disabled || fewSweet !== null}
        onChange={(sweetBreakfasts) => onChange({ sweetBreakfasts })}
        hint={
          fewSweet !== null
            ? tSweet('thin', { count: fewSweet, least: plans!.sweetBreakfasts.least })
            : hints.sweet
        }
      />
    </div>
  );
}

function Choice({
  id,
  label,
  checked,
  disabled,
  onChange,
  hint,
}: {
  id: string;
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
  hint: string;
}) {
  return (
    <div>
      <label className="flex items-center gap-2 text-sm">
        <input
          id={id}
          type="checkbox"
          className="h-4 w-4"
          checked={checked}
          disabled={disabled}
          aria-describedby={`${id}-hint`}
          onChange={(e) => onChange(e.target.checked)}
        />
        {label}
      </label>
      <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">
        {hint}
      </p>
    </div>
  );
}
