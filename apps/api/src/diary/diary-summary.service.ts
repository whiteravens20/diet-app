// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Profile } from '@prisma/client';
import {
  dayAfter,
  DIARY_DAYS_BACK,
  MEAL_SLOTS_BY_COUNT,
  EXPENDITURE_AFTER_DIET_DAYS,
  EXPENDITURE_DAYS,
  EXPENDITURE_EVERY_DAYS,
  EXPENDITURE_LATER_DAYS,
  EXPENDITURE_LEAST_DAYS,
  EXPENDITURE_LEAST_DIFFERENCE,
  EXPENDITURE_LEAST_SHARE_OF_TARGET,
  EXPENDITURE_LEAST_SPAN_DAYS,
  EXPENDITURE_LEAST_WEIGHTS,
  EXPENDITURE_MOST_SHARE,
  EXPENDITURE_MOST_WEEKLY_CHANGE,
  TREND_DAYS,
  TREND_LEAST_SPAN_DAYS,
  TREND_LEAST_WEIGHTS,
  WEEK_DAYS,
  WITHIN_TARGET_SHARE,
  type DiaryExport,
  type Expenditure,
  type Locale,
  type Macros,
  type MealType,
  type MacroKinds,
  type Nutrition,
  type WeekSummary,
  type WeekWater,
  type WeightTrend,
} from '@diet-app/shared';
import {
  calculateBmr,
  calculateCalories,
  calculateMaintenance,
  KCAL_PER_KG_FAT,
} from '../engine/nutrition.js';
import { isoDate } from '../meal-plans/plan-days.js';
import { pickTitle } from '../recipes/recipes.service.js';
import { eatenMeals } from './eaten-meals.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { calorieInputOf } from '../profiles/calorie-input.js';
import { DiaryService, type DayFigures } from './diary.service.js';
import { weightLine, type WeightPoint } from './weight-line.js';
import { HeldTarget, kindsOn, noteTarget } from '../profiles/profile-targets.js';

const DAY_MS = 86_400_000;

/** The meals of a day in the order they are eaten. */
const EATING_ORDER: readonly MealType[] = MEAL_SLOTS_BY_COUNT[5]!;

/** Energy and the three macros of a day or of what was eaten. */
type Figures = Macros & { calories: number };

/** How far ahead a trend is said to reach a target weight: further than this, it is not in sight. */
const FURTHEST_DAYS_AHEAD = 730;

/** What one working out of the real expenditure came to. */
interface Check {
  estimate: number | null;
  days: number;
  weights: number;
  kgPerWeek: number | null;
  checkedOn: string;
}

/** The days since 1970 of a calendar day, as the line is fitted in. */
const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / DAY_MS;

/** A whole of ten, as targets are kept. */
const tens = (kcal: number): number => Math.round(kcal / 10) * 10;

/**
 * What a profile's diary and weights come to over time: the week in sum, and
 * the real expenditure, from which a corrected target is proposed and never
 * applied unasked.
 */
