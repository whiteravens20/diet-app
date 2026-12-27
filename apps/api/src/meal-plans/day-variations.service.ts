// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  PlanOptions,
  RegenerateDayRequest,
  type ChangedPlan,
  type DayVariationMeal,
  type DayVariations,
  type LabelTotals,
  type Locale,
  type MealType,
  type Nutrition,
  type PackTally,
  type WeighRequest,
} from '@diet-app/shared';
import { ModelPickService, type DayOffer } from '../ai/model-pick.service.js';
import { DAY_VARIATIONS } from '../ai/operations.js';
import { WeighService } from '../ai/weigh.service.js';
import { packUse, tallyOf } from '../engine/index.js';
import { labelFiber, sumLabels } from '../engine/label-totals.js';
import { labelLimitsOf } from '../common/label-limits.js';
import { countedCarbsOf, countedMacros } from '../engine/nutrition.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertMayEnter, CANDIDATE, pickIndex, restrictionsFor } from './eligibility.js';
import { cookingChange, MealPlansService, type CookedMeal } from './meal-plans.service.js';
import {
  aimOfDay,
  isoDate,
  mealLabel,
  mealNutrition,
  mealRank,
  planOfDay,
  restsAsJson,
  shownTargetOfDay,
  storedRestOf,
  sumNutrition,
  type StoredRest,
} from './plan-days.js';
import { OffersInTurn } from './offers-in-turn.js';
import { toppingFiguresOf, toppingFoodsOf, type ToppingFoods } from './toppings-store.js';
import { PlanGenerationService, SharedReads } from './plan-generation.service.js';
import { menuNeeds, packedMealsOf, PACKED_LINES, type PackedMeal } from './plan-menu.js';
import { partnerPacked } from './plan-packs-store.js';
import { tryPlans, writePlan } from './plan-write.js';
import { wasteLevelOf } from './rests-follow.js';
import { LANGUAGE } from './swap-shared.js';
import {
  pieced,
  piecesOfOffer,
  pieceUsesOf,
  WHOLE_LINES,
  type PieceUses,
} from './whole-pieces-store.js';

/** How many ways to fill a day are offered at most. */
const MOST_WAYS = 3;
/**
 * How many draws are made to find them: more than are offered, since a draw can come to a day that was there already,
 * or to one outside the limits, and on keto and low-carb the ways nearest the diet's band are the ones offered.
 */
const DRAWS = 5;

/**
 * The ways of a day nearest its diet's band first: on keto and low-carb, those whose carbohydrate less fibre is inside
 * the band, then the others by how far they are from it; among equals in the order they were drawn, so that the same
 * plan gives the same ways in the same order. On any other diet (no band), as they were drawn.
 */
export function nearestTheBand<T extends { countedCarbs: number | null }>(
  ways: readonly T[],
  band: { floor: number; ceiling: number } | null,
): T[] {
  if (!band) return [...ways];
  const off = (counted: number | null): number =>
    counted === null
      ? 0
      : counted < band.floor
        ? band.floor - counted
        : counted > band.ceiling
          ? counted - band.ceiling
          : 0;
  // A sort keeps the order of ways that are as near.
  return [...ways].sort((a, b) => off(a.countedCarbs) - off(b.countedCarbs));
}

/** A recipe as the ways of a day read it: what it is called, what a serving holds and what it takes of the packs. */
const RECIPE = {
  id: true,
  title: true,
  servings: true,
  caloriesPerServing: true,
  proteinPerServing: true,
  fatPerServing: true,
  carbsPerServing: true,
  // Its fibre, which a diet whose carbohydrate is a ceiling takes off it (`countedMacros`).
  labelPerServing: true,
  ingredients: PACKED_LINES,
  translations: { select: { locale: true, title: true } },
} as const;

/** A meal of the plan as the ways of a day read it. */
const MENU_MEAL = {
  id: true,
  dayId: true,
  mealType: true,
  recipeId: true,
  source: true,
  servings: true,
  quantityScale: true,
  leftoverFromDate: true,
  leftoverFromMealType: true,
  customName: true,
  customMacros: true,
  toppingKey: true,
  toppingAmount: true,
  rests: true,
  plate: true,
  recipe: { select: RECIPE },
} satisfies Prisma.PlannedMealSelect;
type MenuMeal = Prisma.PlannedMealGetPayload<{ select: typeof MENU_MEAL }>;

