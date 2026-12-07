// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  PlanOptions,
  RegenerateDayRequest,
  type ChangedPlan,
  type DayVariation,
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
  restsOf,
  shownTargetOfDay,
  type StoredRest,
  sumNutrition,
} from './plan-days.js';
import { toppingFiguresOf, toppingFoodsOf, type ToppingFoods } from './toppings-store.js';
import { PlanGenerationService, SharedReads } from './plan-generation.service.js';
import { menuNeeds, packedMealsOf, PACKED_LINES, type PackedMeal } from './plan-menu.js';
import { partnerPacked } from './plan-packs-store.js';
import { writePlan } from './plan-write.js';
import { LANGUAGE } from './swap-shared.js';
import { pieced, piecesOfOffer, pieceUsesOf, WHOLE_LINES } from './whole-pieces-store.js';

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

/** The lines of a recipe as the count of packs reads them. */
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
  ) {}

  /** `clientToday` is the day it is for whoever asks: a day that has passed is not filled again. */
  async offer(
    userId: string,
    locale: Locale,
    planId: string,
    dayId: string,
    req: WeighRequest,
    clientToday: string | null = null,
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
    const ways: {
      placed: {
        slot: MealType;
        recipeId: string;
        servings: number;
        quantityScale: number;
        /** The rests of packs it finishes, in a plan that wastes less. */
        rests: StoredRest[];
      }[];
      reuse: number;
    }[] = [];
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

    // What every meal of the plan takes now, and the recipes of the ways and of the meals that stay.
    const offered = [...new Set(ways.flatMap((way) => way.placed.map((meal) => meal.recipeId)))];
    const [menu, recipes, wholeLines, pieces] = await Promise.all([
      this.prisma.plannedMeal.findMany({
        where: { day: { planId } },
        select: {
          id: true,
          dayId: true,
          mealType: true,
          recipeId: true,
          source: true,
          servings: true,
          quantityScale: true,
          leftoverFromDate: true,
          leftoverFromMealType: true,
          toppingKey: true,
          toppingAmount: true,
          rests: true,
          plate: true,
          recipe: { select: { servings: true, ingredients: PACKED_LINES } },
        },
      }),
      this.prisma.recipe.findMany({
        where: {
          id: {
            in: [
              ...new Set([
                ...ways.flatMap((way) => way.placed.map((meal) => meal.recipeId)),
                ...day.meals.flatMap((meal) => (meal.recipeId ? [meal.recipeId] : [])),
              ]),
            ],
          },
        },
        select: {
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
        },
      }),
      // What the dishes of the ways would take whole, each cooked on its own as it would be once planned.
      this.prisma.recipe.findMany({
        where: { id: { in: offered } },
        select: { id: true, servings: true, ingredients: WHOLE_LINES },
      }),
      // And what the meals that stay take whole now, in their pots.
      pieceUsesOf(
        this.prisma,
        day.meals.map((meal) => meal.id),
      ),
    ]);
    const wholeOf = new Map(wholeLines.map((recipe) => [recipe.id, recipe]));
    const recipeOf = new Map(recipes.map((recipe) => [recipe.id, recipe]));
    // The packs are counted day by day, as the plan counts them (`packedMealsOf`), with the other plan of a joint
    // plan: the two are cooked in one kitchen.
    const mealPrepFriendly = PlanOptions.parse(plan.options).mealPrepFriendly;
    const toppingFoods = menu.some((meal) => meal.toppingKey !== null)
      ? await toppingFoodsOf(this.prisma)
      : (new Map() as ToppingFoods);
    const theirs = await partnerPacked(this.prisma, userId, plan);
    const packedOf = (keep: (meal: (typeof menu)[number]) => boolean): PackedMeal[] => [
      ...packedMealsOf(
        plan.days.map((other) => ({
          date: other.date,
          meals: menu.filter((meal) => meal.dayId === other.id && keep(meal)),
        })),
        mealPrepFriendly,
        toppingFoods,
      ),
      ...theirs,
    ];
    const tally = (meals: readonly PackedMeal[]): PackTally => {
      const { needs, packs } = menuNeeds(meals, plan.days.length);
      // Ways of a day are told apart by what their packs leave, a rest a freezer would take among it.
      return tallyOf(packUse(needs, packs, false));
    };
    // The meals of the other days, and those of this day that stay: what every way has in common.
    const rest = packedOf((meal) => meal.dayId !== dayId || stays.has(meal.id));

    // A meal's topping counts with it, in what stays and in the day as it is.
    const withTopping = (row: (typeof day.meals)[number]) => {
      const meal = pieced(row, pieces);
      const topping = toppingFiguresOf(meal, toppingFoods);
      return topping ? sumNutrition([mealNutrition(meal), topping.nutrition]) : mealNutrition(meal);
    };
    // And the fibre its diet may take off the carbohydrate of a meal that stays: of a dish and its topping, none of a
    // meal of one's own.
    const stayingFiber = day.meals
      .filter((meal) => stays.has(meal.id) && meal.source === 'CATALOGUE')
      .map((row) => {
        const meal = pieced(row, pieces);
        return (
          labelFiber(mealLabel(meal)) +
          (toppingFiguresOf(meal, toppingFoods)?.label.fiber?.grams ?? 0)
        );
      });
    // What the meals that stay hold of the four figures of a label, and the diary: each way's label adds its own dishes.
    const stayingLabels = day.meals
      .filter((meal) => stays.has(meal.id))
      .map((row) => {
        const meal = pieced(row, pieces);
        const topping = toppingFiguresOf(meal, toppingFoods)?.label;
        return topping ? sumLabels([mealLabel(meal), topping]) : mealLabel(meal);
      });
    const enteredLabel = prepared.diary.get(date)?.label;
    /** Each way's label, as its day would hold it: what the weighing tells a model beside the profile's limits. */
    const labelOfWay = new WeakMap<object, LabelTotals>();
    const stayingMeals: DayVariationMeal[] = day.meals
      .filter((meal) => stays.has(meal.id))
      .map((meal) => ({
        mealType: meal.mealType as MealType,
        title: meal.recipeId
          ? titleOf(recipeOf.get(meal.recipeId)!, locale)
          : (meal.customName ?? ''),
        recipeId: meal.recipeId,
        servings: meal.servings * meal.quantityScale,
        nutrition: withTopping(meal),
        stays: true,
      }));
    const inOrder = (meals: DayVariationMeal[]): DayVariationMeal[] =>
      [...meals].sort((a, b) => mealRank(a.mealType) - mealRank(b.mealType));

    let variations: (Omit<DayVariation, 'offer'> & { way: (typeof ways)[number] })[] = ways.map(
      (way) => {
        const offered = way.placed.map((meal) => {
          const recipe = recipeOf.get(meal.recipeId)!;
          const amount = meal.servings * meal.quantityScale;
          const served = {
            servings: meal.servings,
            quantityScale: meal.quantityScale,
            rests: meal.rests,
            // An offer is made in the recipe's own proportions; a shared meal gets its plates where it is taken.
            plate: null,
            pieces: piecesOfOffer(wholeOf.get(recipe.id)!, amount),
            source: 'CATALOGUE',
            customMacros: null,
            recipe,
          };
          const placed: DayVariationMeal = {
            mealType: meal.slot,
            title: titleOf(recipe, locale),
            recipeId: recipe.id,
            servings: amount,
            nutrition: mealNutrition(served),
            stays: false,
          };
          return { placed, fiber: labelFiber(mealLabel(served)), label: mealLabel(served) };
        });
        const meals = inOrder([...stayingMeals, ...offered.map(({ placed }) => placed)]);
        const dayNutrition = withDiary(meals.map((meal) => meal.nutrition));
        const label = sumLabels([
          ...stayingLabels,
          ...offered.map((one) => one.label),
          ...(enteredLabel ? [enteredLabel] : []),
        ]);
        const variation = {
          meals,
          dayNutrition,
          countedCarbs: countedOf(dayNutrition, [
            ...stayingFiber,
            ...offered.map(({ fiber }) => fiber),
          ]),
          packs: tally([
            ...rest,
            ...way.placed.flatMap((meal) => {
              const recipe = recipeOf.get(meal.recipeId)!;
              return [
                {
                  day: dayIndex,
                  factor: (meal.servings * meal.quantityScale) / Math.max(1, recipe.servings),
                  lines: recipe.ingredients,
                },
                // The rests of packs it finishes, of ingredients of its recipe.
                ...meal.rests.flatMap((rest) => {
                  const line = recipe.ingredients.find(
                    (one) => one.ingredientId === rest.ingredientId,
                  );
                  return line
                    ? [
                        {
                          day: dayIndex,
                          factor: 1,
                          lines: [
                            {
                              ingredientId: rest.ingredientId,
                              quantity: rest.amount,
                              unit: rest.unit,
                              ingredient: line.ingredient,
                            },
                          ],
                        },
                      ]
                    : [];
                }),
              ];
            }),
          ]),
          reason: null,
          way,
        };
        labelOfWay.set(variation, label);
        return variation;
      },
    );
    // The ways offered: on keto and low-carb those nearest the day's band, among every way the draws found.
    const aims = aimOfDay(day, plan);
    const target = shownTargetOfDay(aims, day.calorieTarget, {
      dietType,
      macroSplit: planOfDay(day, plan).macroSplit,
    });
    const band =
      target.carbsFloor === null ? null : { floor: target.carbsFloor, ceiling: target.carbs };
    variations = nearestTheBand(variations, band).slice(0, MOST_WAYS);

    const current = {
      dayNutrition: withDiary(day.meals.map(withTopping)),
      packs: tally(packedOf(() => true)),
    };
    let aiMeta: DayVariations['aiMeta'] = null;
    let picked = false;
    if (req.weigh && variations.length > 0) {
      const letter = (index: number): string => String.fromCharCode(97 + index);
      // The figures of a label the profile limits: the weighing is told each way's and the limits, and only those.
      const limits = labelLimitsOf(prepared.profile.preferences);
      const limited = LIMITED.filter(([, limit]) => limits[limit] !== null);
      // Each figure with where it stands against its limit, so that the model weighs the standing, not its own reading.
      const labelFacts = (label: LabelTotals | undefined): string =>
        limited.length === 0
          ? ''
          : ` | ${limited
              .map(([nutrient, limit, name, way]) => {
                const bound = limits[limit]!;
                const figure = label?.[nutrient] ?? null;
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
            labelFacts(labelOfWay.get(variation)),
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

    const cookedWith = await this.plans.cookedWith(
      this.prisma,
      planId,
      PlanOptions.parse(plan.options),
    );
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
        clientToday ?? this.plans.today(),
      ),
      variations: variations.map(({ way, ...variation }, index) => ({
        ...variation,
        // What a model put first is its pick, and is written as one when it is taken.
        offer: this.notes.signDay(userId, {
          kind: 'day',
          plan: planId,
          day: dayId,
          revision: plan.revision,
          meals: way.placed.map((meal): DayOffer['meals'][number] =>
            meal.rests.length > 0
              ? [meal.slot, meal.recipeId, meal.servings, meal.quantityScale, meal.rests]
              : [meal.slot, meal.recipeId, meal.servings, meal.quantityScale],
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
    await writePlan(
      this.prisma,
      planId,
      offer.revision,
      clientToday ?? this.plans.today(),
      'day-variant',
      async (tx) => {
        // The plan is as it was when the offer was made, so the meals that stay are the ones the offer was made around.
        const meals = await tx.plannedMeal.findMany({
          where: { dayId },
          select: { id: true, eatenAt: true, source: true, mealType: true, leftoverFromDate: true },
        });
        const staying = meals
          .filter(
            (meal) =>
              meal.eatenAt !== null ||
              meal.source === 'USER_CUSTOM' ||
              meal.leftoverFromDate !== null,
          )
          .map((meal) => meal.id);
        await tx.plannedMeal.deleteMany({ where: { dayId, id: { notIn: staying } } });
        await tx.plannedMeal.createMany({
          data: offer.meals.map(([mealType, recipeId, servings, quantityScale, rests]) => ({
            dayId,
            recipeId,
            mealType,
            servings,
            quantityScale,
            ...(rests ? { rests: restsAsJson(restsOf(rests)) } : {}),
            modelPicked: offer.picked,
            modelReason: offer.picked ? offer.reason : null,
          })),
        });
        await tx.mealPlan.update({ where: { id: planId }, data: { reuseScore: offer.reuse } });
        await this.plans.carryToOtherDays(
          tx,
          planId,
          cookedWith,
          meals
            .filter((meal) => !staying.includes(meal.id))
            .flatMap((meal) => {
              const placed = offer.meals.find(([mealType]) => mealType === meal.mealType);
              return placed ? [{ mealId: meal.id, recipeId: placed[1] }] : [];
            }),
          new Set([dayId]),
          clientToday ?? this.plans.today(),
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
      },
    );
    return this.plans.changedPlan(userId, locale, planId, offer.revision);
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
