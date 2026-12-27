// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import type { Profile, WeightDay, WeightEntry } from '@diet-app/shared';
import { api } from '@/lib/api';
import { heldRuns } from '@/lib/held-runs';
import { useErrorText } from '@/lib/use-error-text';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { TakeBackLast } from '@/components/take-back-last';
import { ReadsFailed, unread } from '@/components/load-failed';
import { readersZone, useFormat } from '@/lib/use-format';
import { boundsIn, shownToOne, shownWeight, toKilograms, useWeightUnit } from '@/lib/weight-unit';

/** Fetched when a chart is first shown: the charting library is the heaviest thing the dashboard has. */
const WeightChart = dynamic(
  () => import('@/components/weight-chart').then((chart) => chart.WeightChart),
  {
    ssr: false,
    loading: () => <Skeleton className="h-[220px]" />,
  },
);

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The weights a profile logged: ninety days of them as a chart, with the mean
 * of each seven days and a line at the weight the profile is working towards,
 * where it names one. Everything is shown and typed in the unit of the
 * account, kilograms or pounds; the API keeps kilograms. The chart is drawn
 * once there is something to draw.
 */
export function WeightCard({ profile }: { profile: Profile }) {
  const t = useTranslations('weightCard');
  const fmt = useFormat();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const unit = useWeightUnit();
  const bounds = boundsIn(unit);
  const inUnit = (value: number): string =>
    fmt.unit(value, unit === 'lb' ? 'pound' : 'kilogram', 1);
  // What is typed, in the unit of the account.
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);

  const entries = useQuery({
    queryKey: ['weights', profile.id],
    queryFn: () => {
      const since = new Date(Date.now() - 90 * DAY_MS).toISOString();
      return api.get<WeightEntry[]>(
        `/weights?profileId=${profile.id}&since=${encodeURIComponent(since)}`,
      );
    },
  });
  // The same ninety days as the chart draws them, by the days of the reader's time zone.
  const days = useQuery({
    queryKey: ['weights', profile.id, 'days'],
    queryFn: () => {
      const since = new Date(Date.now() - 90 * DAY_MS).toISOString();
      return api.get<WeightDay[]>(
        `/weights/days?profileId=${profile.id}&since=${encodeURIComponent(since)}&timeZone=${encodeURIComponent(readersZone())}`,
      );
    },
  });

  // The newest weight logged is the profile's: its calorie target, and the target of a diary day
  // that no plan holds, are worked out from it, so they are read again with the weights. So are where
  // the weights lead, which the week in sum says, and the target they and the diary propose.
  function readAgain(): void {
    qc.invalidateQueries({ queryKey: ['weights', profile.id] });
    qc.invalidateQueries({ queryKey: ['profiles'] });
    qc.invalidateQueries({ queryKey: ['calories', profile.id] });
    qc.invalidateQueries({ queryKey: ['diary', profile.id] });
    qc.invalidateQueries({ queryKey: ['week-summary', profile.id] });
    qc.invalidateQueries({ queryKey: ['expenditure', profile.id] });
  }

  const log = useMutation({
    mutationFn: (v: number) => api.post<WeightEntry>('/weights', { profileId: profile.id, kg: v }),
    onSuccess: () => {
      setTyped('');
      setError(null);
      readAgain();
    },
    onError: (e) => setError(errorText(e, t('logFailed'))),
  });

  // Delete the latest logged entry. Repeated clicks peel back successive
  // entries — the list refetches after each delete, so the button targets
  // whatever the newest remaining row is.
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/weights/${id}`),
    onSuccess: () => {
      setError(null);
      readAgain();
    },
    onError: (e) => setError(errorText(e, t('removeFailed'))),
  });

  function submit(e: React.FormEvent): void {
    e.preventDefault();
    const v = Number(typed.replace(',', '.'));
    if (!Number.isFinite(v) || v < bounds.min || v > bounds.max) {
      setError(t('rangeError', { min: inUnit(bounds.min), max: inUnit(bounds.max) }));
      return;
    }
    log.mutate(toKilograms(v, unit));
  }

  const points = (days.data ?? []).map((day) => ({
    ...day,
    kg: shownWeight(day.kg, unit),
    mean: shownWeight(day.mean, unit),
  }));
  // A trend is drawn from two weights on: one is a point, which says nothing a line of words does not.
  const hasData = points.length > 1;
  // The line across the chart: where the profile wants to be, where it says.
  const target =
    profile.targetWeightKg !== null
      ? { value: shownWeight(profile.targetWeightKg, unit), label: t('targetLabel') }
      : null;
  // Entries arrive newest-first (`recordedAt: desc`), so [0] is the last one
  // logged — what we want to peel back on click.
  const latest = entries.data?.[0] ?? null;
  const latestDate = latest ? fmt.dayOf(latest.recordedAt) : '';
  const latestWeight = latest ? inUnit(shownWeight(latest.kg, unit)) : '';
  // A screen reader is told the last entry as it changes, not the one the card came with: the one just logged, or the
  // one a removal leaves the last. Nothing else on the card names it.
  const last = entries.data ? (latest?.id ?? '') : null;
  const [told, setTold] = useState<{ last: string | null; changed: boolean }>({
    last: null,
    changed: false,
  });
  if (last !== null && last !== told.last) setTold({ last, changed: told.last !== null });

  function onRemoveLatest(): void {
    if (!latest) return;
    if (!window.confirm(t('removeLatestConfirm', { weight: latestWeight, date: latestDate })))
      return;
    remove.mutate(latest.id);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 gap-6">
          <form onSubmit={submit} className="space-y-3">
            <Field label={t('formLabel', { unit })}>
              <Input
                type="number"
                inputMode="decimal"
                step="0.1"
                min={bounds.min}
                max={bounds.max}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder={fmt.number(shownToOne(profile.weightKg, unit), 1)}
              />
            </Field>
            <p className="text-xs text-muted-foreground">
              {profile.targetWeightKg !== null
                ? heldRuns(
                    t('targetHint', {
                      registered: inUnit(shownWeight(profile.weightKg, unit)),
                      target: inUnit(shownWeight(profile.targetWeightKg, unit)),
                    }),
                  )
                : t('referenceHint', { registered: inUnit(shownWeight(profile.weightKg, unit)) })}
            </p>
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" disabled={log.isPending || typed.trim() === ''}>
                {log.isPending ? t('logging') : t('log')}
              </Button>
              {latest && (
                <TakeBackLast
                  label={t('removeLatest')}
                  which={t('removeLatestLabel', { weight: latestWeight, date: latestDate })}
                  onClick={onRemoveLatest}
                  disabled={remove.isPending}
                  title={t('removeLatestLabel', { weight: latestWeight, date: latestDate })}
                />
              )}
            </div>
            <p role="status" className="sr-only">
              {told.changed && latest
                ? t('removeLatestLabel', { weight: latestWeight, date: latestDate })
                : ''}
            </p>
          </form>

          {hasData ? (
            <div className="min-h-[200px]">
              <WeightChart points={points} target={target} unit={unit} />
            </div>
          ) : unread(days) ? (
            <ReadsFailed reads={[days]} unanswered />
          ) : (
            days.data && <p className="text-sm text-muted-foreground">{t('emptyState')}</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
