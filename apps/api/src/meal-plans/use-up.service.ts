// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import {
  fitsBreakfast,
  PlanOptions,
  type LabelFigure,
  type LabelTotals,
  type Locale,
  type MealType,
  type Nutrition,
  type UseUpSuggestion,
  type UseUpSuggestions,
  type WeighRequest,
} from '@diet-app/shared';
import { ModelPickService } from '../ai/model-pick.service.js';
import { USE_UP_SWAPS } from '../ai/operations.js';
import { WeighService } from '../ai/weigh.service.js';
import type { Env } from '../config/env.js';
import {
  amountsPerServing,
  countMenu,
  keepDaysOf,
  leastLeftFirst,
  packsSpared,
  requirementsPerServing,
  useUpSwaps,
  type CountedMenu,
  type Pack,
  type PacksSpared,
  type UseUpCompanion,
  type UseUpMeal,
} from '../engine/index.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { pickIngredient } from '../recipes/recipes.service.js';
import { CANDIDATE, poolWhere, restrictionsFor, welcome } from './eligibility.js';
import {
  cookingChange,
  MealPlansService,
  mayCarry,
  type CookedMeal,
} from './meal-plans.service.js';
import { holdsAbout, MealSwapService } from './meal-swap.service.js';
import { OffersInTurn } from './offers-in-turn.js';
import {
  isoDate,
  mealLabel,
  mealNutrition,
  plateOfMeal,
  plateShare,
  restsOf,
} from './plan-days.js';
import { cookingsOf, menuNeeds } from './plan-menu.js';
import { needsOfPlan, partnerPacked } from './plan-packs-store.js';
import { readPlanLimits } from './plan-limits.js';
import { LANGUAGE } from './swap-shared.js';
import { labelLimitsOf } from '../common/label-limits.js';
import { toppingFoodsOf, type ToppingFoods } from './toppings-store.js';
import { pieced, pieceUsesOf } from './whole-pieces-store.js';

/** A recipe as this service reads it: what the gate reads, what it is called, what a serving holds and takes. */
const RECIPE = {
  ...CANDIDATE,
  title: true,
  servings: true,
  prepMinutes: true,
  cookMinutes: true,
  caloriesPerServing: true,
  proteinPerServing: true,
  fatPerServing: true,
  carbsPerServing: true,
  labelPerServing: true,
  ingredients: {
    orderBy: { position: 'asc' },
    select: {
      ingredientId: true,
      quantity: true,
      unit: true,
      ingredient: {
        select: {
          name: true,
          canonicalUnit: true,
          gramsPerPiece: true,
          density: true,
          packSize: true,
          perishable: true,
          keepDays: true,
          category: true,
          proteinPer100: true,
          proteinKind: true,
          translations: { select: { locale: true, name: true } },
        },
      },
    },
  },
  translations: { select: { locale: true, title: true } },
} as const;

/** A meal as its figures are worked out from it. */
const SHOWN_MEAL = {
  id: true,
  servings: true,
  quantityScale: true,
  rests: true,
  plate: true,
  source: true,
  customMacros: true,
  recipe: {
    select: {
      caloriesPerServing: true,
      proteinPerServing: true,
      fatPerServing: true,
      carbsPerServing: true,
      labelPerServing: true,
    },
  },
} as const;

/** The name of a recipe in the language asked for, in English where it has none, as it was written otherwise. */
function titleOf(
  recipe: { title: string; translations: { locale: string; title: string }[] },
  locale: Locale,
): string {
  return (
    (
      recipe.translations.find((row) => row.locale === locale) ??
      recipe.translations.find((row) => row.locale === 'en')
    )?.title ?? recipe.title
  );
}

/**
 * Swaps that would use up what a plan opens (see `engine/use-up.ts`). The
 * engine finds them among the recipes a swap would offer for each meal:
 * what the profile may be given for the meal, that the day does not hold
 * already, and of which a serving holds about what the meal holds now. A
 * dish cooked for several meals changes on all of them, as the swap that
 * takes the offer changes it. A model, when asked, puts them in order and
 * says a sentence of each; it adds none and takes none away.
 */