/** A meal of a way to fill the day, with the rests of packs it finishes in a plan that wastes less. */
interface PlacedMeal {
  slot: string;
  recipeId: string;
  servings: number;
  quantityScale: number;
  rests: StoredRest[];
}

/** A way to fill the day, as the engine drew it: its meals, and the score of reuse they leave the plan with. */
interface Way {
  placed: PlacedMeal[];
  reuse: number;
}

/** The plan's meals with what a way of the day leaves of them, and what those of the day take whole. */
interface Menu {
  meals: readonly MenuMeal[];
  pieces: PieceUses;
  /** What the other plan of a joint plan takes of the packs: the two are cooked in one kitchen. */
  theirs: readonly PackedMeal[];
}

/** The title of a recipe in the language asked for, in English where it has none. */
const titleOf = (
  recipe: { title: string; translations: { locale: string; title: string }[] },
  locale: Locale,
): string =>
  (
    recipe.translations.find((row) => row.locale === locale) ??
    recipe.translations.find((row) => row.locale === 'en')
  )?.title ?? recipe.title;

/**
 * Other ways to fill a day of a plan. The engine makes each of them as it
 * makes a day again: inside the limits of the plan, around the meals that
 * stay, with everything the profile rules out left out. A model, when asked,
 * puts them in order and says a sentence of each; it adds none and takes none
 * away. The way that is taken is written as it was offered: the note that
 * came with it names its meals.
 */
