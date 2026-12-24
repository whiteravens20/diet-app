// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import * as z from './zod.js';
import {
  ActivityLevel,
  Allergen,
  CalendarDay,
  Cuisine,
  DietType,
  ProteinKind,
  Sex,
  WeekKinds,
  WeeklyLossTarget,
} from './enums.js';
import { MAX_INGREDIENT_IDS } from './ingredient.js';
import {
  CalorieCalculation,
  LabelLimits,
  MacroGrams,
  MacroKinds,
  MacroSplit,
  MAX_CALORIE_TARGET,
  LOWEST_CALORIE_TARGET,
  NO_LABEL_LIMITS,
} from './nutrition.js';
import { WeightReminderCadence } from './weight.js';
import {
  DEFAULT_WATER_TARGET_ML,
  DIARY_REMINDER_DEFAULT_HOUR,
  DIARY_REMINDER_FROM_HOUR,
  DIARY_REMINDER_TO_HOUR,
  MAX_WATER_TARGET_ML,
  MIN_WATER_TARGET_ML,
  PROTEIN_PER_KG,
} from './constants.js';

/**
 * How many profiles an account may hold is for whoever runs an instance to
 * say: this many unless they say otherwise, and never more than the most.
 * A client reads the number of its instance from the public configuration.
 */
export const DEFAULT_PROFILES_PER_ACCOUNT = 2;
export const MOST_PROFILES_PER_ACCOUNT = 20;

/**
 * The most a limit on meals of one day, and of any seven days, with the same
 * kind of protein may be set to: every meal of a day of five, every meal of a
 * week.
 */
export const MAX_MEALS_PER_DAY_SAME_KIND = 5;
export const MAX_MEALS_PER_WEEK_SAME_KIND = 35;

/** A kind of protein held to numbers of its own, for a day, for seven days or both; a number it leaves out is the profile's own for every kind. */
export const KindLimit = z
  .object({
    kind: ProteinKind,
    perDay: z.number().int().min(1).max(MAX_MEALS_PER_DAY_SAME_KIND).nullable(),
    perWeek: z.number().int().min(1).max(MAX_MEALS_PER_WEEK_SAME_KIND).nullable(),
  })
  .refine((limit) => limit.perDay !== null || limit.perWeek !== null, {
    message: 'Give the kind a number for a day, for seven days or both.',
  });
export type KindLimit = z.infer<typeof KindLimit>;

