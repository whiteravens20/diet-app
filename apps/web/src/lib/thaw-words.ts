// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ThawFood, ThawParcel } from '@diet-app/shared';
import { useTranslations } from 'next-intl';
import { useFormat } from './use-format';

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** The day of the week of `day`, by its key in the texts (`notifications.thawDay`). */
const weekdayOf = (day: string): (typeof WEEKDAYS)[number] =>
  WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]!;

/**
 * What foods taken out of the freezer for a day say, food after food (`ThawFood`): the packages and what they hold, the
 * meals of the day that eat them, what is kept for the next day, and what the plan does not eat.
 */
export function useThawWords(): (foods: readonly ThawFood[]) => string {
  const t = useTranslations('notifications');
  const fmt = useFormat();
  return (foods) =>
    foods
      .map((food) => {
        const grams = (amount: number) =>
          t('thawSizes', { unit: food.unit, numbers: fmt.number(amount) });
        const meal = (type: NonNullable<ThawParcel['mealType']>) =>
          t(`cookingCover.${type}` as 'cookingCover.lunch');
        return t('thawFood', {
          name: fmt.text(food.name),
          parcels: t('thawParcels', {
            count: food.parcels.length,
            sizes: t('thawSizes', {
              unit: food.unit,
              numbers: fmt.list(food.parcels.map((one) => fmt.number(one.amount))),
            }),
            total: grams(food.amount),
          }),
          hasMeals: food.mealTypes.length > 0 ? 'yes' : 'no',
          meals: fmt.list(food.mealTypes.map(meal)),
          hasLater: food.later ? 'yes' : 'no',
          later: food.later ? grams(food.later.amount) : '',
          laterFor: food.later
            ? t('thawLaterFor', {
                hasMeal: food.later.mealType ? 'yes' : 'no',
                meal: food.later.mealType ? meal(food.later.mealType) : '',
                day: t(`thawDay.${weekdayOf(food.later.date)}`),
              })
            : '',
          hasLeft: food.left > 0 ? 'yes' : 'no',
          left: grams(food.left),
        });
      })
      .join('; ');
}