@Injectable()
export class DiarySummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly diary: DiaryService,
  ) {}

  /**
   * The seven days that end with `to` (yesterday by the client's day where it
   * names none): what the days that count ate on average against what they
   * aimed at, how many came within a tenth of it, and where the weight leads.
   */
  async week(
    userId: string,
    profileId: string,
    to: string | undefined,
    today: string | null,
  ): Promise<WeekSummary> {
    const now = today ?? isoDate(new Date());
    const end = to ?? dayAfter(now, -1);
    const from = dayAfter(end, -(WEEK_DAYS - 1));
    const days = await this.diary.figuresOfDays(userId, profileId, from, end, now);
    const counted = days.filter((day) => day.counted);
    // The week's macros are judged as its last day judges them.
    const kept = await this.prisma.profile.findUnique({
      where: { id: profileId },
      select: { id: true, macroKinds: true },
    });
    const kinds = kept ? await kindsOn(this.prisma, kept, end, now) : null;
    return {
      from,
      to: end,
      counted: counted.length,
      empty: days.length - counted.length,
      eaten: average(counted.map((day) => day.eaten)),
      eatenCountedCarbs: averageCounted(counted.map((day) => day.countedCarbs)),
      target: averageTarget(
        counted.map((day) => day.target),
        kinds,
      ),
      withinTarget: counted.filter(
        (day) =>
          Math.abs(day.eaten.calories - day.target.calories) <=
          WITHIN_TARGET_SHARE * day.target.calories,
      ).length,
      water: await this.water(profileId, from, end),
      weight: await this.trend(profileId, end),
    };
  }

  /**
   * The diary of a profile from `from` to `to` as its two files take it (`DiaryExport`): each day with what it aimed at
   * and ate (`DiaryService.figuresOfDays`), the water drunk and the last weight noted, and each thing eaten, its entries
   * and the meals of its plans marked eaten, named in `locale`. A span ahead of today, older than the diary keeps, or
   * ending before it begins is refused.
   */
  async export(
    userId: string,
    locale: Locale,
    profileId: string,
    from: string,
    to: string,
    today: string | null,
  ): Promise<DiaryExport> {
    const now = today ?? isoDate(new Date());
    const wrong = (path: 'from' | 'to', message: string) =>
      new BadRequestException({
        statusCode: 400,
        error: 'VALIDATION_FAILED',
        message: 'Request payload failed validation.',
        issues: [{ path, message, code: 'custom' }],
      });
    if (to > now) throw wrong('to', 'The span ends no later than today.');
    if (from > to) throw wrong('from', 'The span begins no later than it ends.');
    if (from < dayAfter(now, -DIARY_DAYS_BACK))
      throw wrong('from', `The span begins at most ${DIARY_DAYS_BACK} days back.`);
    // The profile is the caller's before anything else of it is read.
    const days = await this.diary.figuresOfDays(userId, profileId, from, to, now);
    const range = { gte: new Date(from), lte: new Date(to) };
    const [water, weights, entries, meals] = await Promise.all([
      this.prisma.waterEntry.groupBy({
        by: ['day'],
        where: { profileId, day: range },
        _sum: { ml: true },
      }),
      this.weights(profileId, from, to),
      this.prisma.diaryEntry.findMany({
        where: { profileId, date: range },
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
        select: {
          date: true,
          mealType: true,
          name: true,
          servings: true,
          quantity: true,
          unit: true,
          calories: true,
          protein: true,
          fat: true,
          carbs: true,
          alcohol: true,
          estimated: true,
        },
      }),
      eatenMeals(this.prisma, profileId, range.gte, range.lte),
    ]);
    const drunk = new Map(water.map((row) => [isoDate(row.day), row._sum.ml ?? 0]));
    // The last weight noted on each day.
    const weighed = new Map(
      weights.map((point) => [isoDate(new Date(point.day * DAY_MS)), point.kg] as const),
    );
    const figures = ({ calories, protein, fat, carbs }: Figures) => ({
      calories,
      protein,
      fat,
      carbs,
    });
    const order = (mealType: string) => EATING_ORDER.indexOf(mealType as MealType);
    const eaten = [
      ...entries.map((entry) => ({
        date: isoDate(entry.date),
        mealType: entry.mealType as MealType,
        name: entry.name,
        servings: entry.servings,
        quantity: entry.quantity,
        unit: entry.unit,
        ...figures(entry),
        alcohol: entry.alcohol,
        estimated: entry.estimated,
        fromPlan: false,
      })),
      ...meals.map((meal) => ({
        date: meal.date,
        mealType: meal.mealType,
        name:
          meal.own?.name ??
          (meal.recipe ? pickTitle(locale, meal.recipe.translations, meal.recipe.title) : ''),
        servings: meal.servings,
        quantity: null,
        unit: null,
        ...figures(meal.nutrition),
        alcohol: null,
        estimated: meal.own?.estimated ?? false,
        fromPlan: true,
      })),
    ].sort((a, b) => a.date.localeCompare(b.date) || order(a.mealType) - order(b.mealType));
    return {
      from,
      to,
      days: days.map((day) => ({
        date: day.date,
        target: figures(day.target),
        eaten: figures(day.eaten),
        waterMl: drunk.get(day.date) || null,
        weightKg: weighed.get(day.date) ?? null,
      })),
      entries: eaten,
    };
  }

  /**
   * What the days from `from` to `end` drank: the days that hold water, their
   * average, and those that reached the target; nothing for a profile that
   * does not track water.
   */
  private async water(profileId: string, from: string, end: string): Promise<WeekWater | null> {
    const [days, profile] = await Promise.all([
      this.prisma.waterEntry.groupBy({
        by: ['day'],
        where: { profileId, day: { gte: new Date(from), lte: new Date(end) } },
        _sum: { ml: true },
      }),
      this.prisma.profile.findUnique({
        where: { id: profileId },
        select: { waterTargetMl: true, waterTracking: true },
      }),
    ]);
    if (profile && !profile.waterTracking) return null;
    const held = days.map((day) => day._sum.ml ?? 0).filter((ml) => ml > 0);
    const target = profile?.waterTargetMl ?? null;
    return {
      counted: held.length,
      averageMl: held.length ? Math.round(held.reduce((a, b) => a + b, 0) / held.length) : null,
      target,
      reached: target === null ? 0 : held.filter((ml) => ml >= target).length,
    };
  }

  /**
   * The real expenditure of a profile, worked out again once a week from the
   * three weeks of diary and weights before the client's day: what is too
   * little to go by, near the formula, proposed, put off or kept.
   */
  async expenditure(userId: string, profileId: string, today: string | null): Promise<Expenditure> {
    const now = today ?? isoDate(new Date());
    let profile = await this.profile(userId, profileId);
    const checkedOn = profile.expenditureCheckedOn ? isoDate(profile.expenditureCheckedOn) : null;
    if (checkedOn === null || checkedOn <= dayAfter(now, -EXPENDITURE_EVERY_DAYS)) {
      const check = await this.workOut(userId, profileId, now);
      profile = await this.prisma.profile.update({
        where: { id: profileId },
        data: {
          expenditureEstimateKcal: check.estimate,
          expenditureDays: check.days,
          expenditureWeights: check.weights,
          expenditureKgPerWeek: check.kgPerWeek,
          expenditureCheckedOn: new Date(check.checkedOn),
        },
      });
    }
    return said(profile, now);
  }

  /** Take the correction proposed: the profile's target follows it from now on, a plan's at its next making. */
  async accept(userId: string, profileId: string, today: string | null): Promise<Expenditure> {
    const now = today ?? isoDate(new Date());
    const shown = await this.expenditure(userId, profileId, now);
    if (shown.state !== 'proposed' || shown.correction === null) {
      throw new ConflictException({
        error: 'EXPENDITURE_NOTHING_PROPOSED',
        message: 'No correction of the target is proposed for this profile now.',
      });
    }
    const profile = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.profile.update({
        where: { id: profileId },
        data: { expenditureCorrectionKcal: shown.correction, expenditureLaterUntil: null },
      });
      await noteTarget(tx, profileId, now);
      return changed;
    });
    return said(profile, now);
  }

  /** Put a proposal off for two weeks ("Nie teraz"). */
  async later(userId: string, profileId: string, today: string | null): Promise<Expenditure> {
    const now = today ?? isoDate(new Date());
    await this.expenditure(userId, profileId, now);
    const profile = await this.prisma.profile.update({
      where: { id: profileId },
      data: { expenditureLaterUntil: new Date(dayAfter(now, EXPENDITURE_LATER_DAYS)) },
    });
    return said(profile, now);
  }

  /**
   * Take a kept correction away: the target is the formula's again, and no
   * proposal comes back for two weeks, as after "Nie teraz".
   */
  async drop(userId: string, profileId: string, today: string | null): Promise<Expenditure> {
    const now = today ?? isoDate(new Date());
    await this.profile(userId, profileId);
    const profile = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.profile.update({
        where: { id: profileId },
        data: {
          expenditureCorrectionKcal: null,
          expenditureLaterUntil: new Date(dayAfter(now, EXPENDITURE_LATER_DAYS)),
        },
      });
      await noteTarget(tx, profileId, now);
      return changed;
    });
    return said(profile, now);
  }

  /**
   * One working out over the 28 days before `now`: the average eaten on the
   * days that count, each with at least four fifths of its target (a day
   * written in part would make the body seem to use less than it does), less
   * the change of the fitted weight in energy, 7700 kcal a kilogram. Of a diet
   * changed, or a profile begun, within them only the days from two weeks after
   * count, and only the weights of those days.
   */
  private async workOut(userId: string, profileId: string, now: string): Promise<Check> {
    const end = dayAfter(now, -1);
    const settled = dayAfter(await this.dietSince(profileId, end), EXPENDITURE_AFTER_DIET_DAYS);
    const earliest = dayAfter(end, -(EXPENDITURE_DAYS - 1));
    const from = settled > earliest ? settled : earliest;
    // From after `end` where the diet is younger than two weeks: no day and no weight.
    const [days, weights] = await Promise.all([
      this.diary.figuresOfDays(userId, profileId, from, end, now),
      this.weights(profileId, from, end),
    ]);
    const counted = days.filter(
      (day) =>
        day.counted &&
        day.eaten.calories >= EXPENDITURE_LEAST_SHARE_OF_TARGET * day.target.calories,
    );
    const line = spans(weights, EXPENDITURE_LEAST_SPAN_DAYS) ? weightLine(weights) : null;
    const enough =
      counted.length >= EXPENDITURE_LEAST_DAYS && weights.length >= EXPENDITURE_LEAST_WEIGHTS;
    const eaten = counted.reduce((sum, day) => sum + day.eaten.calories, 0) / (counted.length || 1);
    return {
      estimate: enough && line ? tens(eaten - line.perDay * KCAL_PER_KG_FAT) : null,
      days: counted.length,
      weights: weights.length,
      kgPerWeek: line ? Math.round(line.perDay * 7 * 100) / 100 : null,
      checkedOn: now,
    };
  }

  /**
   * The day the profile's diet of `end` began: the first of the days its target has held that diet since the target
   * last held another, or the profile's start where it has held no other since the target began to be written down.
   */
  private async dietSince(profileId: string, end: string): Promise<string> {
    const [rows, profile] = await Promise.all([
      this.prisma.profileTarget.findMany({
        where: { profileId, from: { lte: new Date(end) } },
        orderBy: { from: 'desc' },
        select: { from: true, target: true },
      }),
      this.prisma.profile.findUniqueOrThrow({
        where: { id: profileId },
        select: { createdAt: true },
      }),
    ]);
    const diets = rows.flatMap((row) => {
      const held = HeldTarget.safeParse(row.target);
      return held.success ? [{ from: isoDate(row.from), diet: held.data.dietType }] : [];
    });
    const changed = diets.findIndex((row) => row.diet !== diets[0]!.diet);
    return changed > 0 ? diets[changed - 1]!.from : isoDate(profile.createdAt);
  }

  /** Where a profile's weights of the 28 days that end with `end` lead. */
  private async trend(profileId: string, end: string): Promise<WeightTrend> {
    const from = dayAfter(end, -(TREND_DAYS - 1));
    const [weights, profile] = await Promise.all([
      this.weights(profileId, from, end),
      this.prisma.profile.findUnique({
        where: { id: profileId },
        select: { targetWeightKg: true, targetWeightBy: true },
      }),
    ]);
    const targetKg = profile?.targetWeightKg ?? null;
    const targetBy = profile?.targetWeightBy ? isoDate(profile.targetWeightBy) : null;
    const line =
      weights.length >= TREND_LEAST_WEIGHTS && spans(weights, TREND_LEAST_SPAN_DAYS)
        ? weightLine(weights)
        : null;
    if (!line)
      return {
        kgPerWeek: null,
        targetKg,
        reachesTargetOn: null,
        targetOutOfSight: false,
        targetBy,
        weeksBeforeTargetBy: null,
      };
    const kgPerWeek = Math.round(line.perDay * 7 * 100) / 100;
    // The days from the end of the week to the target weight: none or fewer than none where the line leads away.
    const ahead =
      targetKg !== null && kgPerWeek !== 0 ? (targetKg - line.at(dayNumber(end))) / line.perDay : 0;
    const targetOutOfSight = ahead > FURTHEST_DAYS_AHEAD;
    const reachesTargetOn = ahead > 0 && !targetOutOfSight ? dayAfter(end, Math.ceil(ahead)) : null;
    const weeksBeforeTargetBy =
      reachesTargetOn !== null && targetBy !== null
        ? Math.round((dayNumber(targetBy) - dayNumber(reachesTargetOn)) / 7)
        : null;
    return {
      kgPerWeek,
      targetKg,
      reachesTargetOn,
      targetOutOfSight,
      targetBy,
      weeksBeforeTargetBy,
    };
  }

  /** The weights noted on the days from `from` to `end`, by their day. */
  private async weights(profileId: string, from: string, end: string): Promise<WeightPoint[]> {
    const rows = await this.prisma.weightEntry.findMany({
      where: {
        profileId,
        recordedAt: { gte: new Date(from), lt: new Date(dayAfter(end, 1)) },
      },
      select: { kg: true, recordedAt: true },
      orderBy: { recordedAt: 'asc' },
    });
    return rows.map((row) => ({ day: row.recordedAt.getTime() / DAY_MS, kg: row.kg }));
  }

  private async profile(userId: string, profileId: string): Promise<Profile> {
    const profile = await this.prisma.profile.findUnique({ where: { id: profileId } });
    if (!profile || profile.userId !== userId)
      throw new NotFoundException({ error: 'PROFILE_NOT_FOUND', message: 'Profile not found.' });
    return profile;
  }
}

