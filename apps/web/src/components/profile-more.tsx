// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import type { UseQueryResult } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import type { CalorieCalculation, Profile } from '@diet-app/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { FavoriteSetsCard } from '@/components/favorite-sets-card';
import { ReadsFailed, unread } from '@/components/load-failed';
import { PlanOverviewCard } from '@/components/plan-overview-card';
import { WeekSummaryCard } from '@/components/week-summary';
import { carbsBandOf } from '@/lib/carbs-band';

/** Fetched when a ring is first shown: the charting library is the heaviest thing the dashboard has. */
const MacroChart = dynamic(
  () => import('@/components/macro-chart').then((chart) => chart.MacroChart),
  {
    ssr: false,
    loading: () => <Skeleton className="h-80" />,
  },
);

/**
 * What of a profile is looked at now and then: what its plan comes to, the seven days in sum, how the target is split
 * among the macronutrients, and the favourite sets. The dashboard fetches all of it once its fold is first opened.
 */
export function ProfileMore({
  profile,
  calories,
}: {
  profile: Profile;
  calories: UseQueryResult<CalorieCalculation>;
}) {
  const t = useTranslations('profileSummary');
  const c = calories.data;
  return (
    <>
      {!profile.diaryOnly && <PlanOverviewCard profile={profile} />}
      <WeekSummaryCard profile={profile} />
      <Card>
        <CardHeader>
          <CardTitle>{t('macroSplit')}</CardTitle>
        </CardHeader>
        <CardContent>
          {c ? (
            <>
              <MacroChart
                grams={c.targetMacros}
                kcal={c.dailyTarget}
                carbsLessFibre={carbsBandOf(c.targetMacros) !== 'none'}
              />
              {c.customSplitHeld && (
                <p className="mt-3 text-sm text-warning">{t('customSplitHeld')}</p>
              )}
            </>
          ) : unread(calories) ? (
            <ReadsFailed reads={[calories]} unanswered />
          ) : (
            <Skeleton className="h-80" />
          )}
        </CardContent>
      </Card>
      {!profile.diaryOnly && <FavoriteSetsCard profileId={profile.id} />}
    </>
  );
}
