// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { PlanThawDay, ThawTaken } from '@diet-app/shared';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { useAmount } from '@/lib/ingredient-format';
import { useFormat } from '@/lib/use-format';

/**
 * "Wybierz paczki": the packages a day still takes out of the freezer, each with the meal it is for, to tick those
 * taken out. What is saved is what was ticked; the rest stays frozen for later.
 */
export function ThawPicker({
  day,
  pending,
  onSave,
  onClose,
}: {
  day: PlanThawDay;
  /** The day's packages not taken out yet, food by food. */
  pending: PlanThawDay['foods'];
  onSave: (taken: ThawTaken[]) => void;
  onClose: () => void;
}) {
  const t = useTranslations('mealPlans.freezer');
  const tMeal = useTranslations('enums.mealType');
  const fmt = useFormat();
  const amount = useAmount();
  const rows = pending.flatMap((food) =>
    food.parcels.map((one, at) => ({
      key: `${food.ingredientId}:${one.profileId ?? ''}:${one.parcel ?? `rest-${at}`}`,
      food,
      one,
    })),
  );
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [empty, setEmpty] = useState(false);
  return (
    <Dialog open onClose={onClose} label={t('thawPickTitle')} className="max-w-md">
      <div className="border-b border-border p-4">
        <h2 className="font-semibold">{t('thawPickTitle')}</h2>
        <p className="text-xs text-muted-foreground">{fmt.day(day.date)}</p>
      </div>
      <div className="max-h-[60vh] space-y-3 overflow-y-auto p-4 text-sm">
        <p className="text-xs text-muted-foreground">{t('thawPickHint')}</p>
        <ul className="space-y-1">
          {rows.map(({ key, food, one }) => (
            <li key={key}>
              <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md px-2 hover:bg-muted">
                <input
                  type="checkbox"
                  className="h-4 w-4 shrink-0"
                  checked={ticked.has(key)}
                  onChange={(e) => {
                    setEmpty(false);
                    setTicked((was) => {
                      const next = new Set(was);
                      if (e.target.checked) next.add(key);
                      else next.delete(key);
                      return next;
                    });
                  }}
                />
                <span className="min-w-0 flex-1">
                  <span className="block">
                    {t('thawPickRow', {
                      name: fmt.text(food.name),
                      amount: amount(one.amount, food.unit),
                    })}
                  </span>
                  {one.mealType && (
                    <span className="block text-xs text-muted-foreground">
                      {t('thawPickFor', { meal: tMeal(one.mealType), day: fmt.weekday(one.date) })}
                    </span>
                  )}
                </span>
              </label>
            </li>
          ))}
        </ul>
        {empty && (
          <p role="alert" className="text-xs text-destructive">
            {t('thawPickEmpty')}
          </p>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-border p-4">
        <Button type="button" variant="ghost" onClick={onClose}>
          {t('thawPickCancel')}
        </Button>
        <Button
          type="button"
          onClick={() => {
            const taken = rows
              .filter((row) => ticked.has(row.key))
              .map(({ food, one }) => ({
                planId: food.planId,
                ingredientId: food.ingredientId,
                parcel: one.parcel,
                profileId: one.profileId,
                amount: one.amount,
              }));
            if (taken.length === 0) setEmpty(true);
            else onSave(taken);
          }}
        >
          {t('thawPickSave')}
        </Button>
      </div>
    </Dialog>
  );
}
