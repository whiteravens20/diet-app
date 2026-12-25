// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  Cuisine,
  ProteinKind,
  type DishKind,
  type Locale,
  type MyRecipesPage,
  type PlannedIngredient,
  type Recipe,
  type RecipeSearchPage,
  type RecipeSearchQuery,
  type Unit,
} from '@diet-app/shared';
import { collatedFor } from '../common/collation.js';
import { searchWords } from '../common/search-text.js';
import { dishKindOf } from '../engine/dish-kind.js';
import { proposeTraits, traitsOf, type TraitsIngredient } from '../engine/dish-traits.js';
import { displayAmount, type DisplayedIngredient } from '../engine/display.js';
import { convertUnit, UnitConversionError } from '../engine/units.js';
import { roundLabel, storedTotals, UNKNOWN_LABEL } from '../engine/label-totals.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { recipesForDiet } from './diet-where.js';

/** What a search of the library is narrowed by: the query of the contract without its paging. */
export type RecipeFilters = Omit<RecipeSearchQuery, 'page' | 'pageSize'>;

const DEFAULT_PAGE_SIZE = 36;
const MAX_PAGE_SIZE = 100;

/** Locale-aware include shape — fetches translation rows for the requested
 *  locale AND the canonical `en` fallback in one query. */
function translationsFor(locale: Locale) {
  const locales = locale === 'en' ? ['en'] : [locale, 'en'];
  return {
    translations: { where: { locale: { in: locales } } },
  } as const;
}

/**
 * Locale-aware search predicate for recipe rows: the words are found in the English title or description, or in the
 * title or description in the request's language, by their letters alone (`common/search-text.ts`): "ryzem" finds
 * "ryżem". Exported so other modules (favorites, future surfaces) can reuse the same rule.
 */
export function searchMatch(query: string, locale: Locale) {
  const contains = { contains: searchWords(query) };
  return {
    OR: [{ searchText: contains }, { translations: { some: { locale, searchText: contains } } }],
  };
}

/** Read access to the recipe library (seed + AI-validated + user recipes). */
@Injectable()
export class RecipesService {
  constructor(private readonly prisma: PrismaService) {}

