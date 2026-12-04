// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  dayAfter,
  PACES_OF_LOSS,
  type CalendarDay,
  type CalorieCalculation,
  type WeeklyLossTarget,
} from '@diet-app/shared';

/** A pace of loss and what it loses at first for the body, in kilograms a week. */
interface PaceLoss {
  pace: WeeklyLossTarget;
  lossKg: number;
}

/**
 * What the day a profile wants to weigh its target weight by asks of its pace:
 * - `passed`: the day is gone;
 * - `needs`: what a week has to lose to get there, where the pace sets no target (a target typed by hand, grams that
 *   stand);
 * - `pace`: the slowest pace that gets there;
 * - `tooNear`: no pace a plan keeps gets there: the fastest of them, and the day it reaches the target weight around.
 *   What a week would have to lose is not said for the day itself.
 *
 * `chosen` says that the pace the form holds loses as much already: nothing is offered then.
 */
export type GoalAdvice =
  | { kind: 'passed' }
  | { kind: 'needs'; neededKg: number }
  | ({ kind: 'pace'; neededKg: number; chosen: boolean } & PaceLoss)
  | ({
      kind: 'tooNear';
      neededKg: number | null;
      chosen: boolean;
      reachedOn: CalendarDay;
    } & PaceLoss);

const DAY_MS = 86_400_000;

/** How many days from `from` to `to`. */
const daysFrom = (from: CalendarDay, to: CalendarDay): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** What the hundredths of a kilogram a pace is said in leave aside. */
const ROUNDING_KG = 1e-9;

/**
 * What the day of the target weight asks of the pace, as the form holds them: `paces` is what each pace of
 * `PACES_OF_LOSS` comes to for the body (`CaloriePreview.paces`, with every limit of a plan in it: a quarter of
 * maintenance, 1 % of the weight a week, the lowest target, the pace held from 65), undefined while it is not known;
 * `paceSets` says whether the pace sets the calorie target. Nothing where there is nothing to say: no day, no target
 * weight under the weight, or no pace that loses for this body (under 18, underweight, maintenance under the lowest
 * target).
 */
export function goalAdvice(goal: {
  weightKg: number | null;
  targetKg: number | null;
  by: CalendarDay | null;
  today: CalendarDay;
  paces: CalorieCalculation[] | undefined;
  paceSets: boolean;
  chosen: WeeklyLossTarget | null;
}): GoalAdvice | null {
  const { weightKg, targetKg, by, today, paces, paceSets, chosen } = goal;
  if (by === null || weightKg === null || targetKg === null || weightKg <= targetKg) return null;
  const days = daysFrom(today, by);
  if (days < 0) return { kind: 'passed' };
  const toLose = weightKg - targetKg;
  const neededKg = days > 0 ? (toLose * 7) / days : null;
  if (!paceSets) return neededKg === null ? null : { kind: 'needs', neededKg };
  if (!paces) return null;
  // The paces that lose, slowest first.
  const losing: PaceLoss[] = PACES_OF_LOSS.flatMap((pace, index) => {
    const lossKg = paces[index]?.weeklyLossKg ?? 0;
    return pace !== null && lossKg > 0 ? [{ pace, lossKg }] : [];
  });
  if (losing.length === 0) return null;
  const chosenLoss = paces[PACES_OF_LOSS.indexOf(chosen)]?.weeklyLossKg ?? 0;
  const enough =
    neededKg === null ? undefined : losing.find((at) => at.lossKg + ROUNDING_KG >= neededKg);
  if (enough && neededKg !== null)
    return { kind: 'pace', neededKg, chosen: chosenLoss === enough.lossKg, ...enough };
  // The fastest a plan keeps, as the slowest pace that loses as much: from 65 the faster ones count as it.
  const most = Math.max(...losing.map((at) => at.lossKg));
  const fastest = losing.find((at) => at.lossKg === most)!;
  return {
    kind: 'tooNear',
    neededKg,
    chosen: chosenLoss === most,
    reachedOn: dayAfter(today, Math.ceil((toLose / most) * 7)),
    ...fastest,
  };
}
