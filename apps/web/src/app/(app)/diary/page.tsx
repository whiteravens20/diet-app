// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Copy, NotebookPen, Pencil, Plus, Trash } from 'lucide-react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useId, useState } from 'react';
import type {
  CalorieCalculation,
  CreateDiaryEntryRequest,
  DiaryDay,
  DiaryEntry,
  DiaryPlanMeal,
  MealType,
  Profile,
  RebalanceRequest,
  RebalanceResult,
  UpdateDiaryEntryRequest,
  WrittenDiaryCopy,
  WrittenDiaryEntry,
} from '@diet-app/shared';
import {
  DIARY_DAYS_BACK,
  FIRST_DAY,
  LAST_DAY,
  MAX_DIARY_ENTRIES_A_DAY,
  MEAL_SLOTS_BY_COUNT,
} from '@diet-app/shared/constants';
import { useShownAmount } from '@/lib/ingredient-format';
import { api } from '@/lib/api';
import { useConfig } from '@/lib/use-config';
import { localDate } from '@/lib/http';
import { IMAGERY } from '@/lib/imagery';
import { dayAfter } from '@/lib/plan-dates';
import { useErrorText } from '@/lib/use-error-text';
import { useFormat } from '@/lib/use-format';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/empty-state';
import { LabelLegend, LabelLine, LabelNotes } from '@/components/label-figures';
import { LoadFailed, ReadsFailed, unread } from '@/components/load-failed';
import { PageBanner } from '@/components/page-banner';
import { ProfileChips } from '@/components/profile-chips';
import { RebalanceToast, toldEffects, type PlanWord } from '../meal-plans/rebalance-toast';
import { AddEntryDialog } from './add-entry-dialog';
import { EditEntryDialog } from './edit-entry-dialog';
import { useEntryAmount } from '@/components/diary-entry-amount';
import { RemovedBar, useRemovedLater } from '@/components/removed-later';
import { useEatenPantry } from '@/components/eaten-pantry';
import { WaterCard } from '@/components/water-card';
import { WeekSummaryCard } from '@/components/week-summary';

import { DOT, held } from '@/lib/figure-line';
import { carbsBandOf, carbsStandingOf } from '@/lib/carbs-band';
import { kindStandingOf, kindsOfDay } from '@/lib/macro-kinds';
import { gramsProteinOutsideValues } from '@/lib/grams-notice';
import { heldRuns } from '@/lib/held-runs';
import { dayScale, macroScale } from '@/lib/day-scale';
import { ScaleBar } from '@/components/day-scale';
import { Reading, largeFigure } from '@/components/reading';
import { Tick } from '@/components/ui/tick';

// What the diary's files take is loaded apart: few open it, and the day is shown without it.
const DiaryFiles = dynamic(() => import('./diary-files'), { ssr: false, loading: () => null });

/** Fetched when the history of the plan's day is opened: no first visit of the diary waits for the window. */
const DayHistoryDialog = dynamic(
  () => import('../meal-plans/day-history-dialog').then((dialog) => dialog.DayHistoryDialog),
  { ssr: false },
);

/** Fetched when "Ustawienia dnia" is opened, as the history is. */
const DaySettingDialog = dynamic(
  () => import('./day-setting-dialog').then((dialog) => dialog.DaySettingDialog),
  { ssr: false },
);

/** The meals of a day in the order they are eaten. */
const EATING_ORDER = MEAL_SLOTS_BY_COUNT[5]!;

/** A calendar day as an address writes it, one there is, in the years a request may name. */
function isDay(text: string | null): text is string {
  return (
    text !== null &&
    /^\d{4}-\d{2}-\d{2}$/.test(text) &&
    !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) &&
    new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text &&
    text >= FIRST_DAY &&
    text <= LAST_DAY
  );
}

/**
 * The diary: what a profile ate on a day, the meals its plan marks as eaten
 * and the entries written for the day, against the day's target. A day of
 * today or of the year before it takes entries; a link from a plan names the
 * day (`?profile=&date=`).
 */
export default function DiaryPage() {
  return (
    <Suspense fallback={<Skeleton className="h-40" />}>
      <DiaryContent />
    </Suspense>
  );
}

