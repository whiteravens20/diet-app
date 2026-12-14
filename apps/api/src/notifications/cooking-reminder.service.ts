// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Injectable, Logger } from '@nestjs/common';
import {
  COOKING_REMINDER_HOUR,
  dayAfter,
  MealType,
  NotificationType,
  PlanOptions,
  thawPartOf,
  type CookedAhead,
  type CookingReminderPayload,
  type Locale,
  type ThawAhead,
  type ThawFood,
} from '@diet-app/shared';
import { holdProfile } from '../common/hold.js';
import { levelOf } from '../engine/waste-levels.js';
import { frozenPackages } from '../inventory/pantry-store.js';
import { listsTookFromFreezer } from '../meal-plans/freezer-repick.js';
import { freezerOf } from '../meal-plans/generation-report.js';
import { isoDate } from '../meal-plans/plan-days.js';
import { cookingsOf } from '../meal-plans/plan-menu.js';
import { packsOfPlan } from '../meal-plans/plan-packs-store.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { pinKey } from '../thaw/thaw-store.js';
import { localClock } from './local-clock.js';

/**
 * The scan that reminds a profile of cooking ahead (`cooking_reminder`), run
 * by the worker every hour. From `COOKING_REMINDER_HOUR` by its account's
 * clock, a profile whose plans for cooking ahead cook dishes tomorrow for two
 * days or two meals is reminded of them, once a day, every dish in one
 * reminder, and so is one whose plans' meals tomorrow take something out of
 * the freezer, which is taken out the evening before. A profile that switched
 * the reminder off, or whose account's clients sent no time zone, is not.
 */
@Injectable()
export class CookingReminderService {
  private readonly logger = new Logger('CookingReminderService');

  constructor(private readonly prisma: PrismaService) {}

  /** One pass. Returns the number of reminders made. */
  async scan(now: Date = new Date()): Promise<number> {
    const profiles = await this.prisma.profile.findMany({
      where: { cookingReminders: true, user: { timeZone: { not: null } } },
      select: { id: true, user: { select: { id: true, timeZone: true, locale: true } } },
    });
    let made = 0;
    for (const profile of profiles) {
      try {
        const clock = localClock(now, profile.user.timeZone!);
        if (clock.hour < COOKING_REMINDER_HOUR) continue;
        made += await this.remind(profile.id, profile.user, dayAfter(clock.day, 1), now);
      } catch (err) {
        this.logger.warn(
          `The cooking reminder of profile ${profile.id} was not made: ${(err as Error).message}`,
        );
      }
    }
    if (made > 0) this.logger.log(`Made ${made} cooking_reminder notification(s)`);
    return made;
  }

