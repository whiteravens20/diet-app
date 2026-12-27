// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import {
  PlanOptions,
  type AiMealSwapPreview,
  type AiSwapMealRequest,
  type ApplyMealSwapRequest,
  type DietType,
  type LabelLimits,
  type LabelNutrient,
  type Locale,
  type MacroKinds,
  type Macros,
  type MealSwapFigures,
  type MealSwapPreview,
  type MealType,
  type Nutrition,
  type PlanRelaxation,
  type RebalanceResult,
  type SwapMealRequest,
} from '@diet-app/shared';
import type { Prisma } from '@prisma/client';
import { AiRouterService, withUnusableAnswer } from '../ai/ai-router.service.js';
import { ModelPickService, type ModelPick } from '../ai/model-pick.service.js';
import { modelText, readModelReply } from '../ai/model-json.js';
import { MEAL_SWAP } from '../ai/operations.js';
import type { Env } from '../config/env.js';
import { diaryDays } from '../diary/diary-days.js';
import {
  carbFloor,
  countedMacros,
  countedShares,
  dayDistance,
  energyShares,
  fitServings,
  recipeCoverage,
  requirementsPerServing,
  slotBudgets,
  TOPPED_PAST,
  toppingRefusal,
} from '../engine/index.js';
import { knownFiber, labelFiber, storedTotals } from '../engine/label-totals.js';
import { holdNutrients, keptNutrients, noDayNutrients } from '../engine/nutrient-rows.js';
import { rankForDay, type SwapCandidate, type SwapDay } from '../engine/swap-rank.js';
import { labelLimitsOf } from '../common/label-limits.js';
import { countsAtHome, stockByIngredient } from '../inventory/pantry-store.js';
import { othersTake } from '../shopping-lists/shopping-lists.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { pickIngredient, toRecipeDto } from '../recipes/recipes.service.js';
import {
  assertMayEnter,
  CANDIDATE,
  pantryLeaders,
  pickIndex,
  poolWhere,
  restrictionsFor,
  violations,
  welcome,
  type Waived,
} from './eligibility.js';
import {
  cookingChange,
  MealPlansService,
  mayCarry,
  type CookedMeal,
  type RebalanceMealRow,
} from './meal-plans.service.js';
import { daysOf, holdsOf, type DayRead } from './day-holds.js';
import {
  judgeOfDay,
  sizingOfDay,
  hundredths,
  isoDate,
  mealLabel,
  mealNutrition,
  restsOf,
  settleNewRecipes,
  shownTargetOfDay,
  sumNutrition,
} from './plan-days.js';
import { lightKitchen } from './freezer-repick.js';
import {
  countOfKitchen,
  kitchenOfPlan,
  packsOfPlan,
  readCountedRecipes,
  type HeldInstead,
  type KitchenCount,
  type PackKitchen,
} from './plan-packs-store.js';
import { wasteLevelOf } from './rests-follow.js';
import {
  byPacksAndDay,
  chooseByPacks,
  firstByPacks,
  packEffect,
  packRank,
  saidOfPacks,
  type PackEffect,
} from './swap-packs.js';
import { toppingAskOfDay, toppingFiguresOf, toppingFoodsOf } from './toppings-store.js';
import { OffersInTurn } from './offers-in-turn.js';
import { LINES_OF_KINDS, readPlanLimits, type LimitedRecipe } from './plan-limits.js';
import { joinSizings, tryPlans, writePlans } from './plan-write.js';
import { AI_SWAP_POOL, LANGUAGE, MAX_REASON_CHARS, swappableRecipeOf } from './swap-shared.js';
import { exactly } from './whole-pieces-store.js';

// What the prompt asks the model to answer with. A reason is welcome and
// never required: a pick without one is still a pick. A topping is named only
// where the prompt lists some, and may be left out there too.
const RecipePick = z.object({
  recipeId: z.string().min(1),
  reason: z.unknown().optional(),
  topping: z.unknown().optional(),
});

/** A recipe offered for a meal holds, at the serving that comes nearest, within this share of what the meal holds now. */
const SWAP_ENERGY_WINDOW = 0.15;

/** What a recipe has to say to be offered: what it is held to, and what it holds. */
const OFFERED = {
  ...CANDIDATE,
  caloriesPerServing: true,
  proteinPerServing: true,
  fatPerServing: true,
  carbsPerServing: true,
  labelPerServing: true,
  prepMinutes: true,
  cookMinutes: true,
  ingredients: LINES_OF_KINDS,
} as const;

/** Whether a recipe, at the serving that comes nearest, holds about what a meal holds: what a swap asks of every recipe it offers. */
export function holdsAbout(caloriesPerServing: number, held: number): boolean {
  return (
    Math.abs(caloriesPerServing * fitServings(caloriesPerServing, held) - held) <=
    held * SWAP_ENERGY_WINDOW
  );
}

/**
 * What the user waived by asking: "show all my favourites" drops the diet for
 * the pools, and for one favourite picked by hand the meal as well; a
 * favourite picked by hand is not held to the plan's rule of breakfasts, as
 * a pin is not. Allergens, skipped ingredients and the avoid mark are never
 * waived.
 */
function waivedBy(req: { strategy: SwapMealRequest['strategy']; allowOffDiet: boolean }): Waived {
  return req.strategy === 'favorite'
    ? { diet: req.allowOffDiet, meal: req.allowOffDiet, breakfast: true }
    : { diet: req.allowOffDiet };
}

const noAlternative = () =>
  new NotFoundException({
    error: 'NO_ALTERNATIVE',
    message:
      'No other recipe the profile may be given for this meal, and that its day does not hold already, holds about as much energy as the meal does.',
  });

/**
 * Putting another recipe in the place of a planned meal: one the engine
 * picks, one of the profile's favourites, or one a model picks from what the
 * engine offers it. A recipe is offered first, with what the swap would do,
 * and written when the offer is taken.
 */