@Injectable()
export class UseUpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly plans: MealPlansService,
    private readonly mealSwaps: MealSwapService,
    private readonly weigher: WeighService,
    private readonly picks: ModelPickService,
    private readonly config: ConfigService<Env, true>,
    private readonly offers: OffersInTurn,
  ) {}

  /** `clientToday` is the day it is for whoever asks: the meals of days before it are what they were. One at a time an account. */
  suggest(
    userId: string,
    locale: Locale,
    planId: string,
    req: WeighRequest,
    clientToday: string | null = null,
  ): Promise<UseUpSuggestions> {
    return this.offers.run(userId, () =>
      this.suggestionsOf(userId, locale, planId, req, clientToday),
    );
  }

  /** The suggestions of `suggest`. */
  private async suggestionsOf(
    userId: string,
    locale: Locale,
    planId: string,
    req: WeighRequest,
    clientToday: string | null,
  ): Promise<UseUpSuggestions> {
    const plan = await this.prisma.mealPlan.findFirst({
      where: { id: planId, profile: { userId } },
      include: {
        profile: { include: { preferences: true } },
        days: {
          orderBy: { date: 'asc' },
          include: { meals: { include: { recipe: { select: RECIPE } } } },
        },
      },
    });
    if (!plan?.profile)
      throw new NotFoundException({ error: 'PLAN_NOT_FOUND', message: 'Meal plan not found.' });
    const restrictions = await restrictionsFor(this.prisma, plan);
    const options = PlanOptions.parse(plan.options);
    const twiceADay = options.mealPrepFriendly || options.allowRelaxations.includes('same_day');
    const today = clientToday ?? isoDate(new Date());

    // What a meal holds now counts its pot's eggs and tortillas whole, as the plan shows them.
    const piecesNow = await pieceUsesOf(
      this.prisma,
      plan.days.flatMap((day) => day.meals.map((meal) => meal.id)),
    );
    type Row = NonNullable<(typeof plan.days)[number]['meals'][number]['recipe']>;
    const perServing = (recipe: Row): Map<string, number> =>
      amountsPerServing(requirementsPerServing(recipe));
    // The pack of every ingredient whose opened pack does not keep, of the menu and of what could come into it, and what each is called.
    const packs = new Map<string, Pack>();
    const known = new Map<string, Row['ingredients'][number]['ingredient']>();
    const learn = (recipe: Row): void => {
      for (const line of recipe.ingredients) {
        known.set(line.ingredientId, line.ingredient);
        if (line.ingredient.perishable && line.ingredient.packSize)
          packs.set(line.ingredientId, {
            size: line.ingredient.packSize,
            keepDays: keepDaysOf(line.ingredient),
          });
      }
    };
    // A meal eaten from a dish cooked ahead takes its ingredients on the day the dish is cooked.
    const cookedOnDay = new Map<string, number>();
    if (options.mealPrepFriendly)
      for (const places of cookingsOf(
        plan.days.map((day) => ({
          date: day.date,
          meals: day.meals.map((m) => ({
            ...m,
            recipeId: m.source === 'USER_CUSTOM' || !m.recipe ? null : m.recipeId,
          })),
        })),
      ).cookings)
        for (const place of places) cookedOnDay.set(place.meal.id, places[0]!.day);
    // The other meals of each meal's cooking, and of them those still to be eaten: a swap gives them its dish as well.
    const cookedWith = await this.plans.cookedWith(this.prisma, planId, options);
    const openWith = (mealId: string): CookedMeal[] =>
      (cookedWith.get(mealId) ?? []).filter((other) => mayCarry(other, today));

    // The recipes the profile may be given at some meal, read once: which of them is for a meal, and what the plan
    // holds a breakfast to, is asked of each as the meals come.
    let everyRecipe: Row[] | null = null;
    const poolFor = async (mealType: string): Promise<Row[]> => {
      if (everyRecipe === null) {
        everyRecipe = await this.prisma.recipe.findMany({
          where: poolWhere(restrictions, mealType, { meal: true, breakfast: true }),
          select: RECIPE,
          orderBy: { id: 'asc' },
        });
        everyRecipe.forEach(learn);
      }
      return everyRecipe.filter(
        (recipe) =>
          recipe.mealTypes.includes(mealType) &&
          fitsBreakfast(recipe, mealType, restrictions.breakfasts),
      );
    };
    const standsOn = new Map<string, ReadonlySet<string>>();
    /** The recipes that may stand on a meal of this time of day, by their ids. */
    const mayStandOn = async (mealType: string): Promise<ReadonlySet<string>> => {
      let ids = standsOn.get(mealType);
      if (!ids) {
        ids = new Set((await poolFor(mealType)).map((recipe) => recipe.id));
        standsOn.set(mealType, ids);
      }
      return ids;
    };

    const fixed = new Map<string, number[]>();
    const fix = (ingredientId: string, day: number, amount: number): void => {
      let row = fixed.get(ingredientId);
      if (!row) {
        row = Array.from({ length: plan.days.length }, () => 0);
        fixed.set(ingredientId, row);
      }
      row[day]! += amount;
    };
    // The other plan of a joint plan is cooked in the same kitchen: what it takes is counted, and is not changed here.
    const theirs = menuNeeds(await partnerPacked(this.prisma, userId, plan), plan.days.length);
    for (const [ingredientId, row] of theirs.needs)
      row.forEach((amount, day) => fix(ingredientId, day, amount));
    for (const [ingredientId, pack] of theirs.packs) packs.set(ingredientId, pack);
    const open: UseUpMeal[] = [];
    const about = new Map<
      string,
      {
        date: string;
        mealType: MealType;
        recipe: Row;
        before: Nutrition;
        label: LabelTotals;
      }
    >();
    const limits = await readPlanLimits(
      this.prisma,
      plan,
      this.config.get('DEFAULT_MAX_REPEATS_PER_RECIPE', { infer: true }),
    );
    for (const [dayIndex, day] of plan.days.entries()) {
      const date = isoDate(day.date);
      const onTheDay = day.meals.flatMap((meal) => (meal.recipeId ? [meal.recipeId] : []));
      for (const meal of day.meals) {
        // A meal of the user's own takes nothing the catalogue knows of, and a
        // leftover was cooked, its packs opened, with the meal it was left of.
        if (meal.source === 'USER_CUSTOM' || !meal.recipe || meal.leftoverFromDate) continue;
        learn(meal.recipe);
        const takenOn = cookedOnDay.get(meal.id) ?? dayIndex;
        const factor = meal.servings * meal.quantityScale;
        // A person's own plate of a shared dish takes each ingredient at its part's share.
        const plate = plateOfMeal(meal.plate);
        const ingredientOf = new Map(
          meal.recipe.ingredients.map((line) => [line.ingredientId, line.ingredient]),
        );
        const amounts = new Map(
          [...perServing(meal.recipe)].map(([ingredientId, amount]) => {
            const ingredient = ingredientOf.get(ingredientId);
            return [
              ingredientId,
              amount * factor * (ingredient ? plateShare(plate, ingredient) : 1),
            ];
          }),
        );
        // The rests of packs it finishes are taken from those packs whatever it becomes: what a swap would keep of
        // them stays, and what it would lose is left there all the same.
        for (const rest of restsOf(meal.rests)) fix(rest.ingredientId, takenOn, rest.amount);
        // What was eaten is a record, and a day that has passed is what it was.
        if (meal.eatenAt !== null || date < today) {
          for (const [ingredientId, amount] of amounts) fix(ingredientId, takenOn, amount);
          continue;
        }
        const held = meal.recipe.caloriesPerServing * factor;
        const others = twiceADay ? [] : onTheDay.filter((recipeId) => recipeId !== meal.recipe!.id);
        const together = openWith(meal.id);
        const leaving = new Set([meal.id, ...together.map((other) => other.id)]);
        const alsoOn = together.map((other) => other.dayIndex);
        const candidates = welcome(
          (await poolFor(meal.mealType)).filter(
            (candidate) =>
              candidate.id !== meal.recipe!.id &&
              !others.includes(candidate.id) &&
              holdsAbout(candidate.caloriesPerServing, held) &&
              limits.breaks(candidate, dayIndex, leaving, alsoOn).length === 0,
          ),
          restrictions,
        );
        open.push({
          id: meal.id,
          recipeId: meal.recipe.id,
          day: takenOn,
          on: dayIndex,
          held,
          amounts,
          candidates: candidates.map((candidate) => ({
            recipeId: candidate.id,
            caloriesPerServing: candidate.caloriesPerServing,
            amounts: perServing(candidate),
          })),
        });
        const shown = pieced(meal, piecesNow);
        about.set(meal.id, {
          date,
          mealType: meal.mealType as MealType,
          recipe: meal.recipe,
          before: mealNutrition(shown),
          label: mealLabel(shown),
        });
      }
    }

    const recipeOf = new Map(
      ((everyRecipe as Row[] | null) ?? []).map((recipe) => [recipe.id, recipe]),
    );
    // A meal's topping opens its pack on the meal's day, and no swap here changes it.
    const toppingFoods = plan.days.some((day) => day.meals.some((meal) => meal.toppingKey !== null))
      ? await toppingFoodsOf(this.prisma)
      : (new Map() as ToppingFoods);
    for (const [dayIndex, day] of plan.days.entries())
      for (const meal of day.meals) {
        const food = meal.toppingKey !== null ? toppingFoods.get(meal.toppingKey) : undefined;
        if (!food || meal.toppingAmount === null || !food.perishable || !food.packSize) continue;
        packs.set(food.id, { size: food.packSize, keepDays: keepDaysOf(food) });
        fix(food.id, dayIndex, meal.toppingAmount);
      }
    const amountsOf = new Map(open.map((meal) => [meal.id, meal.amounts]));
    const cooked: UseUpMeal[] = [];
    for (const meal of open) {
      const together: UseUpCompanion[] = [];
      for (const other of openWith(meal.id)) {
        const amounts = amountsOf.get(other.id);
        if (amounts)
          together.push({
            id: other.id,
            on: other.dayIndex,
            held: other.held,
            amounts,
            takes: await mayStandOn(other.mealType),
          });
      }
      cooked.push(together.length === 0 ? meal : { ...meal, cookedWith: together });
    }
    const swaps = useUpSwaps(cooked, fixed, packs, plan.days.length);
    // What each comes to is worked out by the very writing that takes it, and taken back: the day is sized around the new
    // dish, and the dishes cooked ahead and the rests of packs follow it. One that then spares nothing is no offer.
    const now = await this.counted(this.prisma, userId, planId);
    /** What a swap's meal holds of the four figures of a label before it and after: what the weighing is told. */
    const labelsOf = new WeakMap<object, { before: LabelTotals; after: LabelTotals }>();
    const found: { spared: PacksSpared; suggestion: UseUpSuggestion }[] = [];
    for (const swap of swaps) {
      const then = await this.mealSwaps.tryOut(
        userId,
        {
          planId,
          plannedMealId: swap.mealId,
          recipeId: swap.recipeId,
          revision: plan.revision,
          strategy: 'random',
          allowOffDiet: false,
          together: true,
        },
        clientToday,
        async (tx) => ({
          menu: await this.counted(tx, userId, planId),
          meal: pieced(
            await tx.plannedMeal.findUniqueOrThrow({
              where: { id: swap.mealId },
              select: SHOWN_MEAL,
            }),
            await pieceUsesOf(tx, [swap.mealId]),
          ),
        }),
      );
      const spared = packsSpared(now, then.menu);
      const meal = about.get(swap.mealId)!;
      const to = recipeOf.get(swap.recipeId)!;
      const takes = [...(spared?.takes ?? [])]
        .filter(([ingredientId]) =>
          to.ingredients.some((line) => line.ingredientId === ingredientId),
        )
        .map(([ingredientId, taken]) => {
          const ingredient = known.get(ingredientId)!;
          const left = Math.round(taken.left);
          return {
            ingredientId,
            name: pickIngredient(locale, ingredient.translations, ingredient.name),
            unit: ingredient.canonicalUnit,
            amount: Math.max(1, Math.round(taken.amount)),
            left,
            packs: left === 0 ? 0 : taken.packs,
          };
        })
        .sort((one, other) => other.amount - one.amount);
      if (!spared || takes.length === 0) continue;
      const suggestion: UseUpSuggestion = {
        plannedMealId: swap.mealId,
        date: meal.date,
        mealType: meal.mealType,
        from: { id: meal.recipe.id, title: titleOf(meal.recipe, locale) },
        to: { id: to.id, title: titleOf(to, locale) },
        servings: then.meal.servings * then.meal.quantityScale,
        before: meal.before,
        after: mealNutrition(then.meal),
        takes,
        packs: { before: spared.before, after: spared.after },
        cooking: cookingChange(
          cookedWith.get(swap.mealId) ?? [],
          today,
          openWith(swap.mealId).filter((other) => swap.with.includes(other.id)),
        ),
        reason: null,
        pick: null,
      };
      labelsOf.set(suggestion, { before: meal.label, after: mealLabel(then.meal) });
      found.push({ spared, suggestion });
    }
    let suggestions = found
      .sort((one, other) => leastLeftFirst(one.spared, other.spared))
      .map(({ suggestion }) => suggestion);
    if (!req.weigh || suggestions.length === 0)
      return { revision: plan.revision, suggestions, aiMeta: null };

    // The figures of a label the profile limits: the weighing is told how a swap changes each, and only those.
    const labelLimits = labelLimitsOf(plan.profile?.preferences ?? null);
    const limited = (
      [
        ['salt', 'saltAtMost', 'salt', 'at most'],
        ['saturatedFat', 'saturatedFatAtMost', 'saturated fat', 'at most'],
        ['sugars', 'sugarsAtMost', 'sugars', 'at most'],
        ['fiber', 'fiberAtLeast', 'fibre', 'at least'],
      ] as const
    ).filter(([, limit]) => labelLimits[limit] !== null);
    const said = (figure: LabelTotals[keyof LabelTotals], nutrient: keyof LabelTotals): string =>
      figure === null
        ? 'not known'
        : `${figure.atLeast ? 'at least ' : ''}${nutrient === 'salt' ? Math.round(figure.grams * 10) / 10 : Math.round(figure.grams)}`;
    // Each figure's change with which way it goes for the limit, so that the model weighs the way, not its own reading.
    const wayOf = (
      before: LabelFigure | null,
      after: LabelFigure | null,
      nutrient: (typeof limited)[number][0],
      ceiling: boolean,
    ): string => {
      if (before === null || after === null) return '';
      // As the figures are said: salt to a tenth of a gram, the others to a gram.
      const shown = (figure: LabelFigure) =>
        nutrient === 'salt' ? Math.round(figure.grams * 10) / 10 : Math.round(figure.grams);
      if (shown(after) === shown(before)) return ', the same';
      return shown(after) < shown(before) === ceiling
        ? ', better for the limit'
        : ', worse for the limit';
    };
    const labelFacts = (suggestion: UseUpSuggestion): string => {
      const labels = labelsOf.get(suggestion);
      if (limited.length === 0 || !labels) return '';
      return ` | ${limited
        .map(
          ([nutrient, , name, way]) =>
            `${name} ${said(labels.before[nutrient], nutrient)} -> ${said(labels.after[nutrient], nutrient)} g` +
            wayOf(labels.before[nutrient], labels.after[nutrient], nutrient, way === 'at most'),
        )
        .join('; ')}`;
    };

    // The model sees each swap under a letter, with what the engine counted: it writes no figure of its own.
    const letter = (index: number): string => String.fromCharCode(97 + index);
    const weighed = await this.weigher.weigh(userId, USE_UP_SWAPS, {
      choice: `A ${plan.dietType.replace('_', ' ')} meal plan opens packs of food that do not keep once they are opened, and leaves more than a fifth of some of them. Each option gives one meal, and every meal its dish is cooked for, a recipe that takes from such a pack.`,
      matters: [
        'How much less of the opened packs is left to go to waste.',
        'How little the meal changes in energy and in protein.',
        ...(limited.length > 0
          ? [
              `How the meal's figures of its label change against the person's limits of a day (${limited
                .map(([, limit, name, way]) => `${name} ${way} ${labelLimits[limit]} g`)
                .join(', ')}): less of what is held to a most, more of what is held to a least.`,
            ]
          : []),
        'How different the dish is from what was planned: say so plainly.',
      ],
      options: suggestions.map((suggestion, index) => ({
        id: letter(index),
        facts:
          `${suggestion.date} ${suggestion.mealType.replace('_', ' ')}: "${suggestion.to.title}" in place of "${suggestion.from.title}"` +
          `${(suggestion.cooking?.changes ?? []).map(({ date, mealType }) => `, and on ${date} ${mealType.replace('_', ' ')}`).join('')} | ` +
          `meal ${suggestion.before.calories} -> ${suggestion.after.calories} kcal, protein ${suggestion.before.protein} -> ${suggestion.after.protein} g | ` +
          `takes ${suggestion.takes.map((taken) => `${taken.amount} ${taken.unit} more of ${taken.name}, leaving ${taken.left} ${taken.unit} of its pack${taken.packs > 1 ? 's' : ''}`).join(', ')} | ` +
          `packs left more than a fifth full: ${suggestion.packs.before.wasted} -> ${suggestion.packs.after.wasted}` +
          labelFacts(suggestion),
      })),
      language: LANGUAGE[locale],
    });
    const byLetter = new Map(suggestions.map((suggestion, index) => [letter(index), suggestion]));
    suggestions = weighed.order.map((id) => ({
      ...byLetter.get(id)!,
      reason: weighed.said.get(id) ?? null,
    }));
    // What the model put first is its pick, and is written as one when it is taken.
    if (!weighed.meta.usedDeterministicFallback) {
      const first = suggestions[0]!;
      first.pick = this.picks.sign(userId, {
        kind: 'meal',
        meal: first.plannedMealId,
        recipe: first.to.id,
        revision: plan.revision,
        reason: first.reason,
      });
    }
    return { revision: plan.revision, suggestions, aiMeta: weighed.meta };
  }

  /** The menu of a plan's kitchen counted in packs, as `db` has it. */
  private async counted(
    db: Prisma.TransactionClient,
    userId: string,
    planId: string,
  ): Promise<CountedMenu> {
    const menu = await needsOfPlan(db, userId, planId);
    return countMenu(menu?.needs ?? new Map(), menu?.packs ?? new Map());
  }
}