function DiaryContent() {
  const t = useTranslations('diary');
  const productsOffered = useConfig().data?.products.offered ?? false;
  const tPlans = useTranslations('mealPlans');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const eatenPantry = useEatenPantry();
  const params = useSearchParams();
  const today = localDate();

  const profiles = useQuery({
    queryKey: ['profiles'],
    queryFn: () => api.get<Profile[]>('/profiles'),
  });
  const list = profiles.data ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const active =
    list.find((profile) => profile.id === (picked ?? params.get('profile'))) ?? list[0] ?? null;
  const [date, setDate] = useState(() => {
    const asked = params.get('date');
    return isDay(asked) ? asked : today;
  });

  // Grams that stand whose protein the weight now takes past the bounds a profile may set: the diary says so too.
  const calories = useQuery({
    queryKey: ['calories', active?.id],
    queryFn: () => api.get<CalorieCalculation>(`/profiles/${active!.id}/calories`),
    enabled: active?.macroGrams != null,
  });
  const tNotices = useTranslations('profileSummary.notices');
  const outside = active?.macroGrams != null ? calories.data?.grams : null;

  // Read anew whenever the page opens: the plan's page, a profile and a recipe change what a day shows.
  const day = useQuery({
    queryKey: ['diary', active?.id, date],
    queryFn: () => api.get<DiaryDay>(`/diary/day?profileId=${active!.id}&date=${date}`),
    enabled: active !== null,
    staleTime: 0,
  });

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Whether the window that copies another day into this one is open.
  const [copying, setCopying] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  // The window that adds an entry, on the meal it opens at: each opening is one of its own.
  const [adding, setAdding] = useState<{ slot: MealType } | null>(null);
  const [editing, setEditing] = useState<DiaryEntry | null>(null);
  const [toast, setToast] = useState<PlanWord | null>(null);
  /** What a change of a plan's meal came to, where it resized the day or did something to the lists or the freezer. */
  const wordOf = (planId: string, result: RebalanceResult): PlanWord | null =>
    (result.rebalance && result.rebalance.changes.length > 0) || toldEffects(result.effects)
      ? {
          planId,
          revision: result.plan.revision,
          swap: false,
          day: result.plan.days.find((day) => day.date === date) ?? null,
          rebalance: result.rebalance,
          effects: result.effects ?? null,
        }
      : null;
  // The history of the plan's day ("Historia dnia"), opened under the day's figures or from the card after a change.
  const [historyOpen, setHistoryOpen] = useState(false);
  // "Ustawienia dnia" of a day no plan holds.
  const [settingOpen, setSettingOpen] = useState(false);

  /** What a change of the diary or of a plan's day touches: the day, the week it is of, and every view of a plan, which counts the diary. */
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['diary'] }),
      qc.invalidateQueries({ queryKey: ['week-summary'] }),
      qc.invalidateQueries({ queryKey: ['meal-plans'] }),
      qc.invalidateQueries({ queryKey: ['meal-plan'] }),
      qc.invalidateQueries({ queryKey: ['plan-overview'] }),
    ]);

  /** The day on the page, whose it is, and the window open over it: an answer is said where it was asked for, and nowhere gone to since. */
  const here = { day: `${active?.id} ${date}`, window: adding ?? editing };
  /** What was said of the step before goes when the next one starts, which remembers where it was made. */
  const nextStep = () => {
    setError(null);
    setNotice(null);
    return here;
  };
  /** Why an entry was not written: in the window it was written in, and on the page once that is put away. */
  const notWritten = (e: unknown, fallback: string, asked: typeof here | undefined) =>
    (asked?.window === here.window ? setDialogError : setError)(errorText(e, fallback));

  /** An entry of today sizes the day of its plan again, as a meal of one's own does there: said with the plan's note. */
  const planChanged = (written: { planChange: RebalanceResult | null }) => {
    if (written.planChange) setToast(wordOf(written.planChange.plan.id, written.planChange));
  };
  const add = useMutation({
    mutationFn: (body: CreateDiaryEntryRequest) =>
      api.post<WrittenDiaryEntry>('/diary/entries', body),
    onMutate: nextStep,
    onSuccess: async (written, _body, asked) => {
      if (asked.window === here.window) setAdding(null);
      if (asked.day === here.day) planChanged(written);
      // The API read the day's reminder to write it down, still unread: the bell says so at once.
      void qc.invalidateQueries({ queryKey: ['notifications-unread'] });
      await refresh();
      // On a day no list covers, what an ingredient or a recipe written was may come off the pantry: never by itself.
      if (written.kind === 'ingredient' || written.kind === 'recipe')
        eatenPantry.ask(`/diary/entries/${written.id}`, 'take');
    },
    onError: (e, _body, asked) => notWritten(e, t('errAdd'), asked),
  });
  const update = useMutation({
    mutationFn: ({ id, change }: { id: string; change: UpdateDiaryEntryRequest }) =>
      api.patch<WrittenDiaryEntry>(`/diary/entries/${id}`, change),
    onMutate: nextStep,
    onSuccess: async (written, _change, asked) => {
      if (asked.window === here.window) setEditing(null);
      if (asked.day === here.day) planChanged(written);
      await refresh();
    },
    onError: (e, _change, asked) => notWritten(e, t('errUpdate'), asked),
  });
  const remove = useMutation({
    // Sent so that it outlives the page: a removal still held goes when the page is closed as well.
    mutationFn: (id: string) =>
      api.request<void>(`/diary/entries/${id}`, { method: 'DELETE', keepalive: true }),
    onMutate: nextStep,
    onSuccess: refresh,
    onError: (e) => setError(errorText(e, t('errRemove'))),
  });
  // An entry is cheap to write again: it goes at once, and is sent once the moments to take it back are over.
  const later = useRemovedLater<DiaryEntry>(
    (entry) => remove.mutateAsync(entry.id),
    (entry) => entry.id,
  );
  // Marking a meal of the plan as eaten sizes its day as every change does, unless the user's own choice holds its
  // portions, as on the plan's page, and says so with the same note.
  const eat = useMutation({
    mutationFn: ({ planId, meal }: { planId: string; meal: Pick<DiaryPlanMeal, 'id' | 'eaten'> }) =>
      api.patch<RebalanceResult>(`/meal-plans/${planId}/meals/${meal.id}/eaten`, {
        eaten: !meal.eaten,
      }),
    onMutate: nextStep,
    onSuccess: async (result, { planId, meal }, asked) => {
      if (asked.day === here.day) setToast(wordOf(planId, result));
      // A meal eaten writes the day, and its reminder still unread is read: the bell says so at once.
      if (!meal.eaten) void qc.invalidateQueries({ queryKey: ['notifications-unread'] });
      await refresh();
      // On a day no list covers, what was eaten may come off the pantry, or what was taken go back: never by itself.
      eatenPantry.ask(`/meal-plans/${planId}/meals/${meal.id}`, meal.eaten ? 'give-back' : 'take');
    },
    onError: (e) => setError(errorText(e, t('errEaten'))),
  });
  const rebalance = useMutation({
    mutationFn: ({ planId, body }: { planId: string; body: RebalanceRequest }) =>
      api.post<RebalanceResult>(`/meal-plans/${planId}/rebalance`, body),
    onMutate: nextStep,
    onSuccess: async (result, { planId, body }, asked) => {
      if (asked.day === here.day) {
        // An undo puts the portions back and has nothing more to say.
        setToast(body.restore ? null : wordOf(planId, result));
        // A press that changes nothing says so, or it looks as if it had not been heard.
        if (!body.restore && result.rebalance?.changes.length === 0) {
          const left = result.rebalance.unabsorbedKcal;
          setNotice(
            left === 0
              ? tPlans('resizeNothing')
              : tPlans(left > 0 ? 'rebalanceLeftOver' : 'rebalanceLeftUnder', {
                  kcal: Math.abs(left),
                }),
          );
        }
      }
      await refresh();
    },
    onError: (e) => setError(errorText(e, t('errRebalance'))),
  });
  const copy = useMutation({
    mutationFn: (from: string) =>
      api.post<WrittenDiaryCopy>('/diary/copy', { profileId: active!.id, from, to: date }),
    onMutate: () => here,
    onSuccess: async (result, _from, asked) => {
      if (asked.day === here.day) {
        setCopying(false);
        setNotice(t('copied', { count: result.copied }));
        planChanged(result);
      }
      // Entries copied write the day, and its reminder still unread is read: the bell says so at once.
      if (result.copied > 0) void qc.invalidateQueries({ queryKey: ['notifications-unread'] });
      await refresh();
    },
    // In the window it was asked for in, and on the page once that is put away.
    onError: (e, _from, asked) =>
      (copying && asked?.day === here.day ? setDialogError : setError)(errorText(e, t('errCopy'))),
  });

  /** Another day, or another profile: what was said of the one before goes. */
  const leave = () => {
    setError(null);
    setNotice(null);
    setToast(null);
  };
  /** Another day, or another profile: the window that copies into the day before closes with it. */
  const leaveDay = () => {
    leave();
    setCopying(false);
  };

  if (profiles.isLoading) return <Skeleton className="h-40" />;
  if (unread(profiles))
    return <LoadFailed error={profiles.error} onRetry={() => void profiles.refetch()} />;
  if (!active) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">{t('createProfileFirst')}</p>
        </CardContent>
      </Card>
    );
  }

  const shown = day.data;
  const ahead = date > today;
  const tooOld = date < dayAfter(today, -DIARY_DAYS_BACK);
  const full = (shown?.entries.length ?? 0) >= MAX_DIARY_ENTRIES_A_DAY;
  // The meals the day has: those of its plan and those something was written for, in the order they are eaten.
  const meals = shown
    ? EATING_ORDER.filter(
        (slot) =>
          shown.plan?.meals.some((meal) => meal.mealType === slot) ||
          shown.otherPlans.some((meal) => meal.mealType === slot) ||
          shown.entries.some((entry) => entry.mealType === slot) ||
          // A day the profile's target rules shows the profile's meals even with nothing in them.
          shown.meals?.some((meal) => meal.mealType === slot),
      )
    : [];
  const busy = eat.isPending || rebalance.isPending || remove.isPending;

  return (
    <div className="space-y-8">
      <PageBanner image={IMAGERY.diary} title={t('title')} subtitle={t('subhead')} />
      <ReadsFailed reads={[profiles, day]} />

      <ProfileChips
        profiles={list}
        active={active.id}
        onPick={(id) => {
          setPicked(id);
          leaveDay();
        }}
      />

      {outside?.proteinOutside && (
        <p className="max-w-2xl rounded-lg border border-warning/40 bg-warning/5 px-4 py-3 text-sm font-medium">
          {tNotices('gramsProteinOutside', gramsProteinOutsideValues(outside))}
        </p>
      )}

      <DayPicker
        date={date}
        today={today}
        onPick={(next) => {
          setDate(next);
          leaveDay();
        }}
      >
        {/* Copying another day here is a thing done to this day: beside its date. */}
        {!ahead && !tooOld && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setDialogError(null);
              setCopying(true);
            }}
          >
            <Copy className="h-4 w-4" aria-hidden />
            {t('copyTitle')}
          </Button>
        )}
      </DayPicker>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </div>
      )}
      {notice && (
        <p role="status" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
          {notice}
        </p>
      )}

      {day.isLoading ? (
        <Skeleton className="h-60" />
      ) : unread(day) ? (
        <LoadFailed error={day.error} onRetry={() => void day.refetch()} />
      ) : (
        shown && (
          <>
            <DaySummary
              day={shown}
              past={date < today}
              busy={busy}
              onRebalance={(planId) =>
                rebalance.mutate({ planId, body: { scope: 'day', date: shown.date } })
              }
              onHistory={() => setHistoryOpen(true)}
              // A day no plan holds, from a year back on, takes a kind or a target of its own.
              onSettings={
                shown.target.from === 'profile' && !tooOld ? () => setSettingOpen(true) : undefined
              }
            />

            {ahead ? (
              <p className="text-sm text-muted-foreground">{t('aheadNote')}</p>
            ) : tooOld ? (
              <p className="text-sm text-muted-foreground">{t('tooOldNote')}</p>
            ) : full ? (
              <p className="text-sm text-muted-foreground">
                {t('fullNote', { count: MAX_DIARY_ENTRIES_A_DAY })}
              </p>
            ) : (
              <div>
                <Button
                  type="button"
                  onClick={() => {
                    setDialogError(null);
                    setAdding({ slot: meals[0] ?? EATING_ORDER[0]! });
                  }}
                >
                  <Plus className="h-4 w-4" />
                  {t('addTitle')}
                </Button>
              </div>
            )}

            {meals.length === 0 && !ahead && !tooOld && (
              <EmptyState
                icon={NotebookPen}
                title={t('emptyTitle')}
                description={t(productsOffered ? 'emptyTextProducts' : 'emptyText')}
              />
            )}
            {meals.map((slot) => (
              <MealSection
                key={slot}
                slot={slot}
                day={shown}
                canAdd={!ahead && !tooOld && !full}
                canEat={!ahead}
                busy={busy}
                onAdd={() => {
                  setDialogError(null);
                  setAdding({ slot });
                }}
                onEat={(meal, planId) => eat.mutate({ planId: planId ?? shown.plan!.id, meal })}
                onEdit={(entry) => {
                  setDialogError(null);
                  setEditing(entry);
                }}
                hidden={later.hidden}
                onRemove={(entry) =>
                  // What an entry took off the pantry is offered back before it goes: never by itself.
                  entry.takenFromPantry
                    ? eatenPantry.ask(`/diary/entries/${entry.id}`, 'remove', {
                        remove: () => later.remove(entry),
                      })
                    : later.remove(entry)
                }
              />
            ))}

            {/* The day's water, after what was eaten, where the diary takes entries for it: not a day still to
                come, nor one over a year back. */}
            {active?.waterTracking && !ahead && !tooOld && (
              <WaterCard profile={active} day={shown.date} />
            )}
          </>
        )
      )}

      {/* The profile's weeks in sum, from the one before today back a week at a time, folded to one line. */}
      {active && <WeekSummaryCard profile={active} weeks folded />}

      {/* The diary of a span as files for a spreadsheet: fetched only once the page has shown the day. */}
      {active && <DiaryFiles profileId={active.id} />}

      {copying && (
        <CopyDay
          date={date}
          today={today}
          busy={copy.isPending}
          error={dialogError}
          onClose={() => setCopying(false)}
          onCopy={(from) => {
            leave();
            setDialogError(null);
            copy.mutate(from);
          }}
        />
      )}

      {adding && (
        <AddEntryDialog
          profileId={active.id}
          meal={adding.slot}
          date={date}
          busy={add.isPending}
          error={dialogError}
          onClose={() => setAdding(null)}
          onSubmit={(entry) => {
            setDialogError(null);
            add.mutate({ ...entry, profileId: active.id, date });
          }}
        />
      )}
      {editing && (
        <EditEntryDialog
          entry={editing}
          busy={update.isPending}
          error={dialogError}
          onClose={() => setEditing(null)}
          onSubmit={(change) => {
            setDialogError(null);
            update.mutate({ id: editing.id, change });
          }}
        />
      )}
      {later.waiting && <RemovedBar name={later.waiting.name} onUndo={later.undo} />}
      {eatenPantry.dialog}
      {toast && (
        <RebalanceToast
          // Each change's own card, which stands its whole time.
          key={toast.revision}
          word={toast}
          busy={rebalance.isPending}
          onUndo={() =>
            rebalance.mutate({
              planId: toast.planId,
              body: {
                scope: 'day',
                restore: (toast.rebalance?.changes ?? []).map((change) => ({
                  mealId: change.mealId,
                  scale: change.before,
                })),
              },
            })
          }
          onRebalanceRest={() =>
            rebalance.mutate({ planId: toast.planId, body: { scope: 'plan' } })
          }
          onHistory={day.data?.plan ? () => setHistoryOpen(true) : undefined}
          showDay={{
            href: (shown) =>
              `/meal-plans?profile=${active?.id ?? ''}&plan=${toast.planId}&day=${shown}`,
          }}
          onDismiss={() => setToast(null)}
        />
      )}
      {settingOpen && shown && (
        <DaySettingDialog
          day={shown}
          onSaved={(saved) => {
            qc.setQueryData(['diary', active?.id, date], saved);
            setSettingOpen(false);
            void refresh();
          }}
          onClose={() => setSettingOpen(false)}
        />
      )}
      {historyOpen && day.data?.plan && (
        <DayHistoryDialog
          of={{
            planId: day.data.plan.id,
            dayId: day.data.plan.dayId,
            date,
            profileId: day.data.profileId,
            resizes: day.data.plan.resizes,
            from: 'diary',
          }}
          today={today}
          onChanged={() => {
            setToast(null);
            void refresh();
          }}
          onClose={() => setHistoryOpen(false)}
        />
      )}
    </div>
  );
}