/** What a profile's preferences hold, each part as it is checked. */
const preferenceFields = {
  /** Ingredients the planner should prefer (a scoring bias, not a hard rule). */
  favoriteIngredientIds: z.array(z.string().uuid()).max(MAX_INGREDIENT_IDS),
  /** Ingredients the planner must skip. */
  excludedIngredientIds: z.array(z.string().uuid()).max(MAX_INGREDIENT_IDS),
  allergens: z.array(Allergen).max(Allergen.options.length),
  /**
   * Ingredients the profile would rather not eat. The planner and the swaps
   * take a recipe that holds one only where every recipe left for the meal
   * does; to rule an ingredient out there is `excludedIngredientIds`.
   */
  dislikedIngredientIds: z.array(z.string().uuid()).max(MAX_INGREDIENT_IDS),
  /** Cuisines the planner leans towards: a recipe of one of them scores a little higher. */
  preferredCuisines: z.array(Cuisine).max(Cuisine.options.length),
  /**
   * Hard cap on how many days in a row the same recipe may occupy a slot.
   * The scorer treats this as an exclusion (not a soft penalty) so even a
   * runaway "best-scoring" recipe is forced to step aside. 1 = no repeats
   * on adjacent days; higher = more meal-prep friendly. The plan generator
   * uses a permissive default when `mealPrepFriendly` is set on the
   * generation request.
   */
  maxConsecutiveDaysSameMeal: z.number().int().min(1).max(7),
  /**
   * Hard cap on how many times the same recipe may appear within any rolling
   * 7-day window. Stops a single high-scoring recipe from dominating a long
   * plan (28 days = the same meal every day was the reported failure mode).
   */
  maxTimesPerWeekSameMeal: z.number().int().min(1).max(7),
  /**
   * The most meals of one day, and of any seven days of a plan, that may hold
   * the same kind of protein (`ProteinKind`: eggs, chicken, fish and so on);
   * null for no such limit, which is what a profile starts with. A kind counts
   * in a meal where it gives at least a fifth of the meal's protein, so a
   * spoon of yogurt in a sauce does not make a dairy meal.
   */
  maxMealsPerDaySameKind: z.number().int().min(1).max(MAX_MEALS_PER_DAY_SAME_KIND).nullable(),
  maxMealsPerWeekSameKind: z.number().int().min(1).max(MAX_MEALS_PER_WEEK_SAME_KIND).nullable(),
  /** Kinds held to numbers of their own: fish at one meal a day, eggs at three in a week. Each kind once. */
  kindLimits: z
    .array(KindLimit)
    .max(ProteinKind.options.length)
    .refine((limits) => new Set(limits.map((limit) => limit.kind)).size === limits.length, {
      message: 'Name each kind of protein once.',
    }),
  /**
   * Anti-monotony rotation threshold. After this many consecutive
   * plan-level generations actually applied the inventory bias, the next
   * round drops the pantry preference and the counter resets — keeps a
   * leftover-heavy month from locking the user into one recipe corridor.
   * `0` disables the rotation entirely (bias every round, no cap).
   */
  inventoryBiasResetEvery: z.number().int().min(0).max(20),
  /** At most so much salt, sugars and saturated fat and at least so much fibre a day: notes on a day. */
  labelLimits: LabelLimits,
  /**
   * Breakfasts without meat or fish: the form of a new plan starts from it, and the plan keeps what its form said
   * (`PlanOptions.meatlessBreakfasts`). Nothing on the vegetarian and vegan diets, whose breakfasts hold neither.
   */
  meatlessBreakfasts: z.boolean(),
  /**
   * Sweet breakfasts: a new plan starts from it and keeps it the same way (`PlanOptions.sweetBreakfasts`). They have
   * neither meat nor fish, so `meatlessBreakfasts` says nothing while it is on, and stays as it was.
   */
  sweetBreakfasts: z.boolean(),
};

/** What a new profile prefers until it says otherwise. */
const PREFERENCE_DEFAULTS = {
  favoriteIngredientIds: [],
  excludedIngredientIds: [],
  allergens: [],
  dislikedIngredientIds: [],
  preferredCuisines: [],
  maxConsecutiveDaysSameMeal: 2,
  maxTimesPerWeekSameMeal: 3,
  maxMealsPerDaySameKind: null,
  maxMealsPerWeekSameKind: null,
  kindLimits: [],
  inventoryBiasResetEvery: 5,
  labelLimits: NO_LABEL_LIMITS,
  meatlessBreakfasts: false,
  sweetBreakfasts: false,
} satisfies { [Key in keyof typeof preferenceFields]: z.infer<(typeof preferenceFields)[Key]> };

