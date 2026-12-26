// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useQuery } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import type { CalorieCalculation, Profile } from '@diet-app/shared';
import { api } from '@/lib/api';
import { Skeleton } from '@/components/ui/skeleton';
import { ReadsFailed, unread } from '@/components/load-failed';
import { TargetNotices } from '@/components/target-notices';
import { ExpenditureCard } from '@/components/expenditure-card';
import { KeepWeightCard } from '@/components/keep-weight-card';
import { WaterCard } from '@/components/water-card';
import { TodayCard } from '@/components/today-card';
import { NextMeal, OtherMeals } from '@/components/todays-meals';
import { WeightCard } from '@/components/weight-card';
import { useFormat } from '@/lib/use-format';
import { heldRuns } from '@/lib/held-runs';
import { cn } from '@/lib/utils';

/** What the fold holds, fetched once it is first opened. */
const ProfileMore = dynamic(
  () => import('@/components/profile-more').then((more) => more.ProfileMore),
  {
    ssr: false,
    loading: () => <Skeleton className="h-80" />,
  },
);

/**
 * A profile's dashboard, in the order of what is done daily: the day with what its target comes from in a line under
 * what was eaten, the meal its plan gives next and the day's others, the offers that stand on the target, water and
 * weight; the plan's figures, the seven days, the macro split and favourite sets folded under one line, fetched and drawn
 * only once it is opened. Two cards stand side by side where the profile's own width leaves them room, which a column
 * beside another profile's does not.
 */
export function ProfileSummary({ profile }: { profile: Profile }) {
  const t = useTranslations('profileSummary');
  const calories = useQuery({
    queryKey: ['calories', profile.id],
    queryFn: () => api.get<CalorieCalculation>(`/profiles/${profile.id}/calories`),
  });

  const c = calories.data;

  return (
    <section className="@container space-y-4">
      {/* Making a plan is the next meal's place, where there is none; a profile that keeps the diary alone has the planner in the menu. */}
      <h2 className="text-lg font-semibold tracking-tight">{profile.name}</h2>

      {/* What the day holds so far, first: the dashboard is where a day is opened, as on the phone. */}
      <div className={cn('grid gap-4', !profile.diaryOnly && '@4xl:grid-cols-2')}>
        <TodayCard profile={profile}>
          {c ? (
            <TargetLine
              calories={c}
              meals={profile.mealCount}
              average={profile.weekKinds !== null}
            />
          ) : unread(calories) ? (
            <ReadsFailed reads={[calories]} unanswered />
          ) : (
            <Skeleton className="h-5" />
          )}
        </TodayCard>
        {!profile.diaryOnly && <NextMeal profile={profile} />}
      </div>
      {!profile.diaryOnly && <OtherMeals profile={profile} />}

      {c && <TargetNotices calories={c} />}

      <KeepWeightCard profile={profile} />

      <ExpenditureCard profile={profile} />

      <div className={cn('grid items-start gap-4', profile.waterTracking && '@4xl:grid-cols-2')}>
        {profile.waterTracking && <WaterCard profile={profile} />}
        <WeightCard profile={profile} />
      </div>

      {/* Its name says what it holds: a profile that keeps the diary alone has no favourite sets under it. */}
      <More label={t(profile.diaryOnly ? 'moreDiary' : 'more')}>
        <ProfileMore profile={profile} calories={calories} />
      </More>
    </section>
  );
}

/**
 * What the profile's target comes from, in one line under the day's figure: the expenditure, the deficit or surplus
 * taken from it, or the weight kept where there is neither, and the meals a day. The target itself stands once, as the day's figure (a plan's day rounds it to
 * tens, so the two would differ beside each other); a target set by hand says so first. Of a profile whose week has
 * training or rest days (`average`), the deficit or surplus is the week's average: the day's figure follows its kind.
 */
export function TargetLine({
  calories,
  meals,
  average = false,
}: {
  calories: CalorieCalculation;
  meals: number;
  average?: boolean;
}) {
  const t = useTranslations('profileSummary');
  const fmt = useFormat();
  const gap = Math.round(calories.dailyDeficit);
  return (
    <p className="text-sm text-muted-foreground">
      {heldRuns(
        t('figures', {
          // A target the grams that stand come to says so; one typed beside them is typed.
          source:
            calories.grams && calories.grams.difference === 0
              ? 'grams'
              : calories.source === 'manual_override'
                ? 'manual'
                : 'calculated',
          maintenance: fmt.number(calories.maintenance),
          // A target that is the expenditure keeps the weight: said so, not as a deficit of nothing.
          kind: gap < 0 ? 'surplus' : gap === 0 ? 'keep' : 'deficit',
          average: average ? 'yes' : 'no',
          amount: fmt.number(Math.abs(gap)),
          meals,
        }),
      )}
    </p>
  );
}

/** What is looked at now and then, folded: drawn only once it is opened, so that it loads nothing before. */
function More({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer py-2 text-sm font-medium">{label}</summary>
      {open && <div className="mt-2 space-y-4">{children}</div>}
    </details>
  );
}
