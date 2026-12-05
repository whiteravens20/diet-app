// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  MacroKinds,
  Macros,
  MEAL_SLOTS_BY_COUNT,
  TargetMacros,
  WeekKinds,
  weekdayOf,
  type DayKind,
  type DietType,
  type MealType,
} from '@diet-app/shared';
import {
  calculateCalories,
  effectiveDayTarget,
  energyShares,
  profileSplit,
  SLOT_WEIGHT,
  weekScale,
  wholePercent,
} from '../engine/index.js';
import {
  planSplitOf,
  storedMacroKinds,
  storedWeekKinds,
  type PlanSplit,
} from '../common/stored-split.js';
import { planBaseOf } from '../meal-plans/plan-base.js';
import { targetOfPlanDay } from '../meal-plans/plan-days.js';
import { calorieInputOf, type CalorieProfile } from './calorie-input.js';

/**
 * What a profile's week holds to work out the aim of each of its days (`dayAim`), as a plan made for it then would: the
 * kind of each day, Monday first (null for a week of usual days); the base a day's target is shaped from (`PlanBase`:
 * the target, whether the engine worked it out, its floor, and the maintenance a held goal keeps a day's own target
 * at); and the split a plan of it keeps (`PlanSplit`, as stored), null for its diet's own.
 */
const HeldWeek = z.object({
  kinds: WeekKinds.nullable(),
  base: z.object({
    target: z.number(),
    calculated: z.boolean(),
    floor: z.number(),
    holdUnder: z.number().nullable(),
  }),
  macroSplit: z.custom<PlanSplit | null>((kept) => kept === null || typeof kept === 'object'),
});
type HeldWeek = z.infer<typeof HeldWeek>;

/**
 * What a profile aims at on a day with no plan to go by, as the diary reads it: the day's calories, the grams of the
 * macros (with the least carbohydrate of a diet whose carbohydrate is a ceiling), the shares an estimate of the day
 * goes by, and the diet.
 */
export const HeldTarget = z.object({
  calories: z.number(),
  protein: z.number(),
  fat: z.number(),
  carbs: z.number(),
  carbsFloor: TargetMacros.shape.carbsFloor,
  split: Macros,
  dietType: z.string(),
  /** Grams that stand set it (`Profile.macroGrams`): it is shown without the band of its diet. Absent before them. */
  standing: z.boolean().optional(),
  /**
   * How the day's macros are judged (`Profile.macroKinds`), as the profile chose them: a band (`carbsFloor`) still
   * rules carbohydrate where there is one. Absent for aims alone, and before the kinds.
   */
  kinds: MacroKinds.optional(),
  /**
   * The profile's week as it stood (`HeldWeek`): the day of the record is shaped by the kind of its weekday. Absent
   * before the week, and on a day of a plan: every day then aims at the figures above.
   */
  week: HeldWeek.optional(),
  /**
   * The profile's meals as they stood (`Profile.mealCount`), and whether it showed each one's share of the day
   * (`Profile.mealShares`): what a day the record rules shows of its meals. Absent before them: no shares, and the
   * meals the profile has now.
   */
  meals: z.object({ count: z.number().int().min(2).max(5), shares: z.boolean() }).optional(),
});
export type HeldTarget = z.infer<typeof HeldTarget>;

/** What a profile's target is worked out from: what its calories are, how its macros are judged, and its week. */
export type TargetProfile = CalorieProfile & {
  macroKinds?: unknown;
  weekKinds?: unknown;
  mealCount?: number;
  mealShares?: boolean;
};

/** The columns of a profile its target is worked out from: a write of any of them writes the target down. */
export const TARGET_COLUMNS = {
  age: true,
  sex: true,
  heightCm: true,
  weightKg: true,
  activityLevel: true,
  dietType: true,
  customMacroSplit: true,
  customProteinPerKg: true,
  macroGrams: true,
  weeklyLossTarget: true,
  manualCalorieTarget: true,
  expenditureCorrectionKcal: true,
  macroKinds: true,
  weekKinds: true,
  mealCount: true,
  mealShares: true,
} satisfies Record<keyof TargetProfile, true>;