@Injectable()
export class DayVariationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly generation: PlanGenerationService,
    private readonly plans: MealPlansService,
    private readonly weigher: WeighService,
    private readonly notes: ModelPickService,
    private readonly offers: OffersInTurn,
  ) {}

  /** `clientToday` is the day it is for whoever asks: a day that has passed is not filled again. One at a time an account. */
  offer(
    userId: string,
    locale: Locale,
    planId: string,
    dayId: string,
    req: WeighRequest,
    clientToday: string | null = null,
  ): Promise<DayVariations> {
    return this.offers.run(userId, () =>
      this.waysOf(userId, locale, planId, dayId, req, clientToday),
    );
  }

  /** The ways of `offer`. */
  private async waysOf(
    userId: string,
    locale: Locale,
    planId: string,
    dayId: string,
    req: WeighRequest,
    clientToday: string | null,
  ): Promise<DayVariations> {
    const date = await this.dateOf(userId, planId, dayId);
    const prepared = await this.generation.prepare(
      userId,
      planId,
      { from: date, to: date },
      RegenerateDayRequest.parse({}),
      clientToday,
    );
    const { plan } = prepared;
    const { dayIndex, staying } = prepared.filled[0]!;
    const day = plan.days[dayIndex]!;
    const stays = new Set(staying);
    // What the diary holds for the day is eaten: every way fills what is left, and every sum counts it.
    const entered = prepared.diary.get(date)?.nutrition ?? null;
    const withDiary = (meals: readonly Nutrition[]): Nutrition =>
      sumNutrition([...meals, ...(entered ? [entered] : [])]);
    // A day's carbohydrate as its diet counts it (`countedMacros`), as the plan's own day says it
    // (`MealPlanDay.countedCarbs`): less the fibre of its dishes and their toppings, and of what its diary counts so.
    const { dietType } = planOfDay(day, plan);
    const enteredFiber = prepared.diary.get(date)?.fiber ?? 0;
    const countedOf = (nutrition: Nutrition, mealFiber: readonly number[]) =>
      countedCarbsOf(
        dietType,
        countedMacros(
          dietType,
          nutrition,
          mealFiber.reduce((sum, grams) => sum + grams, enteredFiber),
        ),
      );

    // A way is another way when the meals it places are not those the day has, nor those of a way found before it.
    const signature = (placed: readonly { slot: string; recipeId: string }[]): string =>
      placed
        .map((meal) => `${meal.slot}:${meal.recipeId}`)
        .sort()
        .join(' ');
    const replaced = day.meals
      .filter((meal) => !stays.has(meal.id) && meal.recipeId !== null)
      .map((meal) => ({ slot: meal.mealType, recipeId: meal.recipeId! }));
    const seen = new Set([signature(replaced)]);
    const ways: Way[] = [];
    // Each way is filled around what the day holds and what the ways before it hold, so that it is another day and
    // not the same one with a meal changed, as far as the catalogue has the recipes for it.
    const avoid = new Set(replaced.map((meal) => meal.recipeId));
    // The draws go by the plan as it stands: asked again of the same plan, the same ways come back, which is what
    // lets a model be asked about the ways that are on the screen.
    const firstSeed = pickIndex(`${planId}:${dayId}:${plan.revision}`, 2 ** 31 - DRAWS);
    // What the draws read before they draw is the same for them all: read once.
    const shared = new SharedReads();
    for (let draw = 0; draw < DRAWS; draw += 1) {
      let result;
      try {
        result = await this.generation.draw(
          userId,
          {
            ...prepared,
            days: prepared.days.map((other, index) =>
              index === dayIndex ? { ...other, avoid: new Set(avoid) } : other,
            ),
          },
          firstSeed + draw,
          shared,
        );
      } catch (err) {
        // A draw that could only fill the day by letting a limit give way is no way to offer.
        if (err instanceof UnprocessableEntityException) continue;
        throw err;
      }
      // Nor is one in which a limit that may give way did so for a meal of the day.
      if (result.report.relaxations.some((entry) => entry.date === date)) continue;
      const placed = result.assignments
        .filter((meal) => meal.dayIndex === dayIndex)
        .map(({ slot, recipeId, servings, quantityScale, rests }) => ({
          slot,
          recipeId,
          servings,
          quantityScale,
          rests: rests ?? [],
        }));
      const found = signature(placed);
      if (placed.length === 0 || seen.has(found)) continue;
      seen.add(found);
      ways.push({ placed, reuse: result.ingredientReuseScore });
      for (const meal of placed) avoid.add(meal.recipeId);
    }

    // The plan's menu as it is, with what its meals take whole in their pots, and the recipes of the ways, each cooked on
    // its own as far as eggs and tortillas go.
    const offered = [...new Set(ways.flatMap((way) => way.placed.map((meal) => meal.recipeId)))];
    const [now, recipes, wholeLines] = await Promise.all([
      this.menuOf(this.prisma, userId, plan, dayId),
      this.prisma.recipe.findMany({ where: { id: { in: offered } }, select: RECIPE }),
      this.prisma.recipe.findMany({
        where: { id: { in: offered } },
        select: { id: true, servings: true, ingredients: WHOLE_LINES },
      }),
    ]);
    const wholeOf = new Map(wholeLines.map((recipe) => [recipe.id, recipe]));
    const recipeOf = new Map(recipes.map((recipe) => [recipe.id, recipe]));
    const { mealPrepFriendly } = PlanOptions.parse(plan.options);
    const toppingFoods = now.meals.some((meal) => meal.toppingKey !== null)
      ? await toppingFoodsOf(this.prisma)
      : (new Map() as ToppingFoods);
    const enteredLabel = prepared.diary.get(date)?.label;
    /** What the day holds and what the plan's packs come to, with the menu as it is given: every sum of the day counts its diary. */
    const dayWith = (menu: Menu) => {
      const meals = menu.meals
        .filter((meal) => meal.dayId === dayId)
        .sort((a, b) => mealRank(a.mealType) - mealRank(b.mealType))
        .map((row) => {
          const meal = pieced(row, menu.pieces);
          const topping = toppingFiguresOf(meal, toppingFoods);
          const label = mealLabel(meal);
          return {
            row,
            // A meal's topping counts with it.
            nutrition: topping
              ? sumNutrition([mealNutrition(meal), topping.nutrition])
              : mealNutrition(meal),
            label: topping ? sumLabels([label, topping.label]) : label,
            // What the day's diet may take off its carbohydrate: of a dish and its topping, none of a meal of one's own.
            fiber:
              row.source === 'CATALOGUE'
                ? labelFiber(label) + (topping?.label.fiber?.grams ?? 0)
                : 0,
          };
        });
      const dayNutrition = withDiary(meals.map((meal) => meal.nutrition));
      // The packs are counted day by day, as the plan counts them (`packedMealsOf`).
      const { needs, packs } = menuNeeds(
        [
          ...packedMealsOf(
            plan.days.map((other) => ({
              date: other.date,
              meals: menu.meals.filter((meal) => meal.dayId === other.id),
            })),
            mealPrepFriendly,
            toppingFoods,
          ),
          ...menu.theirs,
        ],
        plan.days.length,
      );
      return {
        meals: meals.map(({ row, nutrition }): DayVariationMeal => ({
          mealType: row.mealType as MealType,
          title: row.recipe ? titleOf(row.recipe, locale) : (row.customName ?? ''),
          recipeId: row.recipeId,
          servings: row.servings * row.quantityScale,
          nutrition,
          stays: stays.has(row.id),
        })),
        dayNutrition,
        countedCarbs: countedOf(
          dayNutrition,
          meals.map((meal) => meal.fiber),
        ),
        // Ways of a day are told apart by what their packs leave, a rest a freezer would take among it.
        packs: tallyOf(packUse(needs, packs, false)) as PackTally,
        /** The day's label, which the weighing tells a model beside the profile's limits. */
        label: sumLabels([
          ...meals.map((meal) => meal.label),
          ...(enteredLabel ? [enteredLabel] : []),
        ]),
      };
    };
    /** The menu with a way's dishes on the day, each a pot of its own. */
    const menuWith = ({ placed }: Way): Menu => {
      const pieces = new Map(now.pieces);
      const dishes = placed.map((meal, index): MenuMeal => {
        const id = `way-${index}`;
        const amount = meal.servings * meal.quantityScale;
        pieces.set(id, piecesOfOffer(wholeOf.get(meal.recipeId)!, amount));
        return {
          id,
          dayId,
          mealType: meal.slot,
          recipeId: meal.recipeId,
          source: 'CATALOGUE',
          servings: meal.servings,
          quantityScale: meal.quantityScale,
          leftoverFromDate: null,
          leftoverFromMealType: null,
          customName: null,
          customMacros: null,
          toppingKey: null,
          toppingAmount: null,
          rests: restsAsJson(meal.rests) as Prisma.JsonValue,
          // An offer is made in the recipe's own proportions; a shared meal gets its plates where it is taken.
          plate: null,
          recipe: recipeOf.get(meal.recipeId)!,
        };
      });
      return {
        ...now,
        pieces,
        meals: [
          ...now.meals.filter((meal) => meal.dayId !== dayId || stays.has(meal.id)),
          ...dishes,
        ],
      };
    };
    let variations = ways.map((way) => ({
      way,
      reason: null as string | null,
      ...dayWith(menuWith(way)),
    }));
    // The ways offered: on keto and low-carb those nearest the day's band, among every way the draws found.
    const aims = aimOfDay(day, plan);
    const target = shownTargetOfDay(aims, day.calorieTarget, {
      dietType,
      macroSplit: planOfDay(day, plan).macroSplit,
    });
    const band =
      target.carbsFloor === null ? null : { floor: target.carbsFloor, ceiling: target.carbs };
    variations = nearestTheBand(variations, band).slice(0, MOST_WAYS);
    const today = clientToday ?? this.plans.today();
    const cookedWith = await this.plans.cookedWith(
      this.prisma,
      planId,
      PlanOptions.parse(plan.options),
    );
    // A dish of a plan that cooks ahead may be cooked with another day's, and a plan that wastes less moves the rests of
    // its packs after every change: there each way is taken and taken back, and says what that came to.
    if (mealPrepFriendly || wasteLevelOf(plan.options)) {
      const tried: typeof variations = [];
      for (const variation of variations)
        tried.push({
          ...variation,
          ...dayWith(
            await tryPlans(
              this.prisma,
              [{ planId, revision: plan.revision }],
              today,
              (tx) =>
                this.fill(
                  tx,
                  planId,
                  dayId,
                  { ...variation.way, picked: false, reason: null },
                  cookedWith,
                  today,
                ),
              (tx) => this.menuOf(tx, userId, plan, dayId),
            ),
          ),
        });
      variations = nearestTheBand(tried, band);
    }

    const { dayNutrition: heldNow, packs: packsNow } = dayWith(now);
    const current = { dayNutrition: heldNow, packs: packsNow };
    let aiMeta: DayVariations['aiMeta'] = null;
    let picked = false;
    if (req.weigh && variations.length > 0) {
      const letter = (index: number): string => String.fromCharCode(97 + index);
      // The figures of a label the profile limits: the weighing is told each way's and the limits, and only those.
      const limits = labelLimitsOf(prepared.profile.preferences);
      const limited = LIMITED.filter(([, limit]) => limits[limit] !== null);
      // Each figure with where it stands against its limit, so that the model weighs the standing, not its own reading.
      const labelFacts = (label: LabelTotals): string =>
        limited.length === 0
          ? ''
          : ` | ${limited
              .map(([nutrient, limit, name, way]) => {
                const bound = limits[limit]!;
                const figure = label[nutrient];
                const ceiling = way === 'at most';
                if (figure === null)
                  return `${name} not known, its ${ceiling ? 'limit' : 'least'} ${bound} g`;
                const grams =
                  nutrient === 'salt'
                    ? Math.round(figure.grams * 10) / 10
                    : Math.round(figure.grams);
                const standing = ceiling
                  ? grams > bound
                    ? `over its limit of ${bound} g`
                    : figure.atLeast
                      ? `not known whole, its limit ${bound} g`
                      : `within its limit of ${bound} g`
                  : grams >= bound
                    ? `reaching its least of ${bound} g`
                    : figure.atLeast
                      ? `not known whole, its least ${bound} g`
                      : `short of its least of ${bound} g`;
                return `${name} ${figure.atLeast ? 'at least ' : ''}${grams} g, ${standing}`;
              })
              .join('; ')}`;
      const weighed = await this.weigher.weigh(userId, DAY_VARIATIONS, {
        choice:
          `Ways to fill ${date} of a ${dietType.replace('_', ' ')} meal plan. The day aims at ${Math.round(day.calorieTarget)} kcal, ` +
          `${aims.protein} g of protein, ${aims.fat} g of fat and ` +
          // On keto and low-carb the model is told the day's band of carbohydrate, and how near a way comes to it matters first.
          (band === null
            ? `${aims.carbs} g of carbohydrate. `
            : `${band.floor > 0 ? `between ${band.floor} and ${band.ceiling}` : `at most ${band.ceiling}`} g of carbohydrate. ` +
              `On the ${dietType.replace('_', ' ')} diet carbohydrate is counted less its fibre, which is what the day's aim holds it to, and so is every figure of carbohydrate here. `) +
          `As it is now the day holds ${current.dayNutrition.calories} kcal, and the plan leaves ${current.packs.wasted} opened packs of food that does not keep more than a fifth full.` +
          (entered
            ? ` Every figure of the day counts ${entered.calories} kcal the user wrote down as eaten besides its meals.`
            : ''),
        matters: [
          ...(band === null
            ? []
            : [
                "How near the day's carbohydrate comes to its band: a way inside it before one outside it, and of those outside it the fewer grams off the better.",
              ]),
          'How near the day comes to what it aims at, energy first, then protein.',
          ...(limited.length > 0
            ? [
                `How well the day keeps to the person's limits of its label (${limited
                  .map(([, limit, name, way]) => `${name} ${way} ${limits[limit]} g`)
                  .join(
                    ', ',
                  )}): a way within them before one outside them, and of those outside them the nearer the better.${
                  limited.some(([nutrient]) => nutrient === 'fiber')
                    ? ' Fibre beyond its least never counts against a way.'
                    : ''
                }`,
              ]
            : []),
          'How few opened packs the plan would leave more than a fifth full.',
          'How well the meals of the day go together, and how much there is to cook.',
        ],
        options: variations.map((variation, index) => ({
          id: letter(index),
          facts:
            `${variation.meals.map((meal) => `${meal.mealType.replace('_', ' ')}: ${meal.title}${meal.stays ? ' (stays)' : ''}`).join('; ')} | ` +
            `${variation.dayNutrition.calories} kcal, protein ${variation.dayNutrition.protein} g, fat ${variation.dayNutrition.fat} g, carbohydrate ${variation.countedCarbs ?? variation.dayNutrition.carbs} g | ` +
            `opened packs left more than a fifth full: ${variation.packs.wasted}` +
            labelFacts(variation.label),
        })),
        language: LANGUAGE[locale],
      });
      const byLetter = new Map(variations.map((variation, index) => [letter(index), variation]));
      variations = weighed.order.map((id) => ({
        ...byLetter.get(id)!,
        reason: weighed.said.get(id) ?? null,
      }));
      aiMeta = weighed.meta;
      picked = !weighed.meta.usedDeterministicFallback;
    }

    return {
      date,
      calorieTarget: day.calorieTarget,
      diary: entered,
      current,
      cooking: cookingChange(
        day.meals
          .filter((meal) => !stays.has(meal.id))
          .flatMap((meal) => cookedWith.get(meal.id) ?? [])
          .filter((meal) => meal.dayId !== dayId),
        today,
      ),
      variations: variations.map(({ way, label: _label, ...variation }, index) => ({
        ...variation,
        // What a model put first is its pick, and is written as one when it is taken.
        offer: this.notes.signDay(userId, {
          kind: 'way',
          plan: planId,
          day: dayId,
          revision: plan.revision,
          meals: way.placed.map(
            ({ slot, recipeId, servings, quantityScale, rests }): DayOffer['meals'][number] =>
              rests.length > 0
                ? [
                    slot,
                    recipeId,
                    servings,
                    quantityScale,
                    rests.map((rest) => [rest.ingredientId, rest.amount]),
                  ]
                : [slot, recipeId, servings, quantityScale],
          ),
          reuse: way.reuse,
          picked: picked && index === 0,
          reason: picked && index === 0 ? variation.reason : null,
        }),
      })),
      aiMeta,
    };
  }

  /**
   * Fill the day the way an offer had it. Each recipe is judged again, as any
   * recipe that enters a plan is, and the day is written only onto the plan
   * the offer was made from: a plan that changed since answers `PLAN_CHANGED`.
   */
  async take(
    userId: string,
    locale: Locale,
    planId: string,
    dayId: string,
    req: { offer: string; together?: boolean },
    clientToday: string | null = null,
  ): Promise<ChangedPlan> {
    await this.dateOf(userId, planId, dayId);
    const offer = this.notes.dayOffered(userId, req.offer, { plan: planId, day: dayId });
    const plan = await this.prisma.mealPlan.findUnique({
      where: { id: planId },
      include: { profile: { include: { preferences: true } } },
    });
    if (!plan?.profile)
      throw new NotFoundException({ error: 'PLAN_NOT_FOUND', message: 'Meal plan not found.' });

    const restrictions = await restrictionsFor(this.prisma, plan);
    const recipes = await this.prisma.recipe.findMany({
      where: { id: { in: offer.meals.map(([, recipeId]) => recipeId) } },
      select: { ...CANDIDATE, caloriesPerServing: true },
    });
    for (const [mealType, recipeId] of offer.meals) {
      const recipe = recipes.find((candidate) => candidate.id === recipeId);
      if (!recipe)
        throw new BadRequestException({
          error: 'RECIPE_NOT_ELIGIBLE',
          message: 'A recipe of this offer is no longer available.',
        });
      assertMayEnter(recipe, restrictions, mealType, 'RECIPE_NOT_ELIGIBLE');
    }

    const cookedWith = req.together
      ? await this.plans.cookedWith(this.prisma, planId, PlanOptions.parse(plan.options))
      : new Map<string, CookedMeal[]>();
    const today = clientToday ?? this.plans.today();
    const way = { ...offer, placed: await this.placedOf(offer.meals) };
    // The plan is as it was when the offer was made, so the meals that stay are the ones the offer was made around.
    await writePlan(this.prisma, planId, offer.revision, today, 'day-variant', (tx) =>
      this.fill(tx, planId, dayId, way, cookedWith, today),
    );
    return this.plans.changedPlan(userId, locale, planId, offer.revision, clientToday);
  }

  /** The meals a note names, each rest of a pack with what its amount of the food holds. */
  private async placedOf(meals: DayOffer['meals']): Promise<PlacedMeal[]> {
    const named = meals.flatMap(([, , , , rests = []]) => rests.map(([id]) => id));
    const foods = new Map(
      (await this.prisma.ingredient.findMany({ where: { id: { in: named } } })).map((food) => [
        food.id,
        food,
      ]),
    );
    return meals.map(([slot, recipeId, servings, quantityScale, rests = []]) => ({
      slot,
      recipeId,
      servings,
      quantityScale,
      rests: rests.flatMap(([ingredientId, amount]) => {
        const food = foods.get(ingredientId);
        return (food && storedRestOf(food, { ingredientId, amount })) ?? [];
      }),
    }));
  }

  /**
   * Write the meals of a way on the day in the place of those that may go, and give its dishes to the other meals cooked
   * with the ones they take the place of (`cookedWith`): what taking a way does, and what an offer of it is tried with.
   */
  private async fill(
    tx: Prisma.TransactionClient,
    planId: string,
    dayId: string,
    way: Way & Pick<DayOffer, 'picked' | 'reason'>,
    cookedWith: ReadonlyMap<string, CookedMeal[]>,
    today: string,
  ): Promise<void> {
    const meals = await tx.plannedMeal.findMany({
      where: { dayId },
      select: { id: true, eatenAt: true, source: true, mealType: true, leftoverFromDate: true },
    });
    const staying = meals
      .filter(
        (meal) =>
          meal.eatenAt !== null || meal.source === 'USER_CUSTOM' || meal.leftoverFromDate !== null,
      )
      .map((meal) => meal.id);
    await tx.plannedMeal.deleteMany({ where: { dayId, id: { notIn: staying } } });
    await tx.plannedMeal.createMany({
      data: way.placed.map(({ slot, recipeId, servings, quantityScale, rests }) => ({
        dayId,
        recipeId,
        mealType: slot,
        servings,
        quantityScale,
        rests: restsAsJson(rests),
        modelPicked: way.picked,
        modelReason: way.picked ? way.reason : null,
      })),
    });
    await tx.mealPlan.update({ where: { id: planId }, data: { reuseScore: way.reuse } });
    await this.plans.carryToOtherDays(
      tx,
      planId,
      cookedWith,
      meals
        .filter((meal) => !staying.includes(meal.id))
        .flatMap((meal) => {
          const placed = way.placed.find(({ slot }) => slot === meal.mealType);
          return placed ? [{ mealId: meal.id, recipeId: placed.recipeId }] : [];
        }),
      new Set([dayId]),
      today,
    );
    const written = await tx.plannedMeal.findMany({
      where: { dayId, id: { notIn: staying } },
      select: { id: true },
    });
    await this.plans.noteOutsideLimits(
      tx,
      planId,
      written.map((meal) => meal.id),
    );
  }

  /** The menu of a plan as `db` has it, with what the meals of the day at `dayId` take whole of their pots. */
  private async menuOf(
    db: Prisma.TransactionClient,
    userId: string,
    plan: Parameters<typeof partnerPacked>[2],
    dayId: string,
  ): Promise<Menu> {
    const meals = await db.plannedMeal.findMany({
      where: { day: { planId: plan.id } },
      select: MENU_MEAL,
    });
    return {
      meals,
      pieces: await pieceUsesOf(
        db,
        meals.filter((meal) => meal.dayId === dayId).map((meal) => meal.id),
      ),
      theirs: await partnerPacked(db, userId, plan),
    };
  }

  /** The date of a day of a plan that is this account's. The plan first: whoever asks about a plan that is not theirs learns nothing about its days. */
  private async dateOf(userId: string, planId: string, dayId: string): Promise<string> {
    const plan = await this.prisma.mealPlan.findFirst({
      where: { id: planId, profile: { userId } },
      select: { id: true },
    });
    if (!plan)
      throw new NotFoundException({ error: 'PLAN_NOT_FOUND', message: 'Meal plan not found.' });
    const day = await this.prisma.mealPlanDay.findUnique({
      where: { id: dayId },
      select: { planId: true, date: true },
    });
    if (!day || day.planId !== planId)
      throw new NotFoundException({ error: 'DAY_NOT_FOUND', message: 'Plan day not found.' });
    return isoDate(day.date);
  }
}

/** The four figures of a label, each with the profile's limit of it, its name and which way the limit holds. */
const LIMITED = [
  ['salt', 'saltAtMost', 'salt', 'at most'],
  ['saturatedFat', 'saturatedFatAtMost', 'saturated fat', 'at most'],
  ['sugars', 'sugarsAtMost', 'sugars', 'at most'],
  ['fiber', 'fiberAtLeast', 'fibre', 'at least'],
] as const;
