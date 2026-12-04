// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DIARY_RECENT,
  EstimatedMacro,
  MAX_DIARY_ENTRIES_A_DAY,
  OWN_MEAL_LIMITS,
  type DiaryMealNutrition,
  type DiaryRecent,
  type DiaryRecentItem,
  type Locale,
  type MealType,
  type Unit,
} from '@diet-app/shared';
import type { Env } from '../config/env.js';
import { toIngredientDto } from '../ingredients/ingredients.service.js';
import { isoDate } from '../meal-plans/plan-days.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { productsOffered } from '../products/offered.js';
import { productDto, productOfOwn } from '../products/product-row.js';
import { toRecipeDto } from '../recipes/recipes.service.js';
import { languages } from './diary-entries.js';
import { eatenMeals } from './eaten-meals.js';

/** What a thing was eaten as, the amount of it, and what that held then. */
type Amount =
  | { kind: 'recipe'; servings: number }
  | { kind: 'ingredient'; quantity: number; unit: Unit; calories: number }
  | { kind: 'product'; quantity: number }
  | { kind: 'meal'; name: string; servings: number; nutrition: DiaryMealNutrition };

/** One time a thing was eaten, as the list counts it. */
export interface Eaten {
  /** What it is: `recipe:`, `ingredient:`, `product:` or `own:` and its id, or `meal:` and a meal of one's own's name. */
  key: string;
  /** The day it was eaten on. */
  date: string;
  /** Within its day, the later eaten the greater: an entry by when it was written, a meal of a plan before them all. */
  order: number;
  mealType: string;
  amount: Amount;
}

/** Whether `a` was eaten after `b`. */
const after = (a: Eaten, b: Eaten): boolean =>
  a.date > b.date || (a.date === b.date && a.order > b.order);

/**
 * The keys of what was eaten, ranked for the add window of `mealType`: the frequent ones, eaten there at least
 * `DIARY_RECENT.frequentLeast` times, the most often first, then the latest eaten, then by key; and the recent ones,
 * every other, the latest eaten first, then by key. Each with the amount it was eaten in last at that meal, or last at
 * all where never there. In full: what can no longer be written is dropped, and the lists cut, by the caller.
 */
export function ranked(
  eaten: readonly Eaten[],
  mealType: string,
): { frequent: string[]; recent: string[]; amounts: Map<string, Amount> } {
  const times = new Map<string, number>();
  const last = new Map<string, Eaten>();
  const lastHere = new Map<string, Eaten>();
  for (const one of eaten) {
    if (one.mealType === mealType) {
      times.set(one.key, (times.get(one.key) ?? 0) + 1);
      const before = lastHere.get(one.key);
      if (!before || after(one, before)) lastHere.set(one.key, one);
    }
    const before = last.get(one.key);
    if (!before || after(one, before)) last.set(one.key, one);
  }
  const latestFirst = (a: string, b: string): number => {
    const one = last.get(a)!;
    const other = last.get(b)!;
    if (after(one, other)) return -1;
    if (after(other, one)) return 1;
    return a < b ? -1 : a > b ? 1 : 0;
  };
  const frequent = [...times]
    .filter(([, count]) => count >= DIARY_RECENT.frequentLeast)
    .sort(([a, n], [b, m]) => m - n || latestFirst(a, b))
    .map(([key]) => key);
  const isFrequent = new Set(frequent);
  const recent = [...last.keys()].filter((key) => !isFrequent.has(key)).sort(latestFirst);
  const amounts = new Map([...last].map(([key, one]) => [key, (lastHere.get(key) ?? one).amount]));
  return { frequent, recent, amounts };
}

/** How many of each list are looked up, so that those that can no longer be written leave enough to show. */
const LOOKED_UP = DIARY_RECENT.shown * 3;

/** A count of servings as an entry takes it: to the hundredth, within what an entry may hold. */
const servingsOf = (servings: number): number =>
  Math.min(
    OWN_MEAL_LIMITS.servings.max,
    Math.max(OWN_MEAL_LIMITS.servings.min, Math.round(servings * 100) / 100),
  );

/** A meal of one's own is the same meal by its name, whatever its case and spaces. */
const ownMealKey = (name: string): string =>
  `meal:${name.trim().replace(/\s+/g, ' ').toLocaleLowerCase()}`;

