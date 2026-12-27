// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type CalorieCalculation,
  type CaloriePreview,
  type CaloriePreviewRequest,
  Cuisine,
  dayAfter,
  type MacroSplit,
  PACES_OF_LOSS,
  PROTEIN_PER_KG,
  proteinPerKgThatFits,
  SPLIT_SHARE_LIMITS,
  type Profile,
  type ProfileInput,
  type ProfilePatch,
  ProfilePreferences,
  type LabelLimits,
  NO_LABEL_LIMITS,
  type ProfilePreferencesPatch,
  type ProfileUpdate,
  TARGET_REACHED_LATER_DAYS,
  WeightReminderCadence,
} from '@diet-app/shared';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { holdAccount } from '../common/hold.js';
import { storedKindLimits } from '../common/stored-kind-limits.js';
import { labelLimitsOf } from '../common/label-limits.js';
import {
  storedMacroGrams,
  storedMacroKinds,
  storedSplit,
  storedWeekKinds,
} from '../common/stored-split.js';
import { refuseUnderLeast } from '../common/typed-target.js';
import type { Env } from '../config/env.js';
import {
  calculateCalories,
  energyShares,
  ownSplit,
  proteinKcalOf,
  sharesOf,
  wholePercent,
} from '../engine/index.js';
import { MealPlansService } from '../meal-plans/meal-plans.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { forgetLender, settleHouseholds } from '../shopping-lists/shopping-lists.service.js';
import { calorieInputOf, type CalorieProfile } from './calorie-input.js';
import { limitsSwitchedOn } from './diet-limits.js';
import { noteTarget, targetOf } from './profile-targets.js';

type WeeklyTarget = '0.25' | '0.5' | '0.75' | '1.0' | null;

/**
 * Refuse a typed target under the least this body may type, where the request
 * changes it: a request that resends a target kept from before that least, or
 * changes the body under it, is not refused for it.
 */
function refuseTargetUnderLeast(
  profile: CalorieProfile,
  before?: { manualCalorieTarget: number | null },
): void {
  const typed = profile.manualCalorieTarget;
  if (typed === null || typed === before?.manualCalorieTarget) return;
  refuseUnderLeast(
    typed,
    calculateCalories(calorieInputOf(profile)).leastTypedTarget,
    'manualCalorieTarget',
  );
}

/**
 * Refuse grams that stand set anew outside the body's bounds: protein per kilogram of the weight inside
 * `PROTEIN_PER_KG`, protein and fat each at least their least share of the energy the grams come to
 * (`SPLIT_SHARE_LIMITS`), and that energy at least what this body may type (`leastTypedTarget`). Each bound is named in
 * grams, or the energy in kcal, for the client to word. Grams resent as the profile keeps them are not refused: a later
 * weight that takes them outside leaves them standing, and the profile says so (`CalorieCalculation.grams`).
 */
