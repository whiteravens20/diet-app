// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { Profile, WeekSummary } from '@diet-app/shared';
import { WEEK_DAYS } from '@diet-app/shared/constants';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ReadsFailed, unread } from '@/components/load-failed';
import { api } from '@/lib/api';
import { heldRuns } from '@/lib/held-runs';
import { localDate } from '@/lib/http';
import { dayAfter } from '@/lib/plan-dates';
import { useFormat } from '@/lib/use-format';
import { shownWeight, useWeightUnit } from '@/lib/weight-unit';
import { bandValues, carbsStandingOf } from '@/lib/carbs-band';
import { kindValues } from '@/lib/macro-kinds';
import { DOT } from '@/lib/figure-line';
import { cn } from '@/lib/utils';

/**
 * A profile's week in sum: the seven full days before today, or before a day
 * the diary went back to. What the days with an entry or an eaten meal ate on
 * average against their targets, how many came within a tenth of them, and
 * where the weights lead. In the diary it goes back and forth a week at a time, folded to one line
 * (`folded`) under the day's entries until it is opened.
 */
export function WeekSummaryCard({
  profile,
  weeks = false,
  folded = false,
}: {
  profile: Profile;
  weeks?: boolean;
  folded?: boolean;
}) {
  const t = useTranslations('weekSummary');
  const fmt = useFormat();
  const yesterday = dayAfter(localDate(), -1);
  const [to, setTo] = useState(yesterday);
  const week = useQuery({
    queryKey: ['week-summary', profile.id, to],
    queryFn: () => api.get<WeekSummary>(`/diary/week?profileId=${profile.id}&to=${to}`),
  });
  const shown = week.data;
  const [open, setOpen] = useState(!folded);
  const title = to === yesterday ? t('title') : t('titleOf');
  const dates = shown ? fmt.dates(shown.from, shown.to) : null;

  return (
    <Card>
      <CardHeader>
        {folded ? (
          // One line while folded: the week, its dates and what it ate on average against its target.
          <CardTitle>
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              className="flex w-full items-start justify-between gap-3 text-left"
            >
              <span className="min-w-0">
                <span className="block">{title}</span>
                {dates && (
                  <span className="block text-sm font-normal text-muted-foreground">
                    {dates}
                    {!open && shown?.eaten && shown.target && (
                      <>
                        {DOT}
                        {heldRuns(
                          t('eaten', {
                            eaten: shown.eaten.calories,
                            target: shown.target.calories,
                          }),
                        )}
                      </>
                    )}
                  </span>
                )}
              </span>
              <ChevronDown
                aria-hidden
                className={cn('mt-1 h-4 w-4 shrink-0 transition-transform', open && 'rotate-180')}
              />
            </button>
          </CardTitle>
        ) : (
          <>
            <CardTitle>{title}</CardTitle>
            {dates && <p className="text-sm text-muted-foreground">{dates}</p>}
          </>
        )}
      </CardHeader>
      {open && (
        <CardContent className="space-y-2 text-sm">
          {unread(week) ? (
            <ReadsFailed reads={[week]} unanswered />
          ) : !shown ? (
            <Skeleton className="h-20" />
          ) : (
            <>
              {shown.eaten && shown.target ? (
                <>
                  <p className="text-base font-semibold">
                    {heldRuns(
                      t('eaten', { eaten: shown.eaten.calories, target: shown.target.calories }),
                    )}
                  </p>
                  <p>
                    {heldRuns(t('within', { within: shown.withinTarget, counted: shown.counted }))}
                  </p>
                  <p className="text-muted-foreground">
                    {heldRuns(
                      t('macros', {
                        protein: shown.eaten.protein,
                        proteinTarget: shown.target.protein,
                        fat: shown.eaten.fat,
                        fatTarget: shown.target.fat,
                        carbs: shown.eatenCountedCarbs ?? shown.eaten.carbs,
                        carbsTarget: shown.target.carbs,
                        ...bandValues(shown.target),
                        standing: carbsStandingOf(
                          shown.eatenCountedCarbs ?? shown.eaten.carbs,
                          shown.target,
                        ),
                        ...kindValues(
                          { ...shown.eaten, carbs: shown.eatenCountedCarbs ?? shown.eaten.carbs },
                          shown.target,
                          shown.target.kinds,
                        ),
                      }),
                    )}
                  </p>
                </>
              ) : (
                <p className="text-muted-foreground">{t('nothing')}</p>
              )}
              {shown.empty > 0 && shown.counted > 0 && (
                <p className="text-muted-foreground">
                  {heldRuns(t('empty', { empty: shown.empty }))}
                </p>
              )}
              <WaterLine water={shown.water} />
              <WeightLine summary={shown} />
            </>
          )}
          {weeks && (
            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setTo(dayAfter(to, -WEEK_DAYS))}
              >
                {t('previous')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                unavailable={to >= yesterday}
                onClick={() => setTo(dayAfter(to, WEEK_DAYS))}
              >
                {t('next')}
              </Button>
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}

/** What the week drank: the average of the days that hold water and, with a target, how many reached it. */
function WaterLine({ water }: { water: WeekSummary['water'] }) {
  const t = useTranslations('weekSummary');
  const fmt = useFormat();
  // Nothing for a profile that does not track water, or a week that holds none.
  if (!water || water.averageMl === null) return null;
  const liters = (ml: number) => fmt.unit(ml / 1000, 'liter', 2);
  return (
    <p>
      {water.target === null
        ? t('waterNoTarget', { average: liters(water.averageMl) })
        : heldRuns(
            t('water', {
              average: liters(water.averageMl),
              target: liters(water.target),
              reached: water.reached,
              counted: water.counted,
            }),
          )}
    </p>
  );
}

/**
 * Where the weights lead: their pace a week and, with a target weight, when it is reached at that pace, and how far that
 * is from the day the profile wants to weigh it by.
 */
function WeightLine({ summary }: { summary: WeekSummary }) {
  const t = useTranslations('weekSummary');
  const fmt = useFormat();
  const unit = useWeightUnit();
  const { kgPerWeek, targetKg, reachesTargetOn, targetOutOfSight, targetBy, weeksBeforeTargetBy } =
    summary.weight;
  if (kgPerWeek === null)
    return <p className="text-muted-foreground">{heldRuns(t('trendNone'))}</p>;
  // In the account's unit, as the weight card shows weights.
  const kg = (value: number, digits = 1) =>
    fmt.unit(shownWeight(value, unit), unit === 'lb' ? 'pound' : 'kilogram', digits);
  // A pace under half a tenth a week would read as none: it is said to a hundredth, as the API works it out.
  const pace = Math.abs(kgPerWeek);
  const paceDigits = shownWeight(pace, unit) < 0.05 ? 2 : 1;
  return (
    <p>
      {t('trend', {
        pace: `${kgPerWeek > 0 ? '+' : kgPerWeek < 0 ? '−' : ''}${kg(pace, paceDigits)}`,
      })}
      {targetKg !== null && (
        <>
          {' '}
          {reachesTargetOn
            ? t('reaches', { target: kg(targetKg), date: fmt.date(reachesTargetOn) })
            : t(targetOutOfSight ? 'outOfSight' : 'leadsAway', { target: kg(targetKg) })}
          {/* How far that lands from the day the profile wants to weigh it by. */}
          {targetBy !== null && weeksBeforeTargetBy !== null && (
            <>
              {' '}
              {weeksBeforeTargetBy > 0
                ? heldRuns(t('goalAhead', { weeks: weeksBeforeTargetBy, date: fmt.date(targetBy) }))
                : weeksBeforeTargetBy < 0
                  ? heldRuns(
                      t('goalBehind', { weeks: -weeksBeforeTargetBy, date: fmt.date(targetBy) }),
                    )
                  : t('goalOnTime', { date: fmt.date(targetBy) })}
            </>
          )}
        </>
      )}
    </p>
  );
}