  /** Remind a profile, once, of what it cooks ahead `tomorrow` in any of its plans, and of what it takes out of the freezer for it. */
  private async remind(
    profileId: string,
    user: { id: string; locale: string },
    tomorrow: string,
    now: Date,
  ) {
    const locale = user.locale;
    const plans = await this.prisma.mealPlan.findMany({
      where: { profileId, days: { some: { date: new Date(tomorrow) } } },
      orderBy: { startDate: 'asc' },
      select: {
        id: true,
        options: true,
        report: true,
        jointPlanId: true,
        days: {
          orderBy: { date: 'asc' },
          select: {
            date: true,
            meals: {
              select: {
                id: true,
                mealType: true,
                recipeId: true,
                leftoverFromDate: true,
                leftoverFromMealType: true,
                recipe: {
                  select: {
                    id: true,
                    title: true,
                    translations: { where: { locale }, select: { title: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    const dishes: CookedAhead[] = [];
    for (const plan of plans) {
      if (!PlanOptions.parse(plan.options).mealPrepFriendly) continue;
      // A leftover is cooked already, and where it stands for a meal that left its day, so is what was cooked there.
      const { cookings } = cookingsOf(plan.days);
      for (const [first, also] of cookings) {
        if (!first || !also || first.stand || isoDate(plan.days[first.day]!.date) !== tomorrow)
          continue;
        const meal = first.meal;
        dishes.push({
          planId: plan.id,
          plannedMealId: meal.id,
          dish: meal.recipe?.translations[0]?.title ?? meal.recipe?.title ?? '',
          alsoDate: isoDate(plan.days[also.day]!.date),
          alsoMealType: MealType.parse(
            also.stand ? also.meal.leftoverFromMealType : also.meal.mealType,
          ),
        });
      }
    }
    const thaw: ThawAhead[] = [];
    const foods: ThawFood[] = [];
    for (const plan of plans) {
      // Only a plan that freezes, or was made with something in the freezer, or shares its kitchen, has anything to thaw.
      if (
        !levelOf(PlanOptions.parse(plan.options))?.freezes &&
        !freezerOf(plan.report) &&
        !plan.jointPlanId
      )
        continue;
      const packs = await packsOfPlan(this.prisma, user.id, plan.id, locale as Locale);
      const day = packs?.thaw.find((one) => one.date === tomorrow);
      // "Nic nie wyjmuję" said of the day already: nothing to remind of.
      if (!day || day.quiet) continue;
      const held = await this.stillFrozen(profileId, plan);
      const mealOn = new Map(
        plan.days
          .filter((one) => isoDate(one.date) === tomorrow)
          .flatMap((one) => one.meals.map((meal) => [meal.mealType, meal.id] as const)),
      );
      for (const food of day.foods) {
        // A package is named while it is in its freezer, or a list took it for the plan, and was not taken out yet; a
        // portion of a rest the plan froze itself is the plan's own.
        const parcels = food.parcels.filter(
          (one) =>
            !one.out &&
            (one.parcel === null ||
              (one.profileId !== null &&
                held.has(pinKey(one.profileId, food.ingredientId, one.parcel)))),
        );
        if (parcels.length === 0) continue;
        foods.push(thawPartOf(food, parcels));
        for (const one of parcels)
          thaw.push({
            planId: plan.id,
            plannedMealId: one.mealType ? (mealOn.get(one.mealType) ?? null) : null,
            mealType: one.mealType,
            name: food.name,
            amount: one.amount,
            unit: food.unit,
          });
      }
    }
    if (dishes.length === 0 && thaw.length === 0) return 0;
    return (await this.once(profileId, { date: tomorrow, dishes, thaw, foods }, now)) ? 1 : 0;
  }

  /**
   * The packages of the freezers of the kitchen of `plan` that are there now, by `pinKey`: of its profile's, and of the
   * other plan's where it was made together, with those the lists of those plans took for them, which stay in the
   * freezer until the plan takes them out.
   */
  private async stillFrozen(
    profileId: string,
    plan: { id: string; jointPlanId: string | null },
  ): Promise<Set<string>> {
    const partner = plan.jointPlanId
      ? await this.prisma.mealPlan.findFirst({
          where: { jointPlanId: plan.jointPlanId, id: { not: plan.id } },
          select: { id: true, profileId: true },
        })
      : null;
    const owners = [
      { planId: plan.id, profileId },
      ...(partner ? [{ planId: partner.id, profileId: partner.profileId }] : []),
    ];
    const [freezers, took] = await Promise.all([
      Promise.all(owners.map((owner) => frozenPackages(this.prisma, owner.profileId))),
      listsTookFromFreezer(
        this.prisma,
        owners.map((owner) => owner.planId),
      ),
    ]);
    const held = new Set<string>();
    owners.forEach((owner, at) => {
      for (const [ingredientId, list] of freezers[at]!)
        for (const one of list) held.add(pinKey(owner.profileId, ingredientId, one.parcel));
    });
    for (const one of took) {
      const owner = owners.find((candidate) => candidate.planId === one.planId);
      if (owner) held.add(pinKey(owner.profileId, one.ingredientId, one.parcel));
    }
    return held;
  }

  /** Make the reminder of a day unless one was made for it: two scans at once make it once. */
  private once(profileId: string, payload: CookingReminderPayload, now: Date): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      // The profile's row is the lock two scans take turns at.
      await holdProfile(tx, profileId);
      const made = await tx.notification.count({
        where: {
          profileId,
          type: NotificationType.enum.cooking_reminder,
          payload: { path: ['date'], equals: payload.date },
        },
      });
      if (made > 0) return false;
      await tx.notification.create({
        data: { profileId, type: NotificationType.enum.cooking_reminder, payload, createdAt: now },
      });
      return true;
    });
  }
}
