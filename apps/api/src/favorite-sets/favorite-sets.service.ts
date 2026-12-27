// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PlanOptions,
  type ApplyFavoriteSetRequest,
  type ChangedPlan,
  type CreateFavoriteSetRequest,
  type FavoriteSet,
  type FavoriteSetSlots,
  type Locale,
  MAX_FAVORITE_SETS_PER_PROFILE,
  type MealType,
  type UpdateFavoriteSetRequest,
} from '@diet-app/shared';
import { Prisma } from '@prisma/client';
import { holdProfile } from '../common/hold.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { pickTitle } from '../recipes/recipes.service.js';
import { MealPlansService, type CookedMeal } from '../meal-plans/meal-plans.service.js';
import {
  CANDIDATE,
  restrictionsFor,
  violations,
  type Violation,
} from '../meal-plans/eligibility.js';
import { settleNewRecipes } from '../meal-plans/plan-days.js';
import { writePlan } from '../meal-plans/plan-write.js';
import { fitServings, slotBudgets } from '../engine/index.js';

/**
 * Per-profile saved day templates. The "apply" action rewrites the planned
 * meals for the requested day-dates slot-by-slot from the set; slots the set
 * doesn't define are left untouched on the target day. Cross-cutting integrity
 * (recipe existence, plan ownership) is enforced here so the meal-plans
 * module's swap path stays focused on single-slot edits.
 */
