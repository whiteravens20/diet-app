// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useTranslations } from 'next-intl';
import { DIET_TYPES, MEAL_SLOTS_BY_COUNT, VARIETY_DEPTH } from '@diet-app/shared/constants';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { AdminStats, MacroShares } from '@/lib/admin-api';
import { cn } from '@/lib/utils';
import { Explain } from './explain';
import { heldRuns } from '@/lib/held-runs';

/** The meals in the order of a day. */
const MEALS = MEAL_SLOTS_BY_COUNT[5]!;

/**
 * A table that is wider than a narrow screen scrolls sideways in a box of its
 * own, and the page stays as wide as the screen. The box can be reached with
 * the Tab key and moved with the arrows, and says what it is. It is the
 * place of what stands in it: text for a screen reader alone, which is taken
 * out of the flow, would otherwise stand out of the box and widen the page.
 */
const SCROLLS =
  'relative overflow-x-auto rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** Protein, fat and carbohydrate as whole percentages of a day's energy. */
const shares = (of: MacroShares) =>
  [of.protein, of.fat, of.carbs].map((share) => Math.round(share * 100)).join(' / ');

/**
 * How many recipes each diet has for each meal, where the empty cells and the
 * thin ones stand out, with the drafts that wait in the queue for each; and
 * what the plans of each diet hold of protein, fat and carbohydrate against
 * what the diet aims at.
 */
export function CoverageCard({
  coverage,
  waiting,
  target,
  macros,
}: {
  coverage: AdminStats['coverage'];
  waiting: AdminStats['coverageWaiting'];
  target: number;
  macros: AdminStats['macros'];
}) {
  const t = useTranslations('admin.coverage');
  // A diet that takes any recipe has no pair of its own to fill.
  const pairs = DIET_TYPES.filter((diet) => diet !== 'custom').flatMap((diet) =>
    MEALS.map((meal) => ({ recipes: coverage[diet][meal], drafts: waiting[diet][meal] })),
  );
  const below = pairs.filter((pair) => pair.recipes < target).length;
  // The pairs that stay short once every draft that waits has shipped.
  const belowWithDrafts = pairs.filter((pair) => pair.recipes + pair.drafts < target).length;
  const anyWaits = DIET_TYPES.some((diet) => MEALS.some((meal) => waiting[diet][meal] > 0));
  const tDiet = useTranslations('enums.dietType');
  const tMeal = useTranslations('enums.mealType');
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <Explain>
          <p>{t('explain', { enough: VARIETY_DEPTH })}</p>
        </Explain>
        <div
          className={SCROLLS}
          tabIndex={0}
          role="group"
          aria-label={t('scrollable', { table: t('title') })}
        >
          <table className="w-full text-sm" aria-label={t('title')}>
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th scope="col" className="py-1.5 pr-3 text-left font-medium">
                  {t('diet')}
                </th>
                {MEALS.map((meal) => (
                  <th key={meal} scope="col" className="px-2 py-1.5 text-right font-medium">
                    {tMeal(meal)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {DIET_TYPES.map((diet) => (
                <tr key={diet} className="border-t border-border">
                  <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                    {tDiet(diet)}
                  </th>
                  {MEALS.map((meal) => {
                    const recipes = coverage[diet][meal];
                    const drafts = waiting[diet][meal];
                    return (
                      <td
                        key={meal}
                        className={cn(
                          'px-2 py-1.5 text-right tabular-nums',
                          recipes === 0 && 'font-semibold text-destructive',
                          recipes > 0 && recipes < VARIETY_DEPTH && 'text-warning',
                        )}
                      >
                        {recipes}
                        {/* A place of one width in every cell once a draft waits anywhere: the counts stay in a line. */}
                        {anyWaits && (
                          <span className="ml-1.5 inline-block w-6 text-left text-xs font-normal text-muted-foreground">
                            {drafts > 0 && (
                              <>
                                <span aria-hidden>+{drafts}</span>
                                <span className="sr-only">
                                  {heldRuns(t('waitingCell', { drafts }))}
                                </span>
                              </>
                            )}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-sm text-muted-foreground">
          {heldRuns(t('gap', { below, pairs: pairs.length, target }))}
        </p>
        {anyWaits && (
          <p className="text-sm text-muted-foreground">
            {heldRuns(t('waiting', { below: belowWithDrafts, target }))}
          </p>
        )}

        <h3 className="pt-2 text-sm font-medium">{t('macrosTitle')}</h3>
        <Explain>
          <p>{t('macrosExplain', { points: Math.round(macros.outOfReach * 100) })}</p>
          <p>{t('packsExplain')}</p>
        </Explain>
        <div
          className={SCROLLS}
          tabIndex={0}
          role="group"
          aria-label={t('scrollable', { table: t('macrosTitle') })}
        >
          <table className="w-full text-sm" aria-label={t('macrosTitle')}>
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th scope="col" className="py-1.5 pr-3 text-left font-medium">
                  {t('diet')}
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium">
                  {t('macrosTarget')}
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium">
                  {t('macrosReached')}
                </th>
                <th scope="col" className="px-2 py-1.5 text-right font-medium">
                  {t('packsUsed')}
                </th>
              </tr>
            </thead>
            <tbody>
              {DIET_TYPES.filter((diet) => diet !== 'custom').map((diet) => {
                const { target: aim, reached } = macros.diets[diet];
                const far = reached !== null && reached.distance > macros.outOfReach;
                return (
                  <tr key={diet} className="border-t border-border">
                    <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                      {tDiet(diet)}
                    </th>
                    <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">
                      {shares(aim)}
                    </td>
                    <td
                      className={cn(
                        'px-2 py-1.5 text-right tabular-nums',
                        far && 'font-semibold text-warning',
                        reached === null && 'text-destructive',
                      )}
                    >
                      {reached ? shares(reached) : t('macrosNoPlan')}
                      {far && (
                        <span className="ml-2 font-normal">
                          {heldRuns(t('macrosOff', { points: Math.round(reached.distance * 100) }))}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-muted-foreground">
                      {reached?.packsUsed != null
                        ? t('packsUsedShare', { percent: Math.round(reached.packsUsed * 100) })
                        : '–'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