@Injectable()
export class MealSwapService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: AiRouterService,
    private readonly plans: MealPlansService,
    private readonly picks: ModelPickService,
    private readonly config: ConfigService<Env, true>,
    private readonly offers: OffersInTurn,
  ) {}

  /** A recipe to put in the place of a planned meal, and what that would do. Nothing is kept. One at a time an account. */
  preview(
    userId: string,
    locale: Locale,
    req: SwapMealRequest,
    clientToday: string | null = null,
  ): Promise<MealSwapPreview> {
    return this.offers.run(userId, () => this.offerOf(userId, locale, req, clientToday));
  }

  /** The offer of `preview`. */
  private async offerOf(
    userId: string,
    locale: Locale,
    req: SwapMealRequest,
    clientToday: string | null,
  ): Promise<MealSwapPreview> {
    const slot = await this.slot(userId, req.planId, req.plannedMealId, clientToday);
    const theirs = await this.theirs(userId, slot, req.forAll, clientToday);
    const offer = await this.pick(userId, locale, slot, req, theirs);
    return this.previewOf(userId, locale, slot, offer, waivedBy(req));
  }

  /**
   * The other person's meal of a shared meal, as a swap reads it, where the
   * swap is asked for both; null otherwise, and for a meal of one plan alone.
   */
  private async theirs(
    userId: string,
    slot: Slot,
    forAll: boolean,
    clientToday: string | null,
  ): Promise<Slot | null> {
    if (!forAll) return null;
    const other = await this.plans.otherOfShared(userId, slot.meal);
    return other ? this.slot(userId, other.day.planId, other.id, clientToday) : null;
  }

  /**
   * The same, with a model asked which recipe to take. The engine decides
   * what the model may choose from: everything the profile may be given for
   * the meal that holds about as much as the meal does now and is not on the
   * day already. Where no model answers, or the answer names none of those,
   * the engine picks, and `aiMeta` says which of the two happened and why.
   * One at a time an account, with its other offers.
   */
  previewWithAi(
    userId: string,
    locale: Locale,
    req: AiSwapMealRequest,
    clientToday: string | null = null,
  ): Promise<AiMealSwapPreview> {
    return this.offers.run(userId, () => this.offerWithAiOf(userId, locale, req, clientToday));
  }

  /** The offer of `previewWithAi`. */
  private async offerWithAiOf(
    userId: string,
    locale: Locale,
    req: AiSwapMealRequest,
    clientToday: string | null,
  ): Promise<AiMealSwapPreview> {
    const slot = await this.slot(userId, req.planId, req.plannedMealId, clientToday);
    const { meal, restrictions } = slot;
    const shown = new Set<string>([slot.recipeId, ...slot.history, ...req.skip]);
    const theirsToo = await this.theirs(userId, slot, req.forAll, clientToday);

    // The model is never shown a recipe it must not pick.
    const candidates = (
      await this.prisma.recipe.findMany({
        where: poolWhere(restrictions, meal.mealType, {}, [slot.recipeId, ...slot.onTheDay]),
        select: {
          ...OFFERED,
          title: true,
          ingredients: {
            orderBy: { position: 'asc' },
            select: {
              ...LINES_OF_KINDS.select,
              ingredient: {
                select: { ...LINES_OF_KINDS.select.ingredient.select, name: true },
              },
            },
          },
        },
        orderBy: { id: 'asc' },
      })
    )
      .filter((candidate) => holdsAbout(candidate.caloriesPerServing, slot.held))
      .filter(forThemToo(theirsToo));
    if (candidates.length === 0) throw noAlternative();

    // What holds nothing the profile would rather not eat comes before what does, for the model as for the engine.
    const liked = welcome(insideLimits(slot, candidates), restrictions);
    const fresh = liked.filter((candidate) => !shown.has(candidate.id));
    // Nearest what the day aims at first, so that the cut below keeps those.
    let pool = rankForDay(dayOf(slot), fresh.length > 0 ? fresh : liked);
    // What the pantry covers comes first, for the model and for the engine's own pick alike.
    const coverage = await this.recipeCoverageMap(
      slot,
      pool.map((candidate) => candidate.id),
      req.respectInventory !== false,
      redrawnOf(slot, theirsToo),
    );
    if (coverage) {
      pool = [...pool].sort((a, b) => (coverage.get(b.id) ?? 0) - (coverage.get(a.id) ?? 0));
    }
    // What each does to the packs of the plan's kitchen, as a swap without a model orders by it (`quickCounts`): in a
    // plan that wastes less or nothing, a dish that leaves another pack opened only where nothing else is left, those
    // that close one first; in any other plan, those that close one first among the twenty-five.
    const wastesLess = PlanOptions.parse(meal.day.plan.options).lessWaste;
    const count = await this.countOf(slot, theirsToo, locale);
    const quick = await this.quickCounts(
      count,
      slot,
      wastesLess ? pool : pool.slice(0, AI_SWAP_POOL),
    );
    const quickRank = (recipe: { id: string }) => packRank(quick.get(recipe.id));
    const byPacks = <T extends { id: string }>(list: readonly T[]): T[] =>
      [...list].sort((a, b) => quickRank(a) - quickRank(b));
    if (wastesLess) {
      const kept = pool.filter((recipe) => quickRank(recipe) <= 0);
      pool = byPacks(kept.length > 0 ? kept : pool);
    }
    // Cut after filtering and ordering, so the cut never hides what was not
    // shown yet. Twenty-five keeps the prompt small enough for cheap models.
    pool = pool.slice(0, AI_SWAP_POOL);
    if (!wastesLess) pool = byPacks(pool);
    // Of a meal both people eat, where a candidate would leave this person's day off its split: the toppings that
    // pass beside it, of which the model may name one.
    const toppings = meal.sharedMealId
      ? await this.toppingsBeside(
          meal.day,
          meal.mealType as MealType,
          slot.held,
          slot.rest,
          slot.aim,
          pool,
        )
      : new Map<string, string[]>();

    const prompt = buildSwapPrompt({
      slot: meal.mealType as MealType,
      budget: slot.held,
      currentTitle: slot.current.title,
      currentKcal: Math.round(slot.current.caloriesPerServing),
      dayWithoutIt: slot.rest,
      dayAim: slot.aim,
      kinds: slot.kinds,
      dietType: meal.day.plan.dietType,
      restLabel: {
        fiber: slot.nutrients.fiber.grams,
        sugars: slot.nutrients.sugars.grams,
        salt: slot.nutrients.salt.grams,
        saturatedFat: slot.nutrients.saturatedFat.grams,
      },
      limits: slot.labelLimits,
      candidates: pool.map((candidate) => ({
        ...candidate,
        toppings: toppings.get(candidate.id) ?? [],
      })),
      locale,
    });
    const { text, meta } = await this.ai.chat(
      userId,
      [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
      MEAL_SWAP,
      true,
    );

    // Only one of the candidates counts as a pick. When the model answered with
    // anything else the engine picks, and the response says that it did.
    const offered = text === null ? null : parseAiRecipePick(text);
    const pick = offered && pool.some((candidate) => candidate.id === offered.id) ? offered : null;
    // What the swap would do to the packs, said as the swap does it: of the model's pick, whatever it does, for the
    // user to weigh; where the model names none of them, the engine picks as a swap does without one, of the dishes
    // first by the packs, among those that take the most of the pantry, where it counts (`offerByPacks`).
    const asked = { strategy: 'random' as const, allowOffDiet: false, forAll: req.forAll };
    const modelPicked = pool.find((candidate) => candidate.id === pick?.id);
    const offer = await this.offerByPacks(
      userId,
      slot,
      theirsToo,
      asked,
      count,
      pool,
      (rankOf) => {
        if (modelPicked) return modelPicked;
        const leaders = pantryLeaders(firstByPacks(pool, rankOf), coverage);
        return leaders[pickIndex(`${req.plannedMealId}:${shown.size}`, leaders.length)]!;
      },
      quick,
      modelPicked && pick
        ? {
            kind: 'meal',
            meal: req.plannedMealId,
            recipe: modelPicked.id,
            revision: meal.day.plan.revision,
            reason: pick.reason,
            ...(pick.topping && toppings.get(modelPicked.id)?.includes(pick.topping)
              ? { topping: pick.topping }
              : {}),
          }
        : null,
    );
    const aiMeta = pick
      ? { ...meta, reason: pick.reason }
      : text === null
        ? meta
        : withUnusableAnswer(meta);

    // The gate: the model's pick and the engine's are judged alike.
    const { replacement } = offer;
    assertMayEnter(replacement, restrictions, meal.mealType, 'RECIPE_NOT_ELIGIBLE');
    const preview = await this.previewOf(userId, locale, slot, offer);
    // A topping the model named counts only where it named one of those that pass beside the dish it picked.
    const topping =
      pick && pick.topping && toppings.get(replacement.id)?.includes(pick.topping)
        ? pick.topping
        : null;
    // What the model picked goes out with a note of it, which the request that takes the offer hands back.
    const note = pick
      ? this.picks.sign(userId, {
          kind: 'meal',
          meal: req.plannedMealId,
          recipe: replacement.id,
          revision: preview.revision,
          reason: pick.reason,
          ...(topping ? { topping } : {}),
        })
      : null;
    const food = topping ? (await toppingFoodsOf(this.prisma)).get(topping) : undefined;
    return {
      ...preview,
      aiMeta,
      pick: note,
      topping:
        topping && food
          ? { key: topping, name: pickIngredient(locale, food.translations, food.name) }
          : null,
    };
  }

  /**
   * Make a swap that was offered. The recipe is judged again, as any recipe
   * that enters a plan is, and written only onto the plan the offer was made
   * from: a plan that changed since answers `PLAN_CHANGED`.
   */
  async apply(
    userId: string,
    locale: Locale,
    req: Omit<ApplyMealSwapRequest, 'together' | 'forAll'> & {
      together?: boolean;
      forAll?: boolean;
    },
    clientToday: string | null = null,
  ): Promise<RebalanceResult> {
    const slot = await this.slot(userId, req.planId, req.plannedMealId, clientToday);
    // A model's pick is taken with the note that came with it, and with no other.
    const picked = this.picks.taken(userId, req.pick, {
      kind: 'meal',
      meal: req.plannedMealId,
      recipe: req.recipeId,
      revision: req.revision,
    });
    const swap = await this.swapOf(userId, slot, req, picked, clientToday);
    const summary = await writePlans(this.prisma, swap.plans, slot.today, 'swap', swap.write);
    return this.plans.buildRebalanceResult(
      userId,
      locale,
      req.planId,
      'day',
      summary,
      req.revision,
      clientToday,
    );
  }

  /**
   * The plans as making a swap would leave them, with all a write of a plan does after it, read by `read` and taken back
   * (`tryPlans`): for an offer that says what taking it comes to.
   */
  async tryOut<R>(
    userId: string,
    req: SwapAsked,
    clientToday: string | null,
    read: (tx: Prisma.TransactionClient) => Promise<R>,
  ): Promise<R> {
    const slot = await this.slot(userId, req.planId, req.plannedMealId, clientToday);
    const swap = await this.swapOf(userId, slot, req, null, clientToday);
    return tryPlans(this.prisma, swap.plans, slot.today, swap.write, read);
  }

  /**
   * A swap as it is made (`apply`): the recipe judged again, as any recipe that enters a plan is, and the write that
   * makes it, of the plans it claims at the revisions they were offered at. An offer tries the same write and takes it
   * back (`tryOffer`). `theirs` is the other person's meal of a shared meal where the caller read it already.
   */
  private async swapOf(
    userId: string,
    slot: Slot,
    req: SwapAsked,
    picked: ModelPick | null,
    clientToday: string | null,
    theirsRead?: Slot | null,
  ): Promise<{
    plans: { planId: string; revision: number }[];
    write: (tx: Prisma.TransactionClient) => Promise<DaySized>;
  }> {
    const { meal, restrictions } = slot;
    const byHand = req.strategy === 'favorite';
    const refusal = byHand ? 'OFF_DIET_FAVORITE_NOT_ALLOWED' : 'RECIPE_NOT_ELIGIBLE';
    const replacement = await this.prisma.recipe.findUnique({
      where: { id: req.recipeId },
      select: OFFERED,
    });
    if (!replacement) {
      throw new BadRequestException({ error: refusal, message: 'That recipe is not available.' });
    }
    assertMayEnter(replacement, restrictions, meal.mealType, refusal, waivedBy(req));
    // For both: what the other person may be given, and their day does not hold already, as the offer was.
    const theirs =
      theirsRead !== undefined
        ? theirsRead
        : await this.theirs(userId, slot, req.forAll === true, clientToday);
    if (theirs && !forThemToo(theirs, !byHand)(replacement)) {
      throw new BadRequestException({
        error: refusal,
        message:
          'That recipe cannot go to both: the other person may not be given it, or it cannot take the place of their meal.',
      });
    }
    // A favourite picked by hand is the user's own choice of what to eat;
    // anything else keeps to what the meal holds and to a recipe once a day.
    if (!byHand && !holdsAbout(replacement.caloriesPerServing, slot.held)) {
      throw new BadRequestException({
        error: refusal,
        message:
          'That recipe cannot take the place of this meal: no serving of it holds about as much energy as the meal does.',
      });
    }
    if (!byHand && slot.onTheDay.includes(replacement.id)) {
      throw new BadRequestException({
        error: refusal,
        message:
          'That recipe cannot take the place of this meal: another meal of the day holds it already.',
      });
    }

    const servings = fitServings(replacement.caloriesPerServing, slot.held);
    const nextHistory = nextSwapHistory(
      slot.history,
      slot.recipeId,
      !slot.history.includes(replacement.id),
    );
    const replacementId = replacement.id;
    const together = req.together ? takingIt(slot, replacement, waivedBy(req)) : [];
    const today = slot.today;
    // The other person's meals that take the dish: theirs of this meal, and of the others of the cooking that take it.
    const theirPlan = theirs
      ? { planId: theirs.meal.day.planId, revision: theirs.meal.day.plan.revision }
      : null;
    const theirMeals = theirs
      ? await this.plans.partnersOf(userId, [{ id: req.plannedMealId }, ...together])
      : [];
    return {
      plans: [{ planId: req.planId, revision: req.revision }, ...(theirPlan ? [theirPlan] : [])],
      write: async (tx) => {
        await this.plans.rememberSwap(
          tx,
          req.planId,
          req.revision,
          [meal.dayId, ...together.map((other) => other.dayId)],
          theirPlan,
        );
        if (theirs && theirPlan) {
          await this.plans.rememberSwap(
            tx,
            theirPlan.planId,
            theirPlan.revision,
            theirMeals.map((other) => other.dayId),
            { planId: req.planId, revision: req.revision },
          );
          await this.plans.carryDish(tx, theirMeals, replacement, today, picked);
          await this.plans.noteOutsideLimits(
            tx,
            theirPlan.planId,
            theirMeals.map((other) => other.id),
          );
        }
        await tx.plannedMeal.update({
          where: { id: req.plannedMealId },
          // A fresh recipe is a new baseline for the rebalancer, and says who chose it; a hold on the portion of the
          // dish it replaces goes with that dish.
          data: {
            recipeId: replacementId,
            servings,
            swapHistory: nextHistory,
            quantityScale: 1,
            modelPicked: picked !== null,
            modelReason: picked?.reason ?? null,
            portionHeld: false,
          },
        });
        // The meal keeps the rests of packs its new dish holds the ingredients of.
        await settleNewRecipes(tx, [req.plannedMealId]);
        const carried = await this.plans.carryDish(tx, together, replacement, today, picked);
        const otherDays = [...new Set(carried.map((other) => other.dayId))];
        // What the recipe is outside of the meals say for as long as they hold it.
        await this.plans.noteOutsideLimits(tx, req.planId, [
          req.plannedMealId,
          ...together.map((other) => other.id),
        ]);
        // The swap changed the day total — pull it back toward target, on each day it changed: in the other plan
        // once both plans hold the new dish, so that a topping its shared meal needs is put on.
        if (theirs && theirPlan) {
          for (const dayId of new Set(theirMeals.map((other) => other.dayId)))
            await this.plans.rebalanceDayInternal(dayId, tx, today);
        }
        // The topping a model named for this plate is the one it may be given, where it still passes.
        const named = new Map(
          picked?.kind === 'meal' && picked.topping
            ? [[req.plannedMealId, picked.topping] as const]
            : [],
        );
        const summary = await this.plans.rebalanceDayInternal(meal.dayId, tx, today, named);
        const others = await Promise.all(
          otherDays
            .filter((dayId) => dayId !== meal.dayId)
            .map((dayId) => this.plans.rebalanceDayInternal(dayId, tx, today)),
        );
        return summary && joinSizings(tx, summary, others);
      },
    };
  }

  /**
   * The toppings that pass beside each candidate on this person's plate at this meal, for a candidate that, at
   * the meal's budget, would leave their day so far from its split, as the day is judged, that the planner gives it a
   * topping (`TOPPED_PAST`): none for one that would not.
   */
  private async toppingsBeside(
    day: Parameters<typeof judgeOfDay>[0] & {
      date: Date;
      plan: Parameters<typeof judgeOfDay>[1] & { id: string; profileId: string };
    },
    meal: MealType,
    budget: number,
    rest: Macros & { fiber: number },
    aim: Macros,
    pool: readonly SwapCandidate[],
  ): Promise<Map<string, string[]>> {
    const aimed = energyShares(aim);
    if (aimed === null || pool.length === 0) return new Map();
    const ask = await toppingAskOfDay(
      this.prisma,
      day.plan,
      judgeOfDay(day, day.plan),
      day.date,
      pool.map((candidate) => candidate.id),
    );
    const beside = new Map<string, string[]>();
    for (const candidate of pool) {
      const dish = ask.traits.get(candidate.id);
      const factor = budget / Math.max(1, candidate.caloriesPerServing);
      const shares = countedShares(
        countedMacros(
          ask.eater.diet,
          {
            protein: rest.protein + candidate.proteinPerServing * factor,
            fat: rest.fat + candidate.fatPerServing * factor,
            carbs: rest.carbs + candidate.carbsPerServing * factor,
          },
          rest.fiber + knownFiber(candidate.labelPerServing) * factor,
        ),
      );
      if (!dish || shares === null || dayDistance(shares, aimed, ask.eater) <= TOPPED_PAST)
        continue;
      const passing = ask.options
        .filter(
          (option) => toppingRefusal(option.topping, option.food, dish, meal, ask.eater) === null,
        )
        .map((option) => option.topping.key);
      if (passing.length > 0) beside.set(candidate.id, passing);
    }
    return beside;
  }

  /**
   * The meal a swap is about: its recipe, what it holds, what was offered for
   * it before, what its plan rules out, and the recipes its day holds already.
   */
  private async slot(
    userId: string,
    planId: string,
    plannedMealId: string,
    clientToday: string | null,
  ) {
    const meal = await this.plans.loadPlannedMeal(userId, planId, plannedMealId);
    const today = clientToday ?? this.plans.today();
    const recipeId = swappableRecipeOf(meal, today);
    const options = PlanOptions.parse(meal.day.plan.options);
    const [restrictions, current, daySlots, limits, diary, cookedWith] = await Promise.all([
      restrictionsFor(this.prisma, meal.day.plan),
      this.prisma.recipe.findUniqueOrThrow({
        where: { id: recipeId },
        select: { title: true, caloriesPerServing: true },
      }),
      this.prisma.plannedMeal.findMany({
        where: { dayId: meal.dayId },
        select: {
          id: true,
          mealType: true,
          recipeId: true,
          source: true,
          customMacros: true,
          rests: true,
          plate: true,
          toppingKey: true,
          toppingAmount: true,
          servings: true,
          quantityScale: true,
          recipe: {
            select: {
              caloriesPerServing: true,
              proteinPerServing: true,
              fatPerServing: true,
              carbsPerServing: true,
              labelPerServing: true,
            },
          },
        },
      }),
      readPlanLimits(
        this.prisma,
        meal.day.plan,
        this.config.get('DEFAULT_MAX_REPEATS_PER_RECIPE', { infer: true }),
      ),
      diaryDays(this.prisma, meal.day.plan.profileId, meal.day.date, meal.day.date, planId),
      this.plans.cookedWith(this.prisma, planId, options),
    ]);
    const dayIndex = await this.prisma.mealPlanDay.count({
      where: { planId, date: { lt: meal.day.date } },
    });
    // A day holds a recipe once, as the planner has it: what another meal of
    // the day holds is not offered for this one, unless the plan is for
    // cooking ahead or was let have a recipe twice a day when it was made.
    const twiceADay = options.mealPrepFriendly || options.allowRelaxations.includes('same_day');
    const onTheDay = twiceADay
      ? []
      : daySlots.flatMap((other) =>
          other.id !== meal.id && other.recipeId ? [other.recipeId] : [],
        );
    // What the meal holds now is what a recipe in its place is sized to and
    // held to: the day keeps its total, whatever share of it this meal had
    // come to carry. A meal that holds nothing is taken at its share of the day.
    const share =
      slotBudgets(
        daySlots.map((other) => other.mealType as MealType),
        meal.day.calorieTarget,
      ).get(meal.mealType as MealType) ?? meal.day.calorieTarget;
    const held = current.caloriesPerServing * meal.servings * meal.quantityScale || share;
    // What the day holds without this meal: its other meals and what its diary holds as eaten.
    const entered = diary.get(isoDate(meal.day.date))?.nutrition;
    // The choice of a dish fits the day on what its servings hold, before the pots round their eggs and tortillas.
    const others = daySlots.filter((other) => other.id !== meal.id).map((other) => exactly(other));
    // The other meals' toppings are eaten with them.
    const toppingFoods = others.some((other) => other.toppingKey !== null)
      ? await toppingFoodsOf(this.prisma)
      : new Map();
    const toppings = others.flatMap((other) => toppingFiguresOf(other, toppingFoods) ?? []);
    const rest = {
      ...sumNutrition([
        ...others.map((other) => mealNutrition(other)),
        ...toppings.map((topping) => topping.nutrition),
        ...(entered ? [entered] : []),
      ]),
      // The fibre its diet takes off its carbohydrate (`countedMacros`): of its dishes and their toppings, and what its
      // diary counts so.
      fiber:
        others.reduce((sum, other) => sum + labelFiber(mealLabel(other)), 0) +
        toppings.reduce((sum, topping) => sum + labelFiber(topping.label), 0) +
        (diary.get(isoDate(meal.day.date))?.fiber ?? 0),
    };
    // Of fibre, sugars, salt and saturated fat, what the rest of the day holds as the planner counts a day: each other
    // meal and each topping by its label, and each entry of the diary and meal eaten from another plan by itself
    // (`DiaryOnDay.apart`).
    const nutrients = noDayNutrients();
    for (const other of others)
      holdNutrients(nutrients, keptNutrients(mealLabel(other)), mealNutrition(other).calories, 1);
    for (const topping of toppings)
      holdNutrients(nutrients, keptNutrients(topping.label), topping.nutrition.calories, 1);
    const apart = diary.get(isoDate(meal.day.date))?.apart;
    if (apart)
      for (const nutrient of Object.keys(apart.grams) as LabelNutrient[]) {
        nutrients[nutrient].grams += apart.grams[nutrient];
        nutrients[nutrient].unknownKcal += apart.unknownKcal[nutrient];
      }
    return {
      meal,
      recipeId,
      restrictions,
      current,
      held,
      nutrients,
      labelLimits: labelLimitsOf(meal.day.plan.profile?.preferences ?? null),
      onTheDay,
      history: meal.swapHistory ?? [],
      limits,
      dayIndex,
      rest,
      ...sizingOfDay(meal.day, meal.day.plan),
      today,
      cooking: cookedWith.get(meal.id) ?? [],
    };
  }

  /**
   * The recipe to offer for a meal, by the strategy that was asked for, and what the swap would do to its day and to
   * the packs of the plan's kitchen, as the swap itself would do it (`offerByPacks`).
   */
  private async pick(
    userId: string,
    locale: Locale,
    slot: Slot,
    req: SwapMealRequest,
    theirs: Slot | null,
  ): Promise<Offer> {
    const { meal, restrictions } = slot;
    const waived = waivedBy(req);
    const count = await this.countOf(slot, theirs, locale);
    const asked = {
      strategy: req.strategy,
      allowOffDiet: req.allowOffDiet,
      forAll: req.forAll,
    };
    let chosen: Offer;

    if (req.strategy === 'favorite') {
      // The contract refuses a favourite without its recipe before it gets here.
      const picked = await this.prisma.recipe.findUnique({
        where: { id: req.favoriteRecipeId! },
        select: OFFERED,
      });
      if (!picked) {
        throw new BadRequestException({
          error: 'OFF_DIET_FAVORITE_NOT_ALLOWED',
          message: 'That favourite is not available.',
        });
      }
      // Picked by hand it is not held to energy, for the other person either; what they may be given it is.
      if (theirs && !forThemToo(theirs, false)(picked)) {
        throw new BadRequestException({
          error: 'OFF_DIET_FAVORITE_NOT_ALLOWED',
          message:
            'That favourite cannot go to both: the other person may not be given it, or their day holds it already.',
        });
      }
      assertMayEnter(picked, restrictions, meal.mealType, 'OFF_DIET_FAVORITE_NOT_ALLOWED', waived);
      chosen = await this.offerByPacks(userId, slot, theirs, asked, count, [picked], () => picked);
    } else {
      // One pool for both automatic strategies, in a fixed order: what the
      // profile may be given for the meal and the day does not hold already,
      // of which a serving holds about as much as the meal does now, inside
      // the limits of the plan as far as anything is.
      const pool = insideLimits(
        slot,
        (
          await this.prisma.recipe.findMany({
            where: poolWhere(restrictions, meal.mealType, waived, [
              slot.recipeId,
              ...slot.onTheDay,
            ]),
            select: OFFERED,
            orderBy: { id: 'asc' },
          })
        )
          .filter((candidate) => holdsAbout(candidate.caloriesPerServing, slot.held))
          .filter(forThemToo(theirs)),
      );
      let ranked = pool;
      if (req.strategy === 'favorite_ingredients') {
        const favIngs = new Set(meal.day.plan.profile.preferences?.favoriteIngredientIds ?? []);
        if (favIngs.size === 0) {
          throw new BadRequestException({
            error: 'NO_FAVORITE_INGREDIENTS',
            message: 'Add favourite ingredients on the profile before swapping by them.',
          });
        }
        const hits = (recipe: Offered): number =>
          recipe.ingredients.filter((i) => favIngs.has(i.ingredientId)).length;
        const best = Math.max(0, ...pool.map(hits));
        if (best === 0) {
          throw new NotFoundException({
            error: 'NO_FAVORITE_INGREDIENT_MATCH',
            message: 'No recipe in this slot uses any of your favourite ingredients.',
          });
        }
        // Only the recipes that use the most favourite ingredients compete.
        ranked = pool.filter((recipe) => hits(recipe) === best);
      } else if (pool.length === 0) {
        throw noAlternative();
      }

      // What was offered for this meal before, in earlier swaps and in this
      // sitting, is left out while anything else is there, so that asking
      // again moves on instead of going round between two.
      const shown = new Set<string>([slot.recipeId, ...slot.history, ...req.skip]);
      // A recipe with something the profile would rather not eat is offered only when every other has been ruled out: asking again goes round the others first.
      const liked = welcome(ranked, restrictions);
      const fresh = liked.filter((recipe) => !shown.has(recipe.id));
      const offered = fresh.length > 0 ? fresh : liked;
      // Of those, by what each does to the packs of the plan's kitchen and by the third that brings the day nearest what
      // it aims at (`byPacksAndDay`). The others come up as these have been shown, so asking again goes round them all.
      const third = (list: readonly Offered[]): Offered[] =>
        rankForDay(dayOf(slot), list).slice(0, Math.ceil(list.length / 3));
      const wastesLess = PlanOptions.parse(meal.day.plan.options).lessWaste;
      const weighed = wastesLess ? offered : third(offered);
      // What the pantry covers comes first when the user asked for that: the pick rotates among the recipes that
      // take the most of it, and the others come up once these have been shown.
      const coverage =
        req.strategy === 'random'
          ? await this.recipeCoverageMap(
              slot,
              weighed.map((c) => c.id),
              req.respectInventory !== false,
              redrawnOf(slot, theirs),
            )
          : null;
      // The number of recipes shown so far advances the key, so offers vary even when the candidates stay the same.
      chosen = await this.offerByPacks(userId, slot, theirs, asked, count, weighed, (rankOf) => {
        const candidates = pantryLeaders(
          byPacksAndDay(offered, third, rankOf, wastesLess),
          coverage,
        );
        return candidates[pickIndex(`${req.plannedMealId}:${shown.size}`, candidates.length)]!;
      });
    }

    // The gate: whatever chose the recipe, it is judged before it is offered, and again before it is written.
    assertMayEnter(
      chosen.replacement,
      restrictions,
      meal.mealType,
      req.strategy === 'favorite' ? 'OFF_DIET_FAVORITE_NOT_ALLOWED' : 'RECIPE_NOT_ELIGIBLE',
      waived,
    );
    return chosen;
  }

  /**
   * What putting the dish offered in the place of the meal would do to the meal and to its day: what the plan then
   * shows of them, the day fitted to its target around the dish (`Offer.day`).
   */
  private async previewOf(
    userId: string,
    locale: Locale,
    slot: Slot,
    { replacement, alone, ...together }: Offer,
    waived: Waived = {},
  ): Promise<MealSwapPreview> {
    const { meal } = slot;
    const locales = locale === 'en' ? ['en'] : [locale, 'en'];
    const [plan, [now], row] = await Promise.all([
      this.plans.get(userId, locale, meal.day.planId, slot.today),
      daysOf(this.prisma, [meal.dayId]),
      this.prisma.recipe.findUniqueOrThrow({
        where: { id: replacement.id },
        include: {
          ingredients: {
            orderBy: { position: 'asc' },
            include: {
              ingredient: { include: { translations: { where: { locale: { in: locales } } } } },
            },
          },
          translations: { where: { locale: { in: locales } } },
        },
      }),
    ]);
    // The offer is for the plan as it was read. Where the plan changed in the
    // meantime, which a model's answer gives it time to, the offer would be
    // for a meal that may be gone. A plan that is being deleted can be read
    // with its days already gone: that is a changed plan too.
    const day = plan.days.find((candidate) => candidate.id === meal.dayId);
    const planned = day?.meals.find((candidate) => candidate.id === meal.id);
    if (plan.revision !== meal.day.plan.revision || !day || !planned || !now) {
      throw new ConflictException({
        error: 'PLAN_CHANGED',
        message: 'The plan changed while this request was running. Reload it and try again.',
      });
    }
    const holds = (await holdsOf(this.prisma, [now])).get(now.id)!;
    const portionNow = new Map(now.meals.map((one) => [one.id, portionOf(one)]));
    const figuresOf = async ({ packs, day: then }: Outcome): Promise<MealSwapFigures> => {
      const swapped = then.meals.find((one) => one.id === meal.id)!;
      // What the swap changes of the day: its meals and their toppings. What its diary holds stays.
      const held = (await holdsOf(this.prisma, [then])).get(then.id)!;
      const moved = (of: keyof Nutrition): number => held.nutrition[of] - holds.nutrition[of];
      const dayAfter = {
        calories: day.dayNutrition.calories + moved('calories'),
        protein: day.dayNutrition.protein + moved('protein'),
        fat: day.dayNutrition.fat + moved('fat'),
        carbs: day.dayNutrition.carbs + moved('carbs'),
      };
      // The day's carbohydrate as the plan's diet counts it: less its fibre.
      const countedBefore = day.countedCarbs;
      const countedAfter =
        countedBefore === null
          ? null
          : Math.max(0, Math.round(countedBefore + moved('carbs') - (held.fiber - holds.fiber)));
      return {
        servings: portionOf(swapped),
        after: mealNutrition(swapped),
        otherMeals: then.meals.filter(
          (one) => one.id !== meal.id && portionOf(one) !== portionNow.get(one.id),
        ).length,
        dayAfter,
        dayCountedCarbs:
          countedBefore === null ? null : { before: countedBefore, after: countedAfter! },
        targetMacros: shownTargetOfDay(
          slot.aim,
          day.calorieTarget,
          meal.day.plan,
          countedMacros(plan.dietType, dayAfter, dayAfter.carbs - (countedAfter ?? dayAfter.carbs)),
        ),
        ...(packs ? { packs: saidOfPacks(packs) } : {}),
      };
    };
    const takers = takingIt(slot, replacement, waived);
    return {
      recipe: toRecipeDto(row, locale),
      ...(await figuresOf(together)),
      before: planned.nutrition,
      dayBefore: day.dayNutrition,
      calorieTarget: day.calorieTarget,
      cooking: cookingChange(slot.cooking, slot.today, takers),
      alone: alone && (await figuresOf(alone)),
      outsideLimits: outsideLimitsOf(slot, replacement, takers),
      revision: plan.revision,
    };
  }

  /**
   * The packs of the plan's kitchen as an offer weighs dishes by them (`OfferCount`), read once for all it weighs:
   * the kitchen, its foods named in `locale`, the other person's meals the swap reaches, where it is asked for both, and
   * how each day it reaches is sized. Null for a plan that is gone.
   */
  private async countOf(
    slot: Slot,
    theirs: Slot | null,
    locale: Locale,
  ): Promise<OfferCount | null> {
    const { plan } = slot.meal.day;
    const { userId } = plan.profile!;
    const kitchen = await kitchenOfPlan(this.prisma, userId, plan.id, locale);
    if (!kitchen) return null;
    const own = [slot.meal, ...openCooking(slot)];
    const partners = theirs ? await this.plans.partnersOf(userId, own) : [];
    const sizings = new Map<string, Sizing | null>();
    for (const dayId of new Set([...own, ...partners].map((meal) => meal.dayId)))
      sizings.set(dayId, await this.plans.sizingWith(dayId, slot.today));
    // A plan of one person, not made for cooking ahead and not counting its packs, whose day is sized as `sizingWith`
    // works it out and which takes nothing out of the freezer nor has it to choose (`repickFreezer`): what a swap does
    // to its packs is the swap's dish in the meal's place and its day sized again, nothing else.
    const light = await lightKitchen(this.prisma, plan.id);
    const exact =
      wasteLevelOf(plan.options) === null &&
      !PlanOptions.parse(plan.options).mealPrepFriendly &&
      plan.jointPlanId === null &&
      theirs === null &&
      !light.taken &&
      !light.frozen &&
      [...sizings.values()].every((sizing) => sizing === null || sizing.exact);
    const rows = new Map(
      [...kitchen.own.days, ...(kitchen.partner?.days ?? [])].flatMap((day) =>
        day.meals.map((meal) => [meal.id, meal] as const),
      ),
    );
    return { kitchen, rows, count: countOfKitchen(kitchen), partners, sizings, exact };
  }

  /** What each of `recipes` in the place of the meal would do to the packs as the offer counts them quickly, by id. */
  private async quickCounts(
    count: OfferCount | null,
    slot: Slot,
    recipes: readonly Offered[],
    waived: Waived = {},
  ): Promise<Map<string, PackEffect>> {
    const quick = new Map<string, PackEffect>();
    if (!count || recipes.length === 0) return quick;
    await readCountedRecipes(
      this.prisma,
      recipes.map((recipe) => recipe.id),
      count.kitchen.locale,
      count.kitchen.recipes,
    );
    for (const recipe of recipes)
      quick.set(recipe.id, count.count.effect(heldInstead(count, slot, recipe, waived)));
    return quick;
  }

  /**
   * The dish to offer, `choose`n of `weighed` by what each does to the packs (`firstByPacks`), and what the swap would
   * do to them and to the meal's day, said as the swap itself does it. Every dish weighed is counted quickly
   * (`quickCounts`, its days sized again); the one chosen is then counted fully, by the swap itself, made and taken
   * back (`tryOffer`), where the quick count is not all a swap does (`OfferCount.exact`). A dish the full count finds
   * worse than the quick one said is weighed by what the full count found, and chosen again: until a dish chosen is
   * what its count said, or a few were counted and the best of them is offered (`chooseByPacks`; a model's pick is
   * chosen whatever it does). `quick` holds counts made already.
   */
  private async offerByPacks(
    userId: string,
    slot: Slot,
    theirs: Slot | null,
    asked: Pick<SwapAsked, 'strategy' | 'allowOffDiet' | 'forAll'>,
    count: OfferCount | null,
    weighed: readonly Offered[],
    choose: (rankOf: (recipe: Offered) => number) => Offered,
    quick?: Map<string, PackEffect>,
    picked: ModelPick | null = null,
  ): Promise<Offer> {
    const { planId } = slot.meal.day;
    const waived = waivedBy(asked);
    /** The meals of the same cooking that take a dish with the meal. */
    const takers = (dish: Offered): number =>
      cookingChange(slot.cooking, slot.today, takingIt(slot, dish, waived))?.changes.length ?? 0;
    const attempt = <R>(
      dish: Offered,
      read: (tx: Prisma.TransactionClient) => Promise<R>,
      together = takers(dish) > 0,
    ) => this.tryOffer(userId, slot, theirs, dish, { ...asked, together }, picked, read);
    const dayThen = async (tx: Prisma.TransactionClient): Promise<DayRead> =>
      (await daysOf(tx, [slot.meal.dayId]))[0]!;
    if (!count) {
      const replacement = choose(() => 0);
      const day = await attempt(replacement, dayThen);
      return { replacement, packs: undefined, day, alone: null };
    }
    /** What a dish does to the packs and to the meal's day, by the swap itself. */
    const fully = async (dish: Offered, together?: boolean) => {
      const [left, day] = await attempt(
        dish,
        async (tx) => [
          await packsOfPlan(tx, userId, planId, count.kitchen.locale),
          await dayThen(tx),
        ],
        together,
      );
      if (!left)
        throw new ConflictException({
          error: 'PLAN_CHANGED',
          message: 'The plan changed while this request was running. Reload it and try again.',
        });
      return { packs: packEffect(count.count.before, left), day };
    };
    const counted = quick ?? (await this.quickCounts(count, slot, weighed, waived));
    /** The meal's day as each dish counted fully would leave it. */
    const days = new Map<string, DayRead>();
    const { dish, packs } = await chooseByPacks(
      choose,
      (recipe) => counted.get(recipe.id),
      count.exact
        ? null
        : async (recipe) => {
            const outcome = await fully(recipe);
            days.set(recipe.id, outcome.day);
            return outcome.packs;
          },
    );
    return {
      replacement: dish,
      packs: packs ?? (await this.quickCounts(count, slot, [dish], waived)).get(dish.id),
      day: days.get(dish.id) ?? (await attempt(dish, dayThen)),
      alone: takers(dish) > 0 ? await fully(dish, false) : null,
    };
  }

  /**
   * What `read` finds in the plans once the meal is swapped for `replacement`, the swap made as taking the offer makes
   * it (`swapOf`), with all a write of the plan does after it, and taken back (`tryPlans`): with `together` on the other
   * meals of the same cooking as well. A plan another change moved on meanwhile answers `PLAN_CHANGED`, as the offer
   * would.
   */
  private async tryOffer<R>(
    userId: string,
    slot: Slot,
    theirs: Slot | null,
    replacement: Offered,
    asked: Pick<SwapAsked, 'strategy' | 'allowOffDiet' | 'forAll' | 'together'>,
    picked: ModelPick | null,
    read: (tx: Prisma.TransactionClient) => Promise<R>,
  ): Promise<R> {
    const { meal } = slot;
    const swap = await this.swapOf(
      userId,
      slot,
      {
        ...asked,
        planId: meal.day.planId,
        plannedMealId: meal.id,
        recipeId: replacement.id,
        revision: meal.day.plan.revision,
      },
      picked,
      slot.today,
      theirs,
    );
    return tryPlans(this.prisma, swap.plans, slot.today, swap.write, read);
  }

  /**
   * Batch-score an arbitrary recipe-id list by pantry coverage. Used by
   * the swap paths (deterministic + AI) to re-rank candidates before picking
   * / before sending to the model. Returns null when respectInventory is off
   * or the pantry is empty — callers leave their pool ordering untouched.
   */
  private async recipeCoverageMap(
    slot: Slot,
    recipeIds: string[],
    respectInventory: boolean,
    /** The meals the swap gives a new dish: what they hold now takes nothing of the pantry. */
    redrawn: ReadonlySet<string>,
  ): Promise<Map<string, number> | null> {
    if (!respectInventory || recipeIds.length === 0) return null;

    const stock = await this.freePantry(slot.meal.day.plan, slot.today, redrawn);
    if (stock.size === 0) return null;

    const recipes = await this.prisma.recipe.findMany({
      where: { id: { in: recipeIds } },
      include: {
        ingredients: {
          orderBy: { position: 'asc' },
          include: {
            ingredient: { select: { canonicalUnit: true, gramsPerPiece: true, density: true } },
          },
        },
      },
    });
    const result = new Map<string, number>();
    for (const r of recipes) result.set(r.id, recipeCoverage(requirementsPerServing(r), stock));
    return result;
  }

  /**
   * What the pantry has free for a dish of `plan`: what it holds, fresh stock past its day aside (`countsAtHome`), less
   * what the profile's other plans still take of it and what the plan's own meals do, but those given a new dish
   * (`othersTake`): one pantry under every plan of a profile, as a plan made again counts it. Of a joint plan, with the
   * other profile's pantry, as the plan was made.
   */
  private async freePantry(
    plan: { id: string; profileId: string; jointPlanId: string | null },
    today: string,
    redrawn: ReadonlySet<string>,
  ): Promise<Map<string, number>> {
    const partner = plan.jointPlanId
      ? await this.prisma.mealPlan.findFirst({
          where: { jointPlanId: plan.jointPlanId, id: { not: plan.id } },
          select: { profileId: true },
        })
      : null;
    const profileIds = [plan.profileId, ...(partner ? [partner.profileId] : [])];
    const stock = new Map<string, number>();
    for (const profileId of profileIds)
      for (const [ingredientId, quantity] of await stockByIngredient(
        this.prisma,
        profileId,
        countsAtHome(today),
      ))
        stock.set(ingredientId, (stock.get(ingredientId) ?? 0) + quantity);
    if (stock.size === 0) return stock;
    for (const [ingredientId, amount] of await othersTake(
      this.prisma,
      profileIds,
      [...stock.keys()],
      today,
      { planIds: [plan.id], jointPlanId: plan.jointPlanId, redrawn },
    )) {
      const left = (stock.get(ingredientId) ?? 0) - amount;
      if (left > 1e-6) stock.set(ingredientId, left);
      else stock.delete(ingredientId);
    }
    return stock;
  }
}