@Injectable()
export class FavoriteSetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mealPlans: MealPlansService,
  ) {}

  async list(userId: string, locale: Locale, profileId: string): Promise<FavoriteSet[]> {
    await this.assertProfile(userId, profileId);
    const rows = await this.prisma.favoriteSet.findMany({
      where: { profileId },
      orderBy: { createdAt: 'desc' },
    });
    return this.toDtos(rows, locale);
  }

  async create(
    userId: string,
    locale: Locale,
    dto: CreateFavoriteSetRequest,
  ): Promise<FavoriteSet> {
    await this.assertProfile(userId, dto.profileId);
    await this.assertRecipes(userId, dto.slots);
    const row = await this.prisma.$transaction(async (tx) => {
      await holdProfile(tx, dto.profileId);
      if (
        (await tx.favoriteSet.count({ where: { profileId: dto.profileId } })) >=
        MAX_FAVORITE_SETS_PER_PROFILE
      ) {
        throw new ConflictException({
          error: 'FAVORITE_SET_LIMIT_REACHED',
          message: `A profile can have at most ${MAX_FAVORITE_SETS_PER_PROFILE} favorite sets. Delete one to add another.`,
        });
      }
      return tx.favoriteSet.create({
        data: { profileId: dto.profileId, label: dto.label, slots: dto.slots },
      });
    });
    return (await this.toDtos([row], locale))[0]!;
  }

  async update(
    userId: string,
    locale: Locale,
    id: string,
    dto: UpdateFavoriteSetRequest,
  ): Promise<FavoriteSet> {
    const set = await this.load(userId, id);
    if (dto.slots) await this.assertRecipes(userId, dto.slots);
    const row = await this.prisma.favoriteSet.update({
      where: { id: set.id },
      data: {
        ...(dto.label !== undefined ? { label: dto.label } : {}),
        ...(dto.slots !== undefined ? { slots: dto.slots } : {}),
      },
    });
    return (await this.toDtos([row], locale))[0]!;
  }

  async remove(userId: string, id: string): Promise<void> {
    const set = await this.load(userId, id);
    await this.prisma.favoriteSet.delete({ where: { id: set.id } });
  }

  async apply(
    userId: string,
    locale: Locale,
    id: string,
    req: Omit<ApplyFavoriteSetRequest, 'together'> & { together?: boolean },
    clientToday: string | null = null,
  ): Promise<ChangedPlan> {
    const set = await this.load(userId, id);
    const slots = parseSlots(set.slots);
    const slotEntries = Object.entries(slots);
    if (slotEntries.length === 0) {
      throw new BadRequestException({ error: 'EMPTY_SET', message: 'Favorite set has no slots.' });
    }

    const plan = await this.prisma.mealPlan.findUnique({
      where: { id: req.planId },
      include: { profile: { include: { preferences: true } }, days: true },
    });
    if (!plan?.profile || plan.profile.userId !== userId)
      throw new NotFoundException({ error: 'PLAN_NOT_FOUND', message: 'Meal plan not found.' });
    if (plan.profileId !== set.profileId) {
      throw new ForbiddenException({
        error: 'FORBIDDEN',
        message: 'Favorite set belongs to a different profile.',
      });
    }

    const requested = new Set(req.dayDates);
    const namedDays = plan.days.filter((d) => requested.has(d.date.toISOString().slice(0, 10)));
    if (namedDays.length === 0) {
      throw new NotFoundException({ error: 'DAY_NOT_FOUND', message: 'No matching day in plan.' });
    }
    // A day that has passed keeps what was on it. Dates in this form compare as text.
    const today = clientToday ?? this.mealPlans.today();
    const targetDays = namedDays.filter((d) => d.date.toISOString().slice(0, 10) >= today);
    if (targetDays.length === 0) {
      throw new ConflictException({
        error: 'DAY_IN_THE_PAST',
        message: 'This day is over: its meals stay as they were.',
      });
    }

    // Every recipe of the set passes the same gate as any other way into the
    // plan, against the profile as it is now: a set may have been saved before
    // an allergen was added, an ingredient skipped or a recipe deleted.
    const restrictions = await restrictionsFor(this.prisma, plan);
    const slotRecipeIds = [...new Set(slotEntries.map(([, recipeId]) => recipeId))];
    const recipes = await this.prisma.recipe.findMany({
      where: { id: { in: slotRecipeIds } },
      select: { ...CANDIDATE, caloriesPerServing: true },
    });
    const recipeById = new Map(recipes.map((r) => [r.id, r]));
    for (const [mealType, recipeId] of slotEntries) {
      const recipe = recipeById.get(recipeId);
      const found: Violation[] = recipe
        ? // A set is chosen by hand: its breakfast stays whatever the plan holds its breakfasts to, as a pin does.
          violations(recipe, restrictions, mealType, { breakfast: true })
        : ['not_available'];
      if (found.includes('not_available')) {
        throw new NotFoundException({
          error: 'RECIPE_NOT_FOUND',
          message: `Favorite set references a recipe that no longer exists: ${recipeId}`,
        });
      }
      if (found.includes('allergen')) {
        throw new BadRequestException({
          error: 'FAVORITE_SET_ALLERGEN_CONFLICT',
          message: `Favorite set contains a recipe with an allergen this profile avoids: ${recipeId}.`,
        });
      }
      if (found.length > 0) {
        throw new BadRequestException({
          error: 'FAVORITE_SET_NOT_ELIGIBLE',
          message: `Favorite set contains a recipe that cannot go into this plan for ${mealType}: ${recipeId}.`,
          details: { violations: found },
        });
      }
    }
    const caloriesById = new Map(recipes.map((r) => [r.id, r.caloriesPerServing]));

    // A meal that was eaten is a record; a set does not write over it.
    const targetDayIds = targetDays.map((d) => d.id);
    const eaten = await this.prisma.plannedMeal.count({
      where: {
        dayId: { in: targetDayIds },
        mealType: { in: slotEntries.map(([mealType]) => mealType) },
        eatenAt: { not: null },
      },
    });
    if (eaten > 0) {
      throw new ConflictException({
        error: 'MEAL_EATEN',
        message: 'A meal that was eaten cannot be changed. Unmark it first.',
      });
    }
    // Nor a leftover, which is food there is: it is undone or taken off its day first.
    const leftovers = await this.prisma.plannedMeal.count({
      where: {
        dayId: { in: targetDayIds },
        mealType: { in: slotEntries.map(([mealType]) => mealType) },
        leftoverFromDate: { not: null },
      },
    });
    if (leftovers > 0) {
      throw new ConflictException({
        error: 'MEAL_IS_LEFTOVER',
        message:
          'A leftover is cooked already: it is not changed or carried again. Undo the move or remove it from its day.',
      });
    }

    const cookedWith = req.together
      ? await this.mealPlans.cookedWith(this.prisma, plan.id, PlanOptions.parse(plan.options))
      : new Map<string, CookedMeal[]>();
    await writePlan(this.prisma, plan.id, plan.revision, today, 'favorite-set', async (tx) => {
      const moves: { mealId: string; recipeId: string }[] = [];
      const written: string[] = [];
      for (const day of targetDays) {
        const existing = await tx.plannedMeal.findMany({
          where: { dayId: day.id },
          select: { id: true, mealType: true },
        });
        const existingByType = new Map(existing.map((m) => [m.mealType, m]));
        // Budgets weight by the full slot set the day will have after apply
        // (the meals already there plus the set's slots), so each slot gets its
        // correct share of the per-day calorie target. `day.calorieTarget` is
        // the per-day target the generator persisted — the value a per-day
        // override replaces and the quantity rebalancer reads at edit time —
        // so a set applied here lands inside the plan's calorie window via
        // `fitServings` instead of dumping a flat 1 serving of each recipe.
        const slotTypes = new Set<MealType>([
          ...existing.map((m) => m.mealType as MealType),
          ...slotEntries.map(([mealType]) => mealType as MealType),
        ]);
        const budgets = slotBudgets([...slotTypes], day.calorieTarget);

        for (const [mealType, recipeId] of slotEntries) {
          const budget = budgets.get(mealType as MealType) ?? day.calorieTarget;
          const servings = fitServings(caloriesById.get(recipeId) ?? 0, budget);
          const current = existingByType.get(mealType);
          if (current) {
            moves.push({ mealId: current.id, recipeId });
            written.push(current.id);
            // The same reset as a swap: the new recipe is a new baseline, and
            // nothing of a custom meal that stood here stays behind.
            await tx.plannedMeal.update({
              where: { id: current.id },
              data: {
                recipeId,
                servings,
                swapHistory: [recipeId],
                quantityScale: 1,
                // The set is the user's own choice of what to eat; a hold on the portion of the dish it replaces goes
                // with that dish.
                modelPicked: false,
                modelReason: null,
                portionHeld: false,
                source: 'CATALOGUE',
                customName: null,
                customMacros: Prisma.JsonNull,
              },
            });
          } else {
            const created = await tx.plannedMeal.create({
              data: { dayId: day.id, mealType, recipeId, servings, swapHistory: [recipeId] },
              select: { id: true },
            });
            written.push(created.id);
          }
        }

        // A meal given another recipe keeps the rests of packs it holds the ingredients of.
        await settleNewRecipes(tx, written);

        // Applying a set to a skipped day un-skips it — it now has meals,
        // so a lingering `skip` flag would misrender the day and exclude it from
        // the shopping list. Strip just that key, preserving the rest.
        const ov = day.overrides;
        if (ov && typeof ov === 'object' && !Array.isArray(ov) && (ov as { skip?: boolean }).skip) {
          const rest: Record<string, unknown> = { ...(ov as Record<string, unknown>) };
          delete rest.skip;
          await tx.mealPlanDay.update({
            where: { id: day.id },
            data: {
              overrides:
                Object.keys(rest).length > 0 ? (rest as Prisma.InputJsonValue) : Prisma.JsonNull,
            },
          });
        }
        // The day's total moved: pull it back toward its target, as every edit does.
        await this.mealPlans.rebalanceDayInternal(day.id, tx, today);
      }
      await this.mealPlans.carryToOtherDays(
        tx,
        plan.id,
        cookedWith,
        moves,
        new Set(targetDays.map((day) => day.id)),
        today,
      );
      // A set is the user's own choice: what it is outside of is said, not refused.
      await this.mealPlans.noteOutsideLimits(tx, plan.id, written);
    });

    return this.mealPlans.changedPlan(userId, locale, plan.id, plan.revision, clientToday);
  }

  private async load(userId: string, id: string) {
    const row = await this.prisma.favoriteSet.findUnique({
      where: { id },
      include: { profile: true },
    });
    if (!row?.profile || row.profile.userId !== userId)
      throw new NotFoundException({ error: 'SET_NOT_FOUND', message: 'Favorite set not found.' });
    return row;
  }

  private async assertProfile(userId: string, profileId: string): Promise<void> {
    const profile = await this.prisma.profile.findUnique({ where: { id: profileId } });
    if (!profile || profile.userId !== userId) {
      throw new NotFoundException({ error: 'PROFILE_NOT_FOUND', message: 'Profile not found.' });
    }
  }

  /** Sets as they are answered, the recipes of all of them named in one read. */
  private async toDtos(
    rows: readonly {
      id: string;
      profileId: string;
      label: string;
      slots: unknown;
      createdAt: Date;
      updatedAt: Date;
    }[],
    locale: Locale,
  ): Promise<FavoriteSet[]> {
    const slotsOf = new Map(rows.map((row) => [row.id, parseSlots(row.slots)]));
    const recipes = await this.prisma.recipe.findMany({
      where: {
        id: { in: [...new Set([...slotsOf.values()].flatMap((slots) => Object.values(slots)))] },
        deletedAt: null,
      },
      select: { id: true, title: true, translations: { select: { locale: true, title: true } } },
    });
    const titleOf = new Map(
      recipes.map((recipe) => [recipe.id, pickTitle(locale, recipe.translations, recipe.title)]),
    );
    return rows.map((row) => {
      const slots = slotsOf.get(row.id)!;
      return {
        id: row.id,
        profileId: row.profileId,
        label: row.label,
        slots,
        titles: Object.fromEntries(
          Object.entries(slots).map(([slot, recipeId]) => [slot, titleOf.get(recipeId) ?? null]),
        ),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    });
  }

  /**
   * A set may hold only recipes its owner can see (a shared one, or their own
   * that is not deleted), each under a meal it is a recipe for. Without the
   * first rule a user could save, and later apply, another user's private
   * recipe and read it through the plan; without the second a set would plan
   * a dinner for breakfast. What the profile rules out is judged when the set
   * is applied, against the profile as it is then.
   */
  private async assertRecipes(userId: string, slots: FavoriteSetSlots): Promise<void> {
    const entries = Object.entries(slots);
    if (entries.length === 0) return;
    const found = await this.prisma.recipe.findMany({
      where: {
        id: { in: entries.map(([, recipeId]) => recipeId) },
        deletedAt: null,
        retiredAt: null,
        OR: [{ createdByUserId: null }, { createdByUserId: userId }],
      },
      select: { id: true, mealTypes: true },
    });
    const byId = new Map(found.map((r) => [r.id, r]));
    for (const [mealType, recipeId] of entries) {
      const recipe = byId.get(recipeId);
      if (!recipe) {
        throw new NotFoundException({
          error: 'RECIPE_NOT_FOUND',
          message: `Recipe not found: ${recipeId}`,
        });
      }
      if (!recipe.mealTypes.includes(mealType)) {
        throw new BadRequestException({
          error: 'FAVORITE_SET_NOT_ELIGIBLE',
          message: `Recipe ${recipeId} is not a recipe for ${mealType}.`,
          details: { violations: ['wrong_meal'] },
        });
      }
    }
  }
}

function parseSlots(raw: unknown): FavoriteSetSlots {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as FavoriteSetSlots;
  }
  return {};
}
