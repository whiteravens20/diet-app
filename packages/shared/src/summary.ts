// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { z } from 'zod';
import { WEEK_DAYS } from './constants.js';
import { CalendarDay, MealType, Unit } from './enums.js';
import { CountedCarbs, MacroKinds, Nutrition, TargetMacros } from './nutrition.js';

/** The days whose weights the trend of a week is fitted to, the least weights it needs, and the least days they span. */
export const TREND_DAYS = 28;
export const TREND_LEAST_WEIGHTS = 3;
export const TREND_LEAST_SPAN_DAYS = 14;

/** What the week in sum asks for (`GET /diary/week`): the seven days that end with `to`, yesterday where it names none. */
export const WeekSummaryQuery = z.object({
  profileId: z.string().uuid(),
  to: CalendarDay.optional(),
});
export type WeekSummaryQuery = z.infer<typeof WeekSummaryQuery>;

/** What the diary's files ask for (`GET /diary/export`): the days from `from` to `to`, none ahead of today, none older than the diary keeps. */
export const DiaryExportQuery = z.object({
  profileId: z.string().uuid(),
  from: CalendarDay,
  to: CalendarDay,
});
export type DiaryExportQuery = z.infer<typeof DiaryExportQuery>;

/** Energy and the three macros, in kcal and grams. */
const ExportFigures = z.object({
  calories: z.number(),
  protein: z.number(),
  fat: z.number(),
  carbs: z.number(),
});

/**
 * The diary of a span as its two files take it: each day with what it aimed at, what it ate, the water drunk and the
 * last weight noted on it (null where none), and each thing eaten, an entry or a meal of a plan marked eaten, in the
 * order of the days and of the meals.
 */
export const DiaryExport = z.object({
  from: CalendarDay,
  to: CalendarDay,
  days: z.array(
    z.object({
      date: CalendarDay,
      target: ExportFigures,
      eaten: ExportFigures,
      waterMl: z.number().int().nullable(),
      weightKg: z.number().nullable(),
    }),
  ),
  entries: z.array(
    ExportFigures.extend({
      date: CalendarDay,
      mealType: MealType,
      name: z.string(),
      servings: z.number().nullable(),
      quantity: z.number().nullable(),
      unit: Unit.nullable(),
      /** Grams of alcohol, where what was eaten says it; null where nothing says it. */
      alcohol: z.number().nullable(),
      estimated: z.boolean(),
      fromPlan: z.boolean(),
    }),
  ),
});
export type DiaryExport = z.infer<typeof DiaryExport>;

/** Where the weights of a profile lead: the fitted line's pace, and the day it reaches the target weight. */
export const WeightTrend = z.object({
  /** The line's change in kilograms a week; null without three weights spanning 14 of the last 28 days. */
  kgPerWeek: z.number().nullable(),
  /** The weight the profile works towards; null where it names none. */
  targetKg: z.number().nullable(),
  /**
   * The day the line reaches the target weight at this pace; null where the line is flat or leads away from it, and
   * where it gets there too far ahead for a day to be named (`targetOutOfSight`).
   */
  reachesTargetOn: CalendarDay.nullable(),
  /** The line leads to the target weight, and takes longer than the two years a day is named within. */
  targetOutOfSight: z.boolean(),
  /** The day the profile wants to weigh its target weight by (`Profile.targetWeightBy`); null where it names none. */
  targetBy: CalendarDay.nullable(),
  /**
   * How many weeks, rounded, before that day the line reaches the target weight: negative after it, 0 within half a
   * week of it; null where either day is not known.
   */
  weeksBeforeTargetBy: z.number().int().nullable(),
});
export type WeightTrend = z.infer<typeof WeightTrend>;

/** The water of a week: the days that hold some, what they hold on average, and how many reached the target. */
export const WeekWater = z.object({
  counted: z.number().int().min(0).max(WEEK_DAYS),
  /** In millilitres; null where no day holds water. */
  averageMl: z.number().int().nullable(),
  /** The profile's target a day; null where it names none, and then no day reaches it. */
  target: z.number().int().nullable(),
  reached: z.number().int().min(0).max(WEEK_DAYS),
});
export type WeekWater = z.infer<typeof WeekWater>;