type Slot = Awaited<ReturnType<MealSwapService['slot']>>;

/** What taking a dish offered for a meal would do. */
interface Outcome {
  /** To the packs of the plan's kitchen; none for a plan that is gone. */
  packs: PackEffect | undefined;
  /** The meal's day as it would leave it. */
  day: DayRead;
}

/** A dish offered for a meal, with what taking it would do, on the other meals of the same cooking that take it too. */
interface Offer extends Outcome {
  replacement: Offered;
  /** What it would do on this meal alone; null where no other meal of the cooking takes it. */
  alone: Outcome | null;
}

/** The servings of a dish on the plate, as a portion is said. */
const portionOf = (meal: { servings: number; quantityScale: number }): number =>
  hundredths(meal.servings * meal.quantityScale);

/** How a day would be sized with some of its meals holding another dish (`MealPlansService.sizingWith`). */
type Sizing = NonNullable<Awaited<ReturnType<MealPlansService['sizingWith']>>>;

/** What sizing a day after a swap gives the change (`MealPlansService.rebalanceDayInternal`). */
type DaySized = Awaited<ReturnType<MealPlansService['rebalanceDayInternal']>>;

/** A swap as it is asked to be made (`ApplyMealSwapRequest` without the model's note). */
type SwapAsked = Omit<ApplyMealSwapRequest, 'together' | 'forAll' | 'pick'> & {
  together?: boolean;
  forAll?: boolean;
};