/** What [profile] aims at as it stands. */
export function targetOf(profile: TargetProfile): HeldTarget {
  const input = calorieInputOf(profile);
  const calculation = calculateCalories(input);
  const kinds = storedMacroKinds(profile.macroKinds);
  // The macros the record keeps: the most fat a band leaves is said beside a target, never kept with it.
  const { protein, fat, carbs, carbsFloor } = calculation.targetMacros;
  return {
    calories: calculation.dailyTarget,
    protein,
    fat,
    carbs,
    carbsFloor,
    // The split of the target, as the engine works it out: the custom diet's own, or a named diet's with its protein held.
    split: input.macroGrams
      ? energyShares(calculation.targetMacros)!
      : profileSplit(input, calculation.dailyTarget, calculation.maintenance).shares,
    dietType: input.dietType,
    ...(input.macroGrams ? { standing: true } : {}),
    ...(kinds ? { kinds } : {}),
    week: weekOf(profile),
    ...(profile.mealCount !== undefined
      ? { meals: { count: profile.mealCount, shares: profile.mealShares ?? false } }
      : {}),
  };
}

/** What [profile]'s week holds to work out each of its days (`HeldWeek`), as a plan made for it now would. */
function weekOf(profile: TargetProfile): HeldWeek {
  const base = planBaseOf(profile);
  return {
    kinds: storedWeekKinds(profile.weekKinds),
    base: {
      target: base.target,
      calculated: base.calculated,
      floor: base.floor,
      holdUnder: base.holdUnder,
    },
    macroSplit: planSplitOf(profile.dietType, profile, base),
  };
}

/**
 * The meals a day [held] rules shows (`DiaryDay.meals`): the profile's meals as the record holds them, or [presentCount]
 * for a record from before them, each with its share of [calories] where the record shows the shares, the planner's
 * weights of the slots (`SLOT_WEIGHT`) scaled to these meals, rounded so that the shares sum to the day's target: each
 * share is cut down to whole kilocalories, and what that leaves goes a kilocalorie at a time to the largest remainders.
 */
export function dayMeals(
  held: HeldTarget,
  presentCount: number,
  calories: number,
): { mealType: MealType; target: number | null }[] {
  const { count, shares } = held.meals ?? { count: presentCount, shares: false };
  const slots = MEAL_SLOTS_BY_COUNT[count] ?? MEAL_SLOTS_BY_COUNT[3]!;
  if (!shares) return slots.map((mealType) => ({ mealType, target: null }));
  const total = Math.round(calories);
  const weight = slots.reduce((sum, slot) => sum + SLOT_WEIGHT[slot], 0);
  const exact = slots.map((slot) => (total * SLOT_WEIGHT[slot]) / weight);
  const whole = exact.map(Math.floor);
  let left = total - whole.reduce((sum, part) => sum + part, 0);
  for (const index of exact
    .map((part, at) => ({ rest: part - Math.floor(part), at }))
    .sort((a, b) => b.rest - a.rest || a.at - b.at)
    .map(({ at }) => at)) {
    if (left <= 0) break;
    whole[index]! += 1;
    left -= 1;
  }
  return slots.map((mealType, at) => ({ mealType, target: whole[at]! }));
}

/** A day's own setting where no plan holds it (`DiaryDaySetting`): its kind, or a target of its own. */
export interface DaySetting {
  dayType: DayKind | null;
  calorieTarget: number | null;
}

/**
 * What a day no plan holds aims at, on [date]: [held], the profile's target as it stood, shaped as a day of a plan of
 * the same kind is (`effectiveDayTarget`, `targetOfPlanDay`): the date's own setting where it has one, which moves that
 * day alone, else the kind of its weekday in the week, the week's average held on the target. A record from before the
 * week aims every day at its figures, and shapes a day with a setting of its own from them.
 */
