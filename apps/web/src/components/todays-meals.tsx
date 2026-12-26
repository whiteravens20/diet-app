// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.
'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';
import type {
  DiaryDay,
  DiaryPlanMeal,
  PlanOverviewAnswer,
  Profile,
  RebalanceResult,
} from '@diet-app/shared';
import { api } from '@/lib/api';
import { DAY_TONE } from '@/lib/day-tone';
import { DOT } from '@/lib/figure-line';
import { heldRuns } from '@/lib/held-runs';
import { localDate } from '@/lib/http';
import { planDates } from '@/lib/plan-dates';
import { todaysMeals } from '@/lib/todays-meals';
import { useErrorText } from '@/lib/use-error-text';
import { useFormat } from '@/lib/use-format';
import { useLanding } from '@/lib/use-landing';
import { useShownAmount } from '@/lib/ingredient-format';
import { cn } from '@/lib/utils';
import { useEatenPantry } from '@/components/eaten-pantry';
import { dishDrawing, LineDrawing } from '@/components/line-drawing';
import { unread } from '@/components/load-failed';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

/** The hour of the reader's clock, read again with each minute: which meal is eaten now changes with it. */
function useHour(): number {
  const [hour, setHour] = useState(() => new Date().getHours());
  useEffect(() => {
    const timer = setInterval(() => setHour(new Date().getHours()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return hour;
}

/** A profile's day as the diary has it, asked for once by all the dashboard shows of it. */
const useToday = (profile: Profile) => {
  const today = localDate();
  return useQuery({
    queryKey: ['diary', profile.id, today],
    queryFn: () => api.get<DiaryDay>(`/diary/day?profileId=${profile.id}&date=${today}`),
  });
};

/**
 * The meal the plan gives next, on a card of its time of day, or what is said in its place where there is none. What a
 * meal eaten takes off the pantry is asked from here: the card of the day's last meal is gone by the time of the answer.
 */
export function NextMeal({ profile }: { profile: Profile }) {
  const eatenPantry = useEatenPantry();
  return (
    <>
      <NextMealPlace profile={profile} onEaten={(path) => eatenPantry.ask(path, 'take')} />
      {eatenPantry.dialog}
    </>
  );
}

function NextMealPlace({
  profile,
  onEaten,
}: {
  profile: Profile;
  /** Told the path of a meal marked eaten here, once the day is read again. */
  onEaten: (path: string) => void;
}) {
  const t = useTranslations('todaysMeals');
  const tPlans = useTranslations('planOverview');
  const day = useToday(profile);
  const hour = useHour();
  const allEaten = useId();
  const land = useLanding();
  if (unread(day)) return null;
  if (!day.data) return <Skeleton className="h-44" />;
  const { plan } = day.data;
  if (!plan) return <NoPlanToday profile={profile} />;
  if (plan.skipped)
    return (
      <Card>
        <CardContent className="space-y-3 pt-5">
          <h3 className="text-base font-semibold tracking-tight">{t('skipped')}</h3>
          <Link
            href={`/meal-plans?profile=${profile.id}`}
            className={buttonVariants({ variant: 'outline' })}
          >
            {tPlans('open')}
          </Link>
        </CardContent>
      </Card>
    );
  const { next, late } = todaysMeals(plan.meals, hour);
  if (!next)
    return (
      <Card className="flex items-center">
        <CardContent className="flex items-center gap-3 py-5">
          <Check className="h-5 w-5 shrink-0 text-primary" aria-hidden />
          <h3
            id={allEaten}
            tabIndex={-1}
            className="text-lg font-semibold tracking-tight focus:outline-none"
          >
            {t('allEaten')}
          </h3>
        </CardContent>
      </Card>
    );
  const last = plan.meals.filter((meal) => !meal.eaten).length === 1;
  return (
    <NextMealCard
      profile={profile}
      planId={plan.id}
      date={day.data.date}
      meal={next}
      late={late}
      // The button pressed goes with the last meal: the words that take the card's place are given the focus.
      onMarked={() => last && land(allEaten)}
      onEaten={onEaten}
    />
  );
}

const mealHref = (profile: Profile, planId: string, date: string, meal: DiaryPlanMeal) =>
  `/meal-plans?profile=${profile.id}&plan=${planId}&day=${date}&meal=${meal.id}&from=dashboard`;

/**
 * The meal to eat next: which meal of the day it is, the dish and what it comes to on the colours of its time of day,
 * with the way to mark it eaten and to its recipe, and its drawing beside them where the card leaves it room.
 */
function NextMealCard({
  profile,
  planId,
  date,
  meal,
  late,
  onMarked,
  onEaten,
}: {
  profile: Profile;
  planId: string;
  date: string;
  meal: DiaryPlanMeal;
  late: boolean;
  /** Told that the mark is set, before the day is read again. */
  onMarked: () => void;
  onEaten: (path: string) => void;
}) {
  const t = useTranslations('todaysMeals');
  const tDiary = useTranslations('diary');
  const tPlans = useTranslations('mealPlans');
  const errorText = useErrorText();
  const qc = useQueryClient();
  const shownAmount = useShownAmount();
  const fmt = useFormat();
  const id = useId();
  const path = `/meal-plans/${planId}/meals/${meal.id}`;
  const tone = DAY_TONE[meal.mealType];
  const [error, setError] = useState<string | null>(null);
  // A meal marked eaten may size the day's other portions again: said here in a word, the plan shows how.
  const [resized, setResized] = useState(false);
  const eat = useMutation({
    mutationFn: () => api.patch<RebalanceResult>(`${path}/eaten`, { eaten: true }),
    onMutate: () => {
      setError(null);
      setResized(false);
    },
    onSuccess: async (result) => {
      setResized((result.rebalance?.changes.length ?? 0) > 0);
      onMarked();
      void qc.invalidateQueries({ queryKey: ['notifications-unread'] });
      await Promise.all(
        ['diary', 'plan-overview', 'meal-plans', 'meal-plan', 'week-summary'].map((key) =>
          qc.invalidateQueries({ queryKey: [key] }),
        ),
      );
      onEaten(path);
    },
    onError: (e) => setError(errorText(e, tDiary('errEaten'))),
  });
  return (
    <section
      aria-labelledby={`${id}-name`}
      className={cn(
        '@container relative overflow-hidden rounded-lg border shadow-sm',
        tone.ground,
        tone.edge,
      )}
    >
      <div className="flex h-full flex-col p-[min(1.25rem,5.6vw)]">
        <p className={cn('text-sm font-semibold', tone.ink)}>
          {heldRuns(t('next', { late: late ? 'yes' : 'no', meal: meal.mealType }))}
        </p>
        <h3 id={`${id}-name`} className="mt-1 text-xl font-semibold tracking-tight">
          {fmt.text(meal.name)}
        </h3>
        <div className="mt-auto flex items-end justify-between gap-2 pt-2">
          <div className="min-w-0 flex-[1_0_12.5rem] space-y-3">
            <p className={cn('text-sm tabular-nums', tone.ink)}>
              {heldRuns(
                `${tDiary(meal.fromPot ? 'mealKcalFromPot' : 'mealKcal', { kcal: meal.nutrition.calories })}${DOT}${t('protein', { grams: meal.nutrition.protein })}`,
              )}
              {meal.topping && (
                <span className="mt-1 block text-xs">
                  {tDiary('mealTopping', {
                    name: fmt.text(meal.topping.name),
                    amount: shownAmount(meal.topping.display),
                  })}
                </span>
              )}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={eat.isPending}
                aria-label={t('markEaten', { meal: meal.name })}
                onClick={() => eat.mutate()}
              >
                <Check className="h-4 w-4" aria-hidden />
                {tDiary('eatenToggle')}
              </Button>
              {/* A meal of one's own has no recipe behind it. */}
              {meal.recipeId && (
                <Link
                  href={mealHref(profile, planId, date, meal)}
                  className={cn(
                    buttonVariants({ variant: 'ghost' }),
                    tone.ink,
                    'px-3 hover:bg-foreground/5',
                  )}
                >
                  {t('recipe')}
                </Link>
              )}
            </div>
          </div>
          {meal.dish && (
            <LineDrawing
              name={dishDrawing(meal.dish)}
              tone={tone}
              className="relative hidden h-24 min-w-0 flex-[0_1_12rem] @[20rem]:block @md:h-32"
            />
          )}
        </div>
        {resized && (
          <p role="status" className={cn('mt-2 text-sm', tone.ink)}>
            {tPlans('rebalanceTitle')}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}

/**
 * How a day's other meals lie by how many they are, over the width of the profile's column (`@container` of
 * `ProfileSummary`): in rows as even as they can be, one left over across its whole row.
 */
const ROWS: Record<number, string> = {
  2: '@[17rem]:grid-cols-2',
  3: '@[17rem]:grid-cols-2 @[17rem]:*:last:col-span-2 @[30rem]:grid-cols-3 @[30rem]:*:last:col-span-1',
  4: '@[17rem]:grid-cols-2 @[42rem]:grid-cols-4',
  5: '@[17rem]:grid-cols-2 @[17rem]:*:last:col-span-2 @[52rem]:grid-cols-5 @[52rem]:*:last:col-span-1',
};
/** A day of more meals than a plan makes, some of them the profile's own. */
const MANY = 'grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))]';

/** The day's other meals side by side in the order of the day. */
export function OtherMeals({ profile }: { profile: Profile }) {
  const t = useTranslations('todaysMeals');
  const tMeal = useTranslations('enums.mealType');
  const tDiary = useTranslations('diary');
  const fmt = useFormat();
  const hour = useHour();
  const day = useToday(profile).data;
  const plan = day?.plan;
  if (!plan || plan.skipped) return null;
  const { others } = todaysMeals(plan.meals, hour);
  if (others.length === 0) return null;
  return (
    <ul
      aria-label={t('others')}
      className={cn('grid gap-3', others.length > 5 ? MANY : ROWS[others.length])}
    >
      {others.map((meal) => {
        const tone = DAY_TONE[meal.mealType];
        return (
          <li key={meal.id} className="@container flex">
            <Link
              href={mealHref(profile, plan.id, day.date, meal)}
              className={cn(
                'flex w-full flex-col gap-2 rounded-lg border p-3 transition-shadow hover:shadow-md @[15rem]:flex-row @[15rem]:items-center @[15rem]:gap-3',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                tone.ground,
                tone.edge,
              )}
            >
              <span
                className={cn(
                  'flex items-center gap-1 text-xs font-semibold @[15rem]:hidden',
                  tone.ink,
                )}
              >
                {tMeal(meal.mealType)}
                {meal.eaten && <Check className="h-3.5 w-3.5" aria-label={tDiary('eatenToggle')} />}
              </span>
              {meal.dish && (
                <LineDrawing
                  name={dishDrawing(meal.dish)}
                  tone={tone}
                  className={cn(
                    'relative h-14 w-full shrink-0 @[12rem]:h-16 @[15rem]:h-14 @[15rem]:w-20',
                    meal.eaten && 'opacity-55',
                  )}
                />
              )}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span
                  className={cn(
                    'hidden items-center gap-1 text-xs font-semibold @[15rem]:flex',
                    tone.ink,
                  )}
                >
                  {tMeal(meal.mealType)}
                  {meal.eaten && (
                    <Check className="h-3.5 w-3.5" aria-label={tDiary('eatenToggle')} />
                  )}
                </span>
                <span
                  className={cn('text-sm font-medium leading-snug', meal.eaten && 'opacity-75')}
                >
                  {fmt.text(meal.name)}
                </span>
                <span className={cn('text-xs tabular-nums', tone.ink)}>
                  {heldRuns(tDiary('mealKcal', { kcal: meal.nutrition.calories }))}
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** A day no plan holds: the way to make one, or when the next begins. */
function NoPlanToday({ profile }: { profile: Profile }) {
  const t = useTranslations('todaysMeals');
  const tPlans = useTranslations('planOverview');
  const fmt = useFormat();
  const overview = useQuery({
    queryKey: ['plan-overview', profile.id],
    queryFn: () => api.get<PlanOverviewAnswer>(`/meal-plans/overview?profileId=${profile.id}`),
  }).data?.overview;
  const upcoming = overview?.plan.status === 'upcoming' ? overview.plan : null;
  const days = upcoming ? planDates(upcoming.startDate, upcoming.durationDays) : [];
  return (
    <Card>
      <CardContent className="flex h-full items-center justify-between gap-4 pt-5">
        <div className="min-w-0 space-y-3">
          <h3 className="text-xl font-semibold tracking-tight">{t('noPlan')}</h3>
          <p className="text-sm text-muted-foreground">
            {upcoming
              ? t('nextPlan', {
                  dates: fmt.dates(
                    days[0] ?? upcoming.startDate,
                    days.at(-1) ?? upcoming.startDate,
                  ),
                })
              : t('noPlanBody')}
          </p>
          <Link
            href={`/meal-plans?profile=${profile.id}&new=1`}
            className={buttonVariants({ variant: upcoming ? 'tonal' : 'primary' })}
          >
            {tPlans(upcoming ? 'newPlan' : 'noneCta')}
          </Link>
        </div>
        <LineDrawing name="dish-salad" className="relative hidden h-24 w-36 shrink-0 sm:block" />
      </CardContent>
    </Card>
  );
}