/** The packs of a plan's kitchen as an offer weighs dishes by them (`MealSwapService.countOf`). */
interface OfferCount {
  kitchen: PackKitchen;
  /** The kitchen's meals, by id. */
  rows: Map<string, PackKitchen['own']['days'][number]['meals'][number]>;
  count: KitchenCount;
  /** The other person's meals of those the swap may give its dish, where it is asked for both. */
  partners: Awaited<ReturnType<MealPlansService['partnersOf']>>;
  /** How each day of all those meals would be sized, by the day's id. */
  sizings: Map<string, Sizing | null>;
  /** The quick count is all a swap does to the packs: no dish needs the swap made and taken back. */
  exact: boolean;
}

/**
 * How a swap would leave the meals of a kitchen: `recipe` in the place of the meal of `slot` and, as taking the offer
 * carries it, of the other meals of its cooking that may hold it (`takingIt`) and of the other person's of all those not
 * eaten, where the swap is asked for both; each at the servings that come nearest to what it holds now, without its
 * plate, the rests of packs it took kept where the new dish holds their food (`settleNewRecipes`); each day of those
 * meals sized again (`sizings`), every meal of it as the sizing leaves it.
 */
function heldInstead(
  { kitchen, rows, partners, sizings }: OfferCount,
  slot: Slot,
  recipe: Offered,
  waived: Waived,
): Map<string, HeldInstead> {
  const holds = new Set(
    kitchen.recipes.get(recipe.id)?.ingredients.map((line) => line.ingredientId) ?? [],
  );
  const own = [
    { id: slot.meal.id, dayId: slot.meal.dayId, held: slot.held },
    ...takingIt(slot, recipe, waived),
  ];
  const theirs = partners.filter((meal) => own.some((one) => one.id === meal.of));
  const instead = new Map<string, HeldInstead>();
  const byDay = new Map(
    [...own, ...theirs].map((meal) => [meal.dayId, new Map<string, Partial<RebalanceMealRow>>()]),
  );
  for (const { id, dayId, held } of [
    ...own,
    ...theirs.filter((meal) => mayCarry(meal, slot.today)),
  ]) {
    const kept = restsOf(rows.get(id)?.rests).filter((rest) => holds.has(rest.ingredientId));
    const swapped = {
      recipeId: recipe.id,
      source: 'CATALOGUE' as const,
      servings: fitServings(recipe.caloriesPerServing, held),
      quantityScale: 1,
      rests: kept.length > 0 ? kept : null,
      plate: null,
    };
    instead.set(id, swapped);
    // A hold on the portion of the dish it replaces goes with that dish.
    byDay.get(dayId)!.set(id, { ...swapped, recipe, portionHeld: false });
  }
  for (const [dayId, meals] of byDay)
    for (const [mealId, sized] of sizings.get(dayId)?.size(meals) ?? [])
      if (rows.has(mealId))
        instead.set(mealId, {
          ...instead.get(mealId),
          ...(sized.quantityScale === undefined ? {} : { quantityScale: sized.quantityScale }),
          ...(sized.toppingKey === null ? { toppingKey: null, toppingAmount: null } : {}),
        });
  return instead;
}