/**
 * What the diary's add window offers before anything is searched: what a profile ate often at a meal and lately, from
 * its diary and from the meals its plans had marked eaten (`GET /diary/recent`).
 */
@Injectable()
export class DiaryRecentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * The things the profile ate in the last `DIARY_RECENT.days` days by the client's day (`today`, else the server's):
   * those eaten at `mealType` often, then the others lately, each in the amount it was eaten in last, at most
   * `DIARY_RECENT.shown` of each. A thing that can no longer be written is left out: a recipe gone, retired or another
   * account's, a food retired, a product with no energy or one the account's own replaces, and every product where the
   * instance offers none.
   */
  async recent(
    userId: string,
    locale: Locale,
    profileId: string,
    mealType: MealType,
    today: string | null,
  ): Promise<DiaryRecent> {
    const profile = await this.prisma.profile.findUnique({
      where: { id: profileId },
      select: { userId: true },
    });
    if (!profile || profile.userId !== userId)
      throw new NotFoundException({ error: 'PROFILE_NOT_FOUND', message: 'Profile not found.' });
    const to = today ?? isoDate(new Date());
    const from = isoDate(new Date(Date.parse(to) - (DIARY_RECENT.days - 1) * 86_400_000));
    const products = productsOffered(this.config);
    const [entries, plans] = await Promise.all([
      this.prisma.diaryEntry.findMany({
        where: { profileId, date: { gte: new Date(from), lte: new Date(to) } },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
        take: DIARY_RECENT.days * MAX_DIARY_ENTRIES_A_DAY,
        select: {
          date: true,
          createdAt: true,
          mealType: true,
          kind: true,
          recipeId: true,
          ingredientId: true,
          productId: true,
          ownProductId: true,
          name: true,
          servings: true,
          quantity: true,
          unit: true,
          calories: true,
          protein: true,
          fat: true,
          carbs: true,
          estimatedMacros: true,
        },
      }),
      eatenMeals(this.prisma, profileId, new Date(from), new Date(to)),
    ]);

    const eaten: Eaten[] = [];
    for (const entry of entries) {
      const at = {
        date: isoDate(entry.date),
        order: entry.createdAt.getTime(),
        mealType: entry.mealType,
      };
      if (entry.kind === 'recipe' && entry.recipeId && entry.servings !== null) {
        eaten.push({
          key: `recipe:${entry.recipeId}`,
          ...at,
          amount: { kind: 'recipe', servings: entry.servings },
        });
      } else if (
        entry.kind === 'ingredient' &&
        entry.ingredientId &&
        entry.quantity !== null &&
        entry.unit
      ) {
        eaten.push({
          key: `ingredient:${entry.ingredientId}`,
          ...at,
          amount: {
            kind: 'ingredient',
            quantity: entry.quantity,
            unit: entry.unit,
            calories: entry.calories,
          },
        });
      } else if (entry.kind === 'product' && products && entry.quantity !== null) {
        const key = entry.ownProductId
          ? `own:${entry.ownProductId}`
          : entry.productId
            ? `product:${entry.productId}`
            : null;
        if (key) eaten.push({ key, ...at, amount: { kind: 'product', quantity: entry.quantity } });
      } else if (entry.kind === 'meal' && entry.servings) {
        // The figures of a serving that were given; one estimated is estimated again when the meal is written again.
        const per = (figure: number): number => Math.round((figure / entry.servings!) * 10) / 10;
        const guessed = new Set(entry.estimatedMacros);
        const nutrition: DiaryMealNutrition = {
          calories: Math.round(entry.calories / entry.servings),
        };
        for (const macro of EstimatedMacro.options) {
          if (!guessed.has(macro)) nutrition[macro] = per(entry[macro]);
        }
        eaten.push({
          key: ownMealKey(entry.name),
          ...at,
          amount: { kind: 'meal', name: entry.name, servings: entry.servings, nutrition },
        });
      }
    }
    // A meal of a recipe a plan had marked eaten, in the servings eaten; a plan's meal of its own is the plan's alone.
    for (const meal of plans) {
      if (!meal.recipe) continue;
      eaten.push({
        key: `recipe:${meal.recipe.id}`,
        date: meal.date,
        order: 0,
        mealType: meal.mealType,
        amount: { kind: 'recipe', servings: meal.servings },
      });
    }

    const { frequent, recent, amounts } = ranked(eaten, mealType);
    const asked = [...frequent.slice(0, LOOKED_UP), ...recent.slice(0, LOOKED_UP)];
    const idsOf = (prefix: string): string[] =>
      asked.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
    const [recipes, ingredients, held, own] = await Promise.all([
      idsOf('recipe:').length === 0
        ? []
        : this.prisma.recipe.findMany({
            where: {
              id: { in: idsOf('recipe:') },
              deletedAt: null,
              retiredAt: null,
              OR: [{ createdByUserId: null }, { createdByUserId: userId }],
            },
            include: {
              ingredients: {
                orderBy: { position: 'asc' },
                include: {
                  ingredient: {
                    include: { translations: { where: { locale: { in: languages(locale) } } } },
                  },
                },
              },
              translations: { where: { locale: { in: languages(locale) } } },
            },
          }),
      idsOf('ingredient:').length === 0
        ? []
        : this.prisma.ingredient.findMany({
            where: { id: { in: idsOf('ingredient:') }, retiredAt: null },
            include: { translations: { where: { locale: { in: languages(locale) } } } },
          }),
      idsOf('product:').length === 0
        ? []
        : this.prisma.product.findMany({
            where: {
              id: { in: idsOf('product:') },
              calories: { not: null },
              // A code the account has a product of its own for is that product, as a search finds it.
              NOT: { code: { in: await this.ownCodes(userId, idsOf('product:')) } },
            },
          }),
      idsOf('own:').length === 0
        ? []
        : this.prisma.ownProduct.findMany({ where: { id: { in: idsOf('own:') }, userId } }),
    ]);
    const byKey = new Map<string, DiaryRecentItem>();
    for (const row of recipes) {
      const amount = amounts.get(`recipe:${row.id}`);
      if (amount?.kind !== 'recipe') continue;
      const recipe = toRecipeDto(row, locale);
      const servings = servingsOf(amount.servings);
      byKey.set(`recipe:${row.id}`, {
        kind: 'recipe',
        recipe,
        servings,
        calories: Math.round(recipe.nutritionPerServing.calories * servings),
      });
    }
    for (const row of ingredients) {
      const amount = amounts.get(`ingredient:${row.id}`);
      if (amount?.kind !== 'ingredient') continue;
      byKey.set(`ingredient:${row.id}`, {
        kind: 'ingredient',
        ingredient: toIngredientDto(row, locale),
        amount: { quantity: amount.quantity, unit: amount.unit },
        calories: Math.round(amount.calories),
      });
    }
    const offered = (key: string, product: ReturnType<typeof productDto>): void => {
      const amount = amounts.get(key);
      const per100 = product.per100.calories;
      if (amount?.kind !== 'product' || per100 === null) return;
      byKey.set(key, {
        kind: 'product',
        product,
        quantity: amount.quantity,
        calories: Math.round((per100 * amount.quantity) / 100),
      });
    };
    for (const row of held) offered(`product:${row.id}`, productDto(row));
    for (const row of own) offered(`own:${row.id}`, productOfOwn(row));
    for (const key of asked) {
      const amount = amounts.get(key);
      if (amount?.kind !== 'meal') continue;
      const servings = servingsOf(amount.servings);
      byKey.set(key, {
        kind: 'meal',
        name: amount.name,
        servings,
        nutrition: amount.nutrition,
        calories: Math.round(amount.nutrition.calories * servings),
      });
    }
    const shown = (keys: string[]): DiaryRecentItem[] =>
      keys.flatMap((key) => byKey.get(key) ?? []).slice(0, DIARY_RECENT.shown);
    return { frequent: shown(frequent), recent: shown(recent) };
  }

  /** The codes of the base's products among `ids` the account has a product of its own for. */
  private async ownCodes(userId: string, ids: string[]): Promise<string[]> {
    const codes = await this.prisma.product.findMany({
      where: { id: { in: ids } },
      select: { code: true },
    });
    const own = await this.prisma.ownProduct.findMany({
      where: { userId, code: { in: codes.map((row) => row.code) } },
      select: { code: true },
    });
    return own.flatMap((row) => (row.code ? [row.code] : []));
  }
}
