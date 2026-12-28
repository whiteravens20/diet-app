// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  dayAfter,
  fitsDiet,
  FROZEN_KEEPS_DAYS,
  KCAL_PER_GRAM,
  MAX_DIARY_ENTRIES_KEPT,
  MAX_MEALS_ON_A_PLAN_DAY,
  PlanOptions,
  TARGET_MOVED_LEAST_KCAL,
  type AddCustomMealRequest,
  type CookingChange,
  type DayEventCause,
  type EatenPantries,
  type EatenPantry,
  type DayHistory,
  type DiaryEntry,
  type KeepDayRequest,
  type KeepFrozenRequest,
  type KeepLeftRequest,
  type Locale,
  type ChangedPlan,
  type MacroKinds,
  type MealPlan,
  type MealPlanDay,
  type MealPlanPage,
  type MealPlanSummary,
  type MealType,
  type PlanListQuery,
  type PlannedMeal,
  type PlanPacks,
  type RebalanceChange,
  type RebalanceRequest,
  type RebalanceResult,
  type Sex,
  type UndoSwapRequest,
} from '@diet-app/shared';
import {
  estimatedMacros,
  fitServings,
  proteinKcalOf,
  safetyFloor,
  macroSplitOf,
  macrosOfShares,
  onTarget,
  rebalanceDays,
  REBALANCE_TOLERANCE,
  sizeDay,
  sizeInProportion,
  topAndSizeDay,
  plateDay,
  withPlates,
  BAND_CARB_TOPPINGS,
  bandTopAndSize,
  banded,
  type BandLimits,
  type RebalanceMeal,
  type ToppingChoice,
  type ToppingOption,
} from '../engine/index.js';
import { portionsOf, portionsUpTo } from '@diet-app/shared/portions';
import { kindsOfDays } from '../profiles/profile-targets.js';
import { SERVING_MAX, SERVING_MIN } from '../engine/optimizer.js';
import {
  heldSplitOf,
  storedMacroGrams,
  storedMacroKinds,
  storedPlanGrams,
  storedPlanSplit,
  storedProteinGrams,
  storedSplit,
  storedWeekKinds,
} from '../common/stored-split.js';
import type { Env } from '../config/env.js';
import { kitchenFreezes, levelOf } from '../engine/waste-levels.js';
import {
  assertRoomInPantry,
  assertWithinCeiling,
  lockPantry,
  newParcels,
} from '../inventory/pantry-store.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toPlannedIngredients, toRecipeDto, type RecipeLine } from '../recipes/recipes.service.js';
import {
  toppingAskOfDay,
  toppingFiguresOf,
  toppingFoodsOf,
  toppingOptionsOf,
  type ToppingFoods,
} from './toppings-store.js';
import {
  cookingsOf,
  onDaysOf,
  packedMealsOf,
  planPacks,
  type FreezerNow,
  type FrozenRow,
  type LooseBuy,
  type PackedLine,
  type PackedMeal,
} from './plan-menu.js';
import { looseBuys, ownedFreezer, thawOf, type LooseRow } from './plan-packs-store.js';
import { pinsOf, thawAnswersOf, type ThawAnswerRow } from '../thaw/thaw-store.js';
import {
  dateAfter,
  givesALeftover,
  leftoverDays,
  leftoverOfferOf,
  nextDayOf,
  nextDaysOf,
  type NextDay,
} from './leftovers.js';
import {
  freezerOf,
  oneFreezer,
  shownReport,
  StoredReport,
  withMealOutside,
  type Freezer,
} from './generation-report.js';
import { LINES_OF_KINDS, readPlanLimits } from './plan-limits.js';
import { writeOnce } from '../common/idempotency.js';
import { labelLimitsOf, type LabelLimitColumns } from '../common/label-limits.js';
import {
  averageLabel,
  knownFiber,
  labelFiber,
  labelNotes,
  roundLabel,
  storedTotals,
  sugarsAndSalt,
  sumLabels,
} from '../engine/label-totals.js';
import { countedCarbsOf, countedMacros, energyShares } from '../engine/nutrition.js';
import { ingredientEaten, productEaten } from '../diary/chosen-food.js';
import {
  aimOfDay,
  judgeOfDay,
  judgeOn,
  sizingOfDay,
  keepsOnTarget,
  averageDay,
  customMacros,
  dayAsItStands,
  dayMealCount,
  isoDate,
  isSkipped,
  macrosOff,
  MADE_LAST,
  mealLabel,
  mealNutrition,
  mealRank,
  type MealRow,
  parseDayOverrides,
  planMealCount,
  planOfDay,
  planSettingsOff,
  plateAsJson,
  plateOfMeal,
  plateShare,
  proteinShortOf,
  restsAsJson,
  restsOf,
  settleNewRecipes,
  sharesOfPlanDay,
  shownTargetOfDay,
  standingOf,
  type StoredPlate,
  storedPlateOf,
  sumNutrition,
  targetOfPlanDay,
  whyMacrosOff,
} from './plan-days.js';
import {
  changeAnswerOf,
  platesBefore,
  PLAN_UNDONE_COLUMNS,
  UNDONE_COLUMNS,
  type StoredUndo,
} from './day-events.js';
import {
  heldAtPots,
  keepHeld,
  keepPots,
  leftoversGiven,
  potRest,
  potScale,
  potsOf,
  potsOfPlan,
  type GivenLeftover,
  type Pot,
} from './pots.js';
import { dayHistoryOf, wholeUndoOf } from './day-history.js';
import { plateDishesOf } from './plates-store.js';
import { planBaseOf, type BaseProfile } from './plan-base.js';
import { daysTheWeekMoves, planWeeks } from './plan-weeks.js';
import {
  lockStockRows,
  releasePlanLists,
  settleHouseholds,
} from '../shopping-lists/shopping-lists.service.js';
import { diaryDays, diaryOfDays, diaryOfPlans, type DiaryOnDay } from '../diary/diary-days.js';
import { diaryMealOf, eatenMeals, entryOfEaten } from '../diary/eaten-meals.js';
import {
  eatenPantries,
  eatenPantry,
  giveBackEaten,
  listCovers,
  readLedger,
  storedLedger,
  takeEaten,
  takeEatenTogether,
  type Eating,
} from '../inventory/eaten-pantry.js';
import { mealEaten } from './meal-eaten.js';
import { holdProfile } from '../common/hold.js';
import { entriesOfDays } from '../diary/diary-entries.js';
import { readDiaryReminder } from '../notifications/diary-reminder.service.js';
import {
  claimAt,
  holdDays,
  keepBeforeSizing,
  linkAgain,
  noteSizing,
  type NotedLink,
  planChangedMeanwhile,
  sizeOtherDaysWith,
  whenWritten,
  writePlan,
  writePlans,
} from './plan-write.js';
import {
  CANDIDATE,
  dislikedIn,
  restrictionsFor,
  violations,
  type Candidate,
  type Restrictions,
} from './eligibility.js';
import {
  pieceFactorOf,
  pieceUsesOf,
  piecedDays,
  keepPieces,
  selfContained,
  usesOfPlans,
  WHOLE_LINES,
  type PieceUses,
} from './whole-pieces-store.js';

/**
 * Reading a plan, and what changes a meal without choosing another recipe: a
 * meal of the user's own, what was eaten, the rebalance. Making a plan is
 * `PlanGenerationService`; swaps are `MealSwapService` and
 * `IngredientSwapService`.
 */
@Injectable()
export class MealPlansService {
  private readonly logger = new Logger('MealPlans');

  /** The server's own day, for a request that names none; replaceable in a test. */
  today: () => string = () => isoDate(new Date());

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {
    // A day whose rests of packs a write moved, which the write did not size, is brought back to its target, unless the
    // user's own choice holds its portions.
    sizeOtherDaysWith(async (tx, dayId, today, moved) => {
      const day = await tx.mealPlanDay.findUnique({
        where: { id: dayId },
        select: { planId: true, keptChoice: true },
      });
      if (!day || day.keptChoice !== null) return null;
      const summary = await this.sizeAroundRests(dayId, tx, today, moved);
      return summary && { planId: day.planId, summary };
    });
  }

