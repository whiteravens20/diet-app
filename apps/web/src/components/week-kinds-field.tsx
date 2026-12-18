// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useTranslations } from 'next-intl';
import { DayKind, dayAfter, WeekKinds } from '@diet-app/shared';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';

/** A Monday: the seven days of a week are named from it. */
const A_MONDAY = '2026-11-30';

/** The field of each day of the week, Monday first. */
const WEEK_FIELDS = ['week0', 'week1', 'week2', 'week3', 'week4', 'week5', 'week6'] as const;

/**
 * The kinds of the days of the week the form holds (`Profile.weekKinds`), Monday first: null for a week of usual days,
 * and [kept] where the form holds no such field.
 */
export function weekKindsIn(f: FormData, kept: WeekKinds | null): WeekKinds | null {
  if (f.get(WEEK_FIELDS[0]) === null) return kept;
  const kinds = WeekKinds.safeParse(WEEK_FIELDS.map((name) => f.get(name))).data ?? null;
  return kinds?.some((kind) => kind !== 'normal') ? kinds : null;
}

/**
 * The kind of each day of the profile's week: a choice for each, Monday first, one under another on a phone and side by
 * side on a wide screen. A day of the diary no plan holds aims by its kind, and a new plan's days start from them.
 */
export function WeekKindsField({
  initial,
  className,
}: {
  initial: WeekKinds | null;
  className?: string;
}) {
  const t = useTranslations('profile');
  const tKind = useTranslations('mealPlans.daySettings.kinds');
  const fmt = useFormat();
  return (
    <fieldset className={cn('space-y-1.5', className)}>
      <legend className="text-sm font-medium">{t('weekKinds')}</legend>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-7 sm:gap-2">
        {WEEK_FIELDS.map((name, day) => (
          <label
            key={name}
            className="flex items-center gap-3 sm:flex-col sm:items-stretch sm:gap-1"
          >
            <span className="w-12 shrink-0 text-sm text-muted-foreground sm:w-auto sm:text-xs">
              {fmt.weekday(dayAfter(A_MONDAY, day))}
            </span>
            <select
              name={name}
              defaultValue={initial?.[day] ?? 'normal'}
              className="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm sm:flex-none"
            >
              {DayKind.options.map((kind) => (
                <option key={kind} value={kind}>
                  {tKind(kind)}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{t('weekKindsHint')}</p>
    </fieldset>
  );
}
