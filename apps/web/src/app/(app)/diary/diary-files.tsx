// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { dayAfter, DIARY_DAYS_BACK, type DiaryExport, type Unit } from '@diet-app/shared';
import { api } from '@/lib/api';
import { CSV_DIALECTS, csvOf, type Cell } from '@/lib/csv';
import { localDate } from '@/lib/http';
import { useAmount } from '@/lib/ingredient-format';
import { saveText } from '@/lib/save-file';
import { useFormat } from '@/lib/use-format';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { ChevronDown } from 'lucide-react';
import { heldRuns } from '@/lib/held-runs';

/**
 * The diary of a span as two files a spreadsheet opens: the entries, a row each, and the days, a row each with what
 * they aimed at and ate, their water and weight. The last 30 days at first, at most as far back as the diary keeps.
 * The cells are written in the dialect of the language (`CSV_DIALECTS`), a typed name never worked out as a formula.
 */
export default function DiaryFiles({ profileId }: { profileId: string }) {
  const t = useTranslations('diary.files');
  const tDiary = useTranslations('diary');
  const tMeal = useTranslations('enums.mealType');
  const locale = useLocale();
  const fmt = useFormat();
  const amount = useAmount();
  const today = localDate();
  const earliest = dayAfter(today, -DIARY_DAYS_BACK);
  const [from, setFrom] = useState(dayAfter(today, -29));
  const [to, setTo] = useState(today);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const fits = from !== '' && to !== '' && from >= earliest && to <= today && from <= to;
  const dialect = CSV_DIALECTS[locale] ?? CSV_DIALECTS.en!;
  /** How much was eaten, as the diary says it: its servings, or its amount in its unit. */
  const amountOf = (entry: DiaryExport['entries'][number]): string =>
    entry.quantity === null || entry.unit === null
      ? tDiary('servingsShown', { count: entry.servings ?? 1 })
      : entry.unit === 'g' || entry.unit === 'ml'
        ? `${fmt.number(entry.quantity, 2)}\u00a0${entry.unit}`
        : amount(entry.quantity, entry.unit as Unit);
  const yes = (on: boolean) => t(on ? 'yes' : 'no');

  async function save(which: 'entries' | 'days') {
    setBusy(true);
    setFailed(false);
    try {
      const file = await api.get<DiaryExport>(
        `/diary/export?profileId=${profileId}&from=${from}&to=${to}`,
      );
      const rows: Cell[][] =
        which === 'entries'
          ? [
              [
                t('date'),
                t('meal'),
                t('name'),
                t('amount'),
                t('kcal'),
                t('protein'),
                t('fat'),
                t('carbs'),
                t('alcohol'),
                t('estimated'),
                t('fromPlan'),
              ],
              ...file.entries.map((entry) => [
                entry.date,
                tMeal(entry.mealType),
                entry.name,
                amountOf(entry),
                entry.calories,
                entry.protein,
                entry.fat,
                entry.carbs,
                entry.alcohol,
                yes(entry.estimated),
                yes(entry.fromPlan),
              ]),
            ]
          : [
              [
                t('date'),
                t('target'),
                t('kcal'),
                t('protein'),
                t('fat'),
                t('carbs'),
                t('water'),
                t('weight'),
              ],
              ...file.days.map((day) => [
                day.date,
                day.target.calories,
                day.eaten.calories,
                day.eaten.protein,
                day.eaten.fat,
                day.eaten.carbs,
                day.waterMl,
                day.weightKg,
              ]),
            ];
      saveText(
        csvOf(rows, dialect),
        `${t(which === 'entries' ? 'entriesName' : 'daysName')}-${from}_${to}.csv`,
        'text/csv',
      );
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    // Folded at first: few open it, and its fields are no part of the day shown above it.
    <Card>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-2 px-5 py-4 text-left text-base font-semibold"
      >
        {t('title')}
        <ChevronDown
          className={cn('h-4 w-4 shrink-0 transition-transform', open && 'rotate-180')}
        />
      </button>
      {open && (
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">{t('hint')}</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={t('from')}>
              <Input
                type="date"
                value={from}
                min={earliest}
                max={to || today}
                onChange={(event) => setFrom(event.target.value)}
              />
            </Field>
            <Field label={t('to')}>
              <Input
                type="date"
                value={to}
                min={from || earliest}
                max={today}
                onChange={(event) => setTo(event.target.value)}
              />
            </Field>
          </div>
          {!fits && (
            <p role="alert" className="text-sm text-destructive">
              {heldRuns(t('wrongSpan', { days: DIARY_DAYS_BACK }))}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!fits || busy}
              onClick={() => void save('entries')}
            >
              {t('entries')}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!fits || busy}
              onClick={() => void save('days')}
            >
              {t('days')}
            </Button>
          </div>
          {failed && (
            <p role="alert" className="text-sm text-destructive">
              {t('failed')}
            </p>
          )}
        </CardContent>
      )}
    </Card>
  );
}
