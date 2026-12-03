// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  DayKind,
  MAX_CALORIE_TARGET,
  MIN_CALORIE_TARGET,
  type CalorieCalculation,
  type DiaryDay,
} from '@diet-app/shared';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useErrorText } from '@/lib/use-error-text';
import { useFormat } from '@/lib/use-format';

/** What the day takes: the kind of its weekday in the profile's week, a kind of its own, or a target of its own. */
type Choice = 'week' | DayKind | 'own';

/**
 * "Ustawienia dnia" of a day of the diary no plan holds: a kind or a calorie target of its own for that date alone
 * (`PUT /diary/day-setting`), or the kind of its weekday in the profile's week again (`DELETE`). The other days of the
 * week keep their targets, so the week's average moves by the day's difference, which the window says.
 */
export function DaySettingDialog({
  day,
  onSaved,
  onClose,
}: {
  day: DiaryDay;
  /** The day as it stands after the change. */
  onSaved: (day: DiaryDay) => void;
  onClose: () => void;
}) {
  const t = useTranslations('diary.daySetting');
  const tKind = useTranslations('mealPlans.daySettings.kinds');
  const tCommon = useTranslations('common');
  const fmt = useFormat();
  const errorText = useErrorText();
  const [choice, setChoice] = useState<Choice>(
    day.setting?.calorieTarget != null ? 'own' : (day.setting?.dayType ?? 'week'),
  );
  const [target, setTarget] = useState(day.setting?.calorieTarget?.toString() ?? '');
  const [error, setError] = useState<string | null>(null);
  // The least this body may type, as the plan's windows ask for it: the same answer serves all of them.
  const calories = useQuery({
    queryKey: ['calories', day.profileId],
    queryFn: () => api.get<CalorieCalculation>(`/profiles/${day.profileId}/calories`),
  });
  const least = calories.data?.leastTypedTarget ?? MIN_CALORIE_TARGET;
  const typed = Number(target);
  const targetFits =
    target.trim() !== '' &&
    Number.isInteger(typed) &&
    typed >= least &&
    typed <= MAX_CALORIE_TARGET;
  const save = useMutation({
    mutationFn: (): Promise<DiaryDay> =>
      choice === 'week'
        ? api.delete<DiaryDay>(`/diary/day-setting?profileId=${day.profileId}&date=${day.date}`)
        : api.put<DiaryDay>('/diary/day-setting', {
            profileId: day.profileId,
            date: day.date,
            ...(choice === 'own' ? { calorieTarget: typed } : { dayType: choice }),
          }),
    onSuccess: onSaved,
    onError: (e: unknown) => setError(errorText(e, t('failed'))),
  });

  return (
    <Dialog open onClose={onClose} label={t('title')} className="max-w-lg">
      <div className="flex items-center justify-between gap-2 border-b border-border p-4">
        <div>
          <h2 className="font-semibold">{t('title')}</h2>
          <p className="text-xs text-muted-foreground">{fmt.day(day.date)}</p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {tCommon('close')}
        </Button>
      </div>
      <form
        className="space-y-4 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          // Back to the week where the day kept nothing of its own: nothing to change.
          if (choice === 'week' && day.setting === null) onClose();
          else if (choice !== 'own' || targetFits) save.mutate();
        }}
      >
        <Field label={t('kind')}>
          <select
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            value={choice}
            onChange={(e) => setChoice(e.target.value as Choice)}
          >
            <option value="week">{t('fromWeek', { kind: tKind(day.weekKind ?? 'normal') })}</option>
            {DayKind.options.map((kind) => (
              <option key={kind} value={kind}>
                {tKind(kind)}
              </option>
            ))}
            <option value="own">{t('own')}</option>
          </select>
        </Field>
        {choice === 'own' && (
          <Field
            label={t('ownTarget')}
            error={
              target.trim() === '' || targetFits
                ? undefined
                : t('between', { min: least, max: MAX_CALORIE_TARGET })
            }
          >
            <Input
              type="number"
              inputMode="numeric"
              required
              min={least}
              max={MAX_CALORIE_TARGET}
              step={1}
              value={target}
              aria-invalid={target.trim() !== '' && !targetFits}
              onChange={(e) => setTarget(e.target.value)}
            />
          </Field>
        )}
        <p className="text-xs text-muted-foreground">{t('note')}</p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={save.isPending || (choice === 'own' && !targetFits)}>
          {tCommon('save')}
        </Button>
      </form>
    </Dialog>
  );
}
