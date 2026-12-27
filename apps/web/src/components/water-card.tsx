// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import type { Profile, WaterDay } from '@diet-app/shared';
import { MAX_WATER_ENTRY_ML, WATER_AMOUNTS_ML } from '@diet-app/shared/constants';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { TakeBackLast } from '@/components/take-back-last';
import { ReadsFailed, unread } from '@/components/load-failed';
import { api } from '@/lib/api';
import { held } from '@/lib/figure-line';
import { localDate } from '@/lib/http';
import { useErrorText } from '@/lib/use-error-text';
import { useFormat } from '@/lib/use-format';
import { waterCardAnchor } from '@/lib/water-card-anchor';
import { ACCOUNT_KEYS } from '@/lib/session';
import { heldRuns } from '@/lib/held-runs';

/** As high as the chart of the days, so that the card does not jump when the chart arrives. */
const CHART_HEIGHT = 132;

/** Fetched when a card shows its days: the charting library comes with it, and not before. */
const WaterDaysChart = dynamic(
  () => import('@/components/water-days-chart').then((chart) => chart.WaterDaysChart),
  { ssr: false, loading: () => <Skeleton style={{ height: CHART_HEIGHT }} /> },
);

/** The key a day's water is kept under, read again by whoever changes it. */
const waterKey = (profileId: string, day: string) => ['water', profileId, day] as const;

/**
 * The water of a profile's day: what was drunk against the profile's target,
 * an amount added at a press or typed, the last entry removed, and the seven
 * days up to it. On the dashboard it is today's; in the diary it is the day
 * the diary shows. A page opened at the card's anchor comes to it once the
 * day is shown: a reminder of water links there.
 */
export function WaterCard({ profile, day = localDate() }: { profile: Profile; day?: string }) {
  // Another day or person is a card of its own: what is typed, said or still on its way is not theirs.
  return <WaterOfDay key={`${profile.id} ${day}`} profile={profile} day={day} />;
}

