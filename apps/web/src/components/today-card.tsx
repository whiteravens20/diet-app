// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.
'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import type {
  CreateDiaryEntryRequest,
  DiaryDay,
  MealType,
  Profile,
  WrittenDiaryEntry,
} from '@diet-app/shared';
import { MEAL_SLOTS_BY_COUNT } from '@diet-app/shared/constants';
import { api } from '@/lib/api';
import { localDate } from '@/lib/http';
import { useErrorText } from '@/lib/use-error-text';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useEatenPantry } from '@/components/eaten-pantry';
import { ReadsFailed, unread } from '@/components/load-failed';
import { Skeleton } from '@/components/ui/skeleton';
import { ScaleBar } from '@/components/day-scale';
import { MacrosInSmall } from '@/components/macros-in-small';
import { Reading, largeFigure } from '@/components/reading';
import { dayScale } from '@/lib/day-scale';

/** The diary's window that adds an entry: fetched when it is first opened, not with the dashboard. */
const AddEntryDialog = dynamic(
  () => import('@/app/(app)/diary/add-entry-dialog').then((dialog) => dialog.AddEntryDialog),
  { ssr: false, loading: () => null },
);

/**
 * What a profile ate today against the day's target, first on the dashboard as on the phone: the
 * diary's window that adds an entry opens over the dashboard, and the diary of the day is one press
 * away. `children` stands under what was eaten: the target's own figures.
 */
export function TodayCard({ profile, children }: { profile: Profile; children?: ReactNode }) {
  const t = useTranslations('diary');
  const tPlans = useTranslations('mealPlans');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const eatenPantry = useEatenPantry();
  const today = localDate();
  const day = useQuery({
    queryKey: ['diary', profile.id, today],
    queryFn: () => api.get<DiaryDay>(`/diary/day?profileId=${profile.id}&date=${today}`),
  });
  // The window that adds an entry, on the meal it opens at: each opening is one of its own.
  const [adding, setAdding] = useState<{ slot: MealType } | null>(null);
  // Why an entry was not written: said in the window it was written in, and on the card once that is put away.
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // An entry of today sizes the day of its plan again: said here in a word, the plan shows how.
  const [resized, setResized] = useState(false);
  const add = useMutation({
    mutationFn: (body: CreateDiaryEntryRequest) =>
      api.post<WrittenDiaryEntry>('/diary/entries', body),
    onMutate: () => {
      setError(null);
      setFailed(null);
      setResized(false);
      return adding;
    },
    onSuccess: async (written, _body, window) => {
      if (window === adding) setAdding(null);
      setResized((written.planChange?.rebalance?.changes.length ?? 0) > 0);
      // The API read the day's reminder to write it down, still unread: the bell says so at once.
      void qc.invalidateQueries({ queryKey: ['notifications-unread'] });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['diary'] }),
        qc.invalidateQueries({ queryKey: ['plan-overview'] }),
        qc.invalidateQueries({ queryKey: ['week-summary', profile.id] }),
        qc.invalidateQueries({ queryKey: ['meal-plans'] }),
        qc.invalidateQueries({ queryKey: ['meal-plan'] }),
      ]);
      // On a day no list covers, what an ingredient or a recipe written was may come off the pantry: never by itself.
      if (written.kind === 'ingredient' || written.kind === 'recipe')
        eatenPantry.ask(`/diary/entries/${written.id}`, 'take');
    },
    onError: (e, _body, window) =>
      (window === adding ? setError : setFailed)(errorText(e, t('errAdd'))),
  });
  const shown = day.data;

  return (
    // What the day has eaten, tinted apart from the plan's cards.
    <Card className="flex flex-col border-eaten-line bg-eaten-soft">
      <CardHeader>
        <CardTitle>{t('today')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        {unread(day) ? (
          <ReadsFailed reads={[day]} unanswered />
        ) : !shown ? (
          <Skeleton className="h-8" />
        ) : (
          // Read as a scale reads: the figure of what was eaten large, the words of its line a step down, and a bar with the
          // target's mark and its bounds (the week's "on target") around it.
          <div className="space-y-1">
            <Reading>
              {t.rich('eatenLine', {
                eaten: shown.eaten.calories,
                target: shown.target.calories,
                figure: largeFigure(shown.estimated ? '≈ ' : ''),
              })}
            </Reading>
            <ScaleBar scale={dayScale(shown.eaten.calories, shown.target.calories)} thick />
            <MacrosInSmall
              held={shown.eaten}
              counted={shown.eatenCountedCarbs}
              target={shown.target}
              kinds={shown.target.kinds}
              figure="text-eaten"
              warns
            />
          </div>
        )}
        {children}
        {resized && (
          <p role="status" className="text-sm text-muted-foreground">
            {tPlans('rebalanceTitle')}
          </p>
        )}
        {failed && (
          <p role="alert" className="text-sm text-destructive">
            {failed}
          </p>
        )}
        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          {/* The window opens on the first meal of a day: it says which one it is written for. */}
          <Button
            type="button"
            variant="tonal"
            aria-label={t('addTitle')}
            onClick={() => {
              // What went wrong with the entry before is no word on this one.
              setError(null);
              setAdding({ slot: MEAL_SLOTS_BY_COUNT[5]![0]! });
            }}
          >
            <Plus className="h-4 w-4" aria-hidden />
            {t('add')}
          </Button>
          <Link
            href={`/diary?profile=${profile.id}`}
            className={buttonVariants({ variant: 'ghost' })}
          >
            {t('openDiary')}
          </Link>
        </div>
      </CardContent>
      {adding && (
        <AddEntryDialog
          profileId={profile.id}
          meal={adding.slot}
          date={today}
          busy={add.isPending}
          error={error}
          onClose={() => setAdding(null)}
          onSubmit={(entry) => add.mutate({ ...entry, profileId: profile.id, date: today })}
        />
      )}
      {eatenPantry.dialog}
    </Card>
  );
}