/** A week of a profile in sum: what its days ate against what they aimed at, what they drank, and where its weight leads. */
export const WeekSummary = z.object({
  from: CalendarDay,
  to: CalendarDay,
  /** The days with an entry or a meal of a plan marked eaten, and those with neither, which no average counts. */
  counted: z.number().int().min(0).max(WEEK_DAYS),
  empty: z.number().int().min(0).max(WEEK_DAYS),
  /** The average of the days that count; null where none does. */
  eaten: Nutrition.nullable(),
  /** The same days' carbohydrate as their diet counts it (`CountedCarbs`), on average: null where a day counts it all. */
  eatenCountedCarbs: CountedCarbs,
  /** As the diary's day has it, `carbsFloor` and the kinds of the macros (of the week's last day) included. */
  target: Nutrition.extend({
    carbsFloor: TargetMacros.shape.carbsFloor,
    kinds: MacroKinds.nullable(),
  }).nullable(),
  /** The days that count which came within a tenth of their target. */
  withinTarget: z.number().int().min(0).max(WEEK_DAYS),
  /** What the days drank; null for a profile that does not track water. */
  water: WeekWater.nullable(),
  weight: WeightTrend,
});
export type WeekSummary = z.infer<typeof WeekSummary>;

/** The days the real expenditure is worked out from, the least of them that count, and what a day needs of its target to count. */
export const EXPENDITURE_DAYS = 28;
export const EXPENDITURE_LEAST_DAYS = 14;
export const EXPENDITURE_LEAST_SHARE_OF_TARGET = 0.8;
/** The least weights over those days, and the least days they span. */
export const EXPENDITURE_LEAST_WEIGHTS = 4;
export const EXPENDITURE_LEAST_SPAN_DAYS = 21;
/**
 * The days from a change of diet, or from a profile's start, that count for nothing, with the days before them: the
 * body gains or loses water then, which the weights would take for fat.
 */
export const EXPENDITURE_AFTER_DIET_DAYS = 14;
/** The most the fitted weight may change in a week, as a share of the body's weight, for the expenditure to be judged. */
export const EXPENDITURE_MOST_WEEKLY_CHANGE = 0.01;
/** The least difference from the formula a proposal is made for, in kcal a day, and the most a correction is, as a share of the formula's maintenance. */
export const EXPENDITURE_LEAST_DIFFERENCE = 100;
export const EXPENDITURE_MOST_SHARE = 0.25;
/** How often the expenditure is worked out again, and how long "Nie teraz" puts a proposal off, in days. */
export const EXPENDITURE_EVERY_DAYS = 7;
export const EXPENDITURE_LATER_DAYS = 14;

/** The profile whose real expenditure is asked for, or acted on. */
export const ExpenditureRequest = z.object({ profileId: z.string().uuid() });
export type ExpenditureRequest = z.infer<typeof ExpenditureRequest>;

/**
 * What the diary and the weights say of what a profile really uses
 * (`GET /diary/expenditure`), worked out once a week: too little of them yet,
 * a weight changing too fast to go by, an expenditure near the formula's, a
 * correction proposed, a proposal put off, or a correction kept. A correction
 * is only ever kept when it is accepted.
 */
export const Expenditure = z.object({
  state: z.enum(['too_little', 'too_fast', 'near', 'proposed', 'later', 'kept']),
  /** What the last working out counted: the days that count and the weights. */
  days: z.number().int().min(0),
  weights: z.number().int().min(0),
  /** The expenditure worked out, in kcal a day; null with too little to go by. */
  estimate: z.number().int().nullable(),
  /**
   * How much the fitted weight changed a week, in kilograms, falling below zero; null where too few weights were
   * fitted. Past `EXPENDITURE_MOST_WEEKLY_CHANGE` of the body's weight either way nothing is proposed (`too_fast`).
   */
  kgPerWeek: z.number().nullable(),
  /** The formula's maintenance, with no correction. */
  maintenance: z.number().int(),
  /** The correction proposed or kept, in kcal a day against the formula; null where there is none. */
  correction: z.number().int().nullable(),
  /** The daily target as it stands, and as it would with the correction proposed. */
  target: z.number().int(),
  targetCorrected: z.number().int().nullable(),
  /**
   * With the correction proposed or kept the target would go under what the body uses at rest, or under the floor
   * where the formula's maintenance reaches it, and is held there (`CalorieCalculation.correctionHeld`): a diary with
   * days written in part gives a figure too low. False in every other state.
   */
  held: z.boolean(),
  /** The day it was last worked out, and the day a proposal put off comes back. */
  checkedOn: CalendarDay.nullable(),
  laterUntil: CalendarDay.nullable(),
});
export type Expenditure = z.infer<typeof Expenditure>;
