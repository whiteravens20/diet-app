// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui/card';
import { DOT } from '@/lib/figure-line';
import { heldRuns } from '@/lib/held-runs';

/**
 * A day as the planner made it from the base catalogue: a balanced diet of 2000 kcal in four meals, each meal sized
 * as the application sizes it, the figures as the engine worked them out (2026-12-03). Its four dishes share no
 * ingredient but salt, pepper and oil: the one day of 112 planned that day that did. The page says it is an example;
 * the recipes' names are in the messages, in every language.
 */
const DAY = {
  target: 2000,
  meals: [
    { slot: 'breakfast', key: 'chickpeaToast', kcal: 468 },
    { slot: 'lunch', key: 'porkSweetPotato', kcal: 672 },
    { slot: 'snack', key: 'yogurtDip', kcal: 225 },
    { slot: 'dinner', key: 'lentilSoup', kcal: 641 },
  ],
  protein: 132,
  fat: 68,
  carbs: 226,
} as const;

/** The product itself on the landing page: an example day of a plan with its figures, drawn on the server. */
export function SampleDay() {
  const t = useTranslations('landing.sample');
  const tMeal = useTranslations('enums.mealType');
  const eaten = DAY.meals.reduce((sum, meal) => sum + meal.kcal, 0);
  return (
    <Card className="px-[min(1.25rem,5.6vw)] py-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-sm font-medium">{t('label')}</p>
        <p className="text-sm text-muted-foreground">{heldRuns(t('diet'))}</p>
      </div>
      <p className="mt-3 text-2xl font-semibold tabular-nums">
        {heldRuns(t('sum', { eaten, target: DAY.target }))}
      </p>
      <div className="mt-2 h-2 rounded-full bg-muted">
        <div
          className="h-2 rounded-full bg-primary"
          style={{ width: `${Math.min(100, (eaten / DAY.target) * 100)}%` }}
        />
      </div>
      <ul className="mt-4 divide-y divide-border">
        {DAY.meals.map((meal) => (
          <li
            key={meal.slot}
            className="flex flex-wrap items-baseline justify-between gap-x-4 py-2.5"
          >
            <span className="min-w-0 flex-1 basis-[min(100%,10rem)]">
              <span className="block text-xs text-muted-foreground">{tMeal(meal.slot)}</span>
              <span className="block text-sm font-medium">{t(`meals.${meal.key}`)}</span>
            </span>
            <span className="ml-auto shrink-0 text-sm tabular-nums">
              {heldRuns(t('kcal', { kcal: meal.kcal }))}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm text-muted-foreground">
        {[
          t('protein', { grams: DAY.protein }),
          t('fat', { grams: DAY.fat }),
          t('carbs', { grams: DAY.carbs }),
        ].join(DOT)}
      </p>
      <p className="mt-3 text-xs text-muted-foreground">{t('note')}</p>
    </Card>
  );
}