/** The meals a swap gives a new dish, as far as the pantry goes: the meal, and the other person's of a shared one. */
const redrawnOf = (slot: Slot, theirs: Slot | null): Set<string> =>
  new Set([slot.meal.id, ...(theirs ? [theirs.meal.id] : [])]);

/**
 * Whether a recipe may go to the other person's meal of a shared meal as well
 * (`theirs`): what they may be given at it, not on their day already, and,
 * unless it is a favourite picked by hand, near what their meal holds. Every
 * recipe may where nothing is asked for both.
 */
function forThemToo(
  theirs: Slot | null,
  heldToEnergy = true,
): (
  recipe: Parameters<typeof violations>[0] & { id: string; caloriesPerServing: number },
) => boolean {
  return (recipe) =>
    !theirs ||
    (violations(recipe, theirs.restrictions, theirs.meal.mealType).length === 0 &&
      !theirs.onTheDay.includes(recipe.id) &&
      (!heldToEnergy || holdsAbout(recipe.caloriesPerServing, theirs.held)));
}
type Offered = Prisma.RecipeGetPayload<{ select: typeof OFFERED }>;

/**
 * The limits of the plan a recipe would be outside of in the place of this meal,
 * and of those of its cooking that would take it too.
 */
function outsideLimitsOf(
  slot: Slot,
  recipe: LimitedRecipe,
  together: readonly CookedMeal[] = openCooking(slot),
): PlanRelaxation[] {
  return slot.limits.breaks(
    recipe,
    slot.dayIndex,
    new Set([slot.meal.id, ...together.map((meal) => meal.id)]),
    together.map((meal) => meal.dayIndex),
  );
}