/** Free-form preference bundle attached to a profile. A part that a new profile leaves out starts at its default. */
export const ProfilePreferences = z.object({
  favoriteIngredientIds: preferenceFields.favoriteIngredientIds.default(
    PREFERENCE_DEFAULTS.favoriteIngredientIds,
  ),
  excludedIngredientIds: preferenceFields.excludedIngredientIds.default(
    PREFERENCE_DEFAULTS.excludedIngredientIds,
  ),
  allergens: preferenceFields.allergens.default(PREFERENCE_DEFAULTS.allergens),
  dislikedIngredientIds: preferenceFields.dislikedIngredientIds.default(
    PREFERENCE_DEFAULTS.dislikedIngredientIds,
  ),
  preferredCuisines: preferenceFields.preferredCuisines.default(
    PREFERENCE_DEFAULTS.preferredCuisines,
  ),
  maxConsecutiveDaysSameMeal: preferenceFields.maxConsecutiveDaysSameMeal.default(
    PREFERENCE_DEFAULTS.maxConsecutiveDaysSameMeal,
  ),
  maxTimesPerWeekSameMeal: preferenceFields.maxTimesPerWeekSameMeal.default(
    PREFERENCE_DEFAULTS.maxTimesPerWeekSameMeal,
  ),
  maxMealsPerDaySameKind: preferenceFields.maxMealsPerDaySameKind.default(
    PREFERENCE_DEFAULTS.maxMealsPerDaySameKind,
  ),
  maxMealsPerWeekSameKind: preferenceFields.maxMealsPerWeekSameKind.default(
    PREFERENCE_DEFAULTS.maxMealsPerWeekSameKind,
  ),
  kindLimits: preferenceFields.kindLimits.default(PREFERENCE_DEFAULTS.kindLimits),
  inventoryBiasResetEvery: preferenceFields.inventoryBiasResetEvery.default(
    PREFERENCE_DEFAULTS.inventoryBiasResetEvery,
  ),
  labelLimits: preferenceFields.labelLimits.default(PREFERENCE_DEFAULTS.labelLimits),
  meatlessBreakfasts: preferenceFields.meatlessBreakfasts.default(
    PREFERENCE_DEFAULTS.meatlessBreakfasts,
  ),
  sweetBreakfasts: preferenceFields.sweetBreakfasts.default(PREFERENCE_DEFAULTS.sweetBreakfasts),
});
export type ProfilePreferences = z.infer<typeof ProfilePreferences>;

/**
 * A change of some of a profile's preferences (`PATCH /profiles/:id/preferences`):
 * what is sent replaces what was there, and what is left out stays as it is, of
 * the limits of a label each one alone.
 */
export const ProfilePreferencesPatch = z
  .object({ ...preferenceFields, labelLimits: LabelLimits.partial() })
  .partial()
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'Name at least one preference to change.',
  });
export type ProfilePreferencesPatch = z.infer<typeof ProfilePreferencesPatch>;