  async search(
    userId: string,
    locale: Locale,
    filters: RecipeFilters,
    paging: { page?: number; pageSize?: number } = {},
  ): Promise<RecipeSearchPage> {
    const pageSize = Math.min(Math.max(paging.pageSize ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
    const page = Math.max(paging.page ?? 1, 1);
    // What a profile marked and the ingredients it favours are its account's to ask about.
    const profile =
      filters.profileId === undefined
        ? null
        : await this.prisma.profile.findFirst({
            where: { id: filters.profileId, userId },
            select: { id: true, preferences: { select: { favoriteIngredientIds: true } } },
          });
    if (filters.profileId !== undefined && !profile)
      throw new NotFoundException({ error: 'PROFILE_NOT_FOUND', message: 'Profile not found.' });
    const favoured = profile?.preferences?.favoriteIngredientIds ?? [];
    // Two AND-ed groups: ownership AND the actual filters. We split them
    // because Prisma's top-level `OR` can't co-exist with a second `OR` for
    // the locale-aware search match.
    const where: Prisma.RecipeWhereInput = {
      AND: [
        // Owner-scoped privacy: public recipes (createdByUserId null —
        // seed library + future shared AI library) plus anything the
        // requester owns (user-origin variants + their own AI drafts).
        { OR: [{ createdByUserId: null }, { createdByUserId: userId }] },
        // Soft-deleted user recipes stay referenced by planned meals so
        // history doesn't break, but they never appear in any list query.
        { deletedAt: null },
        { retiredAt: null },
        ...(filters.search ? [searchMatch(filters.search, locale)] : []),
        ...(filters.dietType ? [recipesForDiet(filters.dietType)] : []),
        ...(filters.mealType ? [{ mealTypes: { has: filters.mealType } }] : []),
        ...(filters.maxCalories ? [{ caloriesPerServing: { lte: filters.maxCalories } }] : []),
        ...(filters.maxPrepMinutes ? [{ prepMinutes: { lte: filters.maxPrepMinutes } }] : []),
        ...(filters.difficulty
          ? [{ difficulty: filters.difficulty as 'easy' | 'medium' | 'hard' }]
          : []),
        ...(filters.cuisine ? [{ cuisine: filters.cuisine }] : []),
        // Every ingredient that was named, not any of them: a search for rice and beans is for dishes of both.
        ...(filters.ingredientIds ?? []).map((ingredientId) => ({
          ingredients: { some: { ingredientId } },
        })),
        ...(filters.withoutAllergens?.length
          ? [{ NOT: { allergens: { hasSome: filters.withoutAllergens } } }]
          : []),
        ...(filters.minProtein !== undefined
          ? [{ proteinPerServing: { gte: filters.minProtein } }]
          : []),
        ...(filters.maxFat !== undefined ? [{ fatPerServing: { lte: filters.maxFat } }] : []),
        ...(filters.maxCarbs !== undefined ? [{ carbsPerServing: { lte: filters.maxCarbs } }] : []),
        ...(filters.marked && profile
          ? [
              {
                favorites: {
                  some: {
                    profileId: profile.id,
                    sentiment:
                      filters.marked === 'marked' ? { in: ['favorite', 'often'] } : filters.marked,
                  },
                },
              },
            ]
          : []),
        // A profile that favours no ingredient has no recipe with one.
        ...(filters.favoriteIngredients
          ? [{ ingredients: { some: { ingredientId: { in: favoured } } } }]
          : []),
      ],
    };
    // The page is cut from the list as it is shown: sorted by the title in the
    // language of the request, or the English one where there is none. Which
    // recipes match is asked first, as ids; the database then puts those in
    // order and hands back one page of them.
    const matching = (await this.prisma.recipe.findMany({ where, select: { id: true } })).map(
      (row) => row.id,
    );
    const total = matching.length;
    const shown =
      total === 0
        ? []
        : await this.prisma.$queryRaw<{ id: string }[]>`
            SELECT r."id" FROM "Recipe" r
            LEFT JOIN "RecipeTranslation" t ON t."recipeId" = r."id" AND t."locale" = ${locale}
            WHERE r."id" = ANY(${matching}::text[])
            ORDER BY COALESCE(t."title", r."title") ${collatedFor(locale)}, r."id"
            LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
    const rows = await this.prisma.recipe.findMany({
      where: { id: { in: shown.map((row) => row.id) } },
      include: {
        ingredients: {
          orderBy: { position: 'asc' },
          include: { ingredient: { include: translationsFor(locale) } },
        },
        ...translationsFor(locale),
      },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return {
      items: shown.flatMap(({ id }) => {
        const row = byId.get(id);
        return row ? [toRecipeDto(row, locale)] : [];
      }),
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  async get(userId: string, locale: Locale, id: string): Promise<Recipe> {
    const row = await this.prisma.recipe.findUnique({
      where: { id },
      include: {
        ingredients: {
          orderBy: { position: 'asc' },
          include: { ingredient: { include: translationsFor(locale) } },
        },
        ...translationsFor(locale),
      },
    });
    if (!row)
      throw new NotFoundException({ error: 'RECIPE_NOT_FOUND', message: 'Recipe not found.' });
    // Owner-scoped privacy: a recipe with an owner is visible only to them.
    // Covers user-origin ingredient variants AND user-private AI drafts.
    // Soft-deleted rows are treated like "not found" for the user; the meal-
    // plan loader has its own path that bypasses this method when it needs
    // historical visibility.
    if (row.createdByUserId && row.createdByUserId !== userId) {
      throw new NotFoundException({ error: 'RECIPE_NOT_FOUND', message: 'Recipe not found.' });
    }
    if (row.deletedAt) {
      throw new NotFoundException({ error: 'RECIPE_NOT_FOUND', message: 'Recipe not found.' });
    }
    return {
      ...toRecipeDto(row, locale),
      // For its form: those set on it, the rest as its ingredients and titles suggest.
      traits: traitsOf(row, () =>
        proposeTraits(
          [row.title, ...row.translations.map((translation) => translation.title)],
          row.ingredients.map((line) => ({
            quantity: line.quantity,
            unit: line.unit,
            ingredient: line.ingredient,
          })),
        ),
      ),
    };
  }

  /**
   * List the requester's own non-deleted recipes — backs the "My Recipes" tab.
   * Includes recipes from `/recipes/drafts/from-prompt` (origin = ai), from
   * `/meal-plans/swap-ingredient/apply` (origin = swap) and those written or
   * edited by hand (origin = manual). Soft-deleted rows are excluded.
   */
  async listMine(
    userId: string,
    locale: Locale,
    paging: { page?: number; pageSize?: number } = {},
  ): Promise<MyRecipesPage> {
    const pageSize = Math.min(Math.max(paging.pageSize ?? DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
    const page = Math.max(paging.page ?? 1, 1);
    const where: Prisma.RecipeWhereInput = {
      createdByUserId: userId,
      deletedAt: null,
    };
    const [total, rows] = await Promise.all([
      this.prisma.recipe.count({ where }),
      this.prisma.recipe.findMany({
        where,
        include: {
          ingredients: {
            orderBy: { position: 'asc' },
            include: { ingredient: { include: translationsFor(locale) } },
          },
          ...translationsFor(locale),
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    // A draft of the curation queue names the personal recipes it was made from.
    const drafts = await this.prisma.recipeDraft.findMany({
      where: { sourceRecipeIds: { hasSome: rows.map((r) => r.id) } },
      select: { sourceRecipeIds: true },
    });
    const submitted = new Set(drafts.flatMap((draft) => draft.sourceRecipeIds));
    return {
      items: rows.map((r) => ({ ...toRecipeDto(r, locale), submitted: submitted.has(r.id) })),
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    };
  }

  /**
   * Soft-delete a user-owned recipe. Marks `deletedAt` so list queries hide
   * the row but planned-meal references stay valid (historical meals don't
   * break). Curated and seed rows can't be deleted by anyone — they're shared
   * infra. Idempotent: re-deleting a row already marked is a no-op.
   */
  async softDeleteMine(userId: string, id: string): Promise<void> {
    const row = await this.prisma.recipe.findUnique({
      where: { id },
      select: { id: true, createdByUserId: true, deletedAt: true, origin: true },
    });
    // Somebody else's own recipe is answered as one that is not there.
    if (!row || (row.createdByUserId !== null && row.createdByUserId !== userId)) {
      throw new NotFoundException({ error: 'RECIPE_NOT_FOUND', message: 'Recipe not found.' });
    }
    // A recipe of the catalogue is everybody's to read and nobody's to delete.
    if (row.createdByUserId === null) {
      throw new ForbiddenException({
        error: 'FORBIDDEN',
        message: 'A recipe of the catalogue cannot be deleted.',
      });
    }
    if (row.deletedAt) return;
    await this.prisma.recipe.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }
}

/** Pick the locale-matched translation row with EN fallback. The canonical
 *  English columns (`title`, `description`, `steps`, `name`) are the final
 *  fallback if no translation row exists at all (shouldn't happen post-seed,
 *  but the API must never return blank strings). */
function pickRecipe(
  locale: Locale,
  translations:
    { locale: string; title: string; description: string; steps: string[] }[] | undefined,
  fallback: { title: string; description: string; steps: string[] },
): { title: string; description: string; steps: string[] } {
  if (!translations || translations.length === 0) return fallback;
  const match =
    translations.find((t) => t.locale === locale) ?? translations.find((t) => t.locale === 'en');
  return match ?? fallback;
}

/** A recipe's title in `locale`, the English one where it has none in it, the canonical column where it has no translation at all. */
export function pickTitle(
  locale: Locale,
  translations: { locale: string; title: string }[] | undefined,
  fallback: string,
): string {
  if (!translations || translations.length === 0) return fallback;
  const match =
    translations.find((t) => t.locale === locale) ?? translations.find((t) => t.locale === 'en');
  return match?.title ?? fallback;
}

export function pickIngredient(
  locale: Locale,
  translations: { locale: string; name: string }[] | undefined,
  fallback: string,
): string {
  if (!translations || translations.length === 0) return fallback;
  const match =
    translations.find((t) => t.locale === locale) ?? translations.find((t) => t.locale === 'en');
  return match?.name ?? fallback;
}

/** One ingredient line of a recipe row, with what is needed to name and show it. */
export interface RecipeLine {
  ingredientId: string;
  quantity: number;
  unit: 'g' | 'ml' | 'piece';
  note: string | null;
  ingredient: DisplayedIngredient & {
    name: string;
    translations?: { locale: string; name: string }[];
    /** What a person's own plate of a shared dish reads a line's part from (`partOf`). */
    slug?: string | null;
    category?: string | null;
    proteinKind?: string | null;
  };
}

/**
 * The lines of a recipe in the amounts one planned meal takes: each scaled by
 * `factor` (the meal's servings over the recipe's; a line's own where the
 * lines of several plates are summed), exact and as it is shown. `rests` are
 * the rests of packs the meal finishes, by ingredient, in each ingredient's own
 * unit: the first line of the ingredient takes its rest on top, and says how
 * much of it that is. `shareOf` is the person's own plate of a dish both people
 * of a joint plan eat: how much of each line it holds against the recipe's
 * proportion, which the line is scaled by as well and says where it is not one.
 */
export function toPlannedIngredients(
  lines: readonly RecipeLine[],
  factor: number | ((line: RecipeLine) => number),
  locale: Locale,
  rests: ReadonlyMap<string, number> = new Map(),
  shareOf: (line: RecipeLine) => number = () => 1,
): PlannedIngredient[] {
  const given = new Set<string>();
  return lines.map((line) => {
    const share = shareOf(line);
    let quantity = line.quantity * (typeof factor === 'number' ? factor : factor(line)) * share;
    const canonical = given.has(line.ingredientId) ? undefined : rests.get(line.ingredientId);
    let rest: PlannedIngredient['rest'];
    if (canonical !== undefined && canonical > 0) {
      given.add(line.ingredientId);
      try {
        const inLine = convertUnit(
          canonical,
          line.ingredient.canonicalUnit,
          line.unit,
          line.ingredient,
        );
        quantity += inLine;
        rest = { quantity: inLine, display: displayAmount(inLine, line.unit, line.ingredient) };
      } catch (err) {
        if (!(err instanceof UnitConversionError)) throw err;
      }
    }
    return {
      ingredientId: line.ingredientId,
      name: pickIngredient(locale, line.ingredient.translations, line.ingredient.name),
      quantity,
      unit: line.unit,
      display: displayAmount(quantity, line.unit, line.ingredient),
      note: line.note,
      ...(rest ? { rest } : {}),
      ...(share !== 1 ? { share } : {}),
    };
  });
}

/** What is read of a recipe to tell what is drawn for its dish (`dishOf`), where nothing else of its lines is. */
export const DISH_FIELDS = {
  taste: true,
  form: true,
  starchBase: true,
  ingredients: {
    select: {
      quantity: true,
      unit: true,
      ingredient: {
        select: {
          slug: true,
          name: true,
          category: true,
          caloriesPer100: true,
          proteinPer100: true,
          proteinKind: true,
          canonicalUnit: true,
          gramsPerPiece: true,
          density: true,
        },
      },
    },
  },
} as const;

/** A recipe's line as far as what is drawn for its dish goes. */
interface DishLine {
  quantity: number;
  unit: Unit;
  ingredient: Omit<TraitsIngredient, 'slug'> & {
    slug?: string | null;
    proteinPer100: number;
    proteinKind?: string | null;
  };
}

/**
 * What is drawn for the dish of a stored recipe, by its traits as they are set on it or as they are proposed. Only the
 * title it was written under is read, never a translation: a reader gets those of their own language alone, and a dish is
 * drawn the same for every reader.
 */
export function dishOf(recipe: {
  title: string;
  taste: string | null;
  form: string | null;
  starchBase: string | null;
  ingredients: readonly DishLine[];
}): DishKind {
  const lines = recipe.ingredients.map(({ quantity, unit, ingredient }) => ({
    quantity,
    unit,
    ingredient: {
      ...ingredient,
      slug: ingredient.slug ?? null,
      proteinKind: ProteinKind.safeParse(ingredient.proteinKind).data ?? null,
    },
  }));
  return dishKindOf(
    recipe.title,
    traitsOf(recipe, () => proposeTraits([recipe.title], lines)),
    lines,
  );
}

/** Prisma recipe row (+ ingredients + translations) → shared Recipe contract. */
export function toRecipeDto(
  row: {
    id: string;
    title: string;
    description: string;
    servings: number;
    mealTypes: string[];
    dietTags: string[];
    steps: string[];
    prepMinutes: number;
    cookMinutes: number;
    difficulty: 'easy' | 'medium' | 'hard';
    cuisine: string | null;
    allergens: string[];
    origin: 'seed' | 'ai' | 'swap' | 'curated' | 'manual';
    modelAssisted: boolean;
    sourceUrl: string | null;
    sourceLicense: string | null;
    caloriesPerServing: number;
    proteinPerServing: number;
    fatPerServing: number;
    carbsPerServing: number;
    labelPerServing: unknown;
    taste: string | null;
    form: string | null;
    starchBase: string | null;
    translations?: { locale: string; title: string; description: string; steps: string[] }[];
    ingredients: (RecipeLine & DishLine)[];
  },
  locale: Locale,
): Recipe {
  const recipeText = pickRecipe(locale, row.translations, {
    title: row.title,
    description: row.description,
    steps: row.steps,
  });
  return {
    id: row.id,
    title: recipeText.title,
    description: recipeText.description,
    servings: row.servings,
    mealTypes: row.mealTypes as Recipe['mealTypes'],
    dietTags: row.dietTags as Recipe['dietTags'],
    ingredients: row.ingredients.map((i) => ({
      ingredientId: i.ingredientId,
      name: pickIngredient(locale, i.ingredient.translations, i.ingredient.name),
      quantity: i.quantity,
      unit: i.unit,
      display: displayAmount(i.quantity, i.unit, i.ingredient),
      note: i.note,
    })),
    steps: recipeText.steps,
    prepMinutes: row.prepMinutes,
    cookMinutes: row.cookMinutes,
    difficulty: row.difficulty,
    cuisine: Cuisine.safeParse(row.cuisine).data ?? null,
    allergens: row.allergens as Recipe['allergens'],
    nutritionPerServing: {
      calories: row.caloriesPerServing,
      protein: row.proteinPerServing,
      fat: row.fatPerServing,
      carbs: row.carbsPerServing,
    },
    labelPerServing: roundLabel(storedTotals(row.labelPerServing) ?? UNKNOWN_LABEL),
    origin: row.origin,
    // A recipe a model wrote says so by its origin; one of the user's that a model had a part in, by its flag.
    byModel: row.origin === 'ai' ? 'written' : row.modelAssisted ? 'changed' : null,
    source: row.sourceLicense === null ? null : { url: row.sourceUrl, license: row.sourceLicense },
    dish: dishOf(row),
  };
}