export function dayAim(
  held: HeldTarget,
  date: string,
  setting: DaySetting | null = null,
): HeldTarget {
  const kinds = held.week?.kinds ?? null;
  const kind = setting?.dayType ?? kinds?.[weekdayOf(date)] ?? 'normal';
  const own = setting?.calorieTarget ?? null;
  // A usual day of a week of usual days aims at the target as it is.
  if (kind === 'normal' && own === null && kinds === null) return held;
  const base = held.week?.base ?? {
    target: held.calories,
    calculated: true,
    floor: 0,
    holdUnder: null,
  };
  const macroSplit = held.week
    ? held.week.macroSplit
    : held.dietType === 'custom'
      ? wholePercent(held.split)
      : null;
  // The days of the week share it as a plan's do; a date's own setting is out of that sharing.
  const scale = weekScale((kinds ?? []).map((dayType) => ({ dayType })));
  const { target } = effectiveDayTarget({
    base: base.target,
    baseIsCalculated: base.calculated,
    floor: base.floor,
    dayType: kind,
    scale,
    ownTarget: own,
    holdUnder: base.holdUnder,
  });
  const day = targetOfPlanDay(
    {
      calorieTarget: target,
      overrides: { dayType: kind, ...(own !== null ? { calorieTarget: own } : {}) },
      aim: null,
    },
    { dietType: held.dietType as DietType, macroSplit, calorieTarget: base.target },
  );
  return {
    ...day,
    ...(held.kinds ? { kinds: held.kinds } : {}),
    ...(held.week ? { week: held.week } : {}),
  };
}

/**
 * Writes down what the profile [profileId] aims at now, in force from [day], the client's day (the server's where it
 * names none): every write of a column of `TARGET_COLUMNS` calls it after the write, in the write's transaction. The
 * day's last change of it stands.
 */
export async function noteTarget(
  db: Pick<Prisma.TransactionClient, 'profile' | 'profileTarget'>,
  profileId: string,
  day: string | null,
): Promise<void> {
  const profile = await db.profile.findUniqueOrThrow({
    where: { id: profileId },
    select: TARGET_COLUMNS,
  });
  const target = targetOf(profile);
  const from = new Date(day ?? new Date().toISOString().slice(0, 10));
  await db.profileTarget.upsert({
    where: { profileId_from: { profileId, from } },
    create: { profileId, from, target },
    update: { target },
  });
}

/** A row of what a profile aimed at, from its day on. */
export interface TargetFrom {
  from: string;
  target: HeldTarget;
}

/**
 * The rows of [profileId] that can be in force on a day up to [to], the earliest first: those from it on or before,
 * or its first where it has none so early. A row that does not read is passed over.
 */
async function targetsUpTo(
  db: Pick<Prisma.TransactionClient, 'profileTarget'>,
  profileId: string,
  to: string,
): Promise<TargetFrom[]> {
  const early = await db.profileTarget.findMany({
    where: { profileId, from: { lte: new Date(to) } },
    orderBy: { from: 'asc' },
    select: { from: true, target: true },
  });
  const rows =
    early.length > 0
      ? early
      : await db.profileTarget.findMany({
          where: { profileId },
          orderBy: { from: 'asc' },
          take: 1,
          select: { from: true, target: true },
        });
  return rows.flatMap((row) => {
    const target = HeldTarget.safeParse(row.target);
    return target.success
      ? [{ from: row.from.toISOString().slice(0, 10), target: target.data }]
      : [];
  });
}

/**
 * What [profileId] aimed at on [date]: the row in force on it, or its first where the day comes before its rows (a day
 * written before the profile was made); null where it has none.
 */
async function targetOn(
  db: Pick<Prisma.TransactionClient, 'profileTarget'>,
  profileId: string,
  date: string,
): Promise<HeldTarget | null> {
  const row =
    (await db.profileTarget.findFirst({
      where: { profileId, from: { lte: new Date(date) } },
      orderBy: { from: 'desc' },
      select: { target: true },
    })) ??
    (await db.profileTarget.findFirst({
      where: { profileId },
      orderBy: { from: 'asc' },
      select: { target: true },
    }));
  const target = HeldTarget.safeParse(row?.target ?? null);
  return target.success ? target.data : null;
}