function refuseGrams(profile: CalorieProfile, before?: { macroGrams: unknown }): void {
  const grams = storedMacroGrams(profile.macroGrams);
  if (!grams) return;
  const kept = before !== undefined ? storedMacroGrams(before.macroGrams) : null;
  if (
    kept &&
    kept.protein === grams.protein &&
    kept.fat === grams.fat &&
    kept.carbs === grams.carbs
  )
    return;
  const issues: Record<string, unknown>[] = [];
  const bound = (path: string, code: 'too_small' | 'too_big', grams: number) =>
    issues.push({
      path,
      message: `${code === 'too_small' ? 'At least' : 'At most'} ${grams} g at this weight and these grams.`,
      code,
      ...(code === 'too_small' ? { minimum: grams } : { maximum: grams }),
      inclusive: true,
    });
  // Protein: per kilogram, and a tenth of the energy of the three; fat: three twentieths of it.
  const proteinShare = SPLIT_SHARE_LIMITS.protein.min / 100;
  const fatShare = SPLIT_SHARE_LIMITS.fat.min / 100;
  const proteinLeast = Math.max(
    Math.ceil(PROTEIN_PER_KG.min * profile.weightKg - 1e-9),
    Math.ceil((proteinShare * (grams.fat * 9 + grams.carbs * 4)) / (4 * (1 - proteinShare)) - 1e-9),
  );
  const proteinMost = Math.floor(PROTEIN_PER_KG.max * profile.weightKg + 1e-9);
  const fatLeast = Math.ceil(
    (fatShare * (grams.protein * 4 + grams.carbs * 4)) / (9 * (1 - fatShare)) - 1e-9,
  );
  if (grams.protein < proteinLeast) bound('macroGrams.protein', 'too_small', proteinLeast);
  else if (grams.protein > proteinMost) bound('macroGrams.protein', 'too_big', proteinMost);
  if (grams.fat < fatLeast) bound('macroGrams.fat', 'too_small', fatLeast);
  const least = calculateCalories({
    ...calorieInputOf(profile),
    macroGrams: null,
  }).leastTypedTarget;
  const energy = Math.round(grams.protein * 4 + grams.fat * 9 + grams.carbs * 4);
  if (energy < least)
    issues.push({
      path: 'macroGrams',
      message: `The least calorie target this body may be given is ${least} kcal.`,
      code: 'too_small',
      minimum: least,
      inclusive: true,
    });
  if (issues.length === 0) return;
  throw new BadRequestException({
    statusCode: 400,
    error: 'VALIDATION_FAILED',
    message: 'Request payload failed validation.',
    issues,
  });
}