function WaterOfDay({ profile, day }: { profile: Profile; day: string }) {
  const [noteClosed, closeNote] = useNoteClosed();
  const t = useTranslations('water');
  const fmt = useFormat();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);

  const water = useQuery({
    queryKey: waterKey(profile.id, day),
    queryFn: () => api.get<WaterDay>(`/water?profileId=${profile.id}&day=${day}`),
  });
  /** The day as the API answers it, and the week in sum, whose water it changes. */
  const settled = (answer: WaterDay) => {
    qc.setQueryData(waterKey(profile.id, day), answer);
    void qc.invalidateQueries({ queryKey: ['week-summary', profile.id] });
  };
  const add = useMutation({
    mutationFn: (ml: number) => api.post<WaterDay>('/water', { profileId: profile.id, day, ml }),
    onMutate: () => setError(null),
    onSuccess: (answer) => {
      settled(answer);
      setTyped('');
      // The API read the day's water reminder still unread: the bell says so at once.
      void qc.invalidateQueries({ queryKey: ['notifications-unread'] });
    },
    onError: (err) => setError(errorText(err, t('errAdd'))),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete<WaterDay>(`/water/${id}`),
    onMutate: () => setError(null),
    onSuccess: settled,
    onError: (err) => setError(errorText(err, t('errRemove'))),
  });

  const liters = (ml: number): string => fmt.unit(ml / 1000, 'liter', 2);
  const shown = water.data;
  const busy = add.isPending || remove.isPending || !shown;
  const own = Number(typed);
  const ownFits =
    typed.trim() !== '' && Number.isInteger(own) && own > 0 && own <= MAX_WATER_ENTRY_ML;
  const ownWrong = typed.trim() !== '' && !ownFits;
  const ownSaid = useId();
  const target = shown?.target ?? null;
  const reached = target === null ? [] : (shown?.days ?? []).filter((d) => d.ml >= target);
  const anchor = waterCardAnchor(profile.id);
  const ready = shown !== undefined;
  useEffect(() => {
    if (ready && window.location.hash === `#${anchor}`) {
      document.getElementById(anchor)?.scrollIntoView({ block: 'start' });
    }
  }, [ready, anchor]);

  return (
    <Card id={anchor} className="scroll-mt-4">
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {unread(water) ? (
          <ReadsFailed reads={[water]} unanswered />
        ) : !shown ? (
          <Skeleton className="h-10" />
        ) : (
          <>
            {/* Read out as it changes: what a press of an amount came to. */}
            <p aria-live="polite" className="text-lg font-semibold tabular-nums">
              {shown.target === null
                ? t('drunkNoTarget', { drunk: liters(shown.ml) })
                : t('drunk', { drunk: liters(shown.ml), target: liters(shown.target) })}
            </p>
            {shown.target !== null && (
              <div
                role="progressbar"
                aria-label={t('title')}
                aria-valuemin={0}
                aria-valuemax={shown.target}
                aria-valuenow={Math.min(shown.ml, shown.target)}
                className="h-2 overflow-hidden rounded-full bg-muted"
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width]"
                  style={{ width: `${Math.min(100, (shown.ml / shown.target) * 100)}%` }}
                />
              </div>
            )}
          </>
        )}
        {/* One action in three amounts: one group of tonal buttons joined in a row where the three fit a line, each on
            its own where they do not, at a large text. */}
        <div className="@container">
          <div className="flex flex-wrap gap-2 @[16rem]:flex-nowrap @[16rem]:gap-0.5">
            {WATER_AMOUNTS_ML.map((ml) => (
              <Button
                key={ml}
                type="button"
                size="sm"
                variant="tonal"
                disabled={busy}
                onClick={() => add.mutate(ml)}
                className="@[16rem]:flex-1 @[16rem]:rounded-sm @[16rem]:first:rounded-l-full @[16rem]:last:rounded-r-full"
              >
                {t('addMl', { ml })}
              </Button>
            ))}
          </div>
        </div>
        <form
          className="max-w-sm space-y-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (ownFits) add.mutate(own);
          }}
        >
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 basis-[min(100%,10rem)]">
              <Field label={t('own')}>
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={MAX_WATER_ENTRY_ML}
                  step={1}
                  value={typed}
                  aria-invalid={ownWrong}
                  aria-describedby={ownWrong ? ownSaid : undefined}
                  onChange={(event) => setTyped(event.target.value)}
                />
              </Field>
            </div>
            <Button type="submit" size="md" variant="outline" disabled={busy || !ownFits}>
              {t('add')}
            </Button>
          </div>
          {/* Under the row, so that the button stays level with the field: why it cannot be pressed. */}
          {ownWrong && (
            <p id={ownSaid} role="alert" className="text-xs text-destructive">
              {t('notAnAmount', { max: MAX_WATER_ENTRY_ML })}
            </p>
          )}
        </form>
        {shown?.last && (
          <TakeBackLast
            label={t('removeLast')}
            which={t('removeLastLabel', {
              amount: held(fmt.unit(shown.last.ml, 'milliliter')),
              time: fmt.time(shown.last.at),
            })}
            onClick={() => remove.mutate(shown.last!.id)}
            disabled={busy}
          />
        )}
        {/* A chart of a week with water on fewer than two days tells nothing: a line stands in its place. */}
        {shown && shown.days.filter((d) => d.ml > 0).length < 2 && (
          <p className="text-sm text-muted-foreground">{t('chartLater')}</p>
        )}
        {shown && shown.days.filter((d) => d.ml > 0).length >= 2 && (
          <div className="space-y-1">
            <WaterDaysChart days={shown.days} target={target} shown={day} height={CHART_HEIGHT} />
            <ul className="sr-only" aria-label={t('daysLabel', { day: fmt.day(day) })}>
              {shown.days.map((d) => (
                <li key={d.day}>
                  {t(target !== null && d.ml >= target ? 'dayReached' : 'dayLine', {
                    day: fmt.day(d.day),
                    amount: liters(d.ml),
                  })}
                </li>
              ))}
            </ul>
            {target !== null && (
              <p className="text-sm text-muted-foreground">
                {heldRuns(t('inTarget', { reached: reached.length, days: shown.days.length }))}
              </p>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {!noteClosed && <TurnOffNote onClose={closeNote} />}
      </CardContent>
    </Card>
  );
}

// Closed on this page, in a browser that keeps nothing for it.
let closedUnkept = false;
const noteListeners = new Set<() => void>();

function noteKeptClosed(): boolean {
  try {
    return window.localStorage.getItem(ACCOUNT_KEYS.waterNoteClosed) === '1';
  } catch {
    return false;
  }
}

function watchNote(listener: () => void): () => void {
  noteListeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    noteListeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/**
 * Whether the note on turning the water card off was closed in this browser,
 * and the way to close it: once closed, no card of any profile shows it here
 * again. The page the server makes shows none.
 */
function useNoteClosed(): [boolean, () => void] {
  const closed = useSyncExternalStore(
    watchNote,
    () => closedUnkept || noteKeptClosed(),
    () => true,
  );
  const close = (): void => {
    try {
      window.localStorage.setItem(ACCOUNT_KEYS.waterNoteClosed, '1');
    } catch {
      closedUnkept = true;
    }
    noteListeners.forEach((listener) => listener());
  };
  return [closed, close];
}

/** That the card can be turned off in the profile, said once, until it is closed. */
function TurnOffNote({ onClose }: { onClose: () => void }) {
  const t = useTranslations('water');
  const tCommon = useTranslations('common');
  return (
    <div className="flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
      <p className="min-w-0 flex-1">
        {t.rich('note', {
          link: (chunks) => (
            <Link href="/profile" className="underline underline-offset-2 hover:text-foreground">
              {chunks}
            </Link>
          ),
        })}
      </p>
      <button
        type="button"
        onClick={onClose}
        aria-label={tCommon('close')}
        className="-m-1.5 shrink-0 rounded-sm p-1.5 text-muted-foreground hover:text-foreground"
      >
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}
