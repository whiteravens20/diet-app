// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import { thawPartOf, type MealPlan, type PlanThawDay, type ThawTaken } from '@diet-app/shared';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useThawWords } from '@/lib/thaw-words';
import { useErrorText } from '@/lib/use-error-text';

/** Fetched when "Wybierz paczki" is pressed: no first visit of the page waits for the window. */
const ThawPicker = dynamic(() => import('./thaw-picker').then((picker) => picker.ThawPicker), {
  ssr: false,
});

/**
 * The days whose note of what comes out of the freezer a day's card shows: the next day's, the day before it, from
 * today on; and its own, where the day before is gone or not of the plan (taken out on the day, as early as can be).
 */
export function thawNotesOf(
  plan: MealPlan,
  date: string,
  today: string,
): { day: PlanThawDay; tomorrow: boolean }[] {
  if (date < today) return [];
  const dates = plan.days.map((day) => day.date);
  const at = dates.indexOf(date);
  const notes: { day: PlanThawDay; tomorrow: boolean }[] = [];
  const own = plan.packs.thaw.find((day) => day.date === date);
  if (own && (at <= 0 || dates[at - 1]! < today)) notes.push({ day: own, tomorrow: false });
  const next = at >= 0 ? plan.packs.thaw.find((day) => day.date === dates[at + 1]) : undefined;
  if (next) notes.push({ day: next, tomorrow: true });
  return notes;
}

/**
 * What a day of the plan says of what comes out of the freezer (`thawNotesOf`), and its answers: the packages still to
 * take out with "Wyjęte", "Wybierz paczki" and "Nic nie wyjmuję", those taken out, and "Cofnij" until the day of the
 * meal.
 */
export function ThawNote({
  plan,
  day,
  tomorrow,
  today,
}: {
  plan: MealPlan;
  day: PlanThawDay;
  tomorrow: boolean;
  today: string;
}) {
  const t = useTranslations('mealPlans.freezer');
  const tNotes = useTranslations('notifications');
  const words = useThawWords();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [picking, setPicking] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const done = () => {
    setFailed(null);
    setPicking(false);
    void qc.invalidateQueries({ queryKey: ['meal-plan'] });
    void qc.invalidateQueries({ queryKey: ['inventory', plan.profileId] });
  };
  const answer = useMutation({
    mutationFn: (body: { answer: 'none' } | { answer: 'taken'; taken: ThawTaken[] }) =>
      api.post(`/profiles/${plan.profileId}/thaw`, { ...body, date: day.date }),
    onSuccess: done,
    onError: (err) => setFailed(errorText(err, t('errThaw'))),
  });
  const undo = useMutation({
    mutationFn: () => api.delete(`/profiles/${plan.profileId}/thaw/${day.date}`),
    onSuccess: done,
    onError: (err) => setFailed(errorText(err, t('errThaw'))),
  });
  const busy = answer.isPending || undo.isPending;
  const canUndo = today < day.date;
  const part = (out: boolean) =>
    day.foods
      .map((food) =>
        thawPartOf(
          food,
          food.parcels.filter((one) => one.out === out),
        ),
      )
      .filter((food) => food.parcels.length > 0);
  const pending = part(false);
  const out = part(true);
  const undoButton = canUndo && (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="min-h-0 p-0 text-xs text-primary underline-offset-2 hover:underline"
      disabled={busy}
      onClick={() => undo.mutate()}
    >
      {t('thawUndo')}
    </Button>
  );

  if (day.quiet)
    return tomorrow ? (
      <p className="text-xs text-muted-foreground">
        {t('thawQuiet')} {undoButton}
      </p>
    ) : null;
  return (
    <div className="space-y-1 text-xs">
      {out.length > 0 && (
        <p>
          {t(tomorrow ? 'thawOut' : 'thawOutToday', { items: words(out) })} {undoButton}
        </p>
      )}
      {pending.length > 0 && (
        <>
          <p>{t(tomorrow ? 'thawTomorrow' : 'thawToday', { items: words(pending) })}</p>
          <div className="flex flex-wrap gap-1">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                answer.mutate({
                  answer: 'taken',
                  taken: pending.flatMap((food) =>
                    food.parcels.map((one) => ({
                      planId: food.planId,
                      ingredientId: food.ingredientId,
                      parcel: one.parcel,
                      profileId: one.profileId,
                      amount: one.amount,
                    })),
                  ),
                })
              }
            >
              {tNotes('thawTaken')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setPicking(true)}
            >
              {tNotes('thawPick')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => answer.mutate({ answer: 'none' })}
            >
              {tNotes('thawNone')}
            </Button>
          </div>
        </>
      )}
      {failed && (
        <p role="alert" className="text-destructive">
          {failed}
        </p>
      )}
      {picking && (
        <ThawPicker
          day={day}
          pending={pending}
          onClose={() => setPicking(false)}
          onSave={(taken) => answer.mutate({ answer: 'taken', taken })}
        />
      )}
    </div>
  );
}
