// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useTranslations } from 'next-intl';
import type { WeeklyLossTarget, WeightUnit } from '@diet-app/shared';
import type { GoalAdvice } from '@/lib/goal-pace';
import { useFormat } from '@/lib/use-format';
import { shownWeight } from '@/lib/weight-unit';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * What the day of the target weight asks of the pace (`goalAdvice`), under the day: what a week has to lose, the pace
 * that gets there or the day the fastest one does, and a button that chooses that pace. Nothing changes by itself.
 */
export function GoalAdviceNote({
  advice,
  unit,
  onPace,
  className,
}: {
  advice: GoalAdvice | null;
  unit: WeightUnit;
  /** Chooses the pace named, as a click on it would. */
  onPace: (pace: WeeklyLossTarget) => void;
  className?: string;
}) {
  const t = useTranslations('profile');
  const fmt = useFormat();
  // As the paces say their amounts: kilograms to the hundredth, pounds to the tenth.
  const amountOf = (kg: number): string =>
    unit === 'lb' ? fmt.unit(shownWeight(kg, unit), 'pound', 1) : fmt.unit(kg, 'kilogram', 2);
  return (
    // Said as the form changes it, for whoever cannot see it change. With nothing to say it is out of sight and takes
    // no row of the form, yet stays, so that what it says next is heard.
    <div aria-live="polite" className={cn('space-y-1.5 text-sm', className, !advice && 'sr-only')}>
      {advice?.kind === 'passed' && <p className="text-muted-foreground">{t('goalPassed')}</p>}
      {advice && advice.kind !== 'passed' && advice.neededKg !== null && (
        <p>{t('goalNeeds', { amount: amountOf(advice.neededKg) })}</p>
      )}
      {advice?.kind === 'pace' && (
        <p>
          {advice.chosen
            ? t('goalPaceChosen')
            : t('goalPace', { amount: amountOf(Number(advice.pace)) })}
        </p>
      )}
      {advice?.kind === 'tooNear' && (
        <p>
          {t('goalTooNear', { amount: amountOf(advice.lossKg), date: fmt.date(advice.reachedOn) })}
        </p>
      )}
      {(advice?.kind === 'pace' || advice?.kind === 'tooNear') && !advice.chosen && (
        <Button type="button" variant="outline" size="sm" onClick={() => onPace(advice.pace)}>
          {t('goalSetPace')}
        </Button>
      )}
    </div>
  );
}
