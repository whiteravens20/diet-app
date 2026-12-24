// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ChangedPlan, FavoriteSet, MealPlan } from '@diet-app/shared';
import { api } from '@/lib/api';
import { planDates } from '@/lib/plan-dates';
import { useErrorText } from '@/lib/use-error-text';
import { Button } from '@/components/ui/button';
import { ReadsFailed, unread } from '@/components/load-failed';
import { useFormat } from '@/lib/use-format';
import { localDate } from '@/lib/http';
import { ListNote } from '@/app/(app)/meal-plans/list-note';

/**
 * Plan-level "Apply set" action — pick a favourite set + one-or-more days,
 * POST the apply request, then invalidate the plans query so the parent
 * re-fetches with the rewritten meals. Self-contained: owns its popover state,
 * the sets query, and the mutation so the parent only renders the button.
 */
export function ApplyFavoriteSetButton({
  plan,
  profileId,
  disabled,
  listedDates,
  heldDates,
  onApplied,
}: {
  /** The plan as a list shows it: its days are worked out from where it begins and how long it is. */
  plan: Pick<MealPlan, 'id' | 'startDate' | 'durationDays' | 'options'>;
  profileId: string;
  disabled?: boolean;
  /** The days a shopping list covers, where the plan's days are read. */
  listedDates?: readonly string[];
  /** The days that hold a locked portion, where the plan's days are read: the set replaces those meals too. */
  heldDates?: readonly string[];
  /** Told what putting the set on the days came to: the plan as it left it, and the days it was put on. */
  onApplied?: (changed: ChangedPlan, dates: string[]) => void;
}) {
  // A day that is over keeps what was on it: a set is not offered for it.
  const today = localDate();
  const days = planDates(plan.startDate, plan.durationDays).filter((date) => date >= today);
  const t = useTranslations('favoriteSets');
  const fmt = useFormat();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickedSetId, setPickedSetId] = useState<string>('');
  const [selectedDays, setSelectedDays] = useState<Set<string>>(new Set(days));
  const [only, setOnly] = useState(false);

  const setsQ = useQuery({
    queryKey: ['favorite-sets', profileId],
    queryFn: () => api.get<FavoriteSet[]>(`/favorite-sets?profileId=${profileId}`),
    enabled: open,
  });

  const apply = useMutation({
    mutationFn: ({ setId, dayDates }: { setId: string; dayDates: string[] }) =>
      api.post<ChangedPlan>(`/favorite-sets/${setId}/apply`, {
        planId: plan.id,
        dayDates,
        ...(plan.options.mealPrepFriendly && !only ? { together: true } : {}),
      }),
    onSuccess: (changed, { dayDates }) => {
      qc.invalidateQueries({ queryKey: ['meal-plans', profileId] });
      qc.invalidateQueries({ queryKey: ['meal-plan', plan.id] });
      setOpen(false);
      onApplied?.(changed, [...dayDates].sort());
    },
    onError: (e) => setError(errorText(e, t('errApply'))),
  });

  const sets = setsQ.data ?? [];

  function toggleDay(date: string): void {
    setSelectedDays((prev) => {
      const next = new Set(prev);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  }

  function selectAllDays(): void {
    setSelectedDays(new Set(days));
  }

  function onApply(): void {
    setError(null);
    if (!pickedSetId) {
      setError(t('applyPickSet'));
      return;
    }
    const dayDates = Array.from(selectedDays).filter((date) => days.includes(date));
    if (dayDates.length === 0) {
      setError(t('applyPickDays'));
      return;
    }
    apply.mutate({ setId: pickedSetId, dayDates });
  }

  if (!open) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        disabled={disabled}
      >
        {t('apply')}
      </Button>
    );
  }

  return (
    <div className="absolute right-4 top-full z-10 -mt-2 w-80 max-w-[calc(100%-2rem)] rounded-md border border-border bg-card p-3 shadow-md">
      {unread(setsQ) && <ReadsFailed reads={[setsQ]} unanswered />}
      <label className="block space-y-1 text-sm">
        <span className="font-medium">{t('applyPickSet')}</span>
        <select
          value={pickedSetId}
          onChange={(e) => setPickedSetId(e.target.value)}
          className="w-full rounded-md border border-input bg-background px-2 py-1 text-sm"
        >
          <option value="">—</option>
          {sets.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      <div className="mt-3 space-y-1 text-sm">
        <div className="flex items-center justify-between">
          <span className="font-medium">{t('applyPickDays')}</span>
          <button
            type="button"
            onClick={selectAllDays}
            className="text-xs text-primary hover:underline"
          >
            {t('applyAllDays')}
          </button>
        </div>
        <ul className="max-h-40 space-y-1 overflow-y-auto">
          {days.map((date) => (
            <li key={date}>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={selectedDays.has(date)}
                  onChange={() => toggleDay(date)}
                  className="h-4 w-4"
                />
                <span className="tabular-nums">{fmt.day(date)}</span>
              </label>
            </li>
          ))}
        </ul>
      </div>
      {days.length === 0 && <p className="mt-2 text-sm">{t('applyNoDays')}</p>}
      <p className="mt-2 text-xs text-muted-foreground">{t('applyOwnMealNote')}</p>
      {[...selectedDays].some((date) => heldDates?.includes(date)) && (
        <p className="mt-2 text-xs text-muted-foreground">{t('applyHeldNote')}</p>
      )}
      <ListNote
        className="mt-2"
        days={selectedDays.size > 1 ? 'several' : 'one'}
        listed={[...selectedDays].some((date) => listedDates?.includes(date))}
      />
      {plan.options.mealPrepFriendly && (
        <div className="mt-2 space-y-1 text-xs">
          {!only && <p className="text-muted-foreground">{t('applyCookingNote')}</p>}
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="h-3.5 w-3.5"
              checked={only}
              onChange={(e) => setOnly(e.target.checked)}
            />
            {t('applyOnlyChosen')}
          </label>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="mt-3 flex justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
        >
          {t('cancel')}
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={onApply}
          disabled={apply.isPending || days.length === 0}
        >
          {t('applyConfirm')}
        </Button>
      </div>
    </div>
  );
}