@Injectable()
export class ProfilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly mealPlans: MealPlansService,
  ) {}

  /**
   * A change of the allergens, foods or diet of a profile goes through its plans made together: from today, the
   * toppings its plate may no longer be given come off and the days are sized again, which their history says.
   */
  private async refreshJointPlans(profileId: string, clientToday: string | null): Promise<void> {
    const today = clientToday ?? new Date().toISOString().slice(0, 10);
    const plans = await this.prisma.mealPlan.findMany({
      where: {
        profileId,
        jointPlanId: { not: null },
        days: { some: { date: { gte: new Date(today) } } },
      },
      select: { id: true },
    });
    for (const plan of plans) await this.mealPlans.resizeFrom(plan.id, today, 'preferences');
  }

  async list(userId: string): Promise<Profile[]> {
    const rows = await this.prisma.profile.findMany({
      where: { userId },
      include: { preferences: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => this.toDto(r));
  }

  async get(userId: string, id: string): Promise<Profile> {
    return this.toDto(await this.load(userId, id));
  }

  async create(
    userId: string,
    input: ProfileInput,
    clientToday: string | null = null,
  ): Promise<Profile> {
    refuseHeldProtein({ ...input, expenditureCorrectionKcal: null });
    refuseTargetUnderLeast({ ...input, expenditureCorrectionKcal: null });
    refuseGrams({ ...input, expenditureCorrectionKcal: null });
    // A profile made on keto or low-carb starts with its limits of fibre and saturated fat on.
    const labelLimits = {
      ...input.preferences.labelLimits,
      ...limitsSwitchedOn(
        null,
        input.dietType,
        input.preferences.labelLimits,
        () => targetOf({ ...input, expenditureCorrectionKcal: null }).calories,
      ),
    };
    const row = await this.prisma.$transaction(async (tx) => {
      await holdAccount(tx, userId);
      // The instance's own number. An account that holds more than a lowered number keeps what it has.
      const most = this.config.get('MAX_PROFILES_PER_ACCOUNT', { infer: true });
      const count = await tx.profile.count({ where: { userId } });
      if (count >= most) {
        throw new ConflictException({
          error: 'PROFILE_LIMIT_REACHED',
          message: `An account can have at most ${most} profiles on this instance. Delete one to add another.`,
        });
      }
      const made = await tx.profile.create({
        data: {
          userId,
          name: input.name,
          age: input.age,
          sex: input.sex,
          heightCm: input.heightCm,
          weightKg: input.weightKg,
          targetWeightKg: input.targetWeightKg,
          targetWeightBy: input.targetWeightBy === null ? null : new Date(input.targetWeightBy),
          waterTargetMl: input.waterTargetMl,
          waterTracking: input.waterTracking,
          activityLevel: input.activityLevel,
          dietType: input.dietType,
          weeklyLossTarget: input.weeklyLossTarget,
          manualCalorieTarget: input.manualCalorieTarget,
          customMacroSplit: input.customMacroSplit ?? Prisma.JsonNull,
          customProteinPerKg: input.customProteinPerKg,
          macroGrams: input.macroGrams ?? Prisma.JsonNull,
          macroKinds: input.macroKinds ?? Prisma.JsonNull,
          weekKinds: input.weekKinds ?? Prisma.JsonNull,
          mealCount: input.mealCount,
          mealShares: input.mealShares,
          weightReminderCadence: input.weightReminderCadence,
          cookingReminders: input.cookingReminders,
          waterReminders: input.waterReminders,
          diaryReminders: input.diaryReminders,
          diaryReminderHour: input.diaryReminderHour,
          diaryOnly: input.diaryOnly,
          preferences: { create: preferenceColumns({ ...input.preferences, labelLimits }) },
        },
        include: { preferences: true },
      });
      // What it aims at from its first day.
      await noteTarget(tx, made.id, clientToday);
      return made;
    });
    return this.toDto(row);
  }

  /**
   * Change some preferences of a profile. A profile gets its preferences
   * when it is made; one from before that was so gets them here, with what a
   * new profile starts with for the parts the change does not name.
   */
  async patchPreferences(
    userId: string,
    id: string,
    patch: ProfilePreferencesPatch,
    /** The client's day: the profile's plans made together change from it on. */
    clientToday: string | null = null,
  ): Promise<Profile> {
    await this.load(userId, id);
    const row = await this.prisma.profile.update({
      where: { id },
      data: {
        preferences: {
          upsert: {
            create: preferenceColumns(
              ProfilePreferences.parse({
                ...patch,
                labelLimits: { ...NO_LABEL_LIMITS, ...patch.labelLimits },
              }),
            ),
            update: preferenceColumns(patch),
          },
        },
      },
      include: { preferences: true },
    });
    if (
      patch.allergens !== undefined ||
      patch.excludedIngredientIds !== undefined ||
      patch.dislikedIngredientIds !== undefined
    )
      await this.refreshJointPlans(id, clientToday);
    return this.toDto(row);
  }

  async update(
    userId: string,
    id: string,
    input: ProfileUpdate,
    clientToday: string | null = null,
  ): Promise<Profile> {
    const before = await this.load(userId, id);
    // Grams that stand, left out by a client from before them, stay as they are.
    const macroGrams = input.macroGrams === undefined ? before.macroGrams : input.macroGrams;
    refuseHeldProtein({ ...before, ...input, macroGrams }, before);
    refuseTargetUnderLeast({ ...before, ...input, macroGrams }, before);
    refuseGrams({ ...before, ...input, macroGrams }, before);
    // A move into keto or low-carb switches on the limits of fibre and saturated fat the profile has not set: those
    // the request sends, or those the profile keeps where a client of before sends none.
    const limits = input.preferences.labelLimits ?? labelLimitsOf(before.preferences);
    const switched = limitsSwitchedOn(
      before.dietType,
      input.dietType,
      limits,
      () => targetOf({ ...before, ...input, macroGrams }).calories,
    );
    const preferences =
      input.preferences.labelLimits !== undefined || Object.keys(switched).length > 0
        ? { ...input.preferences, labelLimits: { ...limits, ...switched } }
        : input.preferences;
    const row = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.profile.update({
        where: { id },
        data: {
          name: input.name,
          age: input.age,
          sex: input.sex,
          heightCm: input.heightCm,
          weightKg: input.weightKg,
          targetWeightKg: input.targetWeightKg,
          // Left out by a client from before the day of the target weight, it stays as it is.
          ...(input.targetWeightBy === undefined
            ? {}
            : {
                targetWeightBy:
                  input.targetWeightBy === null ? null : new Date(input.targetWeightBy),
              }),
          // Left out by a client from before the target of water, it stays as it is.
          ...(input.waterTargetMl === undefined ? {} : { waterTargetMl: input.waterTargetMl }),
          ...(input.waterTracking === undefined ? {} : { waterTracking: input.waterTracking }),
          activityLevel: input.activityLevel,
          dietType: input.dietType,
          weeklyLossTarget: input.weeklyLossTarget,
          manualCalorieTarget: input.manualCalorieTarget,
          customMacroSplit: input.customMacroSplit ?? Prisma.JsonNull,
          customProteinPerKg: input.customProteinPerKg,
          mealCount: input.mealCount,
          // Left out by a client from before the shares of the meals, they stay as they are.
          ...(input.mealShares === undefined ? {} : { mealShares: input.mealShares }),
          weightReminderCadence: input.weightReminderCadence,
          // Left out by a client from before the reminders, they stay as they are.
          ...(input.cookingReminders === undefined
            ? {}
            : { cookingReminders: input.cookingReminders }),
          ...(input.waterReminders === undefined ? {} : { waterReminders: input.waterReminders }),
          // Left out by a client from before the diary's reminder, it stays as it is.
          ...(input.diaryReminders === undefined ? {} : { diaryReminders: input.diaryReminders }),
          ...(input.diaryReminderHour === undefined
            ? {}
            : { diaryReminderHour: input.diaryReminderHour }),
          // Left out by a client from before keeping the diary alone, it stays as it is.
          ...(input.diaryOnly === undefined ? {} : { diaryOnly: input.diaryOnly }),
          ...(input.macroGrams === undefined
            ? {}
            : { macroGrams: input.macroGrams ?? Prisma.JsonNull }),
          // Left out by a client from before the kinds of the macros, they stay as they are.
          ...(input.macroKinds === undefined
            ? {}
            : { macroKinds: input.macroKinds ?? Prisma.JsonNull }),
          // So does the week, left out by a client from before it.
          ...(input.weekKinds === undefined
            ? {}
            : { weekKinds: input.weekKinds ?? Prisma.JsonNull }),
          preferences: {
            upsert: {
              create: preferenceColumns(preferences),
              update: preferenceColumns(preferences),
            },
          },
        },
        include: { preferences: true },
      });
      await noteTarget(tx, id, clientToday);
      return changed;
    });
    const other = (list: 'allergens' | 'excludedIngredientIds' | 'dislikedIngredientIds') =>
      [...input.preferences[list]].sort().join() !==
      [...(before.preferences?.[list] ?? [])].sort().join();
    if (
      input.dietType !== before.dietType ||
      other('allergens') ||
      other('excludedIngredientIds') ||
      other('dislikedIngredientIds')
    )
      await this.refreshJointPlans(id, clientToday);
    return this.toDto(row);
  }

  /**
   * Change some parts of a profile: what the patch names, and nothing else.
   * Its preferences stay as they are, so a change of the profile sent while
   * another of its preferences was on its way takes nothing back. The profile
   * it makes is held to what a whole one is: on the custom diet it has its
   * split. A client of before may still send its word about the risk of
   * losing weight: it is taken and ignored.
   */
  async patch(
    userId: string,
    id: string,
    patch: ProfilePatch,
    clientToday: string | null = null,
  ): Promise<Profile> {
    const before = await this.load(userId, id);
    const after = {
      dietType: patch.dietType ?? before.dietType,
      customMacroSplit:
        patch.customMacroSplit !== undefined
          ? patch.customMacroSplit
          : storedSplit(before.customMacroSplit),
      age: patch.age ?? before.age,
      heightCm: patch.heightCm ?? before.heightCm,
      weightKg: patch.weightKg ?? before.weightKg,
    };
    // A change that names the split without protein per kilogram is of the split's way: a client
    // that knows only the split says the whole of what the custom diet aims at.
    const customProteinPerKg =
      patch.customProteinPerKg !== undefined
        ? patch.customProteinPerKg
        : patch.customMacroSplit !== undefined
          ? null
          : before.customProteinPerKg;
    // So is it of grams that stand: a client that names the split without them leaves them.
    const macroGrams =
      patch.macroGrams !== undefined
        ? patch.macroGrams
        : patch.customMacroSplit !== undefined
          ? null
          : storedMacroGrams(before.macroGrams);
    if (after.dietType === 'custom' && after.customMacroSplit === null && macroGrams === null)
      throw new BadRequestException({
        statusCode: 400,
        error: 'VALIDATION_FAILED',
        message: 'Request payload failed validation.',
        issues: [
          {
            path: 'customMacroSplit',
            message: 'The custom diet needs its split of protein, fat and carbohydrate.',
            code: 'custom',
          },
        ],
      });
    refuseHeldProtein(
      {
        ...before,
        ...patch,
        customMacroSplit: after.customMacroSplit,
        customProteinPerKg,
        macroGrams,
      },
      before,
    );
    // The kinds of the macros and the week change no figure of the base: each goes to its JSON column alone, whose null
    // is written as such.
    const {
      customMacroSplit,
      macroGrams: namedGrams,
      macroKinds,
      weekKinds,
      targetWeightBy,
      ...parts
    } = patch;
    // A client of before may still send its word about the risk of losing weight: it is no part of the profile.
    delete parts.acknowledgeRisk;
    refuseTargetUnderLeast(
      {
        ...before,
        ...parts,
        customMacroSplit: after.customMacroSplit,
        customProteinPerKg,
        macroGrams,
      },
      before,
    );
    refuseGrams(
      {
        ...before,
        ...parts,
        customMacroSplit: after.customMacroSplit,
        customProteinPerKg,
        macroGrams,
      },
      before,
    );
    // A move into keto or low-carb switches on the limits of fibre and saturated fat the profile has not set.
    const switched = limitsSwitchedOn(
      before.dietType,
      after.dietType,
      labelLimitsOf(before.preferences),
      () =>
        targetOf({
          ...before,
          ...parts,
          customMacroSplit: after.customMacroSplit,
          customProteinPerKg,
          macroGrams,
        }).calories,
    );
    const row = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.profile.update({
        where: { id },
        data: {
          ...parts,
          ...(customMacroSplit === undefined
            ? {}
            : { customMacroSplit: customMacroSplit ?? Prisma.JsonNull }),
          // Named by themselves, or with the split alone, which they follow; else as they are now, not as they were read.
          ...(patch.customProteinPerKg === undefined && customMacroSplit === undefined
            ? {}
            : { customProteinPerKg }),
          ...(namedGrams === undefined && customMacroSplit === undefined
            ? {}
            : { macroGrams: macroGrams ?? Prisma.JsonNull }),
          ...(macroKinds === undefined ? {} : { macroKinds: macroKinds ?? Prisma.JsonNull }),
          ...(weekKinds === undefined ? {} : { weekKinds: weekKinds ?? Prisma.JsonNull }),
          // The day of the target weight is written as a day of the calendar.
          ...(targetWeightBy === undefined
            ? {}
            : { targetWeightBy: targetWeightBy === null ? null : new Date(targetWeightBy) }),
          ...(Object.keys(switched).length > 0
            ? {
                preferences: {
                  upsert: {
                    create: preferenceColumns(
                      ProfilePreferences.parse({
                        labelLimits: { ...NO_LABEL_LIMITS, ...switched },
                      }),
                    ),
                    update: switched,
                  },
                },
              }
            : {}),
        },
        include: { preferences: true },
      });
      await noteTarget(tx, id, clientToday);
      return changed;
    });
    if (after.dietType !== before.dietType) await this.refreshJointPlans(id, clientToday);
    return this.toDto(row);
  }

  /**
   * Keep the weight once the target weight is reached: the pace becomes
   * keeping the weight, and the offer goes. A running plan then says that the
   * profile's target moved, and offers it from today.
   */
  async keepWeight(userId: string, id: string, today: string | null = null): Promise<Profile> {
    await this.load(userId, id);
    const row = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.profile.update({
        where: { id },
        data: { weeklyLossTarget: null, targetReachedLaterUntil: null },
        include: { preferences: true },
      });
      await noteTarget(tx, id, today);
      return changed;
    });
    return this.toDto(row);
  }

  /** Put the offer to keep the weight off for `TARGET_REACHED_LATER_DAYS` days from `today`, the client's day. */
  async putOffKeepingWeight(userId: string, id: string, today: string | null): Promise<Profile> {
    await this.load(userId, id);
    const from = today ?? new Date().toISOString().slice(0, 10);
    const row = await this.prisma.profile.update({
      where: { id },
      data: { targetReachedLaterUntil: new Date(dayAfter(from, TARGET_REACHED_LATER_DAYS)) },
      include: { preferences: true },
    });
    return this.toDto(row);
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.load(userId, id);
    // The profile takes its plans and their lists with it, and the household
    // lists they were parts of their parts: one left with a single part is
    // that plan's list alone. What those lists and the profile's pantry were
    // counted on for in each other's is settled first.
    await this.prisma.$transaction(async (tx) => {
      const parts = await tx.shoppingList.findMany({
        where: { plan: { profileId: id }, householdId: { not: null } },
        select: { householdId: true },
      });
      await forgetLender(tx, id);
      // A plan made together with one of the profile's leaves the other a plan of its own.
      await tx.jointPlan.deleteMany({ where: { plans: { some: { profileId: id } } } });
      await tx.profile.delete({ where: { id } });
      await settleHouseholds(
        tx,
        parts.map((part) => part.householdId!),
      );
    });
  }

  /** Deterministic calorie/macro calculation for a profile. */
  async calories(userId: string, id: string): Promise<CalorieCalculation> {
    return calculateCalories(calorieInputOf(await this.load(userId, id)));
  }

  /**
   * The same calculation for figures somebody typed, and for the same body at
   * each pace of loss: nothing is read from a profile and nothing is kept.
   */
  previewCalories(typed: CaloriePreviewRequest): CaloriePreview {
    const body = {
      age: typed.age,
      sex: typed.sex,
      heightCm: typed.heightCm,
      weightKg: typed.weightKg,
      activityLevel: typed.activityLevel,
      dietType: typed.dietType,
      customMacroSplit: sharesOf(typed.customMacroSplit),
      customProteinPerKg: typed.customProteinPerKg,
      expenditureCorrection: typed.expenditureCorrection,
    };
    return {
      calculation: calculateCalories({
        ...body,
        weeklyLossTarget: typed.weeklyLossTarget,
        manualCalorieTarget: typed.manualCalorieTarget,
        macroGrams: typed.macroGrams,
      }),
      // Each pace as it would be: grams that stand, like a typed target, would be the same at every pace.
      paces: PACES_OF_LOSS.map((pace) =>
        calculateCalories({
          ...body,
          weeklyLossTarget: pace,
          manualCalorieTarget: null,
          macroGrams: null,
        }),
      ),
    };
  }

  private async load(userId: string, id: string) {
    const row = await this.prisma.profile.findUnique({
      where: { id },
      include: { preferences: true },
    });
    if (!row || row.userId !== userId)
      throw new NotFoundException({ error: 'PROFILE_NOT_FOUND', message: 'Profile not found.' });
    return row;
  }

  /** Maps a Prisma row (+ preferences) to the shared Profile contract. */
  private toDto(row: {
    id: string;
    userId: string;
    name: string;
    age: number;
    sex: Profile['sex'];
    heightCm: number;
    weightKg: number;
    targetWeightKg: number | null;
    targetWeightBy: Date | null;
    waterTargetMl: number | null;
    waterTracking: boolean;
    expenditureCorrectionKcal: number | null;
    targetReachedLaterUntil: Date | null;
    activityLevel: Profile['activityLevel'];
    dietType: Profile['dietType'];
    weeklyLossTarget: string | null;
    manualCalorieTarget: number | null;
    customMacroSplit: unknown;
    customProteinPerKg: number | null;
    macroGrams: unknown;
    macroKinds: unknown;
    weekKinds: unknown;
    mealCount: number;
    mealShares: boolean;
    weightReminderCadence: string;
    cookingReminders: boolean;
    waterReminders: boolean;
    diaryReminders: boolean;
    diaryReminderHour: number;
    diaryOnly: boolean;
    createdAt: Date;
    updatedAt: Date;
    preferences: {
      favoriteIngredientIds: string[];
      excludedIngredientIds: string[];
      allergens: string[];
      dislikedIngredientIds: string[];
      preferredCuisines: string[];
      maxConsecutiveDaysSameMeal: number;
      maxTimesPerWeekSameMeal: number;
      maxMealsPerDaySameKind: number | null;
      maxMealsPerWeekSameKind: number | null;
      kindLimits: unknown;
      inventoryBiasResetEvery: number;
      saltAtMost: number | null;
      fiberAtLeast: number | null;
      saturatedFatAtMost: number | null;
      sugarsAtMost: number | null;
      meatlessBreakfasts: boolean;
      sweetBreakfasts: boolean;
    } | null;
  }): Profile {
    return {
      id: row.id,
      userId: row.userId,
      name: row.name,
      age: row.age,
      sex: row.sex,
      heightCm: row.heightCm,
      weightKg: row.weightKg,
      targetWeightKg: row.targetWeightKg,
      targetWeightBy: row.targetWeightBy ? row.targetWeightBy.toISOString().slice(0, 10) : null,
      waterTargetMl: row.waterTargetMl,
      waterTracking: row.waterTracking,
      expenditureCorrectionKcal: row.expenditureCorrectionKcal,
      // The newest weight came down to the one worked towards, and the pace that loses still sets the target.
      targetWeightReached:
        row.targetWeightKg !== null &&
        row.weightKg <= row.targetWeightKg &&
        row.weeklyLossTarget !== null &&
        row.manualCalorieTarget === null &&
        storedMacroGrams(row.macroGrams) === null,
      targetReachedLaterUntil: row.targetReachedLaterUntil
        ? row.targetReachedLaterUntil.toISOString().slice(0, 10)
        : null,
      activityLevel: row.activityLevel,
      dietType: row.dietType,
      weeklyLossTarget: row.weeklyLossTarget as WeeklyTarget,
      manualCalorieTarget: row.manualCalorieTarget,
      mealCount: row.mealCount,
      mealShares: row.mealShares,
      weightReminderCadence: WeightReminderCadence.parse(row.weightReminderCadence),
      cookingReminders: row.cookingReminders,
      waterReminders: row.waterReminders,
      diaryReminders: row.diaryReminders,
      diaryReminderHour: row.diaryReminderHour,
      diaryOnly: row.diaryOnly,
      customMacroSplit: splitAsItComesOut(row),
      customProteinPerKg: row.customProteinPerKg,
      macroGrams: storedMacroGrams(row.macroGrams),
      macroKinds: storedMacroKinds(row.macroKinds),
      weekKinds: storedWeekKinds(row.weekKinds),
      preferences: {
        favoriteIngredientIds: row.preferences?.favoriteIngredientIds ?? [],
        excludedIngredientIds: row.preferences?.excludedIngredientIds ?? [],
        allergens: (row.preferences?.allergens ?? []) as Profile['preferences']['allergens'],
        dislikedIngredientIds: row.preferences?.dislikedIngredientIds ?? [],
        preferredCuisines: (row.preferences?.preferredCuisines ?? []).filter(
          (kept): kept is Cuisine => Cuisine.safeParse(kept).success,
        ),
        maxConsecutiveDaysSameMeal: row.preferences?.maxConsecutiveDaysSameMeal ?? 2,
        maxTimesPerWeekSameMeal: row.preferences?.maxTimesPerWeekSameMeal ?? 3,
        maxMealsPerDaySameKind: row.preferences?.maxMealsPerDaySameKind ?? null,
        maxMealsPerWeekSameKind: row.preferences?.maxMealsPerWeekSameKind ?? null,
        kindLimits: storedKindLimits(row.preferences?.kindLimits),
        inventoryBiasResetEvery: row.preferences?.inventoryBiasResetEvery ?? 5,
        labelLimits: labelLimitsOf(row.preferences),
        meatlessBreakfasts: row.preferences?.meatlessBreakfasts ?? false,
        sweetBreakfasts: row.preferences?.sweetBreakfasts ?? false,
      },
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

/**
 * Preferences as their row keeps them: the limits of a label in columns of their own. Limits that
 * are left out are left as they are.
 */
function preferenceColumns<T extends { labelLimits?: Partial<LabelLimits> }>(
  preferences: T,
): Omit<T, 'labelLimits'> & Partial<LabelLimits> {
  const { labelLimits, ...rest } = preferences;
  return { ...rest, ...labelLimits };
}

/** What a profile's target and its custom diet's split are worked out from. */
type OwnSplitOf = CalorieProfile;

/**
 * The custom diet's split of a profile at its target, as whole per cent: the
 * split as it is, or, where protein is per kilogram, what that and the
 * split's fat come to, or the shares of grams that stand. A client that reads
 * the split alone is shown it.
 */
function splitAsItComesOut(profile: OwnSplitOf): MacroSplit | null {
  const grams = storedMacroGrams(profile.macroGrams);
  if (grams && profile.dietType === 'custom')
    return wholePercent(energyShares(grams)!) as MacroSplit;
  const split = storedSplit(profile.customMacroSplit);
  if (!split || profile.customProteinPerKg == null) return split;
  const target = calculateCalories({ ...calorieInputOf(profile), dietType: 'custom' }).dailyTarget;
  const own = ownSplit(
    sharesOf(split)!,
    proteinKcalOf(profile.customProteinPerKg, profile.weightKg),
    target,
  );
  return wholePercent(own.shares) as MacroSplit;
}

/**
 * Refuse protein per kilogram that, at the profile's target and weight, puts
 * a share of the day outside the limits of a split: the form says which grams
 * fit, here they are named for a client that sent others. Only targets set
 * anew are refused, protein per kilogram or the share of fat it goes with, as
 * they are on a new profile or differ from those of the profile `before` the
 * change. Later, a weight or a target that takes them outside holds protein
 * at the limit, and the profile says so (`customSplitHeld`).
 */
function refuseHeldProtein(profile: OwnSplitOf, before?: OwnSplitOf): void {
  const split = storedSplit(profile.customMacroSplit);
  if (!split || profile.customProteinPerKg == null) return;
  const kept =
    before !== undefined &&
    before.customProteinPerKg === profile.customProteinPerKg &&
    storedSplit(before.customMacroSplit)?.fat === split.fat;
  if (kept) return;
  const target = calculateCalories({ ...calorieInputOf(profile), dietType: 'custom' }).dailyTarget;
  const asked = proteinKcalOf(profile.customProteinPerKg, profile.weightKg);
  if (!ownSplit(sharesOf(split)!, asked, target).held) return;
  const fits = proteinPerKgThatFits(split.fat / 100, target, profile.weightKg);
  throw new BadRequestException({
    statusCode: 400,
    error: 'VALIDATION_FAILED',
    message: 'Request payload failed validation.',
    issues: [
      {
        path: 'customProteinPerKg',
        message: fits
          ? `At this target and weight protein per kilogram fits from ${fits.from} to ${fits.to} g.`
          : 'At this target, weight and share of fat no protein per kilogram keeps every share inside its limits.',
        code: 'custom',
      },
    ],
  });
}