/**
 * Whether weights span at least so many days, first to last: by the days they were noted on, whatever the hour of
 * each. One is noted in the evening and another in the morning.
 */
function spans(weights: readonly WeightPoint[], days: number): boolean {
  const day = (weight: WeightPoint): number => Math.floor(weight.day);
  return weights.length > 1 && day(weights[weights.length - 1]!) - day(weights[0]!) >= days;
}

/** The average of days' figures, to whole kcal and grams; null for no days. */
function average(figures: readonly DayFigures['eaten'][]): Nutrition | null {
  if (figures.length === 0) return null;
  const mean = (key: keyof Nutrition) =>
    Math.round(figures.reduce((sum, day) => sum + day[key], 0) / figures.length);
  return {
    calories: mean('calories'),
    protein: mean('protein'),
    fat: mean('fat'),
    carbs: mean('carbs'),
  };
}

/** The average of the days' carbohydrate as their diets count it, where every day counts it so; null where one does not. */
function averageCounted(carbs: readonly (number | null)[]): number | null {
  const known = carbs.filter((day): day is number => day !== null);
  if (carbs.length === 0 || known.length < carbs.length) return null;
  return Math.round(known.reduce((sum, day) => sum + day, 0) / known.length);
}

/**
 * The average of the targets of the days that count, the floor of carbohydrate where every day has one, and how the
 * week's macros are judged.
 */