  /**
   * Delete a plan and everything under it (days, meals, shopping lists cascade). What was eaten from it is
   * the person's and stays: each meal marked eaten is written into the diary as an entry of its day and
   * time of day, with the figures the day counted for it and named in the language of the request, so
   * that the day reads the same after the removal as before. A day those entries would take over
   * `MAX_DIARY_ENTRIES_KEPT` refuses the removal, 409 `PLAN_DIARY_FULL` with that day.
   */
  async remove(
    userId: string,
    locale: Locale,
    planId: string,
    /** The client's day: what was obtained for its meals not eaten from then on goes back into the pantry. */
    clientToday: string | null = null,
  ): Promise<void> {
    const plan = await this.prisma.mealPlan.findUnique({
      where: { id: planId },
      include: { profile: true },
    });
    if (!plan?.profile || plan.profile.userId !== userId)
      throw new NotFoundException({ error: 'PLAN_NOT_FOUND', message: 'Meal plan not found.' });
    const profileId = plan.profile.id;
    const first = isoDate(plan.startDate);
    const last = dayAfter(first, plan.durationDays - 1);
    // The plan takes its shopping lists with it. What was obtained for the
    // days still ahead is in the kitchen and goes into the pantry first, by
    // the rule a list deleted on its own follows; a household list left with
    // one part is that plan's list alone.
    const partners: string[] = [];
    await this.prisma.$transaction(
      async (tx) => {
        // Counted while the profile is held, as an entry written into the diary is.
        await holdProfile(tx, profileId);
        const eaten = await eatenMeals(tx, profileId, new Date(first), new Date(last), {
          only: planId,
        });
        if (eaten.length > 0) {
          const dates = [...new Set(eaten.map((meal) => meal.date))];
          const held = new Map(
            (
              await tx.diaryEntry.groupBy({
                by: ['date'],
                where: { profileId, date: { in: dates.map((date) => new Date(date)) } },
                _count: true,
              })
            ).map((row) => [isoDate(row.date), row._count]),
          );
          const full = dates.find(
            (date) =>
              (held.get(date) ?? 0) + eaten.filter((meal) => meal.date === date).length >
              MAX_DIARY_ENTRIES_KEPT,
          );
          if (full)
            throw new ConflictException({
              error: 'PLAN_DIARY_FULL',
              message: `The diary of ${full} holds too many entries to keep what was eaten from the plan that day: remove an entry of it first.`,
              details: { date: full },
            });
          // The entries keep the order of the day: the first of them is the first written.
          const now = Date.now();
          await tx.diaryEntry.createMany({
            data: eaten.map((meal, index) => ({
              ...entryOfEaten(meal, locale),
              profileId,
              date: new Date(meal.date),
              createdAt: new Date(now + index),
              // What eating it took off the pantry goes with it: given back from the entry, as from the meal.
              pantryMoves: storedLedger(readLedger(meal.pantryMoves)),
            })),
          });
        }
        // Its days gone that hold something eaten keep what they aimed at once no plan holds them.
        await keepDayTargets(tx, plan, profileId, clientToday ?? this.today());
        const households = await releasePlanLists(
          tx,
          planId,
          profileId,
          clientToday ? new Date(`${clientToday}T00:00:00Z`) : new Date(),
        );
        if (plan.jointPlanId)
          partners.push(
            ...(
              await tx.mealPlan.findMany({
                where: { jointPlanId: plan.jointPlanId, id: { not: planId } },
                select: { id: true },
              })
            ).map((other) => other.id),
          );
        // A plan made together with another leaves it a plan of its own, whose shared meals are its own again.
        if (plan.jointPlanId) await tx.jointPlan.deleteMany({ where: { id: plan.jointPlanId } });
        await tx.mealPlan.deleteMany({ where: { id: planId } });
        await settleHouseholds(tx, households);
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
    // The plan it was made together with is a plan of one now: the toppings of its meals not eaten come off from the
    // client's day, and those days are sized again, which their history says.
    for (const partner of partners)
      await this.resizeFrom(partner, clientToday ?? this.today(), 'joint-removed');
  }

  /**
   * A page of the plans of a profile, the one that begins last first, each
   * as a summary. The list is narrowed in the database, so that a page is all
   * that is ever read: a plan's days and meals are loaded only as far as its
   * average takes.
   */
  async list(
    userId: string,
    query: PlanListQuery,
    clientToday: string | null = null,
  ): Promise<MealPlanPage> {
    await this.loadProfile(userId, query.profileId);
    // The day it is for whoever asks; the server's own when the client named none.
    const today = clientToday ?? isoDate(new Date());

    // The last day of a plan is its first plus its length less one.
    const lastDay = Prisma.sql`("startDate" + ("durationDays" - 1))`;
    const day = (date: string) => Prisma.sql`${date}::date`;
    const narrowed = [
      Prisma.sql`"profileId" = ${query.profileId}`,
      ...(query.to ? [Prisma.sql`"startDate" <= ${day(query.to)}`] : []),
      ...(query.from ? [Prisma.sql`${lastDay} >= ${day(query.from)}`] : []),
      ...(query.status === 'active'
        ? [Prisma.sql`"startDate" <= ${day(today)} AND ${lastDay} >= ${day(today)}`]
        : []),
      ...(query.status === 'past' ? [Prisma.sql`${lastDay} < ${day(today)}`] : []),
      ...(query.status === 'upcoming' ? [Prisma.sql`"startDate" > ${day(today)}`] : []),
    ];
    const where = Prisma.join(narrowed, ' AND ');
    const [{ total }] = await this.prisma.$queryRaw<
      [{ total: number }]
    >`SELECT COUNT(*)::int AS total FROM "MealPlan" WHERE ${where}`;
    const page = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "MealPlan" WHERE ${where}
      ORDER BY "startDate" DESC, "createdAt" DESC, "id"
      LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}`;

    const amount = {
      caloriesPerServing: true,
      proteinPerServing: true,
      fatPerServing: true,
      carbsPerServing: true,
    } as const;
    const plans = await this.prisma.mealPlan.findMany({
      where: { id: { in: page.map((row) => row.id) } },
      include: {
        // The plan made together with it, where there is one: what the list says of it.
        joint: {
          select: {
            cookApart: true,
            plans: { select: { id: true, profileId: true, profile: { select: { name: true } } } },
          },
        },
        days: {
          orderBy: { date: 'asc' },
          select: {
            date: true,
            overrides: true,
            meals: {
              select: {
                id: true,
                mealType: true,
                recipeId: true,
                servings: true,
                quantityScale: true,
                source: true,
                customMacros: true,
                rests: true,
                plate: true,
                modelPicked: true,
                wholePieces: true,
                keptPieces: true,
                sharedMealId: true,
                givenLeftoverId: true,
                leftoverFromDate: true,
                leftoverFromMealType: true,
                toppingKey: true,
                toppingAmount: true,
                recipe: { select: { ...amount, servings: true, ingredients: WHOLE_LINES } },
              },
            },
          },
        },
      },
    });
    const byId = new Map(plans.map((plan) => [plan.id, plan]));
    // The pots of a plan with every pot in it are worked out as it was read; the others read the plans they share with.
    const mealIdsOf = (of: readonly (typeof plans)[number][]) =>
      of.flatMap((plan) => plan.days.flatMap((day) => day.meals.map((meal) => meal.id)));
    const own = plans.filter((plan) => selfContained(plan));
    const sharing = plans.filter((plan) => !selfContained(plan));
    const pieces: PieceUses = new Map([
      ...usesOfPlans(own, mealIdsOf(own)),
      ...(sharing.length > 0 ? await pieceUsesOf(this.prisma, mealIdsOf(sharing)) : []),
    ]);
    // A day of a plan is summed as the plan shows it: with the toppings of its meals and what was eaten besides them.
    const [toppingFoods, diary] = await Promise.all([
      plans.some((plan) =>
        plan.days.some((day) => day.meals.some((meal) => meal.toppingKey !== null)),
      )
        ? toppingFoodsOf(this.prisma)
        : (new Map() as ToppingFoods),
      diaryOfPlans(this.prisma, query.profileId, plans),
    ]);
    return {
      items: page.flatMap(({ id }) => {
        const plan = byId.get(id);
        // Deleted between the two reads: it is on no page any more.
        return plan
          ? [this.toSummary(plan, pieces, toppingFoods, diary.get(plan.id) ?? new Map())]
          : [];
      }),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
    };
  }

  /**
   * "Dodaj do spiżarni" of a rest of meat or fish the plan puts in the freezer (`KeepFrozenRequest`): what is left of
   * it once the plan is over goes into the profile's pantry in the freezer, in packages of their own none bigger than
   * the plan's portion of it (`PlanFrozenRest.portion`: a plan takes a package out only whole), split as evenly as
   * "Zamroź" splits, each dated `FROZEN_KEEPS_DAYS` from the day it went in, and the plan keeps that it gave it. A rest
   * given already changes nothing; one the plan no longer freezes, or eats whole, answers 409 `FROZEN_REST_GONE`, and
   * one it freezes on a later day 409 `REST_NOT_FROZEN_YET`: until then the pantry would hold what was not even bought,
   * and a shopping list would count it as at home.
   * The two plans of a joint plan share one kitchen and its rests: a rest goes into the pantry of the plan it was
   * given from, once, and both plans keep that it was given.
   */
  async keepFrozen(
    userId: string,
    locale: Locale,
    planId: string,
    asked: KeepFrozenRequest,
    clientToday: string | null = null,
  ): Promise<MealPlan> {
    const plan = await this.get(userId, locale, planId, clientToday);
    const rest = plan.packs.frozen.find(
      (one) => one.ingredientId === asked.ingredientId && one.date === asked.date,
    );
    if (!rest || rest.left < 1)
      throw new ConflictException({
        error: 'FROZEN_REST_GONE',
        message: 'The plan no longer puts this rest in the freezer, or eats all of it itself.',
      });
    if (rest.inPantry) return plan;
    if (rest.date > (clientToday ?? this.today()))
      throw new ConflictException({
        error: 'REST_NOT_FROZEN_YET',
        message: 'The plan puts this rest in the freezer on a later day.',
      });
    await this.prisma.$transaction(async (tx) => {
      // One at a time for a kitchen: the plans of a joint plan are held in one order, and the second finds the rest
      // given from either.
      const { jointPlanId } = await tx.mealPlan.findUniqueOrThrow({
        where: { id: planId },
        select: { jointPlanId: true },
      });
      await tx.$queryRaw(
        jointPlanId
          ? Prisma.sql`SELECT "id" FROM "MealPlan" WHERE "jointPlanId" = ${jointPlanId} ORDER BY "id" FOR UPDATE`
          : Prisma.sql`SELECT "id" FROM "MealPlan" WHERE "id" = ${planId} FOR UPDATE`,
      );
      const kitchen = await tx.mealPlan.findMany({
        where: jointPlanId ? { jointPlanId, profile: { userId } } : { id: planId },
        select: { id: true, profileId: true, frozenKept: true },
      });
      const given = (one: { frozenKept: unknown }) =>
        KeptFrozen.parse(one.frozenKept).some(
          (kept) => kept.ingredientId === rest.ingredientId && kept.date === rest.date,
        );
      if (kitchen.some(given)) return;
      const { profileId } = kitchen.find((one) => one.id === planId)!;
      await lockPantry(tx, profileId, rest.ingredientId);
      const bestBefore = new Date(dayAfter(rest.date, FROZEN_KEEPS_DAYS));
      // Packages of their own: nothing frozen adds to another.
      assertWithinCeiling(rest.left, rest.unit);
      const parts = portionsOf(rest.left, portionsUpTo(rest.left, rest.portion)) ?? [rest.left];
      await assertRoomInPantry(tx, profileId, parts.length);
      const parcels = await newParcels(tx, profileId, parts.length);
      await tx.inventoryItem.createMany({
        data: parts.map((quantity, at) => ({
          profileId,
          ingredientId: rest.ingredientId,
          unit: rest.unit,
          quantity,
          bestBefore,
          frozen: true,
          parcel: parcels[at]!,
        })),
      });
      for (const one of kitchen)
        await tx.mealPlan.update({
          where: { id: one.id },
          data: {
            frozenKept: [
              ...KeptFrozen.parse(one.frozenKept),
              { ingredientId: rest.ingredientId, date: rest.date, amount: rest.left },
            ] satisfies KeptFrozen,
          },
        });
    });
    return this.get(userId, locale, planId, clientToday);
  }

  /**
   * "Dodaj do spiżarni" of what a pack the menu opens leaves (`KeepLeftRequest`): it goes into the pantry as fresh
   * food, added to what is fresh of the food there, dated the pack's last day where that is sooner, once for the
   * kitchen. A pack the menu no longer leaves enough of (a spoonful, `PlanOpenPack.forThePantry`) answers 409
   * `PACK_LEFT_GONE`, and one it opens on a later day 409 `PACK_NOT_OPENED_YET`: until then the pantry would hold what
   * was not even bought, and a shopping list would count it as at home.
   */
  async keepLeft(
    userId: string,
    locale: Locale,
    planId: string,
    asked: KeepLeftRequest,
    clientToday: string | null = null,
  ): Promise<MealPlan> {
    const plan = await this.get(userId, locale, planId, clientToday);
    const pack = plan.packs.open.find(
      (one) => one.ingredientId === asked.ingredientId && one.date === asked.date,
    );
    if (!pack?.forThePantry)
      throw new ConflictException({
        error: 'PACK_LEFT_GONE',
        message: 'The plan no longer leaves enough of this pack to put into the pantry.',
      });
    if (pack.inPantry) return plan;
    if (pack.date > (clientToday ?? this.today()))
      throw new ConflictException({
        error: 'PACK_NOT_OPENED_YET',
        message: 'The plan opens this pack on a later day.',
      });
    await this.prisma.$transaction(async (tx) => {
      // One at a time for a kitchen: the plans of a joint plan are held in one order, and the second finds what
      // either gave.
      const { jointPlanId } = await tx.mealPlan.findUniqueOrThrow({
        where: { id: planId },
        select: { jointPlanId: true },
      });
      await tx.$queryRaw(
        jointPlanId
          ? Prisma.sql`SELECT "id" FROM "MealPlan" WHERE "jointPlanId" = ${jointPlanId} ORDER BY "id" FOR UPDATE`
          : Prisma.sql`SELECT "id" FROM "MealPlan" WHERE "id" = ${planId} FOR UPDATE`,
      );
      const kitchen = await tx.mealPlan.findMany({
        where: jointPlanId ? { jointPlanId, profile: { userId } } : { id: planId },
        select: { id: true, profileId: true, packsKept: true },
      });
      const given = (one: { packsKept: unknown }) =>
        KeptLeft.parse(one.packsKept).some(
          (kept) => kept.ingredientId === pack.ingredientId && kept.date === pack.date,
        );
      if (kitchen.some(given)) return;
      const { profileId } = kitchen.find((one) => one.id === planId)!;
      // Rows of lists first, then the pantry: the order every writer takes its locks in.
      await lockStockRows(tx, profileId, [pack.ingredientId]);
      await lockPantry(tx, profileId, pack.ingredientId);
      const until = new Date(pack.until);
      const fresh = await tx.inventoryItem.findFirst({
        where: { profileId, ingredientId: pack.ingredientId, unit: pack.unit, frozen: false },
      });
      if (fresh) {
        assertWithinCeiling(fresh.quantity + pack.left, pack.unit);
        await tx.inventoryItem.update({
          where: { id: fresh.id },
          data: {
            quantity: fresh.quantity + pack.left,
            bestBefore: fresh.bestBefore && fresh.bestBefore < until ? fresh.bestBefore : until,
          },
        });
      } else {
        assertWithinCeiling(pack.left, pack.unit);
        await assertRoomInPantry(tx, profileId);
        await tx.inventoryItem.create({
          data: {
            profileId,
            ingredientId: pack.ingredientId,
            unit: pack.unit,
            quantity: pack.left,
            bestBefore: until,
          },
        });
      }
      for (const one of kitchen)
        await tx.mealPlan.update({
          where: { id: one.id },
          data: {
            packsKept: [
              ...KeptLeft.parse(one.packsKept),
              { ingredientId: pack.ingredientId, date: pack.date, amount: pack.left },
            ] satisfies KeptLeft,
          },
        });
    });
    return this.get(userId, locale, planId, clientToday);
  }

  async get(
    userId: string,
    locale: Locale,
    planId: string,
    clientToday: string | null = null,
  ): Promise<MealPlan> {
    const mine = await this.assemble(userId, locale, planId, clientToday);
    const jointPlanId = mine.plan.jointPlanId;
    if (!jointPlanId) return mine.dto;
    // The plan made together with this one, while it is there: the meals at the same times are shared.
    const other = await this.prisma.mealPlan.findFirst({
      where: { jointPlanId, id: { not: planId }, profile: { userId } },
      select: { id: true },
    });
    if (!other) return mine.dto;
    const [theirs, sharedMeals, joint] = await Promise.all([
      this.assemble(userId, locale, other.id, clientToday),
      this.prisma.sharedMeal.findMany({
        where: { jointPlanId },
        select: { id: true, apart: true },
      }),
      this.prisma.jointPlan.findUniqueOrThrow({
        where: { id: jointPlanId },
        select: { cookApart: true },
      }),
    ]);
    return joined(
      mine,
      theirs,
      new Map(sharedMeals.map((meal) => [meal.id, meal.apart])),
      joint.cookApart,
      locale,
    );
  }

  /** A plan as it is answered, of its own: what it shares with another plan is added by `get`. */
  private async assemble(
    userId: string,
    locale: Locale,
    planId: string,
    clientToday: string | null,
  ): Promise<Assembled> {
    const trWhere = locale === 'en' ? ['en'] : [locale, 'en'];
    const plan = await this.prisma.mealPlan.findUnique({
      where: { id: planId },
      include: {
        days: {
          orderBy: { date: 'asc' },
          include: {
            meals: {
              include: {
                recipe: {
                  include: {
                    ingredients: {
                      orderBy: { position: 'asc' },
                      include: {
                        ingredient: {
                          include: { translations: { where: { locale: { in: trWhere } } } },
                        },
                      },
                    },
                    translations: { where: { locale: { in: trWhere } } },
                  },
                },
              },
            },
          },
        },
        profile: { include: { preferences: true } },
      },
    });
    if (!plan?.profile || plan.profile.userId !== userId)
      throw new NotFoundException({ error: 'PLAN_NOT_FOUND', message: 'Meal plan not found.' });
    const today = clientToday ?? this.today();
    // Where what is left of a meal of yesterday or today would go: the day after it, this plan's
    // where it holds that day, otherwise that of the plan made last that holds it, asked only
    // where a meal could give one. Where a plan made later holds the day too, the leftover goes
    // to that one, which the window asks before anything is put there.
    const { to } = leftoverDays(today);
    const ownNext = new Map(
      plan.days
        .filter((day) => to.includes(isoDate(day.date)))
        .map((day) => [isoDate(day.date), nextDayOf(day)] as const),
    );
    const elsewhere = to.filter(
      (date) =>
        !ownNext.has(date) &&
        plan.days.some(
          (day) =>
            dateAfter(isoDate(day.date)) === date &&
            day.meals.some((meal) => givesALeftover(meal, isoDate(day.date), today)),
        ),
    );
    // The leftovers the plan's meals gave: what each holds, and whether it is the rest of a pot cooked already.
    const given = await leftoversGiven(this.prisma, plan.days);
    // The pots cooked already that meals of the plan are eaten from, and the days after those meals: where what a pot
    // leaves could go, as a leftover of the meal would.
    const pots = PlanOptions.parse(plan.options).mealPrepFriendly
      ? potsOf(plan.days, today, given)
      : new Map<string, Pot>();
    const afterPots = [
      ...new Set(
        plan.days
          .filter((day) => day.meals.some((meal) => pots.has(meal.id)))
          .map((day) => dateAfter(isoDate(day.date))),
      ),
    ];
    const ownAfterPots = new Map(
      plan.days
        .filter((day) => afterPots.includes(isoDate(day.date)))
        .map((day) => [isoDate(day.date), nextDayOf(day)] as const),
    );
    const beyondPots = afterPots.filter((date) => !ownAfterPots.has(date));
    const mealIds = plan.days.flatMap((day) => day.meals.map((meal) => meal.id));
    const [
      restrictions,
      diary,
      { lists, frozen, loose, answers },
      nextElsewhere,
      toppingFoods,
      pieces,
      potsElsewhere,
    ] = await Promise.all([
      restrictionsFor(this.prisma, plan),
      diaryOfDays(this.prisma, plan.profileId, plan.days, plan.id),
      listsAndFreezerOf(this.prisma, planId, plan.profileId, plan.days),
      elsewhere.length > 0
        ? nextDaysOf(this.prisma, plan.profileId, elsewhere)
        : new Map<string, NextDay>(),
      // The foods of the toppings, read only for a plan that has any.
      plan.days.some((day) => day.meals.some((meal) => meal.toppingKey !== null))
        ? toppingFoodsOf(this.prisma)
        : (new Map() as ToppingFoods),
      // A plan with every pot in it is worked out as it was read; one that shares a pot reads the other plan too.
      selfContained(plan) ? usesOfPlans([plan], mealIds) : pieceUsesOf(this.prisma, mealIds),
      beyondPots.length > 0
        ? nextDaysOf(this.prisma, plan.profileId, beyondPots)
        : new Map<string, NextDay>(),
    ]);
    const potsOfMeals: PotsOfMeals = {
      pots,
      after: new Map([...potsElsewhere, ...ownAfterPots]),
      given,
    };
    const freezerNow: FreezerNow = {
      rows: frozen,
      taken: parcelsOf(freezerOf(plan.report)),
      madeAt: plan.createdAt,
      today,
    };
    // What the profile answered of the plan's days: a package taken out is eaten on its day and the next alone.
    const freezer = ownedFreezer(freezerOf(plan.report), plan.profileId, pinsOf(answers));
    const nextDays = new Map([...nextElsewhere, ...ownNext]);
    // The entries themselves are read only for a plan whose days hold any.
    const written = [...diary.values()].some((day) => day.entries > 0)
      ? await entriesOfDays(this.prisma, locale, plan.profileId, plan.days)
      : new Map<string, DiaryEntry[]>();
    const packed = packedMealsOf(
      plan.days,
      PlanOptions.parse(plan.options).mealPrepFriendly,
      toppingFoods,
    );
    const kinds = await kindsOfDays(
      this.prisma,
      { id: plan.profileId, macroKinds: plan.profile?.macroKinds ?? null },
      plan.days.map((day) => isoDate(day.date)),
      today,
    );
    const dto = this.toDto(
      plan,
      locale,
      restrictions,
      diary,
      written,
      lists,
      today,
      nextDays,
      potsOfMeals,
      toppingFoods,
      packed,
      pieces,
      freezerNow,
      loose,
      kinds,
      freezer,
    );
    dto.packs = {
      ...dto.packs,
      thaw: thawOf({
        packed,
        dates: plan.days.map((day) => isoDate(day.date)),
        packs: dto.packs,
        planId: plan.id,
        profileId: plan.profileId,
        answers,
        mealTypes: new Map(
          plan.days.flatMap((day) => day.meals.map((meal) => [meal.id, meal.mealType] as const)),
        ),
      }),
    };
    // A day of a joint plan offered to be sized again is offered only where its sizing would change it.
    if (plan.jointPlanId !== null)
      for (const day of dto.days)
        if (day.resizes) day.resizes = await this.resizesJoint(day.id, today);
    return {
      plan,
      dto,
      packed,
      pieces,
      freezerNow,
      loose,
      answers,
    };
  }

  /**
   * Add a user-authored custom meal to a day, beside its meals or in the place
   * of one (`replaces`), which then leaves the day. The macros are frozen on
   * the row as the user entered them — the engine never recomputes them, because
   * a custom meal has no ingredient list. Adding it changes the day total, so a
   * day rebalance runs immediately. Sent again with its key, the request is
   * answered with the plan as it is now, without a rebalance, and adds nothing.
   */
  addCustomMeal(
    userId: string,
    locale: Locale,
    planId: string,
    date: string,
    req: AddCustomMealRequest,
    key: string | null = null,
    clientToday: string | null = null,
  ): Promise<RebalanceResult> {
    return writeOnce(this.prisma, {
      userId,
      key,
      route: `POST /meal-plans/${planId}/days/${date}/custom-meal`,
      request: req,
      write: async (keep) => {
        const day = await this.loadDay(userId, planId, date);
        const meal = await this.ownMealOf(userId, locale, day, req);
        const overrides = parseDayOverrides(day.overrides);
        const summary = await writePlan(
          this.prisma,
          planId,
          day.plan.revision,
          clientToday ?? this.today(),
          'own-meal',
          async (tx) => {
            // Adding a meal to a previously-skipped day un-skips it (it now has content).
            if (overrides?.skip) {
              const rest: Record<string, unknown> = { ...(overrides as Record<string, unknown>) };
              delete rest.skip;
              await tx.mealPlanDay.update({
                where: { id: day.id },
                data: {
                  overrides:
                    Object.keys(rest).length > 0
                      ? (rest as Prisma.InputJsonValue)
                      : Prisma.JsonNull,
                },
              });
            }
            // The dish a recipe chosen in the place of a meal was chosen over: it was put there by hand.
            let swappedFrom: string | null = null;
            if (req.replaces) {
              const replaced = await tx.plannedMeal.findFirst({
                where: { id: req.replaces, dayId: day.id },
                select: { recipeId: true },
              });
              if (!replaced)
                throw new NotFoundException({
                  error: 'MEAL_NOT_FOUND',
                  message: 'Planned meal not found.',
                });
              await tx.plannedMeal.delete({ where: { id: req.replaces } });
              swappedFrom = replaced.recipeId;
            }
            // Counted once a meal it replaces has left the day.
            if (
              (await tx.plannedMeal.count({ where: { dayId: day.id } })) >= MAX_MEALS_ON_A_PLAN_DAY
            ) {
              throw new ConflictException({
                error: 'PLAN_DAY_FULL',
                message: `A day of a plan holds at most ${MAX_MEALS_ON_A_PLAN_DAY} meals: remove one first.`,
              });
            }
            await tx.plannedMeal.create({
              data: {
                dayId: day.id,
                mealType: req.mealType,
                quantityScale: 1,
                ...meal,
                ...(meal.recipeId && swappedFrom ? { swapHistory: [swappedFrom] } : {}),
              },
            });
            await keep(tx, planId);
            return this.rebalanceDayInternal(day.id, tx, clientToday ?? this.today());
          },
        );
        return this.buildRebalanceResult(
          userId,
          locale,
          planId,
          'day',
          summary,
          day.plan.revision,
          clientToday,
        );
      },
      replay: (id) => this.buildRebalanceResult(userId, locale, id, 'day', null, null, clientToday),
    });
  }

  /**
   * What a meal of one's own added to a day is, as its row holds it: a recipe chosen (`of`) as that recipe, in its
   * servings; a product or an ingredient chosen as a meal of one's own with the name and figures the diary works out
   * for an entry of it; or a meal typed by hand, by its figures, the macronutrients left out estimated in the
   * proportions of the day's target.
   */
  private async ownMealOf(
    userId: string,
    locale: Locale,
    day: { calorieTarget: number; aim: unknown; plan: { dietType: string; macroSplit: unknown } },
    req: AddCustomMealRequest,
  ): Promise<
    Pick<
      Prisma.PlannedMealUncheckedCreateInput,
      'recipeId' | 'servings' | 'source' | 'customName' | 'customMacros' | 'estimated'
    >
  > {
    const of = req.of;
    if (of?.kind === 'recipe') {
      // A recipe of the library, or one of the account's own, as the recipe's page finds it.
      const recipe = await this.prisma.recipe.findFirst({
        where: {
          id: of.recipeId,
          deletedAt: null,
          OR: [{ createdByUserId: null }, { createdByUserId: userId }],
        },
        select: { id: true },
      });
      if (!recipe)
        throw new NotFoundException({ error: 'RECIPE_NOT_FOUND', message: 'Recipe not found.' });
      return {
        recipeId: recipe.id,
        servings: of.servings,
        source: 'CATALOGUE',
        customName: null,
        estimated: false,
      };
    }
    if (of) {
      const eaten =
        of.kind === 'ingredient'
          ? await ingredientEaten(this.prisma, locale, of.ingredientId, of.amount)
          : await productEaten(
              this.prisma,
              userId,
              of.productId,
              of.quantity,
              sharesOfPlanDay(planOfDay(day, day.plan), day.calorieTarget),
            );
      const { calories, protein, fat, carbs } = eaten.figures;
      return {
        recipeId: null,
        servings: 1,
        source: 'USER_CUSTOM',
        customName: eaten.name,
        customMacros: { calories, protein, fat, carbs },
        estimated: 'estimated' in eaten.figures && eaten.figures.estimated,
      };
    }
    const { calories, ...known } = req.nutrition!;
    const given = Object.values(known).filter((value) => value !== undefined);
    if (![calories, ...given].every((v) => Number.isFinite(v) && v >= 0)) {
      throw new BadRequestException({
        error: 'CUSTOM_MEAL_INVALID_MACROS',
        message: 'Custom meal macros must be non-negative numbers.',
      });
    }
    // What is typed stands as it is; only what is left out is worked out.
    const estimated = given.length < 3;
    const macros = estimated
      ? estimatedMacros(
          calories,
          known,
          sharesOfPlanDay(planOfDay(day, day.plan), day.calorieTarget),
        )
      : { protein: known.protein!, fat: known.fat!, carbs: known.carbs! };
    if (!macros) {
      throw new BadRequestException({
        error: 'DIARY_MACROS_OVER_ENERGY',
        message:
          'The protein, fat and carbohydrate given hold more energy than the calories given.',
      });
    }
    return {
      recipeId: null,
      servings: req.servings,
      source: 'USER_CUSTOM',
      customName: req.name!,
      customMacros: { calories, ...macros },
      estimated,
    };
  }

  /**
   * Take a meal off its day, whichever it is: one of the catalogue, the user's
   * own, eaten or not. The day has less in it then, so a day rebalance runs
   * immediately, as it does when a meal is added.
   */
  async removeMeal(
    userId: string,
    locale: Locale,
    planId: string,
    mealId: string,
    clientToday: string | null = null,
    forAll = false,
  ): Promise<RebalanceResult> {
    const meal = await this.loadPlannedMeal(userId, planId, mealId);
    const today = clientToday ?? this.today();
    // For both: the other person's meal of a shared meal leaves their day too, unless they have eaten it.
    const theirs = forAll ? await this.otherOfShared(userId, meal) : null;
    const other = theirs && theirs.eatenAt === null ? theirs : null;
    const summary = await writePlans(
      this.prisma,
      [
        { planId, revision: meal.day.plan.revision },
        ...(other ? [{ planId: other.day.planId, revision: other.day.plan.revision }] : []),
      ],
      today,
      'meal-removed',
      async (tx) => {
        if (other) {
          await tx.plannedMeal.delete({ where: { id: other.id } });
          await this.rebalanceDayInternal(other.dayId, tx, today);
        }
        await tx.plannedMeal.delete({ where: { id: mealId } });
        return this.rebalanceDayInternal(meal.dayId, tx, today);
      },
    );
    if (meal.eatenAt !== null)
      await this.followEatenElsewhere(
        userId,
        meal.day.plan.profileId,
        isoDate(meal.day.date),
        planId,
        today,
      );
    return this.buildRebalanceResult(
      userId,
      locale,
      planId,
      'day',
      summary,
      meal.day.plan.revision,
      clientToday,
    );
  }

  /**
   * "Zablokuj porcję" (`held`): the user holds the portion of a planned meal, which no sizing of its day then moves; or
   * "Odblokuj porcję": the hold comes off, and the day is sized as a change of it sizes it. A meal no sizing moves anyway
   * (one's own, eaten, a leftover) takes no hold. Asking for the state the meal is in changes nothing.
   */
  async holdPortion(
    userId: string,
    locale: Locale,
    planId: string,
    mealId: string,
    held: boolean,
    clientToday: string | null = null,
  ): Promise<RebalanceResult> {
    const meal = await this.loadPlannedMeal(userId, planId, mealId);
    const today = clientToday ?? this.today();
    if (
      held &&
      (meal.source === 'USER_CUSTOM' || meal.eatenAt !== null || meal.leftoverFromDate !== null)
    )
      throw new BadRequestException({
        error: 'MEAL_NOT_REBALANCEABLE',
        message: 'Custom, eaten and leftover meals are never sized: they take no hold.',
      });
    if (meal.portionHeld === held)
      return this.buildRebalanceResult(userId, locale, planId, 'day', null, null, clientToday);
    const revision = meal.day.plan.revision;
    // A hold moves no portion, so it leaves the day's history as it was; taking it off sizes the day.
    const cause = held ? 'kept' : 'released';
    const summary = await writePlan(this.prisma, planId, revision, today, cause, async (tx) => {
      await tx.plannedMeal.update({ where: { id: mealId }, data: { portionHeld: held } });
      return held ? null : this.rebalanceDayInternal(meal.dayId, tx, today);
    });
    return this.buildRebalanceResult(userId, locale, planId, 'day', summary, revision, clientToday);
  }

  /**
   * "Cofnij tę zmianę" of a change a day's history takes back whole: the meals it put in go, those it took off come back
   * under their own ids, the others get back the dish and the portion they had, and the days their targets. Offered by
   * `wholeUndoOf`, and asked of it again inside the write: a change of its days since refuses it (409
   * `CHANGE_NOT_UNDOABLE`).
   */
  async undoChange(
    userId: string,
    locale: Locale,
    planId: string,
    dayId: string,
    eventId: string,
    clientToday: string | null = null,
  ): Promise<RebalanceResult> {
    const event = await this.prisma.planDayEvent.findFirst({
      where: { id: eventId, dayId, day: { planId, plan: { profile: { userId } } } },
      select: { change: true, day: { select: { plan: { select: { revision: true } } } } },
    });
    if (!event)
      throw new NotFoundException({ error: 'DAY_NOT_FOUND', message: 'Plan day not found.' });
    const revision = event.day.plan.revision;
    await writePlan(
      this.prisma,
      planId,
      revision,
      clientToday ?? this.today(),
      'change-undo',
      async (tx) => {
        const offered = await wholeUndoOf(tx, planId, dayId, { id: eventId, change: event.change });
        if (offered?.eventId !== eventId)
          throw new ConflictException({
            error: 'CHANGE_NOT_UNDOABLE',
            message: 'This change can no longer be taken back: its days changed since.',
          });
        const events = await tx.planDayEvent.findMany({
          where: { change: event.change },
          select: { dayId: true, undo: true },
        });
        const undos = events.map(({ dayId, undo }) => ({
          dayId,
          undo: undo as unknown as StoredUndo,
        }));
        for (const { dayId, undo } of undos) await takeBack(tx, planId, dayId, undo);
        // A dish both people of a joint plan ate that the change made one person's own is shared again where the other
        // still eats it. The other plan changed with it: a client that holds that plan reads it again.
        const links = undos.flatMap(({ undo }) => undo.links ?? []);
        const { made } = await linkAgain(tx, planId, links);
        if (made.size > 0)
          await tx.mealPlan.updateMany({
            where: {
              id: { not: planId },
              days: { some: { meals: { some: { sharedMealId: { in: [...made] } } } } },
            },
            data: { revision: { increment: 1 } },
          });
        // Where the other person eats another dish by now it stays this person's own, with no plate or topping of a dish
        // both eat: its day is sized without them.
        const alone = await tx.plannedMeal.findMany({
          where: {
            id: { in: undos.flatMap(({ undo }) => sharedBefore(undo)) },
            sharedMealId: null,
          },
          select: { dayId: true },
        });
        for (const dayId of new Set(alone.map((meal) => meal.dayId)))
          await this.rebalanceDayInternal(dayId, tx, clientToday ?? this.today());
      },
    );
    return this.buildRebalanceResult(userId, locale, planId, 'day', null, revision, clientToday);
  }

  /** "Odblokuj porcje dnia": every hold of the day's portions comes off, and the day is sized as a change of it sizes it. */
  async releaseDay(
    userId: string,
    locale: Locale,
    planId: string,
    dayId: string,
    clientToday: string | null = null,
  ): Promise<RebalanceResult> {
    const day = await this.prisma.mealPlanDay.findFirst({
      where: { id: dayId, planId, plan: { profile: { userId } } },
      select: { plan: { select: { revision: true } } },
    });
    if (!day)
      throw new NotFoundException({ error: 'DAY_NOT_FOUND', message: 'Plan day not found.' });
    const today = clientToday ?? this.today();
    const revision = day.plan.revision;
    const summary = await writePlan(
      this.prisma,
      planId,
      revision,
      today,
      'released',
      async (tx) => {
        await tx.plannedMeal.updateMany({
          where: { dayId, portionHeld: true },
          data: { portionHeld: false },
        });
        return this.rebalanceDayInternal(dayId, tx, today);
      },
    );
    return this.buildRebalanceResult(userId, locale, planId, 'day', summary, revision, clientToday);
  }

  /**
   * Mark a planned meal eaten or not eaten. An eaten meal is pinned out of the
   * rebalance set (scaling an already-eaten portion is meaningless), and the
   * day is sized again, as every change of a plan sizes its day, unless the
   * user's own choice holds its portions (`MealPlanDay.keptChoice`, a spread):
   * the mark is no change of his to the day, and leaves that choice as it is.
   * Another plan of the profile, whose day counts what was eaten here, is
   * sized the same way (`followEatenElsewhere`). Asking for the state the meal is
   * already in changes nothing, so a repeated request is safe.
   */
  async setEaten(
    userId: string,
    locale: Locale,
    planId: string,
    mealId: string,
    eaten: boolean,
    clientToday: string | null = null,
    forAll = false,
  ): Promise<RebalanceResult> {
    const meal = await this.loadPlannedMeal(userId, planId, mealId);
    // "We ate": the other person's meal of a shared meal is marked with this one, where it is not already.
    const theirs = forAll ? await this.otherOfShared(userId, meal) : null;
    const other = theirs && (theirs.eatenAt !== null) !== eaten ? theirs : null;
    if ((meal.eatenAt !== null) === eaten && !other) {
      return this.buildRebalanceResult(userId, locale, planId, 'day', null, null, clientToday);
    }
    const today = clientToday ?? this.today();
    // A day still to come is not eaten yet, as the diary holds no day ahead. Dates in this form compare as text.
    if (eaten && isoDate(meal.day.date) > today) {
      throw new ConflictException({
        error: 'MEAL_NOT_EATEN_YET',
        message: 'A meal of a day still to come cannot be marked as eaten.',
      });
    }
    const summary = await writePlans(
      this.prisma,
      [
        { planId, revision: meal.day.plan.revision },
        ...(other ? [{ planId: other.day.planId, revision: other.day.plan.revision }] : []),
      ],
      today,
      eaten ? 'eaten' : 'not-eaten',
      async (tx) => {
        const at = eaten ? new Date() : null;
        // What a meal is eaten with is kept as the person saw it, before any day around it is sized again.
        if (other) {
          await tx.plannedMeal.update({ where: { id: other.id }, data: { eatenAt: at } });
          // The other person's day is written with it: their reminder still unread is read as well.
          if (eaten) await readDiaryReminder(tx, other.day.plan.profileId, isoDate(other.day.date));
          await keepPieces(tx, [other.id]);
          await this.sizeUnlessKept(other.dayId, tx, today);
        }
        if ((meal.eatenAt !== null) === eaten) return null;
        await tx.plannedMeal.update({ where: { id: mealId }, data: { eatenAt: at } });
        // A meal eaten writes the day: its diary's reminder still unread is read now.
        if (eaten) await readDiaryReminder(tx, meal.day.plan.profileId, isoDate(meal.day.date));
        await keepPieces(tx, [mealId]);
        return this.sizeUnlessKept(meal.dayId, tx, today);
      },
    );
    if ((meal.eatenAt !== null) !== eaten)
      await this.followEatenElsewhere(
        userId,
        meal.day.plan.profileId,
        isoDate(meal.day.date),
        planId,
        today,
      );
    if (other)
      await this.followEatenElsewhere(
        userId,
        other.day.plan.profileId,
        isoDate(other.day.date),
        other.day.planId,
        today,
      );
    return this.buildRebalanceResult(
      userId,
      locale,
      planId,
      'day',
      summary,
      meal.day.plan.revision,
      clientToday,
    );
  }

  /**
   * What eating the meal takes off the pantry ("Zdejmij ze spiżarni to, co zjedzono"), on a day no list covers:
   * offered once it is marked eaten and nothing was taken yet, and what was taken, which giving back returns
   * (`EatenPantry`). Nothing changes by itself.
   */
  async mealPantry(
    userId: string,
    locale: Locale,
    planId: string,
    mealId: string,
    clientToday: string | null = null,
  ): Promise<EatenPantry> {
    const meal = await this.loadPlannedMeal(userId, planId, mealId);
    return this.pantryOfMeal(this.prisma, meal, clientToday ?? this.today(), locale);
  }

  /** Take what eating the meal ate off the pantry, as offered; nothing where it took already or nothing is offered. */
  async takeMealPantry(
    userId: string,
    locale: Locale,
    planId: string,
    mealId: string,
    clientToday: string | null = null,
  ): Promise<EatenPantry> {
    await this.loadPlannedMeal(userId, planId, mealId);
    const today = clientToday ?? this.today();
    return this.prisma.$transaction(async (tx) => {
      const meal = await this.heldMeal(tx, mealId);
      const ledger = await takeEaten(tx, await this.eatingOfMeal(tx, meal), today);
      if (ledger.length > 0)
        await tx.plannedMeal.update({
          where: { id: mealId },
          data: { pantryMoves: storedLedger(ledger) },
        });
      return this.pantryOfMeal(tx, await this.heldMeal(tx, mealId), today, locale);
    });
  }

  /** Give back to the pantry what eating the meal took off it: every move undone. */
  async returnMealPantry(
    userId: string,
    locale: Locale,
    planId: string,
    mealId: string,
    clientToday: string | null = null,
  ): Promise<EatenPantry> {
    await this.loadPlannedMeal(userId, planId, mealId);
    const today = clientToday ?? this.today();
    return this.prisma.$transaction(async (tx) => {
      const meal = await this.heldMeal(tx, mealId);
      const ledger = readLedger(meal.pantryMoves);
      if (ledger.length > 0) {
        await giveBackEaten(tx, meal.day.plan.profileId, ledger);
        await tx.plannedMeal.update({ where: { id: mealId }, data: { pantryMoves: [] } });
      }
      return this.pantryOfMeal(tx, await this.heldMeal(tx, mealId), today, locale);
    });
  }

  /**
   * What eating the meal takes off the pantry and took, and of a shared meal of a joint plan the other person's
   * portion with it, this plan's first (`EatenPantries`): both worked out at once, each from its own pantry first and
   * then what it lacks from the other, so that no food is offered twice. Nothing changes by itself.
   */
  async mealPantries(
    userId: string,
    locale: Locale,
    planId: string,
    mealId: string,
    clientToday: string | null = null,
  ): Promise<EatenPantries> {
    const meal = await this.loadPlannedMeal(userId, planId, mealId);
    const other = await this.portionOf(this.prisma, meal);
    return this.pantriesOfMeals(
      this.prisma,
      other ? [meal, other] : [meal],
      clientToday ?? this.today(),
      locale,
    );
  }

  /** Take what both portions of a shared meal ate off the pantries, as offered together (`mealPantries`). */
  async takeMealPantries(
    userId: string,
    locale: Locale,
    planId: string,
    mealId: string,
    clientToday: string | null = null,
  ): Promise<EatenPantries> {
    await this.loadPlannedMeal(userId, planId, mealId);
    const today = clientToday ?? this.today();
    return this.prisma.$transaction(async (tx) => {
      const portions = await this.heldPortions(tx, mealId);
      const ledgers = await takeEatenTogether(tx, await this.eatingsOf(tx, portions), today);
      for (const [at, ledger] of ledgers.entries())
        if (ledger.length > 0)
          await tx.plannedMeal.update({
            where: { id: portions[at]!.id },
            data: { pantryMoves: storedLedger(ledger) },
          });
      return this.pantriesOfMeals(tx, await this.heldPortions(tx, mealId), today, locale);
    });
  }

  /**
   * A meal read inside a write, its profile held, so that two takes of it wait for each other: read again once held,
   * since a take of it at the same moment has written what it took.
   */
  private async heldMeal(tx: Prisma.TransactionClient, mealId: string): Promise<PantryMeal> {
    const read = () =>
      tx.plannedMeal.findUniqueOrThrow({ where: { id: mealId }, select: PANTRY_MEAL });
    await holdProfile(tx, (await read()).day.plan.profileId);
    return read();
  }

  /**
   * A meal and the other person's portion of it (`portionOf`) read inside a write, both profiles held in the order of
   * their ids, and read again once held.
   */
  private async heldPortions(tx: Prisma.TransactionClient, mealId: string): Promise<PantryMeal[]> {
    const read = async () => {
      const meal = await tx.plannedMeal.findUniqueOrThrow({
        where: { id: mealId },
        select: PANTRY_MEAL,
      });
      const other = await this.portionOf(tx, meal);
      return other ? [meal, other] : [meal];
    };
    const profiles = (await read()).map((one) => one.day.plan.profileId).sort();
    for (const profileId of profiles) await holdProfile(tx, profileId);
    return read();
  }

  /**
   * The other person's portion of a shared meal of a joint plan, which both portions asked together take with it
   * (`mealPantries`); null for a meal of one plan alone, or of one person. A pair whose dishes part is unlinked by the
   * write that parts them (`writePlan`).
   */
  private portionOf(db: Prisma.TransactionClient, meal: PantryMeal): Promise<PantryMeal | null> {
    if (!meal.sharedMealId) return Promise.resolve(null);
    return db.plannedMeal.findFirst({
      where: {
        sharedMealId: meal.sharedMealId,
        id: { not: meal.id },
        day: { plan: { profile: { userId: meal.day.plan.profile.userId } } },
      },
      select: PANTRY_MEAL,
    });
  }

  /** What eating `meal` takes off the pantry and took (`eatenPantry`). */
  private async pantryOfMeal(
    db: Prisma.TransactionClient,
    meal: PantryMeal,
    today: string,
    locale: Locale,
  ): Promise<EatenPantry> {
    return eatenPantry(db, await this.eatingOfMeal(db, meal), today, locale);
  }

  /** What eating `portions` (a meal, and the other person's portion of it) takes off the pantries and took. */
  private async pantriesOfMeals(
    db: Prisma.TransactionClient,
    portions: readonly PantryMeal[],
    today: string,
    locale: Locale,
  ): Promise<EatenPantries> {
    return eatenPantries(db, await this.eatingsOf(db, portions), today, locale);
  }

  /** What eating each of `portions` comes to, the other's pantry lending to each. */
  private eatingsOf(
    db: Prisma.TransactionClient,
    portions: readonly PantryMeal[],
  ): Promise<Eating[]> {
    return Promise.all(portions.map((one) => this.eatingOfMeal(db, one)));
  }

  /**
   * The other pantry of the kitchen of a joint plan, which lends what a meal of it lacks: that of the profile of the
   * other plan of the joint plan, whatever the meal, shared or one person's alone, as the joint planner and the
   * household list count both pantries for the whole menu. Null for a meal of a plan made alone.
   */
  private async lenderOf(
    db: Prisma.TransactionClient,
    meal: PantryMeal,
  ): Promise<Eating['lender']> {
    const jointPlanId = meal.day.plan.jointPlanId;
    if (!jointPlanId) return null;
    const other = await db.mealPlan.findFirst({
      where: {
        jointPlanId,
        id: { not: meal.day.planId },
        profile: { userId: meal.day.plan.profile.userId },
      },
      select: { profileId: true, profile: { select: { name: true } } },
    });
    return other && { profileId: other.profileId, profileName: other.profile.name };
  }

  /**
   * What eating `meal` comes to for the pantry: offered once it is eaten, on a day no list covers, until it took; of a
   * meal of a joint plan, the other profile's pantry lends what its own lacks (`lenderOf`).
   */
  private async eatingOfMeal(db: Prisma.TransactionClient, meal: PantryMeal): Promise<Eating> {
    const ledger = readLedger(meal.pantryMoves);
    const profileId = meal.day.plan.profileId;
    const offering =
      meal.eatenAt !== null &&
      ledger.length === 0 &&
      !(await listCovers(db, profileId, meal.day.date));
    const eaten =
      offering || ledger.length > 0
        ? await mealEaten(db, meal.day.planId, meal.id)
        : new Map<string, number>();
    return {
      profileId,
      profileName: meal.day.plan.profile.name,
      eaten,
      ledger,
      offering,
      lender: await this.lenderOf(db, meal),
    };
  }

  /**
   * What a change of what was eaten in one plan does to the day of the plan made last that holds it, where that is
   * another plan of the profile: a day of today is sized again, as a change of the diary sizes it, since what any of
   * the profile's plans had eaten counts as eaten on it. A change of that plan at the same moment is waited out once;
   * a day that cannot be sized now is left to its own "Dopasuj porcje dnia". Nothing for another day, or where the
   * plan changed is the one made last.
   */
  private async followEatenElsewhere(
    userId: string,
    profileId: string,
    date: string,
    planId: string,
    today: string,
  ): Promise<void> {
    if (date !== today) return;
    const shown = await this.prisma.mealPlanDay.findFirst({
      where: { date: new Date(date), plan: { profileId } },
      orderBy: [...MADE_LAST],
      select: { planId: true },
    });
    if (!shown || shown.planId === planId) return;
    const resize = () => this.resizeDay(userId, shown.planId, date, today, 'eaten-elsewhere');
    try {
      await resize().catch((err: unknown) => {
        if (err instanceof ConflictException && planChangedMeanwhile(err)) return resize();
        throw err;
      });
    } catch (err) {
      this.logger.warn(
        `Could not size the day of plan ${shown.planId} to what was eaten: ${String(err)}`,
      );
    }
  }

  /**
   * The other person's meal of a shared meal, of the other plan of the joint
   * plan, with its day and that plan's revision; null for a meal of one plan
   * alone, and where the other meal no longer holds the same dish.
   */
  async otherOfShared(
    userId: string,
    meal: { id: string; sharedMealId: string | null; recipeId: string | null },
  ) {
    if (!meal.sharedMealId) return null;
    const other = await this.prisma.plannedMeal.findFirst({
      where: {
        sharedMealId: meal.sharedMealId,
        id: { not: meal.id },
        day: { plan: { profile: { userId } } },
      },
      include: { day: { include: { plan: { select: { revision: true, profileId: true } } } } },
    });
    return other && other.recipeId === meal.recipeId ? other : null;
  }

  /**
   * The other person's meals linked to `meals` as shared meals, holding the
   * same dish, as a change of a dish carries one to a meal: the meals a change
   * asked for both takes to the other plan, each with the meal it is shared
   * with (`of`).
   */
  async partnersOf(
    userId: string,
    meals: readonly { id: string }[],
  ): Promise<(CookedMeal & { of: string })[]> {
    if (meals.length === 0) return [];
    const mine = await this.prisma.plannedMeal.findMany({
      where: { id: { in: meals.map((meal) => meal.id) }, sharedMealId: { not: null } },
      select: { id: true, recipeId: true, sharedMealId: true },
    });
    const theirs = await this.prisma.plannedMeal.findMany({
      where: {
        sharedMealId: { in: mine.map((meal) => meal.sharedMealId!) },
        id: { notIn: mine.map((meal) => meal.id) },
        day: { plan: { profile: { userId } } },
      },
      include: { recipe: { select: { caloriesPerServing: true } }, day: true },
    });
    const days = await this.prisma.mealPlanDay.findMany({
      where: { planId: { in: [...new Set(theirs.map((meal) => meal.day.planId))] } },
      orderBy: { date: 'asc' },
      select: { id: true },
    });
    const dayIndex = new Map(days.map((day, index) => [day.id, index]));
    return theirs.flatMap((meal) => {
      const of = mine.find(
        (one) => one.sharedMealId === meal.sharedMealId && one.recipeId === meal.recipeId,
      );
      if (!of) return [];
      return {
        of: of.id,
        id: meal.id,
        dayId: meal.dayId,
        dayIndex: dayIndex.get(meal.dayId) ?? 0,
        date: isoDate(meal.day.date),
        mealType: meal.mealType as MealType,
        recipeId: meal.recipeId!,
        eaten: meal.eatenAt !== null,
        skipped: isSkipped(meal.day),
        swapHistory: meal.swapHistory ?? [],
        held: (meal.recipe?.caloriesPerServing ?? 0) * meal.servings * meal.quantityScale,
      };
    });
  }

  /**
   * Say how a shared meal of the plan is cooked: each portion apart, or in one
   * pot split by weight. It is the same for both plans of the joint plan, and
   * changes none of their meals.
   */
  async setSharedMeal(
    userId: string,
    locale: Locale,
    planId: string,
    sharedMealId: string,
    apart: boolean,
    clientToday: string | null = null,
  ): Promise<MealPlan> {
    await this.planOf(userId, planId);
    const updated = await this.prisma.sharedMeal.updateMany({
      where: { id: sharedMealId, joint: { plans: { some: { id: planId } } } },
      data: { apart },
    });
    if (updated.count !== 1)
      throw new NotFoundException({
        error: 'MEAL_NOT_FOUND',
        message: 'The plan shares no such meal.',
      });
    return this.get(userId, locale, planId, clientToday);
  }

  /**
   * Say how the dishes both people of the plan's joint plan eat are cooked, many at once (`SetCookApartRequest`):
   * without a day, every shared meal from today that neither of them has eaten, and every shared dish made from then on
   * (`JointPlan.cookApart`); with a day, the shared meals of that day not eaten. Changes none of their meals, as for one
   * shared meal (`setSharedMeal`). A plan made alone shares no meal.
   */
  async setCookApart(
    userId: string,
    locale: Locale,
    planId: string,
    apart: boolean,
    date: string | undefined,
    clientToday: string | null = null,
  ): Promise<MealPlan> {
    const plan = await this.prisma.mealPlan.findUnique({
      where: { id: planId },
      select: { jointPlanId: true, profile: { select: { userId: true } } },
    });
    if (!plan?.profile || plan.profile.userId !== userId)
      throw new NotFoundException({ error: 'PLAN_NOT_FOUND', message: 'Meal plan not found.' });
    const jointPlanId = plan.jointPlanId;
    if (!jointPlanId)
      throw new NotFoundException({ error: 'MEAL_NOT_FOUND', message: 'The plan shares no meal.' });
    const today = clientToday ?? this.today();
    await this.prisma.$transaction(async (tx) => {
      await tx.sharedMeal.updateMany({
        where: {
          jointPlanId,
          date: date ? new Date(date) : { gte: new Date(today) },
          meals: { none: { eatenAt: { not: null } } },
        },
        data: { apart },
      });
      if (!date)
        await tx.jointPlan.update({ where: { id: jointPlanId }, data: { cookApart: apart } });
    });
    return this.get(userId, locale, planId, clientToday);
  }

  /**
   * Explicit rebalance. `day` rebalances one date; `plan` shares the
   * surplus/deficit across the days from that date to the end of the plan.
   * `restore` is the undo path: it writes the supplied scales verbatim (the
   * toast's pre-edit `before` map), with what the sizing it takes back had moved
   * on those plates, and skips the solver.
   */
  async rebalance(
    userId: string,
    locale: Locale,
    planId: string,
    req: RebalanceRequest,
    clientToday: string | null = null,
    /** What sizing one day is, as its history tells it: "Dopasuj porcje dnia", or a change of the day's diary. */
    cause: 'resize' | 'diary' = 'resize',
  ): Promise<RebalanceResult> {
    // Authorise the plan up front, and note the revision the request starts from.
    const { revision } = await this.planOf(userId, planId);

    const restore = req.restore;
    if (restore && restore.length > 0) {
      await writePlan(this.prisma, planId, revision, clientToday ?? this.today(), 'undo', (tx) =>
        this.restoreScales(planId, restore, revision, tx),
      );
      return this.buildRebalanceResult(
        userId,
        locale,
        planId,
        req.scope,
        null,
        revision,
        clientToday,
      );
    }

    if (req.scope === 'plan') {
      const today = clientToday ?? this.today();
      const summary = await writePlan(
        this.prisma,
        planId,
        revision,
        clientToday ?? this.today(),
        'spread',
        (tx) => this.rebalanceRestInternal(planId, tx, req.date ?? today, today),
      );
      return this.buildRebalanceResult(
        userId,
        locale,
        planId,
        'plan',
        summary,
        revision,
        clientToday,
      );
    }

    // The contract refuses a single day without its date before it gets here.
    const day = await this.loadDay(userId, planId, req.date!);
    // "Dopasuj porcje dnia" moves the meals not held; a day whose every meal it could move is held says a hold has to
    // come off first.
    if (cause === 'resize') {
      const [free, held] = await Promise.all([
        this.prisma.plannedMeal.count({
          where: { dayId: day.id, ...SIZED_MEAL, portionHeld: false },
        }),
        this.prisma.plannedMeal.count({
          where: { dayId: day.id, ...SIZED_MEAL, portionHeld: true },
        }),
      ]);
      if (free === 0 && held > 0)
        throw new ConflictException({
          error: 'DAY_PORTIONS_HELD',
          message: 'Every portion of this day a sizing could move is held: take a hold off first.',
        });
    }
    const summary = await writePlan(
      this.prisma,
      planId,
      revision,
      clientToday ?? this.today(),
      cause,
      (tx) => this.rebalanceDayInternal(day.id, tx, clientToday ?? this.today()),
    );
    return this.buildRebalanceResult(userId, locale, planId, 'day', summary, revision, clientToday);
  }

  /**
   * Sizes one day of a plan again, as a change of the plan does (`rebalanceDayInternal`), and answers what it did
   * without the plan read back: what a removal from the diary of that day asks of it (`DiaryService`).
   */
  async resizeDay(
    userId: string,
    planId: string,
    date: string,
    clientToday: string | null,
    /**
     * A change of the day's diary, or of what another plan of the profile that holds the day had eaten
     * (`eaten-elsewhere`), which the user did not make of this day: their choice of its portions holds there.
     */
    cause: 'diary' | 'eaten-elsewhere',
  ): Promise<RebalanceSummary | null> {
    const { revision } = await this.planOf(userId, planId);
    const day = await this.loadDay(userId, planId, date);
    const today = clientToday ?? this.today();
    return writePlan(this.prisma, planId, revision, today, cause, (tx) =>
      cause === 'eaten-elsewhere'
        ? this.sizeUnlessKept(day.id, tx, today)
        : this.rebalanceDayInternal(day.id, tx, today),
    );
  }

  /**
   * The profile, when it is this user's; otherwise the refusal every route
   * that names a profile gives. Here and in every loader like it, something
   * that is somebody else's is answered as something that is not there: the
   * same 404, so that nobody learns which ids exist.
   */
  async loadProfile(userId: string, profileId: string) {
    const profile = await this.prisma.profile.findUnique({
      where: { id: profileId },
      include: { preferences: true },
    });
    if (!profile || profile.userId !== userId)
      throw new NotFoundException({ error: 'PROFILE_NOT_FOUND', message: 'Profile not found.' });
    return profile;
  }

  /*
   * A note for every loader below and its like in the other services: Prisma
   * fetches an included relation with a query of its own. When a plan is
   * deleted between two of those queries, a row comes back with a relation the
   * types call required set to null. Such a row is on its way out, so the
   * loaders treat a missing relation as "not found".
   */
  /** A meal of a plan, when the plan is this user's, with its day, plan and profile. */
  async loadPlannedMeal(userId: string, planId: string, plannedMealId: string) {
    const meal = await this.prisma.plannedMeal.findUnique({
      where: { id: plannedMealId },
      include: {
        day: { include: { plan: { include: { profile: { include: { preferences: true } } } } } },
      },
    });
    if (
      !meal?.day?.plan?.profile ||
      meal.day.planId !== planId ||
      meal.day.plan.profile.userId !== userId
    ) {
      throw new NotFoundException({ error: 'MEAL_NOT_FOUND', message: 'Planned meal not found.' });
    }
    return meal;
  }

  /** The revision of a plan that is `userId`'s: enough to authorise an edit and to start it. */
  private async planOf(userId: string, planId: string): Promise<{ revision: number }> {
    const plan = await this.prisma.mealPlan.findUnique({
      where: { id: planId },
      select: { revision: true, profile: { select: { userId: true } } },
    });
    if (!plan?.profile || plan.profile.userId !== userId)
      throw new NotFoundException({ error: 'PLAN_NOT_FOUND', message: 'Meal plan not found.' });
    return { revision: plan.revision };
  }

  /** Load + authorise a plan day by ISO date. */
  private async loadDay(userId: string, planId: string, date: string) {
    const day = await this.prisma.mealPlanDay.findFirst({
      where: { planId, date: new Date(date) },
      include: { plan: { include: { profile: true } } },
    });
    if (!day?.plan?.profile || day.plan.profile.userId !== userId) {
      throw new NotFoundException({ error: 'DAY_NOT_FOUND', message: 'Plan day not found.' });
    }
    return day;
  }

  /** The id of the day `date` of a plan that is `userId`'s. */
  async dayIdOf(userId: string, planId: string, date: string): Promise<string> {
    return (await this.loadDay(userId, planId, date)).id;
  }

  /**
   * Size again every day of a plan from `today` on, as one change of the plan whose days keep `cause` in their
   * history: a day of a plan of one loses the toppings left on its meals not eaten, a day of a plan made together
   * those its eater may no longer be given. A plan changed meanwhile is read again and tried once more.
   */
  async resizeFrom(planId: string, today: string, cause: DayEventCause): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      const plan = await this.prisma.mealPlan.findUnique({
        where: { id: planId },
        select: {
          revision: true,
          days: { where: { date: { gte: new Date(today) } }, select: { id: true } },
        },
      });
      if (!plan || plan.days.length === 0) return;
      try {
        await writePlan(this.prisma, planId, plan.revision, today, cause, async (tx) => {
          for (const day of plan.days) await this.rebalanceDayInternal(day.id, tx, today);
        });
        return;
      } catch (err) {
        if (attempt > 0 || !(err instanceof ConflictException) || !planChangedMeanwhile(err))
          throw err;
      }
    }
  }

  /**
   * Size one day's unchecked, non-custom meals for its target and its macros
   * and persist the new quantity scales. What the profile's diary holds for the
   * day counts as eaten, as an eaten meal does. Returns the summary the UI
   * toast renders, or null when the day has vanished or is skipped, which has
   * no target to keep to, or has passed: what was on it is a record, and no
   * edit of it changes the portions of the rest. Runs inside the transaction
   * of the edit that changed the day, whichever service made it, which brings
   * the day back to its target once the rests of packs have followed it
   * (`noteSizing`, `sizeAroundRests`).
   */
  async rebalanceDayInternal(
    dayId: string,
    tx: Prisma.TransactionClient,
    today: string,
    /** Of a day of a joint plan, the topping a model named for a meal, the one that meal may then be given. */
    named: ReadonlyMap<string, string> = new Map(),
    /** The least scale of a dish the change of its day may not shrink, by the id of its meal (a training day). */
    least: ReadonlyMap<string, number> = new Map(),
  ): Promise<RebalanceSummary | null> {
    const summary = await this.sizeDayOf(dayId, tx, today, named, least);
    if (!summary) return null;
    const day = await tx.mealPlanDay.findUniqueOrThrow({
      where: { id: dayId },
      select: { planId: true, keptChoice: true },
    });
    // The user changed the day: a choice of its portions he made before ends with it.
    if (day.keptChoice !== null)
      await tx.mealPlanDay.update({
        where: { id: dayId },
        data: { keptChoice: null, keptAt: null },
      });
    noteSizing(
      tx,
      summary,
      [dayId],
      (moved) => this.sizeAroundRests(dayId, tx, today, moved.get(dayId) ?? 0, least),
      day.planId,
    );
    return summary;
  }

  /**
   * Bring a day back to its target once the rests of packs of its meals moved and brought it `moved` kcal, or took them
   * from it, its dishes, plates and toppings as they are: every portion that may move takes the same part of what it is
   * (`sizeInProportion`), so that the portions keep what they were chosen for, the packs they close among it. Null for a
   * day gone or skipped.
   */
  private async sizeAroundRests(
    dayId: string,
    tx: Prisma.TransactionClient,
    today: string,
    moved: number,
    least: ReadonlyMap<string, number> = new Map(),
  ): Promise<RebalanceSummary | null> {
    const start = await this.dayToSize(dayId, tx, today, least);
    if (!start) return null;
    const { day, pots, rows, counted } = start;
    await keepPots(tx, day.meals, pots);
    const held = [...counted, ...(await storedToppingRows(tx, [day])).get(day.id)!];
    const size = (of: readonly RebalanceRow[]) =>
      sizeInProportion(of.map(toEngineMeal), day.calorieTarget, moved);
    const macrosBefore = rowsMacros(held, (r) => r.quantityScale);
    const { scales, feasibility } = size(held);
    const changes = await this.persistScales(rows, scales, tx);
    await keepHeld(
      tx,
      heldAtPots(rows, scales, () => size(freeOfPots(held)).scales),
    );
    const macrosAfter = rowsMacros(held, (r) => scales.get(r.id) ?? r.quantityScale);
    return { feasibility, changes, macrosBefore, macrosAfter };
  }

  /**
   * The sizing of a day that a change the user did not make of it asks for (an eaten mark): none where his own choice
   * holds its portions (`MealPlanDay.keptChoice`), which it leaves as it is; otherwise as `rebalanceDayInternal`.
   */
  async sizeUnlessKept(
    dayId: string,
    tx: Prisma.TransactionClient,
    today: string,
  ): Promise<RebalanceSummary | null> {
    const day = await tx.mealPlanDay.findUnique({
      where: { id: dayId },
      select: { keptChoice: true },
    });
    if (!day || day.keptChoice !== null) return null;
    return this.rebalanceDayInternal(dayId, tx, today);
  }

  /**
   * What sizing a day starts from, read and not written: the day with its plan and meals, the pots its meals are eaten
   * from, its rows (each held to what its pot holds and to the least scale given), what the diary counts on it, and the
   * band of carbohydrate of its diet. None for a day skipped or gone.
   */
  private async dayToSize(
    dayId: string,
    tx: Prisma.TransactionClient,
    today: string,
    least: ReadonlyMap<string, number>,
  ): Promise<DayToSize | null> {
    const day = await tx.mealPlanDay.findUnique({ where: { id: dayId }, include: SIZING_DAY });
    if (!day?.plan || isSkipped(day) || isoDate(day.date) < today) return null;
    const pots = await potsOfPlan(tx, day.planId, today);
    const rows = flooredAt(cappedBy(day.meals.map(toRebalanceRow), pots), least);
    const diary = await diaryDays(tx, day.plan.profileId, day.date, day.date, day.planId);
    const counted = countedRows(rows, day.meals, diary.get(isoDate(day.date)));
    // A day of a diet whose carbohydrate is a band with a floor above nothing (low-carb) that stays under the floor is
    // given a topping of carbohydrate as it is sized (`bandTopAndSize`), within the profile's limits of sugars and salt;
    // not a day of a plan made for grams that stand, which aims at them as they are.
    const dayPlan = planOfDay(day, day.plan);
    const preferences = day.plan.profile?.preferences;
    const band: BandLimits | null =
      banded(dayPlan.dietType) && storedPlanGrams(dayPlan.macroSplit) === null
        ? { sugars: preferences?.sugarsAtMost ?? null, salt: preferences?.saltAtMost ?? null }
        : null;
    // A topping of carbohydrate eaten with its meal, or on one whose portion is held, is the day's one.
    const standingCarbs = day.meals.some(
      (m) =>
        (m.eatenAt !== null || m.portionHeld) &&
        m.toppingKey !== null &&
        BAND_CARB_TOPPINGS.has(m.toppingKey),
    );
    return { day, pots, rows, diary, counted, band, standingCarbs };
  }

  /** The sizing of a day `rebalanceDayInternal` makes, made and written. */
  private async sizeDayOf(
    dayId: string,
    tx: Prisma.TransactionClient,
    today: string,
    named: ReadonlyMap<string, string>,
    least: ReadonlyMap<string, number> = new Map(),
  ): Promise<RebalanceSummary | null> {
    const start = await this.dayToSize(dayId, tx, today, least);
    if (!start) return null;
    const { day, pots, rows, counted, band, standingCarbs } = start;
    // A meal eaten from a pot cooked already is held to what the pot holds for it, which it keeps before it moves.
    await keepPots(tx, day.meals, pots);
    if (day.plan.jointPlanId === null && band) {
      // A day of one person's plan of a banded diet: one of its meals not eaten yet may be given the topping, as a run
      // of the planner gives it (`bandTopAssignments`). A topping eaten with its meal counts and stays, as one on a meal
      // whose portion is held does; one on a meal that is no longer a place for it goes.
      const stands = (m: (typeof day.meals)[number]): boolean =>
        m.eatenAt !== null || m.portionHeld;
      const open = day.meals
        .filter(
          (m) =>
            !stands(m) &&
            m.leftoverFromDate === null &&
            m.source === 'CATALOGUE' &&
            m.recipeId !== null,
        )
        .sort((a, b) => mealRank(a.mealType) - mealRank(b.mealType));
      const ask = await toppingAskOfDay(
        tx,
        { id: day.planId, profileId: day.plan.profileId },
        judgeOfDay(day, day.plan),
        day.date,
        open.map((m) => m.recipeId!),
      );
      const mealTypeOf = new Map(day.meals.map((m) => [m.id, m.mealType]));
      const stored = (m: (typeof day.meals)[number]) => ({
        mealId: m.id,
        key: m.toppingKey,
        amount: m.toppingAmount,
      });
      const stays = toppingRowsOf(day.meals.filter(stands).map(stored), ask.options, mealTypeOf);
      const macrosBefore = rowsMacros(
        [...counted, ...toppingRowsOf(day.meals.map(stored), ask.options, mealTypeOf)],
        (r) => r.quantityScale,
      );
      const sizing = sizingOfDay(day, day.plan);
      const keep = keepsOnTarget(day.plan);
      // A plan that wastes less keeps a day on its target as it is, its topping with it, as a joint plan does: not where
      // a topping stands on a meal that is no longer a place for one.
      if (
        keep &&
        day.meals.every((m) => stands(m) || m.toppingKey === null || open.includes(m)) &&
        onTarget(macrosBefore.calories, day.calorieTarget)
      )
        return { feasibility: 'in-window', changes: [], macrosBefore, macrosAfter: macrosBefore };
      const size = (of: RebalanceMeal[]) =>
        sizeDay(of, day.calorieTarget, sizing.aim, sizing.dietType, sizing.kinds, keep);
      const places = standingCarbs
        ? []
        : open.flatMap((m) => {
            const dish = ask.traits.get(m.recipeId!);
            return dish ? [{ mealId: m.id, meal: m.mealType as MealType, dish }] : [];
          });
      const { sized, topping } = bandTopAndSize(
        [...counted, ...stays].map(toEngineMeal),
        day.calorieTarget,
        sizing.aim,
        places,
        ask.options,
        ask.eater,
        band,
        size,
        ask.usedBefore,
        carbsToppingOf(open),
      );
      const { scales, feasibility } = sized;
      const changes = await this.persistScales(rows, scales, tx);
      const given = topping ? toppingRowsOf([topping], ask.options, mealTypeOf) : [];
      // A meal its pot holds says so where the day would have given it more.
      await keepHeld(
        tx,
        heldAtPots(
          rows,
          scales,
          () => size([...freeOfPots(counted), ...stays, ...given].map(toEngineMeal)).scales,
        ),
      );
      for (const m of day.meals) {
        if (stands(m)) continue;
        const mine = topping?.mealId === m.id ? topping : null;
        if ((mine?.key ?? null) === m.toppingKey && (mine?.amount ?? null) === m.toppingAmount)
          continue;
        await tx.plannedMeal.update({
          where: { id: m.id },
          data: { toppingKey: mine?.key ?? null, toppingAmount: mine?.amount ?? null },
        });
      }
      const macrosAfter = rowsMacros(
        [...counted, ...stays, ...given],
        (r) => scales.get(r.id) ?? r.quantityScale,
      );
      return { feasibility, changes, macrosBefore, macrosAfter };
    }
    if (day.plan.jointPlanId === null) {
      // A plan of one of any other diet gives no toppings: one left from a plan made together comes off the meals not
      // eaten, which are sized without it. An eaten meal keeps its topping.
      const topped = day.meals.filter((m) => m.eatenAt === null && m.toppingKey !== null);
      if (topped.length > 0)
        await tx.plannedMeal.updateMany({
          where: { id: { in: topped.map((m) => m.id) } },
          data: { toppingKey: null, toppingAmount: null },
        });
      const macrosBefore = rowsMacros(counted, (r) => r.quantityScale);
      const size = aloneSizer(day);
      const { scales, feasibility } = size(counted);
      const changes = await this.persistScales(rows, scales, tx);
      // A meal its pot holds says so where the day would have given it more.
      await keepHeld(
        tx,
        heldAtPots(rows, scales, () => size(freeOfPots(counted)).scales),
      );
      const macrosAfter = rowsMacros(counted, (r) => scales.get(r.id) ?? r.quantityScale);
      return { feasibility, changes, macrosBefore, macrosAfter };
    }

    // A day of a joint plan: the plates of its shared meals not eaten are chosen again (`plateDay`), and their
    // toppings put on again as the day is sized (`topAndSizeDay`). A plate or a topping eaten with its meal counts
    // and stays, as one of a meal whose portion is held does, and a leftover keeps the plate it was cooked on; one on a meal that is no longer a place for it
    // goes: a meal eaten apart, or one whose dish the other plan's meal no longer holds, which the end of the
    // write unlinks.
    const joint = await this.jointSizing(start, tx, named, least);
    if (joint.kept)
      return {
        feasibility: 'in-window',
        changes: [],
        macrosBefore: joint.macrosBefore,
        macrosAfter: joint.macrosBefore,
      };
    const {
      partners,
      oneDish,
      stands,
      open,
      rowsWith,
      stays,
      toppingRows,
      macrosBefore,
      bare,
      topAndSize,
      storedPlates,
      scales,
      toppings,
    } = joint;
    const changes = await this.persistScales(rows, scales, tx);
    // A meal its pot holds says so where the day would have given it more.
    await keepHeld(
      tx,
      heldAtPots(
        rows,
        scales,
        () => topAndSize(bare.map((meal) => ({ ...meal, mostScale: undefined }))).scales,
      ),
    );
    for (const m of day.meals) {
      if (stands(m)) continue;
      const chosen = toppings.find((choice) => choice.mealId === m.id);
      const key = chosen?.key ?? null;
      const amount = chosen?.amount ?? null;
      const plate = open.includes(m) ? (storedPlates.get(m.id) ?? null) : plateOfMeal(m.plate);
      const samePlate = JSON.stringify(plate) === JSON.stringify(plateOfMeal(m.plate));
      if (key === m.toppingKey && amount === m.toppingAmount && samePlate) continue;
      await tx.plannedMeal.update({
        where: { id: m.id },
        data: {
          toppingKey: key,
          toppingAmount: amount,
          ...(samePlate ? {} : { plate: plateAsJson(plate) }),
        },
      });
    }
    // A meal whose dish the other plan's meal no longer holds is that person's own now as well: a topping on
    // their plate goes too, and their day is sized again. Done once this day's toppings are written, so that
    // their day finds none here to send it back.
    const diverged = partners
      .filter((shared) => !oneDish.has(shared.id))
      .map((shared) => shared.id);
    if (diverged.length > 0) {
      const theirs = await tx.plannedMeal.findMany({
        where: {
          sharedMealId: { in: diverged },
          OR: [{ toppingKey: { not: null } }, { plate: { not: Prisma.DbNull } }],
          eatenAt: null,
          day: { planId: { not: day.planId } },
        },
        select: { dayId: true, day: { select: { planId: true } } },
      });
      for (const dayId of new Set(theirs.map((meal) => meal.dayId)))
        await this.rebalanceDayInternal(dayId, tx, today);
      // Their plan changed: a client that holds it reads it again.
      for (const planId of new Set(theirs.map((meal) => meal.day.planId)))
        await tx.mealPlan.update({ where: { id: planId }, data: { revision: { increment: 1 } } });
    }
    const after = [
      ...rowsWith(storedPlates),
      ...stays,
      ...toppingRows(
        toppings.map((choice) => ({
          mealId: choice.mealId,
          key: choice.key,
          amount: choice.amount,
        })),
      ),
    ];
    const macrosAfter = rowsMacros(after, (r) => scales.get(r.id) ?? r.quantityScale);
    return {
      feasibility:
        Math.abs(macrosAfter.calories - day.calorieTarget) <=
        REBALANCE_TOLERANCE * day.calorieTarget
          ? 'in-window'
          : 'best-effort',
      changes,
      macrosBefore,
      macrosAfter,
    };
  }

  /**
   * How a day of a joint plan is sized (`sizeDayOf`), worked out and not written: its plates and toppings chosen again
   * and its meals sized, or that it is kept as it is (`kept`), as a plan that wastes less keeps a day on its target.
   */
  private async jointSizing(
    start: DayToSize,
    tx: Prisma.TransactionClient,
    named: ReadonlyMap<string, string>,
    least: ReadonlyMap<string, number>,
  ) {
    const { day, pots, diary, counted, band, standingCarbs } = start;
    const linked = day.meals.filter((m) => m.sharedMealId !== null && m.recipeId !== null);
    const partners = linked.length
      ? await tx.sharedMeal.findMany({
          where: { id: { in: linked.map((m) => m.sharedMealId!) } },
          select: { id: true, meals: { select: { recipeId: true } } },
        })
      : [];
    const oneDish = new Set(
      partners
        .filter(
          (shared) =>
            shared.meals.length === 2 && shared.meals[0]!.recipeId === shared.meals[1]!.recipeId,
        )
        .map((shared) => shared.id),
    );
    // What is on the plate of a meal eaten stays there, and so it does where the meal's portion is held, while the other
    // plan has the same dish: a hold keeps the meal as the user left it.
    const stands = (m: (typeof day.meals)[number]): boolean =>
      m.eatenAt !== null ||
      (m.portionHeld && m.sharedMealId !== null && oneDish.has(m.sharedMealId));
    // In the order they are eaten, as a run of the planner takes them: the rows come in no order of their own, and
    // a topping that brings the day as near on two plates goes on the first, wherever it was before a change.
    const places = linked
      .filter(
        (m) =>
          oneDish.has(m.sharedMealId!) &&
          !stands(m) &&
          m.leftoverFromDate === null &&
          m.source === 'CATALOGUE',
      )
      .sort((a, b) => mealRank(a.mealType) - mealRank(b.mealType));
    const ask = await toppingAskOfDay(
      tx,
      { id: day.planId, profileId: day.plan.profileId },
      judgeOfDay(day, day.plan),
      day.date,
      places.map((m) => m.recipeId!),
    );
    // The meals whose plates are chosen here: those of the places, if they are served on a plate.
    const open = day.meals.filter((m) => !stands(m) && m.leftoverFromDate === null);
    const dishes = await plateDishesOf(
      tx,
      places.map((m) => m.recipeId!),
    );
    const plating = places.flatMap((m) => {
      const dish = dishes.get(m.recipeId!);
      return dish ? [{ mealId: m.id, dish, now: plateOfMeal(m.plate) }] : [];
    });
    /** The day's rows, those of the open meals with the plates given (none for any other). */
    const rowsWith = (plates: ReadonlyMap<string, StoredPlate>): RebalanceRow[] => [
      ...flooredAt(
        cappedBy(
          day.meals.map((m) =>
            open.includes(m)
              ? toRebalanceRow({ ...m, plate: plates.get(m.id) ?? null })
              : toRebalanceRow(m),
          ),
          pots,
        ),
        least,
      ),
      ...restRebalanceRows(day.meals),
      ...diaryRows(diary.get(isoDate(day.date))),
    ];
    const mealTypeOf = new Map(day.meals.map((m) => [m.id, m.mealType]));
    const toppingRows = (
      of: readonly { mealId: string; key: string | null; amount: number | null }[],
    ) => toppingRowsOf(of, ask.options, mealTypeOf);
    const stays = toppingRows(
      day.meals
        .filter(stands)
        .map((m) => ({ mealId: m.id, key: m.toppingKey, amount: m.toppingAmount })),
    );
    const macrosBefore = rowsMacros(
      [
        ...counted,
        ...toppingRows(
          day.meals.map((m) => ({ mealId: m.id, key: m.toppingKey, amount: m.toppingAmount })),
        ),
      ],
      (r) => r.quantityScale,
    );
    // A plan that wastes less keeps a day on its target as it is, its plates and toppings with it: the shopping and the
    // pot were for them (`keepsOnTarget`). Not where a change parted the dishes of the two plans, nor where a topping
    // or a plate stands on a meal that is no longer a place for one: those are put right as ever.
    if (
      keepsOnTarget(day.plan) &&
      partners.every((shared) => oneDish.has(shared.id)) &&
      open.every((m) => (m.toppingKey === null && m.plate === null) || places.includes(m)) &&
      onTarget(macrosBefore.calories, day.calorieTarget)
    )
      return { kept: true as const, macrosBefore };
    const aim = aimOfDay(day, day.plan);
    const bare = [...rowsWith(new Map()), ...stays].map(toEngineMeal);
    const plates = plateDay(bare, new Map(), plating, aim, ask.eater);
    const platingOf = new Map(plating.map((place) => [place.mealId, place]));
    const storedPlates = new Map(
      [...plates].map(([mealId, plate]) => [
        mealId,
        storedPlateOf(platingOf.get(mealId)!.dish, plate),
      ]),
    );
    const topAndSize = (meals: typeof bare) =>
      topAndSizeDay(
        withPlates(meals, plates, platingOf),
        day.calorieTarget,
        aim,
        places.flatMap((m) => {
          const dish = ask.traits.get(m.recipeId!);
          const only = named.get(m.id);
          return dish
            ? [{ mealId: m.id, meal: m.mealType as MealType, dish, ...(only ? { only } : {}) }]
            : [];
        }),
        ask.options,
        ask.eater,
        ask.used,
        undefined,
        // Last, the topping of carbohydrate of a banded diet's day, on a place still without a topping.
        band && !standingCarbs ? { limits: band, now: carbsToppingOf(places) } : undefined,
      );
    const { scales, toppings } = topAndSize(bare);
    return {
      kept: false as const,
      partners,
      oneDish,
      stands,
      open,
      rowsWith,
      stays,
      toppingRows,
      macrosBefore,
      bare,
      topAndSize,
      storedPlates,
      scales,
      toppings,
    };
  }

  /**
   * How the day `dayId` would be sized were some of its meals to hold another dish, as a swap leaves them before the
   * day is sized again: a function of those meals, by id, giving what the sizing changes of each meal of the day (its
   * scale, and the topping a meal not eaten no longer has), as `sizeDayOf` sizes a day of a plan of one person on a
   * diet that is no band, by the same sizing (`aloneSizer`). `exact` says whether that is how the day is sized; a day
   * of a joint plan, or of a banded diet, which a plate or a topping is chosen for as it is sized, is worked out near
   * it, without them. Read once; null for a day that is not sized, skipped or before today.
   */
  async sizingWith(
    dayId: string,
    today: string,
  ): Promise<{
    exact: boolean;
    size: (instead: ReadonlyMap<string, Partial<RebalanceMealRow>>) => Map<string, SizedMeal>;
  } | null> {
    const start = await this.dayToSize(dayId, this.prisma, today, new Map());
    if (!start) return null;
    const { day, pots, diary, band } = start;
    const alone = day.plan.jointPlanId === null;
    const size = aloneSizer(day);
    const entered = diary.get(isoDate(day.date));
    return {
      exact: alone && band === null,
      size: (instead) => {
        const meals = day.meals.map(
          (meal) => ({ ...meal, ...instead.get(meal.id) }) as RebalanceMealRow,
        );
        // A meal given another dish is no longer eaten from a pot cooked already.
        const left = new Map([...pots].filter(([mealId]) => !instead.has(mealId)));
        const { scales } = size(
          countedRows(cappedBy(meals.map(toRebalanceRow), left), meals, entered),
        );
        const sized = new Map<string, SizedMeal>();
        for (const meal of day.meals) {
          const scale = scales.get(meal.id);
          // A plan of one of a diet that is no band gives no toppings: those on meals not eaten come off.
          const bare = alone && band === null && meal.eatenAt === null && meal.toppingKey !== null;
          if (scale === undefined && !bare) continue;
          sized.set(meal.id, {
            ...(scale === undefined ? {} : { quantityScale: scale }),
            ...(bare ? { toppingKey: null, toppingAmount: null } : {}),
          });
        }
        return sized;
      },
    };
  }

  /**
   * Whether sizing a day of a joint plan again would change it (`MealPlanDay.resizes`): a portion, a plate or a topping
   * of a meal not eaten, or a meal whose dish the other plan's meal no longer holds. Worked out as `sizeDayOf` sizes it,
   * and not written.
   */
  async resizesJoint(dayId: string, today: string): Promise<boolean> {
    const start = await this.dayToSize(dayId, this.prisma, today, new Map());
    if (!start) return false;
    const joint = await this.jointSizing(start, this.prisma, new Map(), new Map());
    if (joint.kept) return false;
    if (joint.partners.some((shared) => !joint.oneDish.has(shared.id))) return true;
    if (
      start.rows.some(
        (row) =>
          Math.abs((joint.scales.get(row.id) ?? row.quantityScale) - row.quantityScale) >= 1e-9,
      )
    )
      return true;
    return start.day.meals.some((m) => {
      if (joint.stands(m)) return false;
      const chosen = joint.toppings.find((choice) => choice.mealId === m.id);
      const plate = joint.open.includes(m)
        ? (joint.storedPlates.get(m.id) ?? null)
        : plateOfMeal(m.plate);
      return (
        (chosen?.key ?? null) !== m.toppingKey ||
        (chosen?.amount ?? null) !== m.toppingAmount ||
        JSON.stringify(plate) !== JSON.stringify(plateOfMeal(m.plate))
      );
    });
  }

  /**
   * The days of the plan from `from` to its end as the plan-wide sizing counts
   * them, and what it makes of them (`rebalanceDays`): what a day cannot absorb
   * is spread over the others inside their windows, no dish past twice its
   * portion. A day before `today` is done with: its meals stay as they are. A
   * skipped day takes no part. What the profile's diary holds for a day counts
   * as eaten. Nothing is written.
   */
  private async planRest(
    db: Prisma.TransactionClient,
    planId: string,
    from: string,
    today: string,
  ) {
    const plan = await db.mealPlan.findUnique({
      where: { id: planId },
      include: {
        profile: { select: { macroKinds: true } },
        days: {
          orderBy: { date: 'asc' },
          include: {
            meals: {
              include: { recipe: { select: REBALANCE_MACRO_SELECT } },
            },
          },
        },
      },
    });
    if (!plan) return null;
    // A meal eaten from a pot cooked already is held to what the pot holds for it.
    const pots = PlanOptions.parse(plan.options).mealPrepFriendly
      ? potsOf(plan.days, today, await leftoversGiven(db, plan.days))
      : new Map<string, Pot>();
    // What lies before the day asked for is not changed after the fact.
    const days = plan.days.filter((d) => isoDate(d.date) >= from && !isSkipped(d));
    const diary = await diaryOfDays(db, plan.profileId, days, plan.id);
    const toppings = await storedToppingRows(db, days);
    const dayRows = days.map((d) => ({
      id: d.id,
      target: d.calorieTarget,
      past: isoDate(d.date) < today,
      ...sizingOfDay(d, plan),
      rows: cappedBy(d.meals.map(toRebalanceRow), pots),
      // What the day holds beside its dishes, which stays as it is: the rests of packs, the toppings and what its diary
      // holds, in a row of the day's own, as the ids of the meals are the plan's.
      beside: [
        ...restRebalanceRows(d.meals),
        ...toppings.get(d.id)!,
        ...diaryRows(diary.get(isoDate(d.date)), `diary:${isoDate(d.date)}`),
      ],
    }));
    /** The sizing of the days, with `rowsOf` each day's rows of its meals. */
    const spread = (rowsOf: (day: (typeof dayRows)[number]) => RebalanceRow[]) =>
      rebalanceDays(
        dayRows.map((d) => ({
          target: d.target,
          aim: d.aim,
          dietType: d.dietType,
          kinds: d.kinds,
          meals: [...rowsOf(d), ...d.beside].map((row) => ({
            ...toEngineMeal(row),
            locked: toEngineMeal(row).locked || d.past,
          })),
        })),
      );
    return {
      dayRows,
      result: spread((d) => d.rows),
      pots,
      /** The scales the sizing would give the meals with no pot to hold them (`heldAtPots`). */
      free: () => spread((d) => freeOfPots(d.rows)).scales,
    };
  }

  /**
   * Share the surplus/deficit across the days from `from` to the end of the
   * plan (`planRest`), and write it. The write it is part of shares it again
   * once the rests of packs have followed it (`noteSizing`).
   */
  async rebalanceRestInternal(
    planId: string,
    tx: Prisma.TransactionClient,
    from: string,
    today: string,
  ): Promise<RebalanceSummary | null> {
    const sized = await this.sizeRestOf(planId, tx, from, today);
    if (!sized) return null;
    noteSizing(
      tx,
      sized.summary,
      sized.days,
      async () => (await this.sizeRestOf(planId, tx, from, today))?.summary ?? null,
      planId,
    );
    return sized.summary;
  }

  /** The sizing of the rest of a plan `rebalanceRestInternal` makes, made and written, with the days it sized. */
  private async sizeRestOf(
    planId: string,
    tx: Prisma.TransactionClient,
    from: string,
    today: string,
  ): Promise<{ summary: RebalanceSummary; days: string[] } | null> {
    const planned = await this.planRest(tx, planId, from, today);
    if (!planned) return null;
    const { dayRows, result, pots, free } = planned;
    const { scales, feasibility, unabsorbed } = result;
    const allRows = dayRows.flatMap((d) => d.rows);
    const counted = dayRows.flatMap((d) => [...d.rows, ...d.beside]);
    const macrosBefore = rowsMacros(counted, (r) => r.quantityScale);
    // What a pot cooked already holds for a meal eaten from it is kept before the meal moves, and a meal it holds
    // says so where the sizing would have given it more.
    await keepPots(tx, allRows, pots);
    const changes = await this.persistScales(allRows, scales, tx);
    await keepHeld(tx, heldAtPots(allRows, scales, free));
    // A spread is the user's choice: the days it moves keep their part of it (`keptChoice`) until he changes them.
    await keepSpread(
      tx,
      dayRows
        .filter((d) => d.rows.some((r) => changes.some((c) => c.mealId === r.id)))
        .map((d) => d.id),
    );
    const macrosAfter = rowsMacros(counted, (r) => scales.get(r.id) ?? r.quantityScale);
    return {
      summary: {
        feasibility,
        changes,
        macrosBefore,
        macrosAfter,
        unabsorbedKcal: Math.round(unabsorbed),
      },
      days: dayRows.filter((d) => !d.past).map((d) => d.id),
    };
  }

  /** Persist only the meals whose quantity scale actually changed. */
  private async persistScales(
    rows: RebalanceRow[],
    scales: Map<string, number>,
    tx: Prisma.TransactionClient,
  ): Promise<RebalanceChange[]> {
    const changes: RebalanceChange[] = [];
    const now = new Date();
    for (const r of rows) {
      const next = scales.get(r.id);
      if (next === undefined || Math.abs(next - r.quantityScale) < 1e-9) continue;
      changes.push({ mealId: r.id, before: r.quantityScale, after: next });
      await tx.plannedMeal.update({
        where: { id: r.id },
        data: { quantityScale: next, lastRebalanceAt: now },
      });
    }
    return changes;
  }

  /**
   * Whether sizing a day again would give one of its meals another portion (`MealPlanDay.resizes`), worked out as
   * `rebalanceDayInternal` would size it and not written. A day of a joint plan chooses its plates and toppings again
   * as well: here it is so wherever it has a meal of a recipe not eaten yet, and `resizesJoint` works it out.
   */
  resizes(
    meals: RebalanceMealRow[],
    day: { calorieTarget: number; overrides: unknown; aim: unknown },
    diary: Pick<DiaryOnDay, 'nutrition' | 'fiber'> | null,
    plan: {
      dietType: string;
      macroSplit: unknown;
      calorieTarget: number;
      jointPlanId: string | null;
      options: unknown;
      profile?: { macroKinds: unknown } | null;
    },
    pots: ReadonlyMap<string, Pot>,
  ): boolean {
    const movable = meals.some(
      (meal) =>
        meal.source !== 'USER_CUSTOM' &&
        meal.recipe !== null &&
        meal.eatenAt === null &&
        meal.leftoverFromDate === null,
    );
    if (!movable) return false;
    if (plan.jointPlanId !== null) return true;
    const sizing = sizingOfDay(day, plan);
    const { scales } = sizeDay(
      [
        ...cappedBy(meals.map(toRebalanceRow), pots),
        ...restRebalanceRows(meals),
        ...diaryRows(diary),
      ].map(toEngineMeal),
      day.calorieTarget,
      sizing.aim,
      sizing.dietType,
      sizing.kinds,
      keepsOnTarget(plan),
    );
    return meals.some(
      (meal) => Math.abs((scales.get(meal.id) ?? meal.quantityScale) - meal.quantityScale) >= 1e-9,
    );
  }

  /**
   * For each meal of a plan made for cooking ahead, the other meals of the same
   * cooking, as the plan stands. Read before a change: the cookings are what the
   * dishes of the plan make them.
   */
  async cookedWith(
    db: Pick<Prisma.TransactionClient, 'mealPlanDay'>,
    planId: string,
    options: PlanOptions,
  ): Promise<Map<string, CookedMeal[]>> {
    const found = new Map<string, CookedMeal[]>();
    if (!options.mealPrepFriendly) return found;
    const days = await db.mealPlanDay.findMany({
      where: { planId },
      orderBy: { date: 'asc' },
      select: {
        id: true,
        date: true,
        overrides: true,
        meals: {
          select: {
            id: true,
            mealType: true,
            recipeId: true,
            source: true,
            eatenAt: true,
            servings: true,
            quantityScale: true,
            swapHistory: true,
            leftoverFromDate: true,
            leftoverFromMealType: true,
            recipe: { select: { caloriesPerServing: true } },
          },
        },
      },
    });
    const { cookings } = cookingsOf(
      days.map((day) => ({
        date: day.date,
        meals: day.meals.map((meal) => ({
          ...meal,
          recipeId: meal.source === 'USER_CUSTOM' ? null : meal.recipeId,
        })),
      })),
    );
    for (const places of cookings) {
      const meals = places.map(({ day, meal: row, stand }) => ({
        stand,
        meal: {
          id: row.id,
          dayId: days[day]!.id,
          dayIndex: day,
          date: isoDate(days[day]!.date),
          // A leftover standing where it was left: done with, as an eaten meal is.
          mealType: (stand ? row.leftoverFromMealType : row.mealType) as MealType,
          recipeId: row.recipeId!,
          eaten: stand || row.eatenAt !== null,
          skipped: isSkipped(days[day]!),
          swapHistory: stand ? [] : (row.swapHistory ?? []),
          held: row.recipe!.caloriesPerServing * row.servings * row.quantityScale,
        } satisfies CookedMeal,
      }));
      for (const { meal, stand } of meals)
        if (!stand)
          found.set(
            meal.id,
            meals.filter((other) => other.meal !== meal).map((other) => other.meal),
          );
    }
    return found;
  }

  /**
   * Put a recipe on other meals of a cooking, each sized to what it holds now,
   * and return those that took it. A meal that was eaten, or of a day that has
   * passed or is skipped, stays: what was eaten is a record.
   */
  async carryDish(
    tx: Prisma.TransactionClient,
    meals: readonly CookedMeal[],
    recipe: { id: string; caloriesPerServing: number },
    today: string,
    picked: { reason: string | null } | null = null,
  ): Promise<CookedMeal[]> {
    const open = meals.filter((meal) => meal.recipeId !== recipe.id && mayCarry(meal, today));
    for (const meal of open)
      await tx.plannedMeal.update({
        where: { id: meal.id },
        data: {
          recipeId: recipe.id,
          servings: fitServings(recipe.caloriesPerServing, meal.held),
          quantityScale: 1,
          swapHistory: meal.swapHistory.includes(meal.recipeId)
            ? meal.swapHistory
            : [...meal.swapHistory, meal.recipeId],
          modelPicked: picked !== null,
          modelReason: picked?.reason ?? null,
          // A hold on the portion of the dish it replaces goes with that dish.
          portionHeld: false,
        },
      });
    // Each keeps the rests of packs its new dish holds the ingredients of.
    await settleNewRecipes(
      tx,
      open.map((meal) => meal.id),
    );
    return open;
  }

  /**
   * After the dishes of some days changed: put each new dish on the meals cooked
   * with the one it replaced, on the other days, where it may stand on that meal,
   * and size those days. `cookedWith` is the cookings as they were before the change.
   */
  async carryToOtherDays(
    tx: Prisma.TransactionClient,
    planId: string,
    cookedWith: ReadonlyMap<string, CookedMeal[]>,
    moves: readonly { mealId: string; recipeId: string }[],
    changedDays: ReadonlySet<string>,
    today: string,
  ): Promise<void> {
    const places = moves.flatMap(({ mealId, recipeId }) =>
      (cookedWith.get(mealId) ?? [])
        .filter((meal) => !changedDays.has(meal.dayId))
        .map((meal) => ({ meal, recipeId })),
    );
    if (places.length === 0) return;
    const plan = await tx.mealPlan.findUniqueOrThrow({
      where: { id: planId },
      include: { profile: { include: { preferences: true } } },
    });
    const recipes = await tx.recipe.findMany({
      where: { id: { in: places.map((place) => place.recipeId) } },
      select: { ...CANDIDATE, caloriesPerServing: true },
    });
    if (!plan.profile) return;
    const restrictions = await restrictionsFor(tx, { ...plan, profile: plan.profile });
    const carried: CookedMeal[] = [];
    for (const { meal, recipeId } of places) {
      const recipe = recipes.find((one) => one.id === recipeId);
      if (!recipe || violations(recipe, restrictions, meal.mealType).length > 0) continue;
      carried.push(...(await this.carryDish(tx, [meal], recipe, today)));
    }
    for (const dayId of new Set(carried.map((meal) => meal.dayId)))
      await this.rebalanceDayInternal(dayId, tx, today);
    await this.noteOutsideLimits(
      tx,
      planId,
      carried.map((meal) => meal.id),
    );
  }

  /**
   * What the meals named are outside of, as the plan now stands, goes into its
   * report, and is said for as long as they hold the recipe they hold now.
   */
  async noteOutsideLimits(
    tx: Prisma.TransactionClient,
    planId: string,
    mealIds: readonly string[],
  ): Promise<void> {
    if (mealIds.length === 0) return;
    const plan = await tx.mealPlan.findUniqueOrThrow({
      where: { id: planId },
      select: {
        id: true,
        report: true,
        options: true,
        profile: { select: { preferences: true } },
        days: { orderBy: { date: 'asc' }, select: { id: true, date: true } },
      },
    });
    const kept = StoredReport.nullable().parse(plan.report ?? null);
    if (!kept || !plan.profile) return;
    const limits = await readPlanLimits(
      tx,
      { ...plan, profile: plan.profile },
      this.config.get('DEFAULT_MAX_REPEATS_PER_RECIPE', { infer: true }),
    );
    const meals = await tx.plannedMeal.findMany({
      where: { id: { in: [...mealIds] } },
      select: {
        id: true,
        dayId: true,
        mealType: true,
        recipe: {
          select: {
            id: true,
            prepMinutes: true,
            cookMinutes: true,
            ingredients: LINES_OF_KINDS,
          },
        },
      },
    });
    const report = meals.reduce((sofar, meal) => {
      if (!meal.recipe) return sofar;
      const dayIndex = plan.days.findIndex((day) => day.id === meal.dayId);
      const gaveWay = limits.breaks(meal.recipe, dayIndex, new Set([meal.id]));
      return gaveWay.length === 0
        ? sofar
        : withMealOutside(sofar, {
            date: isoDate(plan.days[dayIndex]!.date),
            slot: meal.mealType as MealType,
            recipeId: meal.recipe.id,
            gaveWay,
          });
    }, kept);
    if (report !== kept) await tx.mealPlan.update({ where: { id: planId }, data: { report } });
  }

  /**
   * Note what the days a swap is about to change hold, for the revision the
   * swap leaves the plan at. Called inside the swap's transaction, before it
   * writes anything.
   */
  async rememberSwap(
    tx: Prisma.TransactionClient,
    planId: string,
    readAtRevision: number,
    dayIds: readonly string[],
    /** The other plan of a joint plan the swap changed as well, at the revision it read: taken back with this one. */
    also: { planId: string; revision: number } | null = null,
  ): Promise<void> {
    const meals = await tx.plannedMeal.findMany({
      where: { dayId: { in: [...dayIds] } },
      select: { ...NOTED_MEAL, sharedMealId: true },
    });
    // The links of the meals both people of a joint plan eat, so that taking the swap back links again a meal it
    // made one person's own.
    const shared = await tx.sharedMeal.findMany({
      where: {
        id: { in: meals.flatMap((meal) => (meal.sharedMealId ? [meal.sharedMealId] : [])) },
      },
      select: {
        id: true,
        date: true,
        mealType: true,
        apart: true,
        meals: { select: { id: true, dayId: true, day: { select: { planId: true } } } },
      },
    });
    const links: NotedLink[] = shared.flatMap((link) =>
      link.meals.length === 2
        ? [
            {
              id: link.id,
              date: isoDate(link.date),
              mealType: link.mealType,
              apart: link.apart,
              meals: [link.meals[0]!.id, link.meals[1]!.id],
            },
          ]
        : [],
    );
    const lastSwap: StoredSwap = {
      revision: readAtRevision + 1,
      meals: meals.map(({ sharedMealId: _, ...meal }) => meal),
      ...(links.length > 0 ? { links } : {}),
      ...(also ? { also: { planId: also.planId, revision: also.revision + 1 } } : {}),
    };
    const keep = () =>
      tx.mealPlan.update({
        where: { id: planId },
        data: { lastSwap: lastSwap as Prisma.InputJsonValue },
      });
    // Made for this plan alone, the swap makes a dish both ate this person's own, and the other person's day is sized
    // without it: their days are noted as well, to be put back with these while their plan stands as the swap left it.
    const theirs = also
      ? []
      : shared.flatMap((link) => link.meals.filter((meal) => meal.day.planId !== planId));
    const partner = theirs[0]
      ? {
          planId: theirs[0].day.planId,
          from: (
            await tx.mealPlan.findUniqueOrThrow({
              where: { id: theirs[0].day.planId },
              select: { revision: true },
            })
          ).revision,
          meals: await tx.plannedMeal.findMany({
            where: { dayId: { in: theirs.map((meal) => meal.dayId) } },
            select: NOTED_MEAL,
          }),
        }
      : null;
    await keep();
    // A day of the plans the swap sizes because its rests moved is held too, as the swap finds it, so that taking the
    // swap back puts its portions back as well.
    const noted = new Set([...dayIds, ...theirs.map((meal) => meal.dayId)]);
    keepBeforeSizing(tx, async (dayId, rests) => {
      if (noted.has(dayId)) return;
      const day = await tx.mealPlanDay.findUnique({
        where: { id: dayId },
        select: { planId: true },
      });
      const into =
        day?.planId === planId
          ? lastSwap.meals
          : partner && day?.planId === partner.planId
            ? partner.meals
            : null;
      if (!into) return;
      noted.add(dayId);
      const found = await tx.plannedMeal.findMany({ where: { dayId }, select: NOTED_MEAL });
      into.push(
        ...found.map((meal) =>
          rests.has(meal.id) ? { ...meal, rests: rests.get(meal.id) } : meal,
        ),
      );
      await keep();
    });
    // Their plan is noted at the revision the swap leaves it at, once all the swap does is done: where the swap
    // changed it, by a day sized or a link undone.
    if (partner)
      whenWritten(tx, async () => {
        const at = await tx.mealPlan.findUnique({
          where: { id: partner.planId },
          select: { revision: true },
        });
        const undone =
          (await tx.sharedMeal.count({ where: { id: { in: links.map((link) => link.id) } } })) <
          links.length;
        if (!at || (at.revision === partner.from && !undone)) return;
        lastSwap.partner = { planId: partner.planId, revision: at.revision, meals: partner.meals };
        await keep();
      });
  }

  /** Take back the last swap of a plan, on the plan as that swap left it. */
  async undoSwap(
    userId: string,
    locale: Locale,
    req: UndoSwapRequest,
    clientToday: string | null = null,
  ): Promise<RebalanceResult> {
    const plan = await this.prisma.mealPlan.findUnique({
      where: { id: req.planId },
      select: {
        revision: true,
        lastSwap: true,
        profile: { select: { userId: true } },
      },
    });
    if (!plan?.profile || plan.profile.userId !== userId)
      throw new NotFoundException({ error: 'PLAN_NOT_FOUND', message: 'Meal plan not found.' });
    const swap = StoredSwap.nullable().parse(plan.lastSwap ?? null);
    if (!swap) {
      throw new ConflictException({
        error: 'NOTHING_TO_UNDO',
        message: 'There is no swap of this plan to take back.',
      });
    }
    if (swap.revision !== plan.revision || req.revision !== plan.revision) {
      throw new ConflictException({
        error: 'PLAN_CHANGED',
        message: 'The plan changed after the swap: it can no longer be taken back.',
      });
    }
    // A swap made for both is taken back in the other plan too, while that plan is as the swap left it.
    const also = swap.also
      ? await this.prisma.mealPlan.findFirst({
          where: { id: swap.also.planId, revision: swap.also.revision, profile: { userId } },
          select: { id: true, revision: true, lastSwap: true },
        })
      : null;
    const theirs = also ? StoredSwap.nullable().parse(also.lastSwap ?? null) : null;
    const together =
      also && theirs?.revision === also.revision ? { plan: also, swap: theirs } : null;
    const today = clientToday ?? this.today();
    await writePlans(
      this.prisma,
      [
        { planId: req.planId, revision: req.revision },
        ...(together ? [{ planId: together.plan.id, revision: together.plan.revision }] : []),
      ],
      today,
      'swap-undo',
      async (tx) => {
        /** The days put back as the swap found them. */
        const put = new Set<string>();
        for (const [planId, taken] of [
          [req.planId, swap],
          ...(together ? [[together.plan.id, together.swap] as const] : []),
        ] as const) {
          for (const day of await putBackMeals(tx, taken.meals)) put.add(day);
          await tx.mealPlan.update({ where: { id: planId }, data: { lastSwap: Prisma.JsonNull } });
        }
        // The other person's days a swap for this plan alone changed go back too, while their plan stands as the
        // swap left it: claimed here at that revision.
        const partner = swap.partner;
        const theirsBack = partner ? await claimAt(tx, partner.planId, partner.revision) : false;
        if (partner && theirsBack)
          for (const day of await putBackMeals(tx, partner.meals)) put.add(day);
        // A dish both ate that the swap made one person's own is shared again where both meals hold it again.
        const links = swap.links ?? [];
        const { made, kept } = await linkAgain(tx, req.planId, links);
        const lost = links.filter((link) => !made.has(link.id) && !kept.has(link.id));
        const dayOf = new Map(
          (
            await tx.plannedMeal.findMany({
              where: { id: { in: links.flatMap((link) => link.meals) } },
              select: { id: true, dayId: true },
            })
          ).map((meal) => [meal.id, meal.dayId]),
        );
        const daysOf = (of: readonly NotedLink[]) =>
          of.flatMap((link) => link.meals.flatMap((mealId) => dayOf.get(mealId) ?? []));
        // Sized, not put back: a day put back whose meal is its eater's own now, which keeps no plate or topping of a
        // dish both ate, and a day of the other person linked again that was not put back, whose plate and topping
        // are chosen with the link.
        const sized = new Set([
          ...daysOf(lost).filter((dayId) => put.has(dayId)),
          ...daysOf(links.filter((link) => made.has(link.id))).filter((dayId) => !put.has(dayId)),
        ]);
        // The days put back stand as the swap found them: the rests follow them, and nothing sizes them again.
        holdDays(
          tx,
          [...put].filter((dayId) => !sized.has(dayId)),
        );
        for (const dayId of sized) await this.rebalanceDayInternal(dayId, tx, today);
        // Their plan changed even where it had moved on since the swap: a client that holds it reads it again.
        if (partner && !theirsBack && made.size > 0)
          await tx.mealPlan.update({
            where: { id: partner.planId },
            data: { revision: { increment: 1 } },
          });
      },
    );
    return this.buildRebalanceResult(
      userId,
      locale,
      req.planId,
      'day',
      null,
      req.revision,
      clientToday,
    );
  }

  /**
   * Undo: write the supplied scales verbatim (the toast's pre-edit map). A sizing of a joint plan, or of a banded diet,
   * may have changed the plates and toppings of its days as well: where the scales are those of before the change that
   * left the plan at `revision`, what that change moved on a plate goes back with them (`platesBefore`).
   */
  private async restoreScales(
    planId: string,
    restore: { mealId: string; scale: number }[],
    revision: number,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const meals = await tx.plannedMeal.findMany({
      where: { id: { in: restore.map((r) => r.mealId) }, day: { planId } },
      select: { id: true, source: true, eatenAt: true, servings: true },
    });
    const byId = new Map(meals.map((m) => [m.id, m]));
    for (const r of restore) {
      const m = byId.get(r.mealId);
      if (!m)
        throw new NotFoundException({
          error: 'MEAL_NOT_FOUND',
          message: 'Planned meal not found.',
        });
      if (m.source === 'USER_CUSTOM' || m.eatenAt != null) {
        throw new BadRequestException({
          error: 'MEAL_NOT_REBALANCEABLE',
          message: 'Custom and eaten meals are never rebalanced.',
        });
      }
      // An undo puts back what a rebalance left, and a rebalance leaves a
      // meal between half a serving and three: nothing else is an undo.
      const servings = m.servings * r.scale;
      if (servings < SERVING_MIN - SCALE_SLACK || servings > SERVING_MAX + SCALE_SLACK) {
        throw new BadRequestException({
          error: 'SCALE_OUT_OF_RANGE',
          message: `A meal holds between ${SERVING_MIN} and ${SERVING_MAX} servings.`,
        });
      }
    }
    const now = new Date();
    // The portions put back are the user's choice: each is held ("Zablokuj porcję"), so that no sizing moves it until
    // he takes the hold off.
    for (const r of restore) {
      await tx.plannedMeal.update({
        where: { id: r.mealId },
        data: { quantityScale: r.scale, lastRebalanceAt: now, portionHeld: true },
      });
    }
    for (const { mealId, side } of await platesBefore(tx, planId, revision, restore))
      await tx.plannedMeal.updateMany({
        where: { id: mealId, eatenAt: null },
        data: {
          toppingKey: side.toppingKey,
          toppingAmount: side.toppingAmount,
          plate: plateAsJson(plateOfMeal(side.plate)),
        },
      });
  }

  /** A day of the plan and its changes ("Historia dnia", `dayHistoryOf`); 404 where the plan or the day is not the user's. */
  async dayHistory(
    userId: string,
    locale: Locale,
    planId: string,
    dayId: string,
  ): Promise<DayHistory> {
    const history = await dayHistoryOf(this.prisma, userId, planId, dayId, locale);
    if (!history)
      throw new NotFoundException({ error: 'DAY_NOT_FOUND', message: 'Plan day not found.' });
    return history;
  }

  /**
   * "Zostaw porcje jak są": every meal of the day a sizing could move gets the user's hold on its portion ("Zablokuj
   * porcję"), which no sizing moves until he takes it off; written from the plan at `revision`, answered as the day's
   * history.
   */
  async keepDay(
    userId: string,
    locale: Locale,
    planId: string,
    dayId: string,
    req: KeepDayRequest,
    clientToday: string | null = null,
  ): Promise<DayHistory> {
    await this.dayHistory(userId, locale, planId, dayId);
    await writePlan(this.prisma, planId, req.revision, clientToday ?? this.today(), 'kept', (tx) =>
      tx.plannedMeal.updateMany({ where: { dayId, ...SIZED_MEAL }, data: { portionHeld: true } }),
    );
    return this.dayHistory(userId, locale, planId, dayId);
  }

  /**
   * The plan as a change left it, with what the change did to the lists and the freezer: none where nothing was
   * written (`written`, the revision the change was written from, is null).
   */
  async changedPlan(
    userId: string,
    locale: Locale,
    planId: string,
    written: number | null,
    /** The day it is for the client, by which the plan answered says what is over and what is to come. */
    clientToday: string | null,
  ): Promise<ChangedPlan> {
    const plan = await this.get(userId, locale, planId, clientToday);
    return {
      ...plan,
      ...(written === null
        ? { effects: null, undo: null }
        : await changeAnswerOf(this.prisma, planId, written + 1)),
    };
  }

  async buildRebalanceResult(
    userId: string,
    locale: Locale,
    planId: string,
    scope: 'day' | 'plan',
    summary: RebalanceSummary | null,
    /** The revision of the plan the change was written from (`writePlan`); null where nothing was written. */
    written: number | null,
    /** The day it is for the client, as `changedPlan` takes it. */
    clientToday: string | null,
  ): Promise<RebalanceResult> {
    const plan = await this.get(userId, locale, planId, clientToday);
    return {
      plan,
      ...(written === null
        ? { effects: null, undo: null }
        : await changeAnswerOf(this.prisma, planId, written + 1)),
      rebalance: summary
        ? {
            scope,
            feasibility: summary.feasibility,
            changes: summary.changes,
            unabsorbedKcal: summary.unabsorbedKcal ?? 0,
            macrosBefore: summary.macrosBefore,
            macrosAfter: summary.macrosAfter,
          }
        : null,
    };
  }

  private toSummary(
    plan: SummarisedPlan,
    pieces: PieceUses,
    toppingFoods: ToppingFoods,
    diary: Map<string, DiaryOnDay>,
  ): MealPlanSummary {
    const days = piecedDays(plan.days, pieces).map((day) => ({
      skipped: isSkipped(day),
      nutrition: dayAsItStands(
        day.meals,
        day.meals.flatMap((meal) => {
          const figures = toppingFiguresOf(meal, toppingFoods);
          return figures ? [figures.nutrition] : [];
        }),
        diary.get(isoDate(day.date))?.nutrition ?? null,
      ),
    }));
    return {
      id: plan.id,
      profileId: plan.profileId,
      startDate: isoDate(plan.startDate),
      durationDays: plan.durationDays,
      dietType: plan.dietType,
      averageDailyNutrition: averageDay(days),
      ingredientReuseScore: plan.reuseScore,
      generationMode: modelHadAPart(plan.days),
      options: PlanOptions.parse(plan.options),
      revision: plan.revision,
      createdAt: plan.createdAt.toISOString(),
      joint: jointOf(plan),
    };
  }

  private toDto(
    given: PlanWithRelations,
    locale: Locale,
    restrictions: Restrictions,
    diary: Map<string, DiaryOnDay>,
    written: Map<string, DiaryEntry[]>,
    /** The plan's shopping lists, by the days they cover. */
    lists: readonly { fromDate: Date; toDate: Date }[],
    /** The day it is for the client: what its weeks can still change starts there. */
    today: string,
    /** The days after today's and yesterday's, in the plans that hold them, for the leftovers of those days. */
    nextDays: ReadonlyMap<string, NextDay>,
    /** The pots cooked already its meals are eaten from, and the days after those meals. */
    { pots, after, given: leftovers }: PotsOfMeals,
    /** The foods of the toppings the plan's meals have. */
    toppingFoods: ToppingFoods,
    /** What the meals take of the packs (`packedMealsOf`). */
    packed: readonly PackedMeal[],
    /** What the meals take whole of eggs and tortillas (`pieceUsesOf`). */
    pieces: PieceUses,
    /** The profile's freezer as it is now, for what the plan leaves in it. */
    freezerNow: FreezerNow,
    /** What was bought by weight on the plan's lists (`listsAndFreezerOf`). */
    loose: readonly LooseBuy[] = [],
    /** How each day's macros are judged (`kindsOfDays`), by its date; a day missing is judged by aims alone. */
    kinds: ReadonlyMap<string, MacroKinds | null> = new Map(),
    /** What the plan takes out of the freezer, with whose freezer holds each package and what was taken out already. */
    freezer: Freezer | null = freezerOf(given.report),
  ): MealPlan {
    // Every figure of a meal below counts its pot's whole eggs and tortillas.
    const plan = { ...given, days: piecedDays(given.days, pieces) };
    // The plan as a whole is judged by the kinds of its profile now.
    const planKinds = storedMacroKinds(given.profile?.macroKinds);
    const listed = (date: Date): boolean =>
      lists.some((list) => list.fromDate <= date && date <= list.toDate);
    const floor = safetyFloor(plan.profile?.sex ?? null);
    const labelLimits = labelLimitsOf(plan.profile?.preferences);
    // What a plan aims at is the split it was made with: its diet's, or on the custom diet its own; one that keeps
    // grams of protein (by protein per kilogram, or held for the body), the split those grams come to at its target.
    const planSplit = sharesOfPlanDay(plan, plan.calorieTarget);
    const options = PlanOptions.parse(plan.options);
    // The number of meals a day without one of its own is set for, read from the whole plan.
    const planCount = planMealCount(plan);
    // Where the profile's diet is no longer the plan's: the dishes of the days from today outside it say so.
    const dietNow = dietMoved(plan, options, today);
    // Sort meals into canonical eating order — Prisma's row order is
    // undefined and shifts after updates, which would look like other meals
    // also changed.
    const inOrder = plan.days.map((day) =>
      [...day.meals].sort((a, b) => mealRank(a.mealType) - mealRank(b.mealType)),
    );
    const cookedOnce = options.mealPrepFriendly
      ? cookingsOf(
          plan.days.map((day) => ({
            date: day.date,
            meals: day.meals.map((m) => ({
              ...m,
              recipeId: m.source === 'USER_CUSTOM' || !m.recipe ? null : m.recipe.id,
            })),
          })),
        )
      : null;
    // Each meal of a cooking: the others, and what all of them together take.
    const cookingOf = new Map<PlannedMeal['id'], NonNullable<PlannedMeal['cooking']>>();
    for (const places of cookedOnce?.cookings ?? []) {
      const of = places.map(({ day, meal, stand }) => ({ day: plan.days[day]!, meal, stand }));
      const recipe = of[0]!.meal.recipe!;
      const servings = Math.max(1, recipe.servings);
      // A pot cooked already holds what was cooked for each meal, whatever a later sizing gave it.
      const ingredients = toPlannedIngredients(
        recipe.ingredients,
        (line) =>
          of.reduce(
            (sum, { meal }) =>
              sum +
              ((pots.get(meal.id)?.cooked ?? meal.servings * meal.quantityScale) *
                plateShare(plateOfMeal(meal.plate), line.ingredient) *
                pieceFactorOf(meal.pieces, line.ingredientId)) /
                servings,
            0,
          ),
        locale,
        restAmounts(of.map(({ meal }) => meal)),
      );
      for (const { meal, stand } of of) {
        // A leftover standing where it was left is no meal of that day.
        if (stand) continue;
        cookingOf.set(meal.id, {
          with: of
            .filter((other) => other.meal.id !== meal.id)
            .map((other) => ({
              mealId: other.meal.id,
              date: isoDate(other.day.date),
              mealType: (other.stand
                ? other.meal.leftoverFromMealType
                : other.meal.mealType) as MealType,
              eaten: other.stand || other.meal.eatenAt !== null,
            })),
          ingredients,
        });
      }
    }
    // The times of day a single dish fit when the plan was made, by day, the dish still in its place.
    const kept = StoredReport.nullable().safeParse(plan.report ?? null);
    const single = kept.success && kept.data ? kept.data.singleCandidate : [];
    const usualMeals = options.mealCount ?? plan.profile?.mealCount ?? 3;
    // The settings of the plan and its profile that keep a day off its split, for every day the plan has off it.
    const settings = planSettingsOff(options, plan.profile?.preferences ?? null);
    // The meals the person swapped for another dish.
    const swapped = new Set(
      plan.days.flatMap((day) =>
        day.meals.filter((meal) => meal.swapHistory.length > 0).map((meal) => meal.id),
      ),
    );
    // The fibre of each day its diet takes off its carbohydrate (`countedMacros`), by the day's id.
    const fiberOf = new Map<string, number>();
    const days: MealPlanDay[] = plan.days.map((day, dayIndex) => {
      const orderedMeals = inOrder[dayIndex]!;
      // A day before a change of the plan's diet, split or base target goes on aiming as the plan did then.
      const aimed = planOfDay(day, plan);
      const meals: PlannedMeal[] = orderedMeals.map((m) => {
        // Effective amount folds the rebalancer multiplier into the baseline.
        const factor = m.servings * m.quantityScale;
        const eatenAt = m.eatenAt ? m.eatenAt.toISOString() : null;
        // Custom meal: no catalogue recipe, macros frozen on the row.
        if (m.source === 'USER_CUSTOM' || !m.recipe) {
          return {
            id: m.id,
            mealType: m.mealType as MealType,
            recipe: null,
            source: 'USER_CUSTOM' as const,
            customName: m.customName ?? null,
            estimated: m.estimated,
            ingredients: [],
            servings: m.servings,
            quantityScale: m.quantityScale,
            eatenAt,
            portionHeld: m.portionHeld,
            dietOverride: false,
            restrictionConflicts: [],
            dislikedIngredientIds: [],
            modelPick: null,
            cookAhead: null,
            cooking: null,
            nutrition: mealNutrition(m),
            label: mealLabel(m),
            shared: null,
            leftover: null,
            carriedTo: null,
            leftoverOffer: null,
            pot: null,
            topping: null,
          };
        }
        const recipe = toRecipeDto(m.recipe, locale);
        // The recipe's lines are for `recipe.servings` servings; the meal takes `factor` of one.
        const ofRecipe = factor / Math.max(1, m.recipe.servings);
        return {
          id: m.id,
          mealType: m.mealType as MealType,
          recipe,
          ingredients: toPlannedIngredients(
            m.recipe.ingredients,
            // Its pot's eggs and tortillas whole: the meal's share of them.
            (line) => ofRecipe * pieceFactorOf(m.pieces, line.ingredientId),
            locale,
            restAmounts([m]),
            (line) => plateShare(plateOfMeal(m.plate), line.ingredient),
          ),
          source: 'CATALOGUE' as const,
          customName: null,
          estimated: false,
          servings: m.servings,
          quantityScale: m.quantityScale,
          eatenAt,
          portionHeld: m.portionHeld,
          // A meal the plan's diet does not admit: a favourite swapped in on
          // purpose, or a recipe whose ingredients turned out not to qualify.
          dietOverride: !fitsDiet(m.recipe.dietTags, aimed.dietType),
          // What the profile ruled out after this meal was planned. The diet has
          // its own flag above, and the meal is in the slot it was planned for.
          restrictionConflicts: [
            ...(violations(m.recipe, restrictions, m.mealType, {
              diet: true,
              meal: true,
            }).filter(
              (violation) => violation !== 'not_available',
            ) as PlannedMeal['restrictionConflicts']),
            ...(dietNow &&
            eatenAt === null &&
            isoDate(day.date) >= today &&
            !fitsDiet(m.recipe.dietTags, dietNow.profileDiet)
              ? (['diet'] as const)
              : []),
          ],
          dislikedIngredientIds: dislikedIn(m.recipe, restrictions),
          modelPick: m.modelPicked ? { reason: m.modelReason } : null,
          cookAhead: cookedOnce?.marks.get(m.id) ?? null,
          cooking: cookingOf.get(m.id) ?? null,
          nutrition: mealNutrition(m),
          label: mealLabel(m),
          shared: null,
          leftover: m.leftoverFromDate
            ? {
                date: isoDate(m.leftoverFromDate),
                mealType: m.leftoverFromMealType as MealType,
                undoable: m.eatenAt === null && m.leftoverUndo !== null,
              }
            : null,
          // A leftover is always eaten the day after the meal it was left of.
          carriedTo: m.givenLeftoverId
            ? {
                date: dateAfter(isoDate(day.date)),
                mealType: m.carriedToMealType as MealType,
                fromPot: leftovers.get(m.givenLeftoverId)?.fromPot ?? false,
              }
            : null,
          leftoverOffer: leftoverOfferOf(m, isoDate(day.date), today, nextDays),
          pot: potOf(pots.get(m.id), factor, m.givenLeftoverId, after, isoDate(day.date)),
          topping: toppingOf(m, toppingFoods, locale),
        };
      });
      // What the diary holds for the day is eaten, beside the meals.
      const entered = diary.get(isoDate(day.date)) ?? null;
      // A meal's topping is eaten with it.
      const toppings = orderedMeals.flatMap((m) => {
        const figures = toppingFiguresOf(m, toppingFoods);
        return figures ? [figures.label] : [];
      });
      const dayNutrition = sumNutrition([
        ...meals.map((m) => m.nutrition),
        ...meals.flatMap((m) => (m.topping ? [m.topping.nutrition] : [])),
        ...(entered ? [entered.nutrition] : []),
      ]);
      const dayLabel = roundLabel(
        sumLabels([...meals.map((m) => m.label), ...toppings, ...(entered ? [entered.label] : [])]),
      );
      // The fibre the day's diet takes off its carbohydrate (`countedMacros`): of its dishes and their toppings, and
      // what its diary counts so; none of a meal of one's own.
      const mealFiber = meals.map((m, at) =>
        m.source === 'CATALOGUE'
          ? labelFiber(m.label) +
            (toppingFiguresOf(orderedMeals[at]!, toppingFoods)?.label.fiber?.grams ?? 0)
          : 0,
      );
      const dayFiber = mealFiber.reduce((sum, grams) => sum + grams, 0) + (entered?.fiber ?? 0);
      fiberOf.set(day.id, dayFiber);
      const counted = countedMacros(aimed.dietType, dayNutrition, dayFiber);
      const overrides = parseDayOverrides(day.overrides);
      const skipped = isSkipped(day);
      const standing = standingOf(dayNutrition.calories, day.calorieTarget, skipped);
      const dayKinds = kinds.get(isoDate(day.date)) ?? null;
      const off =
        !skipped && meals.length > 0 && macrosOff(counted, aimed, aimOfDay(day, plan), dayKinds);
      const targetMacros = shownTargetOfDay(aimOfDay(day, plan), day.calorieTarget, aimed, counted);
      return {
        id: day.id,
        date: isoDate(day.date),
        meals,
        dayNutrition,
        countedCarbs: countedCarbsOf(aimed.dietType, counted),
        dayLabel,
        labelNotes:
          !skipped && (meals.length > 0 || entered) ? labelNotes(dayLabel, labelLimits) : [],
        diary: entered && {
          entries: entered.entries,
          nutrition: entered.nutrition,
          items: written.get(isoDate(day.date)) ?? [],
          otherPlans: entered.otherPlans.map((eaten) => ({
            ...diaryMealOf(eaten, locale),
            planId: eaten.planId,
          })),
        },
        calorieTarget: day.calorieTarget,
        targetMacros,
        macroKinds: dayKinds,
        ...standing,
        // Offered where the day stands off its target, from today on.
        resizes:
          !skipped &&
          isoDate(day.date) >= today &&
          standing.offTarget !== null &&
          this.resizes(orderedMeals, day, entered, plan, pots),
        macrosOff: off,
        // A shortfall of protein the split does not show: far less than the day aims at, said where nothing else is.
        proteinShort:
          !skipped && meals.length > 0 && proteinShortOf(dayNutrition, targetMacros, off),
        macrosOffWhy: off
          ? whyMacrosOff({
              held: { ...dayNutrition, fiber: dayFiber },
              aim: energyShares(aimOfDay(day, plan)) ?? sharesOfPlanDay(aimed, aimed.calorieTarget),
              judge: judgeOn(aimed, dayKinds),
              meals: meals.map((meal, at) => {
                const row = orderedMeals[at]!;
                return {
                  nutrition: meal.nutrition,
                  fiber: mealFiber[at]!,
                  fixed:
                    row.eatenAt !== null ||
                    row.source === 'USER_CUSTOM' ||
                    row.leftoverFromDate !== null,
                  byHand: swapped.has(row.id) || meal.dietOverride,
                };
              }),
              besides: entered ? { ...entered.nutrition, fiber: entered.fiber } : null,
              overrides: parseDayOverrides(day.overrides),
              usualMeals,
              settings,
              single: single
                .filter(
                  (one) =>
                    one.date === isoDate(day.date) &&
                    orderedMeals.some(
                      (row) => row.mealType === one.slot && row.recipeId === one.recipeId,
                    ),
                )
                .map((one) => one.slot),
            })
          : null,
        skipped,
        belowSafetyFloor: !skipped && day.calorieTarget < floor,
        overrides,
        mealCount: dayMealCount(day, planCount, plan.profile?.mealCount ?? 3),
        listed: listed(day.date),
      };
    });

    // The days as they stand, their diary included: a day resized around its diary is no shortfall of the plan.
    const average = averageDay(
      days.map((day) => ({ skipped: day.skipped, nutrition: day.dayNutrition })),
    );
    // The same as the plan's diet counts it: the fibre an average of its days' as well.
    const daysEaten = days.filter((day) => !day.skipped);
    const averageCounted = countedMacros(
      plan.dietType,
      average,
      daysEaten.reduce((sum, day) => sum + (fiberOf.get(day.id) ?? 0), 0) /
        Math.max(1, daysEaten.length),
    );
    // What the days the plan eats on aim at, each by its own target.
    const eaten = plan.days.filter((day) => !isSkipped(day));
    const meanTarget =
      eaten.reduce((sum, day) => sum + day.calorieTarget, 0) / Math.max(1, eaten.length);
    return {
      id: plan.id,
      profileId: plan.profileId,
      startDate: isoDate(plan.startDate),
      durationDays: plan.durationDays,
      dietType: plan.dietType,
      days,
      targetMoved: targetMoved(plan, options, today),
      splitMoved: splitMoved(plan, options, today),
      dietMoved: dietNow,
      mealCountMoved: mealCountMoved(plan, options, planCount, today),
      weekMoved:
        plan.profile !== null &&
        daysTheWeekMoves(
          plan.days,
          storedWeekKinds(plan.weekKinds),
          storedWeekKinds(plan.profile.weekKinds),
          today,
        ).length > 0,
      weeks: planWeeks(
        plan.days.map((day) => ({
          id: day.id,
          date: isoDate(day.date),
          calorieTarget: day.calorieTarget,
          overrides: day.overrides,
          eaten: day.meals.length > 0 && day.meals.every((meal) => meal.eatenAt !== null),
          listed: listed(day.date),
        })),
        plan.calorieTarget,
        today,
      ),
      averageDailyNutrition: average,
      averageCountedCarbs: countedCarbsOf(plan.dietType, averageCounted),
      averageDailyLabel: averageLabel(
        days.map((day) => ({ skipped: day.skipped, label: day.dayLabel })),
      ),
      targetMacros: shownTargetOfDay(
        macrosOfShares(plan.calorieTarget, planSplit),
        plan.calorieTarget,
        plan,
        averageCounted,
      ),
      macroKinds: planKinds,
      averageOff: {
        calories: standingOf(average.calories, meanTarget, eaten.length === 0).offTarget,
        macros: eaten.length > 0 && macrosOff(averageCounted, plan, undefined, planKinds),
      },
      ingredientReuseScore: plan.reuseScore,
      packs: keptMarked(
        planPacks(
          packed,
          plan.days.map((day) => isoDate(day.date)),
          locale,
          levelOf(options)?.freezes,
          freezer,
          [freezerNow],
          loose,
        ),
        plan.frozenKept,
        plan.packsKept,
      ),
      generationMode: modelHadAPart(plan.days),
      options,
      report: shownReport(plan.report, days),
      revision: plan.revision,
      createdAt: plan.createdAt.toISOString(),
      joint: null,
    };
  }
}

// ── helpers ───────────────────────────────────────────────────────────────────

/** What a product of two fractions may be off by. */
const SCALE_SLACK = 1e-6;

/** A plan as far as its summary takes: the row, and what its meals amount to. */
type SummarisedPlan = Prisma.MealPlanGetPayload<object> & {
  days: {
    date: Date;
    overrides: unknown;
    meals: (MealRow & {
      id: string;
      modelPicked: boolean;
      toppingKey: string | null;
      toppingAmount: number | null;
    })[];
  }[];
  joint: {
    cookApart: boolean;
    plans: { id: string; profileId: string; profile: { name: string } }[];
  } | null;
};

/** The other plan of the joint plan a plan belongs to, while it is there. */
const jointOf = (plan: SummarisedPlan): MealPlanSummary['joint'] => {
  const other = plan.joint?.plans.find((one) => one.id !== plan.id);
  return other
    ? {
        planId: other.id,
        profileId: other.profileId,
        profileName: other.profile.name,
        cookApart: plan.joint!.cookApart,
      }
    : null;
};

/** A plan that holds a model's pick says that a model had a part in it. */
const modelHadAPart = (
  days: readonly { meals: readonly { modelPicked: boolean }[] }[],
): MealPlan['generationMode'] =>
  days.some((day) => day.meals.some((meal) => meal.modelPicked)) ? 'ai_assisted' : 'deterministic';

interface PlanWithRelations {
  id: string;
  profileId: string;
  jointPlanId: string | null;
  startDate: Date;
  durationDays: number;
  dietType: MealPlan['dietType'];
  calorieTarget: number;
  macroSplit: unknown;
  /** The week of its profile it took (`MealPlan.weekMoved`). */
  weekKinds: unknown;
  reuseScore: number;
  options: unknown;
  report: unknown;
  /** The rests of meat and fish it freezes that the pantry was given (`KeptFrozen`). */
  frozenKept: unknown;
  /** What its packs leave that the pantry was given (`KeptLeft`). */
  packsKept: unknown;
  revision: number;
  createdAt: Date;
  /** Whose plan it is: the floor a day's target is compared with follows from it, and its target now. */
  profile:
    | (BaseProfile & {
        name: string;
        sex: Sex | null;
        mealCount: number;
        customMacroSplit: unknown;
        customProteinPerKg: number | null;
        /** How its macros are judged now (`Profile.macroKinds`). */
        macroKinds: unknown;
        /** The kinds of the days of its week now (`Profile.weekKinds`). */
        weekKinds: unknown;
        preferences:
          | (LabelLimitColumns & {
              maxMealsPerDaySameKind: number | null;
              maxMealsPerWeekSameKind: number | null;
            })
          | null;
      })
    | null;
  days: {
    id: string;
    date: Date;
    calorieTarget: number;
    overrides: unknown;
    /** What it aims at of the plan as it was, for a day before a change of the plan's aim (`planOfDay`). */
    aim: unknown;
    meals: {
      id: string;
      mealType: string;
      servings: number;
      quantityScale: number;
      source: 'CATALOGUE' | 'USER_CUSTOM';
      customName: string | null;
      estimated: boolean;
      customMacros: unknown;
      rests: unknown;
      plate: unknown;
      eatenAt: Date | null;
      /** The user's hold on its portion: no sizing moves it. */
      portionHeld: boolean;
      /** The dishes the person swapped this meal from: one at least where it was swapped by hand. */
      swapHistory: string[];
      modelPicked: boolean;
      modelReason: string | null;
      sharedMealId: string | null;
      recipeId: string | null;
      leftoverFromDate: Date | null;
      leftoverFromMealType: string | null;
      leftoverUndo: unknown;
      givenLeftoverId: string | null;
      carriedToMealType: string | null;
      toppingKey: string | null;
      toppingAmount: number | null;
      cookedServings: number | null;
      recipe:
        (Parameters<typeof toRecipeDto>[0] & Candidate & { ingredients: PackedLine[] }) | null;
    }[];
  }[];
}

/** A meal as what eating it does to the pantry reads it. */
interface PantryMeal {
  id: string;
  eatenAt: Date | null;
  pantryMoves: unknown;
  sharedMealId: string | null;
  day: {
    date: Date;
    planId: string;
    plan: {
      profileId: string;
      jointPlanId: string | null;
      profile: { name: string; userId: string };
    };
  };
}

/** What eating a meal reads of it (`PantryMeal`). */
const PANTRY_MEAL = {
  id: true,
  eatenAt: true,
  pantryMoves: true,
  sharedMealId: true,
  day: {
    select: {
      date: true,
      planId: true,
      plan: {
        select: {
          profileId: true,
          jointPlanId: true,
          profile: { select: { name: true, userId: true } },
        },
      },
    },
  },
} as const satisfies Prisma.PlannedMealSelect;

/** The pots cooked already a plan's meals are eaten from (`potsOf`), and what the day after each such meal is for a leftover. */
interface PotsOfMeals {
  pots: ReadonlyMap<string, Pot>;
  after: ReadonlyMap<string, NextDay>;
  /** The leftovers the plan's meals gave (`leftoversGiven`). */
  given: ReadonlyMap<string, GivenLeftover>;
}

/**
 * What `PlannedMeal.pot` says of a meal of `date`: for a meal eaten from a pot cooked already and not eaten itself,
 * what was cooked for it, what its portion (`factor`) leaves in the pot, and where that could go, the day after it,
 * while nothing of it went there yet. Null for every other meal.
 */
function potOf(
  pot: Pot | undefined,
  factor: number,
  givenLeftoverId: string | null,
  after: ReadonlyMap<string, NextDay>,
  date: string,
): PlannedMeal['pot'] {
  if (!pot || pot.eaten) return null;
  const rest = potRest(pot, factor);
  return {
    cookedOn: pot.cookedOn,
    cooked: pot.cooked,
    rest,
    held: pot.held && rest === 0,
    offer: rest > 0 && givenLeftoverId === null ? (after.get(dateAfter(date)) ?? 'no_day') : null,
  };
}

/** A plan as it is answered of its own, and the rows it was read from. */
interface Assembled {
  plan: PlanWithRelations;
  dto: MealPlan;
  /** What the plan's meals take of the packs, each on its day of the plan. */
  packed: readonly PackedMeal[];
  /** What the plan's meals take whole of eggs and tortillas (`pieceUsesOf`). */
  pieces: PieceUses;
  /** The profile's freezer as it is now, and what the plan takes out of it. */
  freezerNow: FreezerNow;
  /** What was bought by weight on the plan's lists. */
  loose: readonly LooseBuy[];
  /** What its profile answered of the plan's days, of what they take out of the freezer (`ThawAnswer`). */
  answers: ThawAnswerRow[];
}

/**
 * A plan's shopping lists, by the days they cover, and the frozen rows of its profile's pantry, as one statement: the
 * plan's view says of every day whether a list holds it, and with its packs what the freezer keeps.
 */
async function listsAndFreezerOf(
  db: Pick<PrismaService, '$queryRaw'>,
  planId: string,
  profileId: string,
  days: readonly { date: Date }[],
): Promise<{
  lists: { fromDate: Date; toDate: Date }[];
  frozen: FrozenRow[];
  loose: LooseBuy[];
  answers: ThawAnswerRow[];
}> {
  const from = days.length > 0 ? isoDate(days[0]!.date) : '1970-01-01';
  const to = days.length > 0 ? isoDate(days.at(-1)!.date) : '1970-01-01';
  const [row] = await db.$queryRaw<
    {
      lists: { fromDate: string; toDate: string }[];
      frozen: (Omit<FrozenRow, 'frozenAt'> & { frozenAt: string })[];
      loose: LooseRow[];
      answers: unknown[];
    }[]
  >`
    SELECT
      COALESCE((
        SELECT json_agg(json_build_object('fromDate', l."fromDate", 'toDate', l."toDate"))
        FROM "ShoppingList" l WHERE l."planId" = ${planId}
      ), '[]'::json) AS "lists",
      COALESCE((
        SELECT json_agg(json_build_object(
          'ingredientId', i."ingredientId", 'quantity', i."quantity", 'unit', i."unit",
          'parcel', i."parcel", 'frozenAt', i."createdAt" AT TIME ZONE 'UTC'))
        FROM "InventoryItem" i WHERE i."profileId" = ${profileId} AND i."frozen"
      ), '[]'::json) AS "frozen",
      COALESCE((
        SELECT json_agg(json_build_object(
          'ingredientId', r."ingredientId", 'unit', r."unit", 'totalQuantity', r."totalQuantity",
          'alreadyHaveQuantity', r."alreadyHaveQuantity", 'purchasedQuantity', r."purchasedQuantity",
          'checked', r."checked", 'boughtLooseOn', r."boughtLooseOn", 'fromDate', l."fromDate", 'toDate', l."toDate"))
        FROM "ShoppingListItem" r JOIN "ShoppingList" l ON l."id" = r."listId"
        WHERE l."planId" = ${planId} AND r."boughtLooseOn" IS NOT NULL
      ), '[]'::json) AS "loose",
      COALESCE((
        SELECT json_agg(json_build_object(
          'profileId', a."profileId", 'date', a."date", 'none', a."none", 'taken', a."taken"))
        FROM "ThawAnswer" a
        WHERE a."profileId" = ${profileId} AND a."date" BETWEEN ${from}::date AND ${to}::date
      ), '[]'::json) AS "answers"`;
  return {
    lists: (row?.lists ?? []).map((one) => ({
      fromDate: new Date(`${one.fromDate}T00:00:00Z`),
      toDate: new Date(`${one.toDate}T00:00:00Z`),
    })),
    frozen: (row?.frozen ?? []).map((one) => ({ ...one, frozenAt: new Date(one.frozenAt) })),
    loose: looseBuys(row?.loose ?? []),
    answers: thawAnswersOf(row?.answers ?? []),
  };
}

/** The numbers of the packages a plan takes out of the freezer, by food (`StoredReport.freezer`). */
function parcelsOf(freezer: Freezer | null): Map<string, Set<number>> {
  return new Map(
    [...(freezer?.stock ?? [])].map(([ingredientId, list]) => [
      ingredientId,
      new Set(list.map((one) => one.parcel)),
    ]),
  );
}

/** What the rests of packs these meals finish come to, by ingredient, in each ingredient's own unit. */
function restAmounts(meals: readonly { rests: unknown }[]): Map<string, number> {
  const amounts = new Map<string, number>();
  for (const meal of meals)
    for (const rest of restsOf(meal.rests))
      amounts.set(rest.ingredientId, (amounts.get(rest.ingredientId) ?? 0) + rest.amount);
  return amounts;
}

/** What a meal of a plan comes to in servings of its recipe: its servings times the rebalancer's multiplier. */
const eatenServings = (meal: Pick<PlannedMeal, 'servings' | 'quantityScale'>): number =>
  meal.servings * meal.quantityScale;

/**
 * A plan with what it shares with the plan made together with it (`theirs`):
 * which plan that is, and for each meal both eat the other person's portion and
 * what the pot takes, both portions together, or both cookings where the dish
 * is cooked ahead. A meal whose dish the other plan no longer holds at that
 * time is answered as a meal of this plan alone.
 */
function joined(
  mine: Assembled,
  theirs: Assembled,
  apartOf: ReadonlyMap<string, boolean>,
  /** Whether a shared dish made from now on is cooked apart (`JointPlan.cookApart`). */
  cookApart: boolean,
  locale: Locale,
): MealPlan {
  const meals = (assembled: Assembled) =>
    new Map(assembled.dto.days.flatMap((day) => day.meals).map((meal) => [meal.id, meal]));
  const myMeals = meals(mine);
  const theirMeals = meals(theirs);
  const myPieces = mine.pieces;
  const theirPieces = theirs.pieces;
  const theirsByShared = new Map<string, PlannedMeal>();
  for (const day of theirs.plan.days)
    for (const row of day.meals) {
      const meal = theirMeals.get(row.id);
      if (row.sharedMealId && meal) theirsByShared.set(row.sharedMealId, meal);
    }
  // What a meal and the others of its cooking come to, where the dish is cooked at it.
  const cooked = (meal: PlannedMeal, of: ReadonlyMap<string, PlannedMeal>): number =>
    meal.cookAhead === 'cook' && meal.cooking
      ? meal.cooking.with.reduce(
          (sum, other) => sum + (of.has(other.mealId) ? eatenServings(of.get(other.mealId)!) : 0),
          eatenServings(meal),
        )
      : eatenServings(meal);
  const rows = new Map(mine.plan.days.flatMap((day) => day.meals).map((row) => [row.id, row]));
  const theirRows = new Map(
    theirs.plan.days.flatMap((day) => day.meals).map((row) => [row.id, row]),
  );
  // The rows of a meal and the others of its cooking, where the dish is cooked at it.
  const potRows = (
    meal: PlannedMeal,
    of: ReadonlyMap<string, { rests: unknown }>,
  ): { rests: unknown }[] =>
    [
      meal.id,
      ...(meal.cookAhead === 'cook' && meal.cooking
        ? meal.cooking.with.map((other) => other.mealId)
        : []),
    ].flatMap((id) => {
      const found = of.get(id);
      return found ? [found] : [];
    });
  const profileName = theirs.plan.profile?.name ?? '';
  return {
    ...mine.dto,
    joint: { planId: theirs.dto.id, profileId: theirs.dto.profileId, profileName, cookApart },
    days: mine.dto.days.map((day) => ({
      ...day,
      meals: day.meals.map((meal): PlannedMeal => {
        const row = rows.get(meal.id);
        const sharedId = row?.sharedMealId ?? null;
        const other = sharedId ? theirsByShared.get(sharedId) : undefined;
        if (!sharedId || !other || !row?.recipe || other.recipe?.id !== row.recipe.id) return meal;
        // The pot is the sum of the two plates: each person's servings, each line at its part of their plate.
        const servings = Math.max(1, row.recipe.servings);
        const mine = plateOfMeal(row.plate);
        const theirsPlate = plateOfMeal(theirRows.get(other.id)?.plate);
        // Each portion takes its eggs and tortillas at its pot's factor: one pot's where the two are cooked together.
        const whole = (pieces: PieceUses, id: string, line: RecipeLine): number =>
          pieceFactorOf(pieces.get(id) ?? [], line.ingredientId);
        const all = (line: RecipeLine): number =>
          (cooked(meal, myMeals) *
            plateShare(mine, line.ingredient) *
            whole(myPieces, row.id, line) +
            cooked(other, theirMeals) *
              plateShare(theirsPlate, line.ingredient) *
              whole(theirPieces, other.id, line)) /
          servings;
        return {
          ...meal,
          shared: {
            id: sharedId,
            apart: apartOf.get(sharedId) ?? false,
            with: {
              mealId: other.id,
              planId: theirs.dto.id,
              profileName,
              servings: eatenServings(other),
              calories: other.nutrition.calories,
              eaten: other.eatenAt !== null,
              ingredients: other.ingredients,
            },
            pot: toPlannedIngredients(
              row.recipe.ingredients,
              all,
              locale,
              restAmounts([...potRows(meal, rows), ...potRows(other, theirRows)]),
            ),
          },
        };
      }),
    })),
    // The two plans are cooked in one kitchen: their packs are counted together, and the kitchen freezes where
    // either plan does. A rest "Dodaj do spiżarni" gave a pantry is marked in both plans.
    packs: kitchenPacks(mine, theirs, locale),
  };
}

/**
 * The packs of a joint plan's kitchen: both plans' meals on its days, freezing where either plan does, the packages of
 * both freezers with what either profile took out already, what either bought by weight, and what each day takes out
 * of the freezer.
 */
function kitchenPacks(mine: Assembled, theirs: Assembled, locale: Locale): MealPlan['packs'] {
  const dates = mine.plan.days.map((day) => isoDate(day.date));
  const packed = [
    ...mine.packed,
    ...onDaysOf(
      theirs.packed,
      theirs.plan.days.map((day) => isoDate(day.date)),
      dates,
    ),
  ];
  const answers = [...mine.answers, ...theirs.answers];
  const pins = pinsOf(answers);
  const packs = keptMarked(
    planPacks(
      packed,
      dates,
      locale,
      kitchenFreezes(PlanOptions.parse(mine.plan.options), PlanOptions.parse(theirs.plan.options)),
      oneFreezer(
        ownedFreezer(freezerOf(mine.plan.report), mine.plan.profileId, pins),
        ownedFreezer(freezerOf(theirs.plan.report), theirs.plan.profileId, pins),
      ),
      [mine.freezerNow, theirs.freezerNow],
      // One kitchen: what either bought by weight is eaten by both.
      [...mine.loose, ...theirs.loose],
    ),
    mine.plan.frozenKept,
    mine.plan.packsKept,
  );
  return {
    ...packs,
    thaw: thawOf({
      packed,
      dates,
      packs,
      planId: mine.plan.id,
      profileId: mine.plan.profileId,
      answers,
      mealTypes: new Map(
        mine.plan.days.flatMap((day) => day.meals.map((meal) => [meal.id, meal.mealType] as const)),
      ),
    }),
  };
}

/**
 * The rests of meat and fish a plan freezes that "Dodaj do spiżarni" gave the pantry (`MealPlan.frozenKept`): each
 * by its ingredient and the day it went in, with what was given. Anything that is not one reads as none.
 */
const KeptFrozen = z
  .array(z.object({ ingredientId: z.string(), date: z.string().date(), amount: z.number() }))
  .catch([]);
type KeptFrozen = z.infer<typeof KeptFrozen>;

/**
 * What packs a plan opens and does not finish leave that "Dodaj do spiżarni" gave the pantry as fresh food
 * (`MealPlan.packsKept`): each by its ingredient and the day its pack is opened, with what was given. Anything that is
 * not one reads as none.
 */
const KeptLeft = KeptFrozen;
type KeptLeft = KeptFrozen;

/** The packs of a plan, each rest it freezes and each pack it leaves something of marked where the pantry was given it already. */
function keptMarked(packs: PlanPacks, frozen: unknown, left: unknown): PlanPacks {
  const key = (one: { ingredientId: string; date: string }) => `${one.ingredientId} ${one.date}`;
  const frozenGiven = new Set(KeptFrozen.parse(frozen).map(key));
  const leftGiven = new Set(KeptLeft.parse(left).map(key));
  return {
    ...packs,
    open: packs.open.map((pack) => ({ ...pack, inPantry: leftGiven.has(key(pack)) })),
    frozen: packs.frozen.map((rest) => ({ ...rest, inPantry: frozenGiven.has(key(rest)) })),
  };
}

/** Canonical eating order for sorting planned meals within a day. */
// ── Rebalance helpers ───────────────────────────────────────────────────

type MacroQuad = { calories: number; protein: number; fat: number; carbs: number };

/** Per-baseline-serving macros + state for one meal, fed to the rebalancer. */
interface RebalanceRow {
  id: string;
  per: MacroQuad;
  /**
   * The fibre of a baseline serving its diet takes off its carbohydrate (`countedMacros`): a recipe's and a topping's;
   * none of a meal of one's own, nor of what the diary has of a product.
   */
  fiber: number;
  servings: number;
  quantityScale: number;
  locked: boolean;
  /** The time of day of its meal, for a meal and what is eaten with it (`RebalanceMeal.slot`); none for the diary. */
  slot?: MealType;
  /** Of a meal eaten from a pot cooked already, the most its scale may come to (`potScale`). */
  mostScale?: number;
  /** Of a dish the change of its day may not shrink, the least its scale may come to (`RebalanceMeal.leastScale`). */
  leastScale?: number;
  /** The sugars and salt a baseline serving holds, as far as its foods say them (`RebalanceMeal.label`). */
  label?: { sugars: number; salt: number };
}

/** The rows of `rows` held at the least scales of `least`, by the id of their meal (`RebalanceRow.leastScale`). */
const flooredAt = (rows: RebalanceRow[], least: ReadonlyMap<string, number>): RebalanceRow[] =>
  least.size === 0
    ? rows
    : rows.map((row) => (least.has(row.id) ? { ...row, leastScale: least.get(row.id)! } : row));

/** The rows of `rows` capped by the pots their meals are eaten from (`RebalanceRow.mostScale`). */
const cappedBy = (rows: RebalanceRow[], pots: ReadonlyMap<string, Pot>): RebalanceRow[] =>
  rows.map((row) => {
    const pot = pots.get(row.id);
    return pot ? { ...row, mostScale: potScale(pot, row.servings) } : row;
  });

/** `rows` as a sizing takes them with no pot to hold them: what it would have given them (`heldAtPots`). */
const freeOfPots = (rows: readonly RebalanceRow[]): RebalanceRow[] =>
  rows.map((row) => (row.mostScale === undefined ? row : { ...row, mostScale: undefined }));

/** A meal of a day a swap changed, as the swap found it. */
const StoredSwapMeal = z.object({
  id: z.string(),
  recipeId: z.string().nullable(),
  servings: z.number(),
  quantityScale: z.number(),
  swapHistory: z.array(z.string()),
  modelPicked: z.boolean(),
  modelReason: z.string().nullable(),
  // Left out by a swap remembered before toppings were.
  toppingKey: z.string().nullable().optional(),
  toppingAmount: z.number().nullable().optional(),
  // Left out by a swap remembered before rests of packs were.
  rests: z.unknown().optional(),
  // Left out by a swap remembered before its plates were put back.
  plate: z.unknown().optional(),
  // Left out by a swap remembered before portions could be held.
  portionHeld: z.boolean().optional(),
});
type StoredSwapMeal = z.infer<typeof StoredSwapMeal>;

/** What a swap notes of a meal (`StoredSwapMeal`). */
const NOTED_MEAL = {
  id: true,
  recipeId: true,
  servings: true,
  quantityScale: true,
  swapHistory: true,
  modelPicked: true,
  modelReason: true,
  toppingKey: true,
  toppingAmount: true,
  rests: true,
  plate: true,
  portionHeld: true,
} as const;

/** What the days a swap changed held before it, for the revision of the plan it left. */
const StoredSwap = z.object({
  revision: z.number().int(),
  meals: z.array(StoredSwapMeal),
  /** The shared meals of those days, as linked before the swap (`NotedLink`). */
  links: z
    .array(
      z.object({
        id: z.string(),
        date: z.string(),
        mealType: z.string(),
        apart: z.boolean(),
        meals: z.tuple([z.string(), z.string()]),
      }),
    )
    .optional(),
  /** The other plan of a joint plan the swap was made in as well, at the revision it left that plan at. */
  also: z.object({ planId: z.string(), revision: z.number().int() }).optional(),
  /**
   * The other plan of a joint plan a swap made for this plan alone changed, at the revision it left that plan at,
   * with what its days held before it.
   */
  partner: z
    .object({ planId: z.string(), revision: z.number().int(), meals: z.array(StoredSwapMeal) })
    .optional(),
});
type StoredSwap = z.infer<typeof StoredSwap>;

/** Put the meals a swap noted back as the swap found them, in its undo: the days they are of. */
async function putBackMeals(
  tx: Prisma.TransactionClient,
  meals: readonly StoredSwapMeal[],
): Promise<string[]> {
  for (const { id, rests, plate, ...before } of meals)
    await tx.plannedMeal.update({
      where: { id },
      data: {
        ...before,
        ...(rests === undefined ? {} : { rests: restsAsJson(restsOf(rests)) }),
        ...(plate === undefined ? {} : { plate: plateAsJson(plateOfMeal(plate)) }),
      },
    });
  const days = await tx.plannedMeal.findMany({
    where: { id: { in: meals.map((meal) => meal.id) } },
    select: { dayId: true },
  });
  return [...new Set(days.map((meal) => meal.dayId))];
}

/** A meal of a cooking, as a change of the dish of another of its meals reads it. */
export interface CookedMeal {
  id: string;
  dayId: string;
  dayIndex: number;
  date: string;
  mealType: MealType;
  recipeId: string;
  eaten: boolean;
  skipped: boolean;
  swapHistory: string[];
  /** What it holds now, in kcal: what a recipe in its place is sized to. */
  held: number;
}

/** Whether a meal of a cooking can take a dish that another of its meals got. Dates in this form compare as text. */
export const mayCarry = (meal: CookedMeal, today: string): boolean =>
  !meal.eaten && !meal.skipped && meal.date >= today;

/** What a change of a dish would do to these other meals of its cooking, as an offer says it. */
export function cookingChange(
  meals: readonly CookedMeal[],
  today: string,
  takers: readonly CookedMeal[] = meals.filter((meal) => mayCarry(meal, today)),
): CookingChange {
  if (meals.length === 0) return null;
  const place = ({ date, mealType }: CookedMeal) => ({ date, mealType });
  return {
    changes: takers.map(place),
    stays: meals.filter((meal) => !takers.includes(meal)).map(place),
  };
}

/** The columns of a meal that hold JSON: a null of theirs is written as JSON's. */
const JSON_COLUMNS: ReadonlySet<string> = new Set(['customMacros', 'keptPieces', 'plate', 'rests']);

/**
 * The columns the undo of a whole change writes back (`UNDONE_COLUMNS`), as a meal's row held them; its link to the
 * other person's meal only where it is one of `links`, those there are.
 */
function undoneColumns(
  row: Record<string, unknown>,
  links: ReadonlySet<string>,
): Prisma.PlannedMealUncheckedUpdateInput {
  return Object.fromEntries(
    UNDONE_COLUMNS.map((column) => {
      const value = row[column] ?? null;
      if (column === 'sharedMealId') return [column, links.has(value as string) ? value : null];
      return [column, JSON_COLUMNS.has(column) && value === null ? Prisma.JsonNull : value];
    }),
  );
}

/** The meals of a change that were shared with the other plan of a joint plan before it, by their ids. */
const sharedBefore = (undo: StoredUndo): string[] =>
  undo.meals.flatMap(({ id, before }) => (before?.sharedMealId ? [id] : []));

/**
 * Put a day back as a change found it (`StoredUndo`): the meals it put in go, those it took off are made again under
 * their own ids, with the hold they had, and the others get back the dish and the portion they had, with the hold the
 * change took off them; the day its target, overrides and aims, and the plan the columns the change moved of it
 * (`PLAN_UNDONE_COLUMNS`). A dish both people of a joint plan ate that the change made one person's own comes back as
 * theirs alone, to be shared again after (`linkAgain`).
 */
async function takeBack(
  tx: Prisma.TransactionClient,
  planId: string,
  dayId: string,
  undo: StoredUndo,
): Promise<void> {
  const shared = undo.meals.flatMap(({ before }) => (before?.sharedMealId as string | null) ?? []);
  const links = new Set(
    shared.length > 0
      ? (await tx.sharedMeal.findMany({ where: { id: { in: shared } }, select: { id: true } })).map(
          (link) => link.id,
        )
      : [],
  );
  for (const { id, before, after } of undo.meals) {
    if (before === null) {
      await tx.plannedMeal.deleteMany({ where: { id } });
    } else if (after === null) {
      await tx.plannedMeal.create({
        data: {
          ...(undoneColumns(before, links) as Prisma.PlannedMealUncheckedCreateInput),
          id,
          dayId,
          portionHeld: before.portionHeld === true,
        },
      });
    } else {
      await tx.plannedMeal.update({
        where: { id },
        data: {
          ...undoneColumns(before, links),
          // A hold the change took off with the dish it replaced comes back with that dish; one it left alone is as the
          // user has it now.
          ...(before.portionHeld === after.portionHeld
            ? {}
            : { portionHeld: before.portionHeld === true }),
        },
      });
    }
  }
  if (undo.day)
    await tx.mealPlanDay.update({
      where: { id: dayId },
      data: {
        calorieTarget: undo.day.before.target,
        overrides: (undo.day.before.overrides as Prisma.InputJsonValue | null) ?? Prisma.JsonNull,
        aim: (undo.day.before.aim as Prisma.InputJsonValue | null) ?? Prisma.DbNull,
        keptChoice: undo.day.before.kept,
        keptAt: undo.day.before.kept === null ? null : new Date(),
      },
    });
  if (undo.plan)
    await tx.mealPlan.update({
      where: { id: planId },
      data: Object.fromEntries(
        PLAN_UNDONE_COLUMNS.map((column) => {
          const value = undo.plan!.before[column] ?? null;
          return [column, value === null ? Prisma.JsonNull : value];
        }),
      ) as Prisma.MealPlanUncheckedUpdateInput,
    });
}

/** Note that a spread over the rest of the plan gave `days` their portions (`MealPlanDay.keptChoice` `spread`). */
async function keepSpread(tx: Prisma.TransactionClient, days: readonly string[]): Promise<void> {
  if (days.length === 0) return;
  await tx.mealPlanDay.updateMany({
    where: { id: { in: [...days] } },
    data: { keptChoice: 'spread', keptAt: new Date() },
  });
}

/** The meals a sizing of their day could move, as a filter: none of one's own, none eaten, no leftover. */
const SIZED_MEAL = {
  source: { not: 'USER_CUSTOM' },
  eatenAt: null,
  leftoverFromDate: null,
} satisfies Prisma.PlannedMealWhereInput;

interface RebalanceSummary {
  feasibility: 'in-window' | 'best-effort';
  changes: RebalanceChange[];
  macrosBefore: MacroQuad;
  macrosAfter: MacroQuad;
  /** What the days are still off by after a rebalance of the rest of a plan; a day's rebalance leaves it out. */
  unabsorbedKcal?: number;
}

/** Prisma select for the per-serving macros the rebalancer reads off a recipe, and its label for the fibre a diet may take off. */
const REBALANCE_MACRO_SELECT = {
  caloriesPerServing: true,
  proteinPerServing: true,
  fatPerServing: true,
  carbsPerServing: true,
  labelPerServing: true,
} as const;

/** What sizing a day reads of it: its plan, as much as sizing asks of it, and its meals with their recipes' figures. */
const SIZING_DAY = {
  plan: {
    select: {
      profileId: true,
      dietType: true,
      macroSplit: true,
      calorieTarget: true,
      jointPlanId: true,
      options: true,
      profile: {
        select: {
          macroKinds: true,
          preferences: { select: { sugarsAtMost: true, saltAtMost: true } },
        },
      },
    },
  },
  meals: { include: { recipe: { select: REBALANCE_MACRO_SELECT } } },
} as const;
type SizingDay = Prisma.MealPlanDayGetPayload<{ include: typeof SIZING_DAY }>;

/** What sizing a day starts from, read and not written (`dayToSize`). */
type DayToSize = {
  day: SizingDay;
  pots: Map<string, Pot>;
  rows: RebalanceRow[];
  diary: Map<string, DiaryOnDay>;
  counted: RebalanceRow[];
  band: BandLimits | null;
  standingCarbs: boolean;
};

/** The rows a day is sized by (`dayToSize`): its meals' rows, the rests of packs they finish, and what its diary holds. */
function countedRows(
  rows: readonly RebalanceRow[],
  meals: Parameters<typeof restRebalanceRows>[0],
  diary: DiaryOnDay | undefined,
): RebalanceRow[] {
  return [...rows, ...restRebalanceRows(meals), ...diaryRows(diary)];
}

/**
 * How a day of a plan of one person on a diet that is no band is sized (`sizeDayOf`), and how a swap's count works out
 * it would be (`sizingWith`): its rows, sized to the day's target and aim.
 */
function aloneSizer(day: SizingDay): (of: readonly RebalanceRow[]) => ReturnType<typeof sizeDay> {
  const sizing = sizingOfDay(day, day.plan);
  const keep = keepsOnTarget(day.plan);
  return (of) =>
    sizeDay(
      of.map(toEngineMeal),
      day.calorieTarget,
      sizing.aim,
      sizing.dietType,
      sizing.kinds,
      keep,
    );
}

/** Of the meals given, the topping of carbohydrate one has already, as a choice the band's sizing tries first. */
function carbsToppingOf(meals: readonly SizingDay['meals'][number][]): ToppingChoice | undefined {
  const meal = meals.find(
    (m) =>
      m.toppingKey !== null && m.toppingAmount !== null && BAND_CARB_TOPPINGS.has(m.toppingKey),
  );
  return meal ? { mealId: meal.id, key: meal.toppingKey!, amount: meal.toppingAmount! } : undefined;
}

/** What sizing a day changes of a meal of it (`sizingWith`): its scale, and its topping where that comes off. */
export type SizedMeal = { quantityScale?: number; toppingKey?: null; toppingAmount?: null };

export type RebalanceMealRow = {
  id: string;
  mealType: string;
  source: 'CATALOGUE' | 'USER_CUSTOM';
  customMacros: unknown;
  /** The rests of packs it finishes (`restsOf`): what they hold is counted, and never moved. */
  rests: unknown;
  /** A person's own plate of a shared dish (`plateOfMeal`): it changes what a serving holds, and scales with it. */
  plate: unknown;
  eatenAt: Date | null;
  leftoverFromDate: Date | null;
  /** The user's hold on its portion: no sizing moves it. */
  portionHeld: boolean;
  servings: number;
  quantityScale: number;
  recipe: {
    caloriesPerServing: number;
    proteinPerServing: number;
    fatPerServing: number;
    carbsPerServing: number;
    labelPerServing: unknown;
  } | null;
};

/** The topping on a meal's plate, as its answer says it; null where it has none, or this instance lacks its food. */
function toppingOf(
  meal: { toppingKey: string | null; toppingAmount: number | null },
  foods: ToppingFoods,
  locale: Locale,
): PlannedMeal['topping'] {
  const food = meal.toppingKey !== null ? foods.get(meal.toppingKey) : undefined;
  const figures = toppingFiguresOf(meal, foods);
  if (!food || !figures) return null;
  const [ingredient] = toPlannedIngredients(
    [
      {
        ingredientId: food.id,
        quantity: meal.toppingAmount!,
        unit: food.canonicalUnit,
        note: null,
        ingredient: food,
      },
    ],
    1,
    locale,
  );
  return { key: meal.toppingKey!, ingredient: ingredient!, nutrition: figures.nutrition };
}

function toRebalanceRow(m: RebalanceMealRow): RebalanceRow {
  const custom = m.source === 'USER_CUSTOM' || !m.recipe;
  const plate = custom ? null : plateOfMeal(m.plate);
  const per: MacroQuad = custom
    ? customMacros(m.customMacros)
    : {
        // What its plate changes of a serving moves with it.
        calories: m.recipe!.caloriesPerServing + (plate?.perServing.calories ?? 0),
        protein: m.recipe!.proteinPerServing + (plate?.perServing.protein ?? 0),
        fat: m.recipe!.fatPerServing + (plate?.perServing.fat ?? 0),
        carbs: m.recipe!.carbsPerServing + (plate?.perServing.carbs ?? 0),
      };
  const label = sugarsAndSalt(custom ? null : storedTotals(m.recipe!.labelPerServing));
  return {
    id: m.id,
    per,
    // What its plate changes of a serving's fibre moves with it, as its figures do.
    fiber: custom ? 0 : knownFiber(m.recipe!.labelPerServing) + (plate?.labelPerServing.fiber ?? 0),
    label: {
      sugars: label.sugars + (plate?.labelPerServing.sugars ?? 0),
      salt: label.salt + (plate?.labelPerServing.salt ?? 0),
    },
    servings: m.servings,
    quantityScale: m.quantityScale,
    // Pinned out of the rebalance set: user-owned custom macros, already eaten, a leftover, which is food there is, or a
    // portion the user holds.
    locked:
      m.source === 'USER_CUSTOM' ||
      m.eatenAt != null ||
      m.leftoverFromDate != null ||
      m.portionHeld,
    slot: m.mealType as MealType,
  };
}

/**
 * What a day's diary holds, as a row the rebalance counts and never moves:
 * eaten, like a meal marked as eaten. None where the diary holds nothing for
 * the day. Its id is no meal's.
 */
function diaryRows(
  diary:
    | (Pick<DiaryOnDay, 'nutrition' | 'fiber'> & Partial<Pick<DiaryOnDay, 'label'>>)
    | null
    | undefined,
  id = 'diary',
): RebalanceRow[] {
  return diary
    ? [
        {
          id,
          per: diary.nutrition,
          fiber: diary.fiber,
          label: sugarsAndSalt(diary.label),
          servings: 1,
          quantityScale: 1,
          locked: true,
        },
      ]
    : [];
}

/** The rests of packs a day's meals finish, as rows the sizing of the day counts and never moves: grams of a pack, not a portion. */
function restRebalanceRows(
  meals: readonly { id: string; mealType: string; rests: unknown }[],
): RebalanceRow[] {
  return meals.flatMap((meal) =>
    restsOf(meal.rests).map((rest, index) => ({
      id: `rest:${meal.id}:${index}`,
      per: rest.figures,
      fiber: labelFiber(rest.label),
      label: sugarsAndSalt(rest.label),
      servings: 1,
      quantityScale: 1,
      locked: true,
      slot: meal.mealType as MealType,
    })),
  );
}

/** A meal's topping as a row the sizing of its day counts and never moves. */
function toppingRebalanceRow(
  mealId: string,
  mealType: string,
  option: Pick<ToppingOption, 'per100' | 'label'>,
  amount: number,
): RebalanceRow {
  const part = amount / 100;
  const { per100 } = option;
  return {
    id: `topping:${mealId}`,
    slot: mealType as MealType,
    per: {
      calories: per100.calories * part,
      protein: per100.protein * part,
      fat: per100.fat * part,
      carbs: per100.carbs * part,
    },
    fiber: per100.fiber * part,
    label: {
      sugars: (option.label?.sugars ?? 0) * part,
      salt: (option.label?.salt ?? 0) * part,
    },
    servings: 1,
    quantityScale: 1,
    locked: true,
  };
}

/** The toppings given, as rows the sizing of their day counts and never moves: none whose food this instance lacks. */
function toppingRowsOf(
  of: readonly { mealId: string; key: string | null; amount: number | null }[],
  options: readonly ToppingOption[],
  mealTypeOf: ReadonlyMap<string, string>,
): RebalanceRow[] {
  const optionOf = new Map(options.map((option) => [option.topping.key, option]));
  return of.flatMap(({ mealId, key, amount }) => {
    const option = key !== null && amount !== null ? optionOf.get(key) : undefined;
    return option ? [toppingRebalanceRow(mealId, mealTypeOf.get(mealId)!, option, amount!)] : [];
  });
}

/** The toppings the meals of each of `days` hold as they are, as rows the sizing of the day counts: by the day's id. */
async function storedToppingRows(
  db: Pick<Prisma.TransactionClient, 'ingredient'>,
  days: readonly {
    id: string;
    meals: readonly {
      id: string;
      mealType: string;
      toppingKey: string | null;
      toppingAmount: number | null;
    }[];
  }[],
): Promise<Map<string, RebalanceRow[]>> {
  const topped = days.some((day) => day.meals.some((meal) => meal.toppingKey !== null));
  const options = topped ? await toppingOptionsOf(db) : [];
  return new Map(
    days.map((day) => [
      day.id,
      toppingRowsOf(
        day.meals.map((meal) => ({
          mealId: meal.id,
          key: meal.toppingKey,
          amount: meal.toppingAmount,
        })),
        options,
        new Map(day.meals.map((meal) => [meal.id, meal.mealType])),
      ),
    ]),
  );
}

const toEngineMeal = (r: RebalanceRow): RebalanceMeal => ({
  id: r.id,
  calories: r.per.calories,
  servings: r.servings,
  quantityScale: r.quantityScale,
  locked: r.locked,
  macros: { protein: r.per.protein, fat: r.per.fat, carbs: r.per.carbs },
  fiber: r.fiber,
  ...(r.label ? { label: r.label } : {}),
  ...(r.slot ? { slot: r.slot } : {}),
  ...(r.mostScale !== undefined ? { mostScale: r.mostScale } : {}),
  ...(r.leastScale !== undefined ? { leastScale: r.leastScale } : {}),
});

/** Sum the effective macros of meals given a per-meal scale lookup. */
function rowsMacros(rows: RebalanceRow[], scaleOf: (r: RebalanceRow) => number): MacroQuad {
  return rows.reduce(
    (acc, r) => {
      const f = r.servings * scaleOf(r);
      return {
        calories: acc.calories + r.per.calories * f,
        protein: acc.protein + r.per.protein * f,
        fat: acc.fat + r.per.fat * f,
        carbs: acc.carbs + r.per.carbs * f,
      };
    },
    { calories: 0, protein: 0, fat: 0, carbs: 0 },
  );
}

/**
 * The profile's target now beside the plan's own, where they part by
 * `TARGET_MOVED_LEAST_KCAL` or more and a day of the plan is still to come:
 * the plan then offers the new one from today. A plan whose target was typed
 * for it keeps it, and says nothing. A body planned no loss (under 18 or
 * underweight) is told whatever the difference, and on a plan with a typed
 * target too, while the plan or a day of its own to come aims under the
 * maintenance it is held at.
 */
function targetMoved(
  plan: Pick<PlanWithRelations, 'calorieTarget' | 'profile' | 'days'>,
  options: { calorieTargetOverride: number | null },
  today: string,
): MealPlan['targetMoved'] {
  if (!plan.profile) return null;
  const toCome = plan.days.filter((day) => isoDate(day.date) >= today && !isSkipped(day));
  if (toCome.length === 0) return null;
  const held = planBaseOf(plan.profile, options.calorieTargetOverride ?? undefined);
  if (
    held.holdUnder !== null &&
    (plan.calorieTarget < held.target ||
      toCome.some((day) => {
        const own = parseDayOverrides(day.overrides)?.calorieTarget;
        return own !== undefined && own < held.holdUnder!;
      }))
  )
    return { profileTarget: held.target, planTarget: plan.calorieTarget };
  if (options.calorieTargetOverride !== null) return null;
  const profileTarget = planBaseOf(plan.profile).target;
  return Math.abs(profileTarget - plan.calorieTarget) >= TARGET_MOVED_LEAST_KCAL
    ? { profileTarget, planTarget: plan.calorieTarget }
    : null;
}

/**
 * The profile's diet now and the plan's (`MealPlan.dietMoved`), where the plan was made for the profile's diet (none was
 * chosen for it), the profile has another now and the plan has days to come; null otherwise.
 */
function dietMoved(
  plan: Pick<PlanWithRelations, 'dietType' | 'profile' | 'days'>,
  options: { dietType: MealPlan['dietType'] | null },
  today: string,
): MealPlan['dietMoved'] {
  const profileDiet = plan.profile?.dietType;
  if (!profileDiet || options.dietType !== null || profileDiet === plan.dietType) return null;
  if (!plan.days.some((day) => isoDate(day.date) >= today && !isSkipped(day))) return null;
  return { profileDiet, planDiet: plan.dietType };
}

/**
 * The profile's number of meals a day now and the plan's (`MealPlan.mealCountMoved`), where they differ, the plan's
 * number was the profile's (none was asked for it) and a day to come has no number of its own; null otherwise.
 */
function mealCountMoved(
  plan: Pick<PlanWithRelations, 'profile' | 'days'>,
  options: { mealCount: number | null },
  planCount: number | null,
  today: string,
): MealPlan['mealCountMoved'] {
  const profileCount = plan.profile?.mealCount;
  if (profileCount === undefined || options.mealCount !== null) return null;
  if (planCount === null || planCount === profileCount) return null;
  const toCome = plan.days.some(
    (day) =>
      isoDate(day.date) >= today &&
      !isSkipped(day) &&
      parseDayOverrides(day.overrides)?.mealCount === undefined,
  );
  return toCome ? { profileCount, planCount } : null;
}

/** How far the grams of protein of a plan may part from the profile's before the plan says so. */
const SPLIT_MOVED_LEAST_PROTEIN_GRAMS = 5;

/**
 * Whether a running plan aims at another split than its profile now gives it (`MealPlan.splitMoved`). On the custom
 * diet: by shares, the profile's split as typed against the plan's; by protein per kilogram, the grams the body's
 * weight now gives `SPLIT_MOVED_LEAST_PROTEIN_GRAMS` or more apart from the plan's, or another share of fat typed; one
 * made by shares and the other by protein per kilogram part too. On a named diet: the grams of protein held for the
 * body now at the plan's target (`heldSplitOf`), or the diet's share of it where they are not held, that many grams
 * apart from the plan's, which are its kept grams or the diet's share of its target. Grams that stand, on any diet: any
 * of the three that many grams apart, or the plan or the profile without them. False where the plan's diet was
 * the profile's and the profile has another now (its diet moved), for a plan of the custom diet whose profile left it
 * or says no split, and for a plan with no day to come.
 */
function splitMoved(
  plan: Pick<PlanWithRelations, 'dietType' | 'macroSplit' | 'calorieTarget' | 'profile' | 'days'>,
  options: { dietType: MealPlan['dietType'] | null; calorieTargetOverride: number | null },
  today: string,
): boolean {
  const profile = plan.profile;
  if (!profile) return false;
  if (options.dietType === null && profile.dietType !== plan.dietType) return false;
  if (plan.dietType === 'custom' && profile.dietType !== 'custom') return false;
  if (!plan.days.some((day) => isoDate(day.date) >= today && !isSkipped(day))) return false;
  // Grams that stand, on any diet: the profile's against the plan's, that many grams apart in any of the three, or
  // one of the two without them.
  const standing = storedMacroGrams(profile.macroGrams);
  const planGrams = storedPlanGrams(plan.macroSplit);
  if (standing || planGrams) {
    if (!standing || !planGrams) return true;
    return (['protein', 'fat', 'carbs'] as const).some(
      (part) => Math.abs(standing[part] - planGrams[part]) >= SPLIT_MOVED_LEAST_PROTEIN_GRAMS,
    );
  }
  if (plan.dietType !== 'custom') {
    const nominal =
      (plan.calorieTarget * macroSplitOf(plan.dietType).protein) / KCAL_PER_GRAM.protein;
    const { maintenance } = planBaseOf(profile, options.calorieTargetOverride ?? undefined);
    const now =
      heldSplitOf(plan.dietType, profile, plan.calorieTarget, maintenance)?.proteinGrams ?? nominal;
    const kept = storedProteinGrams(plan.macroSplit) ?? nominal;
    return Math.abs(now - kept) >= SPLIT_MOVED_LEAST_PROTEIN_GRAMS;
  }
  const typed = storedSplit(profile.customMacroSplit);
  const kept = storedPlanSplit(plan.macroSplit);
  if (!typed || !kept || !('protein' in kept)) return false;
  const byGrams = profile.customProteinPerKg != null;
  if (byGrams !== (kept.proteinGrams !== undefined)) return true;
  if (!byGrams)
    return typed.protein !== kept.protein || typed.fat !== kept.fat || typed.carbs !== kept.carbs;
  // By protein per kilogram a plan takes of the profile its grams of protein and the share of fat typed; protein's
  // share follows the grams at a day's target and carbohydrate takes the rest (`ownSplit`), whatever the target.
  const grams =
    proteinKcalOf(profile.customProteinPerKg!, profile.weightKg) / KCAL_PER_GRAM.protein;
  return (
    Math.abs(grams - kept.proteinGrams!) >= SPLIT_MOVED_LEAST_PROTEIN_GRAMS ||
    typed.fat !== kept.fat
  );
}

/**
 * Writes down what the days of [plan] before [today] aimed at, those not skipped that hold something eaten: once the
 * plan goes and no plan holds them, they keep the target the diary showed for them. What was eaten from the plan is
 * an entry of its day by then.
 */
async function keepDayTargets(
  tx: Prisma.TransactionClient,
  plan: { id: string; dietType: string; macroSplit: unknown; calorieTarget: number },
  profileId: string,
  today: string,
): Promise<void> {
  const gone = (
    await tx.mealPlanDay.findMany({
      where: { planId: plan.id, date: { lt: new Date(today) } },
      select: { date: true, calorieTarget: true, overrides: true, aim: true },
    })
  ).filter((day) => !isSkipped(day));
  if (gone.length === 0) return;
  const written = new Set(
    (
      await tx.diaryEntry.groupBy({
        by: ['date'],
        where: { profileId, date: { in: gone.map((day) => day.date) } },
      })
    ).map((row) => isoDate(row.date)),
  );
  for (const day of gone.filter((one) => written.has(isoDate(one.date)))) {
    const target = targetOfPlanDay(day, plan);
    await tx.dayTarget.upsert({
      where: { profileId_date: { profileId, date: day.date } },
      create: { profileId, date: day.date, target },
      update: { target },
    });
  }
}