/** The day shown, the days on either side of it, and today. */
function DayPicker({
  date,
  today,
  onPick,
  children,
}: {
  date: string;
  today: string;
  onPick: (day: string) => void;
  /** What is done to the day shown, beside its date. */
  children?: React.ReactNode;
}) {
  const t = useTranslations('diary');
  const fmt = useFormat();
  const id = useId();
  // What the field holds while a day is typed into it: every step of typing a year names a day, and only one a request may name is gone to.
  const [typed, setTyped] = useState(date);
  const [typedFor, setTypedFor] = useState(date);
  if (typedFor !== date) {
    setTypedFor(date);
    setTyped(date);
  }
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={t('previousDay')}
        disabled={date <= FIRST_DAY}
        onClick={() => onPick(dayAfter(date, -1))}
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>
      <div>
        <label htmlFor={id} className="block text-xs font-medium text-muted-foreground">
          {t('dayLabel')}
        </label>
        <Input
          id={id}
          type="date"
          value={typed}
          min={FIRST_DAY}
          max={LAST_DAY}
          onChange={(e) => {
            setTyped(e.target.value);
            if (isDay(e.target.value)) onPick(e.target.value);
          }}
          onBlur={() => setTyped(date)}
          className="w-44"
        />
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={t('nextDay')}
        disabled={date >= LAST_DAY}
        onClick={() => onPick(dayAfter(date, 1))}
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => onPick(today)}
        disabled={date === today}
      >
        {t('today')}
      </Button>
      {children}
      {/* The day gone to is said as it changes: the arrows keep the focus and say only what they do. */}
      <p aria-live="polite" className="w-full text-sm font-medium sm:w-auto sm:pb-2">
        {fmt.date(date)}
      </p>
    </div>
  );
}