/** The other meals of this meal's cooking that can take another dish with it. */
const openCooking = (slot: Slot): CookedMeal[] =>
  slot.cooking.filter((meal) => mayCarry(meal, slot.today));

/** Of those, the meals `recipe` may stand on. */
const takingIt = (slot: Slot, recipe: Offered, waived: Waived): CookedMeal[] =>
  openCooking(slot).filter(
    (meal) => violations(recipe, slot.restrictions, meal.mealType, waived).length === 0,
  );

/** Of the recipes that could be offered, those inside the limits of the plan; all of them where none is. */
function insideLimits<T extends LimitedRecipe>(slot: Slot, recipes: T[]): T[] {
  const inside = recipes.filter((recipe) => outsideLimitsOf(slot, recipe).length === 0);
  return inside.length > 0 ? inside : recipes;
}

/**
 * The day a recipe would take the meal's place on, as the order of what a swap offers weighs it (`rankForDay`): near
 * what it aims at and the limits of its label, as the planner weighs a meal.
 */
const dayOf = (slot: Slot): SwapDay => ({
  dietType: slot.meal.day.plan.dietType as DietType,
  rest: slot.rest,
  nutrients: slot.nutrients,
  aim: slot.aim,
  kinds: slot.kinds,
  target: slot.meal.day.calorieTarget,
  limits: slot.labelLimits,
  held: slot.held,
});

