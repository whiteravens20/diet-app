// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import type { DiaryRecent, DiaryRecentItem, MealType } from '@diet-app/shared';
import { useEntryAmount } from '@/components/diary-entry-amount';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/use-format';
import { heldRuns } from '@/lib/held-runs';

/**
 * What the add window offers before anything is chosen or searched: what the profile ate often at the window's meal,
 * then what it ate lately, each in the amount it was eaten in last. A press hands the thing to the window, which shows
 * it as if it had been found ([onPick]); nothing is written until the window's button is pressed. Read again for
 * another meal; a list that cannot be read, or holds nothing, is not there.
 */
export function RecentEntries({
  profileId,
  mealType,
  onPick,
}: {
  profileId: string;
  mealType: MealType;
  onPick: (item: DiaryRecentItem) => void;
}) {
  const t = useTranslations('diary');
  const fmt = useFormat();
  const amountOf = useEntryAmount();
  const offered = useQuery({
    queryKey: ['diary-recent', profileId, mealType],
    queryFn: () =>
      api.get<DiaryRecent>(`/diary/recent?profileId=${profileId}&mealType=${mealType}`),
    // Read anew each time the window opens: an entry written a moment ago is among them.
    staleTime: 0,
  });
  const frequent = offered.data?.frequent ?? [];
  const recent = offered.data?.recent ?? [];
  if (frequent.length + recent.length === 0) return null;

  const named = (item: DiaryRecentItem): string =>
    item.kind === 'recipe'
      ? item.recipe.title
      : item.kind === 'ingredient'
        ? item.ingredient.name
        : item.kind === 'product'
          ? item.product.name
          : item.name;
  const amount = (item: DiaryRecentItem): string =>
    item.kind === 'ingredient'
      ? amountOf({
          servings: null,
          amount: { ...item.amount, shown: item.amount, gramsPerPiece: null },
        })
      : item.kind === 'product'
        ? amountOf({
            servings: null,
            amount: {
              quantity: item.quantity,
              unit: item.product.unit,
              shown: { quantity: item.quantity, unit: item.product.unit },
              gramsPerPiece: null,
            },
          })
        : amountOf({ servings: item.servings, amount: null });
  const part = (title: string, items: DiaryRecentItem[]) =>
    items.length > 0 && (
      <section className="space-y-1">
        <h3 className="text-sm font-medium">{title}</h3>
        <ul className="divide-y divide-border rounded-md border border-border">
          {items.map((item, at) => (
            <li key={at}>
              <button
                type="button"
                className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                onClick={() => onPick(item)}
              >
                <span className="min-w-0 break-words">{fmt.text(named(item))}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {heldRuns(t('recentRow', { amount: amount(item), kcal: item.calories }))}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );

  return (
    <div className="space-y-3">
      {part(t('recentOften'), frequent)}
      {part(t('recentLately'), recent)}
    </div>
  );
}