/** The macronutrients, in the order the day's figures give them. */
const MACROS = ['protein', 'fat', 'carbs'] as const;

/** What was eaten against the day's target, and where the plan's day stands with the diary counted. */
function DaySummary({
  day,
  past,
  busy,
  onRebalance,
  onHistory,
  onSettings,
}: {
  day: DiaryDay;
  /** The day is before today: its meals are done with, and what it is off by goes to the days after it. */
  past: boolean;
  busy: boolean;
  onRebalance: (planId: string) => void;
  /** Opens the history of the plan's day ("Historia dnia"). */
  onHistory: () => void;
  /** Opens "Ustawienia dnia", for a day no plan holds; left out for any other. */
  onSettings?: () => void;
}) {
  const t = useTranslations('diary');
  const tPlans = useTranslations('mealPlans');
  const tMacro = useTranslations('macrosLine');
  const fmt = useFormat();
  const id = useId();
  const band = carbsBandOf(day.target);
  // Against a diet's band, the carbohydrate it counts: less its fibre on keto and low-carb.
  const carbs = day.eatenCountedCarbs ?? day.eaten.carbs;
  // Over its band the day stays over: said in the colour of a warning, as its kcal over the target are. Under it, the day
  // goes on.
  const standing = carbsStandingOf(carbs, day.target);
  // Each macro by its kind (carbohydrate under a band by the band): a most over it warns at once, as a band's ceiling
  // does; a least under it only once the day is past, as what is still to be eaten may make it up.
  const kinds = kindsOfDay(day.target.kinds, day.target);
  const kindStanding = (macro: (typeof MACROS)[number]) =>
    kindStandingOf(macro === 'carbs' ? carbs : day.eaten[macro], day.target[macro], kinds[macro]);
  const warns = (macro: (typeof MACROS)[number]) =>
    macro === 'carbs' && band !== 'none'
      ? standing === 'over'
      : kindStanding(macro) === 'over' || (past && kindStanding(macro) === 'under');
  const plan = day.plan;
  // Where nothing is written, the plan's day stands as its own meals put it.
  const written = day.entries.length > 0;
  // Offered where sizing the day again would move a meal, as the server works it out.
  const resizable = plan?.resizes ?? false;
  // What shapes the target of a day no plan holds: its own target, or a kind of its own or of its weekday in the week.
  const kind = day.setting?.dayType ?? day.weekKind;
  const shaped =
    day.setting?.calorieTarget != null
      ? t('daySetting.ownLine')
      : kind === 'training'
        ? tPlans('daySettings.lineTraining')
        : kind === 'rest'
          ? tPlans('daySettings.lineRest')
          : day.setting?.dayType === 'normal' && day.weekKind !== 'normal'
            ? t('daySetting.normalLine')
            : null;
  return (
    // What the day has eaten, tinted apart from the plan's meals below.
    <Card className="border-eaten-line bg-eaten-soft">
      <CardHeader>
        <h2 className="text-base font-semibold tracking-tight">{t('eatenTitle')}</h2>
      </CardHeader>
      <CardContent className="space-y-3">
        {/* Read as a scale reads: the figure of what was eaten large, the words of its line a step down, and a bar with
            the target's mark and its bounds (the week's "on target") around it; the line says it in figures. */}
        <div className="space-y-1">
          <Reading>
            {t.rich('eatenLine', {
              eaten: day.eaten.calories,
              target: day.target.calories,
              figure: largeFigure(day.estimated ? '≈ ' : ''),
            })}
          </Reading>
          <ScaleBar scale={dayScale(day.eaten.calories, day.target.calories)} thick />
        </div>
        {day.eatenAlcohol && (
          <p className="text-sm text-muted-foreground">
            {heldRuns(
              t('eatenAlcohol', {
                grams: day.eatenAlcohol.grams,
                kcal: day.eatenAlcohol.calories,
              }),
            )}
          </p>
        )}
        {/* Each macronutrient as a figure against what the day aims at: on low-carb and keto carbohydrate
            against the diet's band. The name is read before the figure, the figure is seen first. */}
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,5.5rem),1fr))] gap-2 text-center">
          {MACROS.map((macro) => (
            <div key={macro} className="flex flex-col">
              <dt className="order-2 text-xs text-muted-foreground">
                {tMacro(macro === 'carbs' && band !== 'none' ? 'carbsLessFibre' : macro)}
              </dt>
              <dd className="order-1 text-lg font-semibold tabular-nums">
                {fmt.unit(
                  macro === 'carbs' && band !== 'none' ? carbs : day.eaten[macro],
                  'gram',
                  0,
                )}
                {/* A mark where the words below name a figure, a diet's band as a field: in the warning's colour
                    where they are, by the same standing, so that the bar and the words cannot differ. */}
                <ScaleBar
                  scale={macroScale(
                    macro === 'carbs' && band !== 'none' ? carbs : day.eaten[macro],
                    day.target[macro],
                    macro === 'carbs' ? day.target.carbsFloor : null,
                  )}
                  warning={warns(macro)}
                />
              </dd>
              <dd
                className={`order-3 text-xs ${
                  warns(macro) ? 'text-warning' : 'text-muted-foreground'
                }`}
              >
                {macro === 'carbs' && band !== 'none'
                  ? heldRuns(
                      t('inBand', {
                        band,
                        standing,
                        floor: day.target.carbsFloor ?? 0,
                        ceiling: day.target.carbs,
                      }),
                    )
                  : kinds[macro] === 'aim'
                    ? heldRuns(t('ofTarget', { target: day.target[macro] }))
                    : heldRuns(
                        t('ofKind', {
                          kind: kinds[macro],
                          standing: kindStanding(macro),
                          target: day.target[macro],
                        }),
                      )}
              </dd>
            </div>
          ))}
        </dl>
        <LabelLine totals={day.eatenLabel} className="text-sm" />
        {/* What a limit says of the day holds the day's own figures: it stays in sight. */}
        <LabelNotes notes={day.labelNotes} />

        {plan && (
          <div className="space-y-2 border-t border-border pt-3 text-sm">
            {plan.skipped ? null : plan.offTarget ? (
              <>
                <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-warning">
                  <span className="whitespace-nowrap rounded bg-warning/15 px-1.5 py-0.5 text-2xs font-medium">
                    {t(plan.offTarget === 'over' ? 'planOver' : 'planUnder')}
                  </span>
                  <span>
                    {t(
                      plan.offTarget === 'over'
                        ? written
                          ? 'planOverNote'
                          : 'planOverPlain'
                        : written
                          ? 'planUnderNote'
                          : 'planUnderPlain',
                      { kcal: Math.abs(plan.calorieDelta) },
                    )}
                  </span>
                </p>
                {past ? (
                  <p className="text-xs text-muted-foreground">{t('planPastNote')}</p>
                ) : (
                  resizable && (
                    // What resizing does is said beside the button, before it is pressed.
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        aria-describedby={`${id}-rebalance`}
                        onClick={() => onRebalance(plan.id)}
                      >
                        {t('rebalance')}
                      </Button>
                      <span id={`${id}-rebalance`} className="text-xs text-muted-foreground">
                        {t('rebalanceNote')}
                      </span>
                    </div>
                  )
                )}
              </>
            ) : (
              <p className="text-muted-foreground">
                {t(written ? 'planOnTarget' : 'planOnTargetPlain')}
              </p>
            )}
            <div className="flex flex-wrap gap-1">
              <Link
                href={`/meal-plans?profile=${day.profileId}&plan=${plan.id}&day=${day.date}`}
                className={buttonVariants({ variant: 'ghost', size: 'sm' })}
              >
                {t('openPlan')}
              </Link>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-haspopup="dialog"
                onClick={onHistory}
              >
                {tPlans('toastHistory')}
              </Button>
            </div>
          </div>
        )}
        {onSettings && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-3 text-sm">
            {shaped && <p className="text-muted-foreground">{shaped}</p>}
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-haspopup="dialog"
              onClick={onSettings}
            >
              {t('daySetting.open')}
            </Button>
          </div>
        )}
        {/* Where the target comes from, what the bar's field, ≈ and the marks of the label mean: once, under the figures
            they explain. */}
        <details className="text-xs text-muted-foreground">
          <summary className="w-fit cursor-pointer py-1">{t('howItWorks')}</summary>
          <div className="mt-1 space-y-1">
            <p>
              {t(
                plan?.skipped
                  ? 'targetFromSkipped'
                  : day.target.from === 'plan'
                    ? 'targetFromPlan'
                    : 'targetFromProfile',
              )}
            </p>
            {/* What the field around the bar's mark is: the week's "on target". */}
            {day.target.calories > 0 && <p>{t('scaleNote')}</p>}
            {day.estimated && <p>{t('estimatedNote')}</p>}
            {day.eatenAlcohol && <p>{t('alcoholNote')}</p>}
            <LabelLegend totals={day.eatenLabel} />
          </div>
        </details>
      </CardContent>
    </Card>
  );
}