/** What a profile says of a person, each part as it is checked. */
const profileFields = {
  name: z.string().min(1).max(80),
  age: z.number().int().min(13).max(120),
  sex: Sex.nullable(),
  heightCm: z.number().min(100).max(250),
  weightKg: z.number().min(30).max(400),
  activityLevel: ActivityLevel,
  dietType: DietType,
  weeklyLossTarget: WeeklyLossTarget.nullable(),
  /** The weight the profile is working towards, in kilograms; null when it has named none. The chart of its weights draws it as a line. */
  targetWeightKg: z.number().min(30).max(400).nullable(),
  /**
   * The day the profile wants to weigh `targetWeightKg` by; null where it names none. The clients advise from it the
   * pace that gets there (the paces of `CaloriePreview`), and the week's summary says how far its trend lands from it.
   */
  targetWeightBy: CalendarDay.nullable(),
  /** How much water a day the profile aims to drink, in millilitres; null where it names no target. */
  waterTargetMl: z.number().int().min(MIN_WATER_TARGET_ML).max(MAX_WATER_TARGET_ML).nullable(),
  /** Whether the profile tracks water: off, the clients show none of its water and no reminder to drink comes; its entries stay. */
  waterTracking: z.boolean(),
  /**
   * Manual kcal target; when set it overrides the calculated value. The body's own least
   * (`CalorieCalculation.leastTypedTarget`) is held where a request changes it; the bound here is what any
   * request may carry.
   */
  manualCalorieTarget: z
    .number()
    .int()
    .min(LOWEST_CALORIE_TARGET)
    .max(MAX_CALORIE_TARGET)
    .nullable(),
  /** Default meal count (2-5) for new plans. */
  mealCount: z.number().int().min(2).max(5),
  /** How often the background worker should nudge to log a weight. */
  weightReminderCadence: WeightReminderCadence,
  /** A reminder the evening before a day that cooks for two days or two meals. */
  cookingReminders: z.boolean(),
  /** Reminders to drink through the day while the day is behind its water target. */
  waterReminders: z.boolean(),
  /** A reminder in the evening, at `diaryReminderHour`, of a day with nothing in its diary and nothing of a plan eaten. */
  diaryReminders: z.boolean(),
  /** The hour of that reminder, by the account's clock: from `DIARY_REMINDER_FROM_HOUR` to `DIARY_REMINDER_TO_HOUR`. */
  diaryReminderHour: z.number().int().min(DIARY_REMINDER_FROM_HOUR).max(DIARY_REMINDER_TO_HOUR),
  /**
   * The profile only keeps the diary: a client leaves the planner's settings and cards out of sight and ends the
   * first steps at the diary. The planner stays open to it, and what the profile holds stays as it is.
   */
  diaryOnly: z.boolean(),
  /**
   * The split of a day's energy the profile aims at on the `custom` diet.
   * A profile on that diet has one; a profile on another may keep one for
   * when it goes back, or for a plan that is made for the custom diet.
   */
  customMacroSplit: MacroSplit.nullable(),
  /**
   * The custom diet's protein in grams per kilogram of the profile's weight
   * (`PROTEIN_PER_KG`, a tenth at a time); null for the way of the split
   * alone. With it, the split's fat is fat's share of the day and
   * carbohydrate takes the rest; the split's protein and carbohydrate say
   * what that comes to at the profile's target, for a client that reads the
   * split alone. A change that names the split without it goes back to the
   * split's way.
   */
  customProteinPerKg: z
    .number()
    .min(PROTEIN_PER_KG.min)
    .max(PROTEIN_PER_KG.max)
    .refine((value) => Math.abs(value * 10 - Math.round(value * 10)) < 1e-9, {
      message: 'Protein per kilogram goes by tenths of a gram.',
    })
    .nullable(),
  /**
   * Protein, fat and carbohydrate in grams a day that stand whatever the weight, the pace or the diet, on every diet:
   * the day's calorie target is what they come to, or the target typed beside them with the difference said, and a
   * day of another energy (training, rest, its own target) moves carbohydrate alone. The diet still chooses the
   * recipes, and counts carbohydrate as it does, but its band gives way to them. Null for the targets of the diet,
   * or of the custom diet's split. A change that names the split without them goes back to the split's way.
   */
  macroGrams: MacroGrams.nullable(),
  /**
   * How the day's protein, fat and carbohydrate are judged and planned for, whatever way sets their targets: protein
   * an aim or a least, fat and carbohydrate an aim or a most. Null for aims alone, as before the kinds.
   */
  macroKinds: MacroKinds.nullable(),
  /**
   * The kind of each day of the profile's week, Monday first: a training day aims about 15 % over a usual one and a
   * rest day about 15 % under, the week's average held on the target, on the days no plan holds and in every plan made
   * after. Null for a week of usual days, as before the week.
   */
  weekKinds: WeekKinds.nullable(),
  /**
   * Whether the diary shows each meal of `mealCount` with its share of the day's target, on a day no plan holds: the
   * planner's weights of the slots, scaled to the profile's meals (`DiaryDay.meals`).
   */
  mealShares: z.boolean(),
};

/**
 * A profile on the custom diet says which split it aims at, or keeps grams that stand in for one: no other diet's
 * stands in for it.
 */
const hasItsSplit = (profile: {
  dietType: DietType;
  customMacroSplit: MacroSplit | null;
  macroGrams?: MacroGrams | null;
}): boolean =>
  profile.dietType !== 'custom' ||
  profile.customMacroSplit !== null ||
  (profile.macroGrams ?? null) !== null;
const SPLIT_MISSING = {
  path: ['customMacroSplit'],
  message: 'The custom diet needs its split of protein, fat and carbohydrate.',
};