function averageTarget(
  targets: readonly DayFigures['target'][],
  kinds: MacroKinds | null,
): (Nutrition & { carbsFloor: number | null; kinds: MacroKinds | null }) | null {
  const mean = average(targets);
  if (!mean) return null;
  const floors = targets.map((target) => target.carbsFloor);
  return {
    ...mean,
    carbsFloor: floors.every((floor) => floor !== null)
      ? Math.round(floors.reduce((sum, floor) => sum + floor, 0) / floors.length)
      : null,
    kinds,
  };
}

/** What the last working out says of a profile now: a correction kept, or what it would be. */
function said(profile: Profile, now: string): Expenditure {
  const input = calorieInputOf(profile);
  const maintenance = calculateMaintenance(calculateBmr(input), input);
  const standing = calculateCalories(input);
  const target = standing.dailyTarget;
  const base = {
    days: profile.expenditureDays ?? 0,
    weights: profile.expenditureWeights ?? 0,
    estimate: profile.expenditureEstimateKcal,
    kgPerWeek: profile.expenditureKgPerWeek,
    maintenance,
    target,
    checkedOn: profile.expenditureCheckedOn ? isoDate(profile.expenditureCheckedOn) : null,
    laterUntil: profile.expenditureLaterUntil ? isoDate(profile.expenditureLaterUntil) : null,
    held: false,
  };
  if (profile.expenditureCorrectionKcal !== null) {
    return {
      ...base,
      state: 'kept',
      correction: profile.expenditureCorrectionKcal,
      targetCorrected: null,
      held: standing.correctionHeld,
    };
  }
  if (profile.expenditureEstimateKcal === null) {
    return { ...base, state: 'too_little', correction: null, targetCorrected: null };
  }
  // A weight that changes this fast is water as much as fat: what it says of the expenditure waits.
  if (
    profile.expenditureKgPerWeek !== null &&
    Math.abs(profile.expenditureKgPerWeek) > EXPENDITURE_MOST_WEEKLY_CHANGE * input.weightKg
  ) {
    return { ...base, state: 'too_fast', correction: null, targetCorrected: null };
  }
  const most = maintenance * EXPENDITURE_MOST_SHARE;
  const correction = tens(
    Math.max(-most, Math.min(most, profile.expenditureEstimateKcal - maintenance)),
  );
  if (Math.abs(correction) < EXPENDITURE_LEAST_DIFFERENCE) {
    return { ...base, state: 'near', correction: null, targetCorrected: null };
  }
  if (base.laterUntil !== null && base.laterUntil > now) {
    return { ...base, state: 'later', correction, targetCorrected: null };
  }
  const corrected = calculateCalories({ ...input, expenditureCorrection: correction });
  return {
    ...base,
    state: 'proposed',
    correction,
    targetCorrected: corrected.dailyTarget,
    held: corrected.correctionHeld,
  };
}