/**
 * The recipes already shown in a slot, after a swap replaced `leaving`. While
 * the pick came from recipes not shown yet, the one leaving joins the list.
 * Once every candidate has been shown the list starts again with it alone, so
 * the next swap sees the earlier ones as fresh.
 */
function nextSwapHistory(
  previous: readonly string[],
  leaving: string,
  fromFresh: boolean,
): string[] {
  if (!fromFresh) return [leaving];
  return previous.includes(leaving) ? [...previous] : [...previous, leaving];
}

interface SwapPromptCandidate {
  id: string;
  title: string;
  caloriesPerServing: number;
  proteinPerServing: number;
  fatPerServing: number;
  carbsPerServing: number;
  /** Its stored label: the fibre a diet whose carbohydrate is a ceiling takes off its carbohydrate. */
  labelPerServing: unknown;
  ingredients: { ingredient: { name: string } }[];
  /** The toppings that may go on this person's plate beside it; none where their day needs none. */
  toppings: readonly string[];
}

/**
 * Build the system + user prompt for the meal-swap ranker. Nutrition values
 * are rounded server-side and pinned into the prompt so the model can't move
 * them; the deterministic engine recomputes everything anyway after the pick.
 */
function buildSwapPrompt(input: {
  slot: MealType;
  budget: number;
  currentTitle: string;
  currentKcal: number;
  dayWithoutIt: Macros & { fiber: number };
  dayAim: Macros;
  /** How the day's macros are held to its aim; null for aims alone. */
  kinds: MacroKinds | null;
  dietType: string;
  /** What the rest of the day holds of the four figures of a label, as far as its foods say them, in grams. */
  restLabel: Record<LabelNutrient, number>;
  /** The profile's limits of a label: the model is told those it sets, and only those. */
  limits: LabelLimits;
  candidates: SwapPromptCandidate[];
  locale: Locale;
}): { system: string; user: string } {
  // One carbohydrate in the prompt: as the diet counts it, which the day's aim is held to.
  const carbsOf = (held: Macros, fiber: number): number =>
    Math.round(countedMacros(input.dietType, held, fiber).carbs);
  // The figures of a label the profile limits, with what the rest of the day holds of each and the limit.
  const limited = (
    [
      ['salt', 'saltAtMost', 'salt', 'at most'],
      ['saturatedFat', 'saturatedFatAtMost', 'saturated fat', 'at most'],
      ['sugars', 'sugarsAtMost', 'sugars', 'at most'],
      ['fiber', 'fiberAtLeast', 'fibre', 'at least'],
    ] as const
  ).filter(([, limit]) => input.limits[limit] !== null);
  const grams = (value: number, nutrient: LabelNutrient) =>
    nutrient === 'salt' ? Math.round(value * 10) / 10 : Math.round(value);
  const lines = input.candidates.map((c) => {
    const mains = c.ingredients
      .map((x) => x.ingredient.name)
      .slice(0, 4)
      .join(', ');
    const toppings = c.toppings.length > 0 ? ` | toppings: ${c.toppings.join(', ')}` : '';
    const carbs = carbsOf(
      { protein: c.proteinPerServing, fat: c.fatPerServing, carbs: c.carbsPerServing },
      knownFiber(c.labelPerServing),
    );
    const label = storedTotals(c.labelPerServing);
    const figures =
      limited.length > 0
        ? ` | ${limited
            .map(([nutrient, , name]) => {
              const figure = label?.[nutrient] ?? null;
              return figure === null
                ? `${name} not known`
                : `${name} ${figure.atLeast ? 'at least ' : ''}${grams(figure.grams, nutrient)} g`;
            })
            .join(' · ')}`
        : '';
    return `- id=${c.id} | ${c.title} | ${Math.round(c.caloriesPerServing)} kcal · ${Math.round(c.proteinPerServing)}P/${Math.round(c.fatPerServing)}F/${carbs}C${figures} | ${mains}${toppings}`;
  });
  const withToppings = input.candidates.some((c) => c.toppings.length > 0);
  // What the day aims at, a kind that sets a least or a most named as one: past it that way is no miss.
  const aimOf = (macro: keyof Macros) => Math.round(input.dayAim[macro]);
  const held = (macro: keyof Macros, letter: string) => {
    const kind = input.kinds?.[macro];
    return `${kind === 'least' ? 'at least' : kind === 'most' ? 'at most' : 'about'} ${aimOf(macro)}${letter}`;
  };
  const wholeDay = input.kinds
    ? `is to hold ${held('protein', 'P')}, ${held('fat', 'F')} and ${held('carbs', 'C')}`
    : `aims at ${aimOf('protein')}P/${aimOf('fat')}F/${aimOf('carbs')}C`;

  const system =
    'You rank meal-swap candidates for a deterministic meal-planning app. ' +
    'You never invent ingredients or calories — your only job is to pick the ' +
    'best id from the list provided. ' +
    'Respond with valid JSON exactly matching ' +
    (withToppings
      ? '{"recipeId":"<id>","reason":"<one short sentence>","topping":"<one of that candidate\'s toppings, or left out>"}'
      : '{"recipeId":"<id>","reason":"<one short sentence>"}') +
    ' — no prose, no markdown, no other keys. The reason tells the person who will eat the ' +
    `meal why you picked it; write it in ${LANGUAGE[input.locale]}.`;

  const user = [
    `Slot: ${input.slot}`,
    `Slot calorie budget: ~${Math.round(input.budget)} kcal`,
    `Currently planned: ${input.currentTitle} (${input.currentKcal} kcal per serving)`,
    `The rest of the day holds ${Math.round(input.dayWithoutIt.protein)}P/${Math.round(input.dayWithoutIt.fat)}F/${carbsOf(input.dayWithoutIt, input.dayWithoutIt.fiber)}C; the whole day ${wholeDay}.`,
    ...(carbFloor(input.dietType) === null
      ? []
      : [
          `On the ${input.dietType} diet C is carbohydrate less its fibre, which is what the day's aim holds it to.`,
        ]),
    ...(limited.length > 0
      ? [
          `The person limits their day's label: ${limited
            .map(
              ([nutrient, limit, name, way]) =>
                `${name} ${way} ${grams(input.limits[limit]!, nutrient)} g, of which the rest of the day holds ${grams(input.restLabel[nutrient], nutrient)} g`,
            )
            .join('; ')}. A candidate's figures are those of one serving.`,
        ]
      : []),
    '',
    'Pick the candidate that:',
    ...[
      'stays closest to the slot calorie budget at one serving,',
      'brings the day nearest what it aims at; the candidates nearest it come first,',
      ...(limited.length > 0
        ? [
            "keeps the day within the person's limits of its label, or nearest them where none does,",
          ]
        : []),
      'is meaningfully different from the currently planned meal.',
      ...(withToppings
        ? [
            'Two people eat this meal together, and a dish that suits both leaves this person short of part of\n' +
              '   their split. A candidate that does lists the toppings that may go on their plate beside it; name the\n' +
              '   one that goes best with it as `topping`, or leave `topping` out. Never name one it does not list.',
          ]
        : []),
    ].map((rule, index) => `${index + 1}. ${rule}`),
    '',
    'Candidates:',
    ...lines,
    '',
    'Respond with the JSON object only.',
  ].join('\n');

  return { system, user };
}

/**
 * The recipe the model picked and why, as far as its answer says. Null when
 * the answer holds no id, so the service can fall back deterministically.
 */
function parseAiRecipePick(
  text: string,
): { id: string; reason: string | null; topping: string | null } | null {
  const reply = readModelReply(text, RecipePick);
  if (!reply.ok) return null;
  return {
    id: reply.value.recipeId,
    reason: modelText(reply.value.reason, MAX_REASON_CHARS),
    topping: typeof reply.value.topping === 'string' ? reply.value.topping : null,
  };
}