/** What a new profile holds. What a request leaves out starts at a default. */
const newProfile = z.object({
  name: profileFields.name,
  age: profileFields.age,
  sex: profileFields.sex.default(null),
  heightCm: profileFields.heightCm,
  weightKg: profileFields.weightKg,
  targetWeightKg: profileFields.targetWeightKg.default(null),
  targetWeightBy: profileFields.targetWeightBy.default(null),
  waterTargetMl: profileFields.waterTargetMl.default(DEFAULT_WATER_TARGET_ML),
  waterTracking: profileFields.waterTracking.default(true),
  activityLevel: profileFields.activityLevel.default('moderate'),
  dietType: profileFields.dietType.default('balanced'),
  weeklyLossTarget: profileFields.weeklyLossTarget.default('0.5'),
  manualCalorieTarget: profileFields.manualCalorieTarget.default(null),
  mealCount: profileFields.mealCount.default(3),
  weightReminderCadence: profileFields.weightReminderCadence.default('weekly'),
  cookingReminders: profileFields.cookingReminders.default(true),
  waterReminders: profileFields.waterReminders.default(false),
  diaryReminders: profileFields.diaryReminders.default(false),
  diaryReminderHour: profileFields.diaryReminderHour.default(DIARY_REMINDER_DEFAULT_HOUR),
  diaryOnly: profileFields.diaryOnly.default(false),
  customMacroSplit: profileFields.customMacroSplit.default(null),
  customProteinPerKg: profileFields.customProteinPerKg.default(null),
  macroGrams: profileFields.macroGrams.default(null),
  macroKinds: profileFields.macroKinds.default(null),
  weekKinds: profileFields.weekKinds.default(null),
  mealShares: profileFields.mealShares.default(false),
  preferences: ProfilePreferences.default(PREFERENCE_DEFAULTS),
});

/** A new profile. */
export const ProfileInput = newProfile.refine(hasItsSplit, SPLIT_MISSING);
export type ProfileInput = z.infer<typeof ProfileInput>;

/**
 * A profile as it is from now on (`PUT /profiles/:id`): every part of it,
 * its preferences too. A part that is left out is refused, not put back to a
 * default: a client that forgot one would otherwise change what it never
 * showed. To change some preferences alone there is `ProfilePreferencesPatch`.
 */
export const ProfileUpdate = z
  .object({
    ...profileFields,
    // The target of water came after the clients that send every other part: left out, it stays
    // as it is.
    waterTargetMl: profileFields.waterTargetMl.optional(),
    // Whether the profile tracks water came later still: left out, it stays as it is.
    waterTracking: profileFields.waterTracking.optional(),
    // The reminders of cooking and of water came after them too: left out, they stay as they are.
    cookingReminders: profileFields.cookingReminders.optional(),
    waterReminders: profileFields.waterReminders.optional(),
    diaryReminders: profileFields.diaryReminders.optional(),
    diaryReminderHour: profileFields.diaryReminderHour.optional(),
    // So did keeping the diary alone: left out, it stays as it is.
    diaryOnly: profileFields.diaryOnly.optional(),
    // And grams that stand, later still: left out, they stay as they are, unless the split is named (the split's way).
    macroGrams: profileFields.macroGrams.optional(),
    // And the kinds of the macros, later still: left out, they stay as they are.
    macroKinds: profileFields.macroKinds.optional(),
    // And the profile's week, later still: left out, it stays as it is.
    weekKinds: profileFields.weekKinds.optional(),
    // And the shares of the meals, later still: left out, they stay as they are.
    mealShares: profileFields.mealShares.optional(),
    // And the day of the target weight, later still: left out, it stays as it is.
    targetWeightBy: profileFields.targetWeightBy.optional(),
    // Protein per kilogram came later still: left out, the split that is sent is the custom diet's way.
    customProteinPerKg: profileFields.customProteinPerKg.default(null),
    // The limits of a label came after the clients that send every other part: left out, they
    // stay as they are; so do breakfasts without meat or fish and sweet ones, which came later still.
    preferences: z.object({
      ...preferenceFields,
      labelLimits: LabelLimits.optional(),
      meatlessBreakfasts: preferenceFields.meatlessBreakfasts.optional(),
      sweetBreakfasts: preferenceFields.sweetBreakfasts.optional(),
    }),
  })
  .refine(hasItsSplit, SPLIT_MISSING);