/**
 * Of [rows], the earliest first, what was in force on [date]: the latest from on or before it, or the first where the
 * day comes before them all. Null where there are none, and the day then reads the profile as it stands.
 */
export function inForce(rows: readonly TargetFrom[], date: string): HeldTarget | null {
  let found: HeldTarget | null = rows[0]?.target ?? null;
  for (const row of rows) {
    if (row.from > date) break;
    found = row.target;
  }
  return found;
}

/**
 * How [profile]'s macros are judged on [date] (`HeldTarget.kinds`): as the target written down for it says on a day
 * before [today], as the profile has them from today on. Null for aims alone. A plan's day is judged so as well: the
 * kinds are the profile's, never a plan's.
 */
export async function kindsOn(
  db: Pick<Prisma.TransactionClient, 'profileTarget'>,
  profile: { id: string; macroKinds: unknown },
  date: string,
  today: string,
): Promise<MacroKinds | null> {
  if (date >= today) return storedMacroKinds(profile.macroKinds);
  return (await targetOn(db, profile.id, date))?.kinds ?? null;
}

/** The kinds of [profile]'s macros on each of [dates] (`kindsOn`), its rows read once for them all. */
export async function kindsOfDays(
  db: Pick<Prisma.TransactionClient, 'profileTarget'>,
  profile: { id: string; macroKinds: unknown },
  dates: readonly string[],
  today: string,
): Promise<Map<string, MacroKinds | null>> {
  const gone = dates.filter((date) => date < today).sort();
  const rows = gone.length > 0 ? await targetsUpTo(db, profile.id, gone.at(-1)!) : [];
  const now = storedMacroKinds(profile.macroKinds);
  return new Map(
    dates.map((date) => [date, date >= today ? now : (inForce(rows, date)?.kinds ?? null)]),
  );
}

/** What a day gone that no plan holds aimed at: a removed plan's day's own target, or the profile's as it stood. */
export interface Held {
  target: HeldTarget;
  /** It is the target of a day of a plan removed since. */
  ofAPlan: boolean;
}

/** What the day [date] of [profileId], gone and held by no plan, aimed at; null where nothing is written down. */
export async function heldOn(
  db: Pick<Prisma.TransactionClient, 'profileTarget' | 'dayTarget'>,
  profileId: string,
  date: string,
): Promise<Held | null> {
  const day = await db.dayTarget.findUnique({
    where: { profileId_date: { profileId, date: new Date(date) } },
    select: { target: true },
  });
  const ofAPlan = HeldTarget.safeParse(day?.target ?? null);
  if (ofAPlan.success) return { target: ofAPlan.data, ofAPlan: true };
  const target = await targetOn(db, profileId, date);
  return target ? { target, ofAPlan: false } : null;
}

/** What the days of [profileId] from [from] to [to] that no plan holds aimed at, read once for them all. */
export interface HeldDays {
  days: Map<string, HeldTarget>;
  rows: TargetFrom[];
}

export async function heldOfDays(
  db: Pick<Prisma.TransactionClient, 'profileTarget' | 'dayTarget'>,
  profileId: string,
  from: string,
  to: string,
): Promise<HeldDays> {
  const [days, rows] = await Promise.all([
    db.dayTarget.findMany({
      where: { profileId, date: { gte: new Date(from), lte: new Date(to) } },
      select: { date: true, target: true },
    }),
    targetsUpTo(db, profileId, to),
  ]);
  return {
    days: new Map(
      days.flatMap((row) => {
        const target = HeldTarget.safeParse(row.target);
        return target.success ? [[row.date.toISOString().slice(0, 10), target.data] as const] : [];
      }),
    ),
    rows,
  };
}

/** Of [held], what the day [date] aimed at; null where nothing is written down. */
export function heldOfDay(held: HeldDays, date: string): Held | null {
  const day = held.days.get(date);
  if (day) return { target: day, ofAPlan: true };
  const target = inForce(held.rows, date);
  return target ? { target, ofAPlan: false } : null;
}