/** A meal of the day: what its plan has for it, and what was written for it. */
function MealSection({
  slot,
  day,
  canAdd,
  canEat,
  busy,
  onAdd,
  onEat,
  onEdit,
  hidden,
  onRemove,
}: {
  slot: MealType;
  day: DiaryDay;
  canAdd: boolean;
  /** The day has come: what is still to come cannot have been eaten. */
  canEat: boolean;
  busy: boolean;
  onAdd: () => void;
  /** A meal of the day's plan, or of another plan of the profile named by `planId`. */
  onEat: (meal: Pick<DiaryPlanMeal, 'id' | 'eaten'>, planId?: string) => void;
  onEdit: (entry: DiaryEntry) => void;
  /** Whether an entry was removed: not shown while it can be taken back, nor once its removal is sent. */
  hidden: (entry: DiaryEntry) => boolean;
  onRemove: (entry: DiaryEntry) => void;
}) {
  const t = useTranslations('diary');
  const shownAmount = useShownAmount();
  const tMeal = useTranslations('enums.mealType');
  const amountOf = useEntryAmount();
  const fmt = useFormat();
  const id = useId();
  const planned = day.plan?.meals.filter((meal) => meal.mealType === slot) ?? [];
  // What another plan of the profile that holds the day had eaten at this time of day counts as eaten too.
  const others = day.otherPlans.filter((meal) => meal.mealType === slot);
  const entries = day.entries.filter((entry) => entry.mealType === slot && !hidden(entry));
  // The meal's share of the day's target, where the profile shows the shares; what was eaten against it, "≈" where an
  // entry's figures are an estimate, as the day says it.
  const share = day.meals?.find((meal) => meal.mealType === slot)?.target ?? null;
  const eaten =
    entries.reduce((sum, entry) => sum + entry.nutrition.calories, 0) +
    others.reduce((sum, meal) => sum + meal.nutrition.calories, 0);
  const estimated = entries.some((entry) => entry.estimated);
  const holds = planned.length + others.length + entries.length > 0;
  return (
    <section aria-labelledby={`${id}-title`} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 basis-[min(100%,8rem)]">
          <h2 id={`${id}-title`} className="text-lg font-semibold">
            {tMeal(slot)}
          </h2>
          {share !== null && (
            <p className="text-sm text-muted-foreground tabular-nums">
              {heldRuns(
                t('mealShare', {
                  eaten: `${estimated ? '≈ ' : ''}${fmt.number(Math.round(eaten))}`,
                  target: share,
                }),
              )}
            </p>
          )}
        </div>
        {canAdd && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ml-auto"
            aria-label={t('addTo', { meal: tMeal(slot) })}
            onClick={onAdd}
          >
            <Plus className="h-4 w-4" />
            {t('add')}
          </Button>
        )}
      </div>
      {/* A meal of the profile with nothing in it yet is its name and its button alone. */}
      {holds && (
        <Card>
          <ul className="divide-y divide-border">
            {planned.map((meal) => (
              <li key={meal.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <p id={`${id}-${meal.id}`} className="break-words text-sm font-medium">
                    {/* A meal of a recipe opens in its window, as the plan shows it; closing it comes back here. */}
                    {meal.recipeId && day.plan ? (
                      <Link
                        href={`/meal-plans?profile=${day.profileId}&plan=${day.plan.id}&day=${day.date}&meal=${meal.id}&from=diary`}
                        className="text-primary hover:underline"
                      >
                        {fmt.text(meal.name)}
                      </Link>
                    ) : (
                      fmt.text(meal.name)
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t('fromPlan')}
                    {DOT}
                    {/* A portion of a shared pot is the plan's, which a split by weight comes only near. */}
                    {meal.fromPot
                      ? heldRuns(t('mealKcalFromPot', { kcal: meal.nutrition.calories }))
                      : heldRuns(t('mealKcal', { kcal: meal.nutrition.calories }))}
                  </p>
                  {/* What was put on this plate alone is counted with the meal. */}
                  {meal.topping && (
                    <p className="text-xs text-muted-foreground">
                      {t('mealTopping', {
                        name: fmt.text(meal.topping.name),
                        amount: shownAmount(meal.topping.display),
                      })}
                    </p>
                  )}
                </div>
                <label className="flex min-h-6 items-center gap-2 text-sm">
                  <Tick
                    type="checkbox"
                    className="h-4 w-4 accent-eaten"
                    checked={meal.eaten}
                    disabled={busy || !canEat}
                    aria-describedby={`${id}-${meal.id}`}
                    onChange={() => onEat(meal)}
                  />
                  {t('eatenToggle')}
                </label>
              </li>
            ))}
            {others.map((meal) => (
              <li key={meal.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <p id={`${id}-${meal.id}`} className="break-words text-sm font-medium">
                    {/* It opens in its own plan, where it was eaten. */}
                    <Link
                      href={`/meal-plans?profile=${day.profileId}&plan=${meal.planId}&day=${day.date}&meal=${meal.id}&from=diary`}
                      className="text-primary hover:underline"
                    >
                      {fmt.text(meal.name)}
                    </Link>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t('fromOtherPlan')}
                    {DOT}
                    {meal.fromPot
                      ? heldRuns(t('mealKcalFromPot', { kcal: meal.nutrition.calories }))
                      : heldRuns(t('mealKcal', { kcal: meal.nutrition.calories }))}
                  </p>
                  {meal.topping && (
                    <p className="text-xs text-muted-foreground">
                      {t('mealTopping', {
                        name: fmt.text(meal.topping.name),
                        amount: shownAmount(meal.topping.display),
                      })}
                    </p>
                  )}
                </div>
                <label className="flex min-h-6 items-center gap-2 text-sm">
                  <Tick
                    type="checkbox"
                    className="h-4 w-4 accent-eaten"
                    checked={meal.eaten}
                    disabled={busy}
                    aria-describedby={`${id}-${meal.id}`}
                    onChange={() => onEat(meal, meal.planId)}
                  />
                  {t('eatenToggle')}
                </label>
              </li>
            ))}
            {entries.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="break-words text-sm font-medium">{fmt.text(entry.name)}</p>
                  <p className="text-xs text-muted-foreground">
                    {held(amountOf(entry))}
                    {DOT}
                    {held(t('mealKcal', { kcal: entry.nutrition.calories }))}
                    {DOT}
                    {/* Each named by its letter, as the line has room for; a screen reader is told its name. */}
                    <span aria-hidden>{heldRuns(t('entryMacros', entry.nutrition))}</span>
                    <span className="sr-only">{t('entryMacrosSaid', entry.nutrition)}</span>
                    {entry.estimated && (
                      <>
                        {DOT}
                        <span className="whitespace-nowrap font-medium text-foreground">
                          ≈ {t('estimated')}
                        </span>
                      </>
                    )}
                    {entry.kind === 'product' && (
                      <>
                        {DOT}
                        <span className="whitespace-nowrap">
                          {t(
                            entry.productSource === 'own'
                              ? 'entrySourceOwn'
                              : entry.productSource === 'instance'
                                ? 'entrySourceInstance'
                                : 'entrySource',
                          )}
                        </span>
                      </>
                    )}
                  </p>
                </div>
                <div className="flex gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={t('editLabel', { name: entry.name })}
                    onClick={() => onEdit(entry)}
                  >
                    <Pencil className="h-4 w-4" />
                    {t('edit')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={t('removeLabel', { name: entry.name })}
                    onClick={() => onRemove(entry)}
                  >
                    <Trash className="h-4 w-4" />
                    {t('remove')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

/**
 * The window that copies what another day holds into the day shown: the day to copy from, and the
 * button. It closes once the copy is made, and the page says what came.
 */
function CopyDay({
  date,
  today,
  busy,
  error,
  onClose,
  onCopy,
}: {
  date: string;
  today: string;
  busy: boolean;
  /** Why the copy was refused. */
  error: string | null;
  onClose: () => void;
  onCopy: (from: string) => void;
}) {
  const t = useTranslations('diary');
  const tCommon = useTranslations('common');
  const fmt = useFormat();
  const id = useId();
  const [from, setFrom] = useState(() => dayAfter(date, -1));
  const itself = from === date;
  return (
    <Dialog open onClose={onClose} label={t('copyTitle')} className="max-w-md">
      <div className="flex items-center justify-between border-b border-border p-4">
        <h2 className="font-semibold">{t('copyTitle')}</h2>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {tCommon('close')}
        </Button>
      </div>
      <form
        className="space-y-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          // The browser holds the day to one there is, today or before it.
          if (isDay(from) && !itself) onCopy(from);
        }}
      >
        <p id={`${id}-note`} className="text-sm text-muted-foreground">
          {t('copyNote')}
        </p>
        <div>
          <label htmlFor={id} className="block text-xs font-medium text-muted-foreground">
            {t('copyFrom')}
          </label>
          <Input
            id={id}
            type="date"
            value={from}
            min={FIRST_DAY}
            max={today}
            onChange={(e) => setFrom(e.target.value)}
            className="w-44"
            required
          />
        </div>
        {itself && (
          <p id={`${id}-itself`} className="text-xs text-muted-foreground">
            {t('copySameDay')}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end">
          {/* Off while the copy is sent: a quick double press would write it twice. */}
          <Button
            type="submit"
            disabled={busy || itself}
            aria-describedby={itself ? `${id}-itself` : `${id}-note`}
          >
            {t('copyButton', { day: fmt.day(date) })}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