export type ProfileUpdate = z.infer<typeof ProfileUpdate>;

/**
 * A change of some parts of a profile (`PATCH /profiles/:id`), as a form that
 * keeps each change as it is made sends it: what is sent replaces what was
 * there, and what is left out stays as it is. The profile it makes is held to
 * what a whole one is: on the custom diet it has its split. Its preferences
 * change through `ProfilePreferencesPatch`. `acknowledgeRisk` is taken and
 * ignored: a client of before sends it, and no word lets a loss be planned
 * for a body under 18 or underweight any more.
 */
export const ProfilePatch = z
  .object({ ...profileFields, acknowledgeRisk: z.boolean().optional() })
  .partial()
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, {
    message: 'Name at least one part of the profile to change.',
  });
export type ProfilePatch = z.infer<typeof ProfilePatch>;

/**
 * What the calorie target of somebody is worked out from, for a client that
 * wants the figures before there is a profile, or without changing one: the
 * parts of a profile the engine reads. Nothing is kept.
 */
export const CaloriePreviewRequest = z
  .object({
    age: profileFields.age,
    sex: profileFields.sex.default(null),
    heightCm: profileFields.heightCm,
    weightKg: profileFields.weightKg,
    activityLevel: profileFields.activityLevel.default('moderate'),
    dietType: profileFields.dietType.default('balanced'),
    customMacroSplit: profileFields.customMacroSplit.default(null),
    customProteinPerKg: profileFields.customProteinPerKg.default(null),
    macroGrams: profileFields.macroGrams.default(null),
    weeklyLossTarget: profileFields.weeklyLossTarget.default('0.5'),
    manualCalorieTarget: profileFields.manualCalorieTarget.default(null),
    /** The correction a profile keeps from its real expenditure, for the form of that profile; nothing for a new one. */
    expenditureCorrection: z.number().int().min(-5000).max(5000).default(0),
  })
  .refine(hasItsSplit, SPLIT_MISSING);
export type CaloriePreviewRequest = z.infer<typeof CaloriePreviewRequest>;

/** The paces of loss a profile may choose, slowest first: none at all, then the four in kilograms a week. */
export const PACES_OF_LOSS = [null, ...WeeklyLossTarget.options] as const;

/**
 * What typed figures come to, and what each pace of loss would come to for
 * the same body: a form lays the paces side by side, so that the pace is
 * chosen by what it means for a day.
 */
export const CaloriePreview = z.object({
  /** The calculation for the figures as they were typed. */
  calculation: CalorieCalculation,
  /** The same body at each pace, in the order of `PACES_OF_LOSS`. A typed target is left aside: it would be the same at every pace. */
  paces: z.array(CalorieCalculation),
});
export type CaloriePreview = z.infer<typeof CaloriePreview>;

/** Persisted profile as returned by the API. */
export const Profile = newProfile.extend({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  /** The correction of the formula's maintenance accepted from the real expenditure, in kcal a day; null for none (`Expenditure`). */
  expenditureCorrectionKcal: z.number().int().nullable(),
  /**
   * The newest weight is at or under the weight the profile works towards
   * while its pace still loses, and its target comes of that pace: the
   * dashboard offers to keep the weight (`POST /profiles/:id/keep-weight`).
   */
  targetWeightReached: z.boolean(),
  /** The day until which that offer is put off ("Nie teraz"); null when it is not. */
  targetReachedLaterUntil: CalendarDay.nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type Profile = z.infer<typeof Profile>;
