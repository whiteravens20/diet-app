// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The recipes of this instance's own library, as the administrator reads and changes them: those shipped from the
 * curation queue, promoted from recipes users made, or restored from the instance's files.
 *
 * A change is written at once, on the terms of a ship (`../drafts/ship/library.ts`): the rules of every recipe, the
 * figures, allergens and diets worked out by the engine from what the recipe is made of, and a slug, an English title
 * and a making that belong to no other recipe. The recipe keeps its id, so every plan, favourite and set that holds it
 * holds the changed recipe, as after an update of the catalogue; the instance's files are written again after it.
 *
 * A recipe of the catalogue's data is not changed here: an update of the catalogue writes it again from the data.
 * The slug is never changed either: the instance's files know the recipe by it.
 */
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  Cuisine,
  DishTraits,
  Locale,
  type DietType,
  type LibraryRecipe,
  type LibraryRecipeListQuery,
  type LibraryRecipePage,
  type LibraryRecipePatch,
  type LibraryRecipeSaved,
  type MealType,
  type Unit,
} from '@diet-app/shared';
import { likeEscaped, searchWords } from '../../common/search-text.js';
import { servingColumns } from '../../engine/recipe-facts.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { RecipeProblem } from '../../recipes/recipe-rules.js';
import { draftTraitsOf } from '../drafts/draft-traits.js';
import { InstanceFilesService } from '../drafts/ship/instance-files.service.js';
import { assessForLibrary, writeToLibrary } from '../drafts/ship/library.js';
import type { ShippedRecipe } from '../drafts/ship/recipe-batches.writer.js';
import { shippableRecipe, type RecipeDraftContent } from '../drafts/ship/shippable.js';

type Tx = Prisma.TransactionClient;

/** The library's own recipes: shipped into this instance, nobody's own, neither deleted nor retired. */
const OWN = {
  origin: 'curated',
  createdByUserId: null,
  deletedAt: null,
  retiredAt: null,
} as const satisfies Prisma.RecipeWhereInput;

/** What a recipe is read with. */
const READ = {
  id: true,
  slug: true,
  title: true,
  description: true,
  steps: true,
  servings: true,
  mealTypes: true,
  prepMinutes: true,
  cookMinutes: true,
  difficulty: true,
  cuisine: true,
  taste: true,
  form: true,
  starchBase: true,
  caloriesPerServing: true,
  proteinPerServing: true,
  fatPerServing: true,
  carbsPerServing: true,
  allergens: true,
  dietTags: true,
  sourceUrl: true,
  sourceLicense: true,
  updatedAt: true,
  ingredients: {
    orderBy: { position: 'asc' },
    select: { quantity: true, unit: true, note: true, ingredient: { select: { slug: true } } },
  },
  translations: { select: { locale: true, title: true, description: true, steps: true } },
} as const satisfies Prisma.RecipeSelect;

type Row = Prisma.RecipeGetPayload<{ select: typeof READ }>;

/** The text of each language of a recipe: English from the recipe itself, every other one from its translation. */
interface Texts {
  locales: Locale[];
  titles: Partial<Record<Locale, string>>;
  descriptions: Partial<Record<Locale, string>>;
  steps: Partial<Record<Locale, string[]>>;
}

function textsOf(row: Row): Texts {
  const others = Locale.options.filter(
    (locale) => locale !== 'en' && row.translations.some((text) => text.locale === locale),
  );
  const texts: Texts = {
    locales: ['en', ...others],
    titles: { en: row.title },
    descriptions: { en: row.description },
    steps: { en: row.steps },
  };
  for (const locale of others) {
    const text = row.translations.find((translation) => translation.locale === locale)!;
    texts.titles[locale] = text.title;
    texts.descriptions[locale] = text.description;
    texts.steps[locale] = text.steps;
  }
  return texts;
}

function linesOf(row: Row): { slug: string; quantity: number; unit: Unit; note: string | null }[] {
  return row.ingredients.map((line) => ({
    slug: line.ingredient.slug ?? '',
    quantity: line.quantity,
    unit: line.unit,
    note: line.note,
  }));
}

const notFound = (): NotFoundException =>
  new NotFoundException({
    error: 'LIBRARY_RECIPE_NOT_FOUND',
    message: 'This instance has no recipe of its own with this id.',
  });

/** Content that breaks the rules of every recipe: each problem by its place and its rule, as a draft's edit is refused. */
function invalid(problems: RecipeProblem[]): BadRequestException {
  return new BadRequestException({
    error: 'LIBRARY_RECIPE_INVALID',
    message: `The recipe would break ${problems.length === 1 ? 'a rule' : `${problems.length} rules`}: ${problems.map((problem) => problem.message).join('; ')}.`,
    details: { problems },
  });
}

@Injectable()
export class LibraryRecipesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: InstanceFilesService,
  ) {}

  async list(query: LibraryRecipeListQuery): Promise<LibraryRecipePage> {
    const q = query.q?.trim();
    const where: Prisma.RecipeWhereInput = {
      ...OWN,
      // The words are found by their letters alone in a title or a description of any language (`searchText`), or in
      // the slug as typed.
      ...(q
        ? {
            OR: [
              { searchText: { contains: searchWords(q) } },
              { slug: { contains: likeEscaped(q), mode: 'insensitive' } },
              { translations: { some: { searchText: { contains: searchWords(q) } } } },
            ],
          }
        : {}),
    };
    // One after another, on one connection, as the panel's other figures are read.
    const total = await this.prisma.recipe.count({ where });
    const rows = await this.prisma.recipe.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: READ,
    });
    const plans = await this.plansHolding(rows.map((row) => row.id));
    return {
      items: rows.map((row) => toDto(row, plans.get(row.id) ?? 0)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async get(id: string): Promise<LibraryRecipe> {
    const row = await this.readOwn(this.prisma, id);
    const plans = await this.plansHolding([id]);
    return toDto(row, plans.get(id) ?? 0);
  }

  /**
   * Change a recipe of the library: what the patch sends is laid over the recipe, text language by language, and the
   * result is held to the terms of a ship. With `dryRun` the recipe is answered as it would be, and nothing is stored.
   */
  async edit(
    id: string,
    patch: LibraryRecipePatch,
    options: { dryRun: boolean },
  ): Promise<LibraryRecipeSaved> {
    const preview = await this.prisma.$transaction(
      async (tx) => {
        if (!options.dryRun) {
          // An update of the catalogue works every recipe's figures out again; it and an edit do not interleave.
          const [{ held }] = await tx.$queryRaw<{ held: boolean }[]>`
            SELECT pg_try_advisory_xact_lock(hashtext('catalogue-update')) AS "held"`;
          if (!held) {
            throw new ConflictException({
              error: 'UPDATE_IN_PROGRESS',
              message: 'An update of the catalogue is running; change the recipe once it is done.',
            });
          }
          await tx.$executeRaw`SELECT 1 FROM "Recipe" WHERE "id" = ${id} FOR UPDATE`;
        }
        const row = await this.readOwn(tx, id);
        const content = await this.contentOf(tx, row, patch);
        const assessed = await assessForLibrary(tx, content, { own: id });
        if (!assessed.ok) {
          throw new ConflictException({
            error: 'LIBRARY_RECIPE_REFUSED',
            message: `The recipe cannot take this shape in the library: ${assessed.reasons.join('; ')}.`,
            details: { reasons: assessed.reasons },
          });
        }
        if (options.dryRun) {
          const plans = await this.plansHolding([id]);
          return asRecipe(row, assessed.recipe.content, assessed.recipe.facts, plans.get(id) ?? 0);
        }
        await writeToLibrary(tx, assessed.recipe, id);
        return null;
      },
      { maxWait: 10_000, timeout: 30_000 },
    );
    if (preview) return { recipe: preview, filesError: null };
    // What changed is in the instance's files from now on.
    const files = await this.files.write();
    return { recipe: await this.get(id), filesError: files.error ?? null };
  }

  /** One recipe of the library's own; another of the catalogue's data is refused by name, anything else is not there. */
  private async readOwn(db: Tx | PrismaService, id: string): Promise<Row> {
    const row = await db.recipe.findFirst({ where: { id, ...OWN }, select: READ });
    if (row) return row;
    const other = await db.recipe.findUnique({
      where: { id },
      select: { origin: true, createdByUserId: true },
    });
    if (other?.origin === 'seed' && other.createdByUserId === null) {
      throw new ConflictException({
        error: 'LIBRARY_RECIPE_FROM_DATA',
        message:
          "This recipe comes from the catalogue's data, which an update writes again: it is changed in the data.",
      });
    }
    throw notFound();
  }

  /** The recipe as the patch leaves it, checked against the rules of every recipe, in the shape a ship writes. */
  private async contentOf(tx: Tx, row: Row, patch: LibraryRecipePatch): Promise<ShippedRecipe> {
    const texts = textsOf(row);
    const lines = linesOf(row);
    // A trait set by the patch; the others as the recipe is read, as set or as its food suggests. Each is taken by its
    // name: nothing of the request is spread into what the rules of a recipe read.
    const read = patch.traits
      ? await draftTraitsOf(tx, {
          id: row.id,
          titles: texts.titles,
          ingredientsJson: lines,
          taste: row.taste,
          form: row.form,
          starchBase: row.starchBase,
        })
      : null;
    const next: RecipeDraftContent = {
      slug: row.slug ?? '',
      titles: { ...texts.titles, ...patch.titles },
      descriptions: { ...texts.descriptions, ...patch.descriptions },
      steps: { ...texts.steps, ...patch.steps },
      locales: texts.locales,
      servings: patch.servings ?? row.servings,
      mealTypes: patch.mealTypes ?? row.mealTypes,
      prepMinutes: patch.prepMinutes ?? row.prepMinutes,
      cookMinutes: patch.cookMinutes ?? row.cookMinutes,
      difficulty: patch.difficulty ?? row.difficulty,
      cuisine: patch.cuisine === undefined ? row.cuisine : patch.cuisine,
      taste: patch.traits?.taste ?? read?.taste ?? row.taste,
      form: patch.traits?.form ?? read?.form ?? row.form,
      starchBase: patch.traits?.starchBase ?? read?.starchBase ?? row.starchBase,
      ingredientsJson: patch.ingredients ?? lines,
      provenanceUrl: row.sourceUrl,
      provenanceLicense: row.sourceLicense,
    };
    const shippable = shippableRecipe(next);
    if (!shippable.ok) throw invalid(shippable.problems);
    return shippable.content;
  }

  /** How many plans hold each of the recipes on any of their days. */
  private async plansHolding(ids: readonly string[]): Promise<Map<string, number>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.$queryRaw<{ recipeId: string; plans: bigint }[]>`
      SELECT m."recipeId", COUNT(DISTINCT d."planId") AS "plans"
      FROM "PlannedMeal" m JOIN "MealPlanDay" d ON d."id" = m."dayId"
      WHERE m."recipeId" IN (${Prisma.join(ids)})
      GROUP BY m."recipeId"`;
    return new Map(rows.map((row) => [row.recipeId, Number(row.plans)]));
  }
}

function toDto(row: Row, plans: number): LibraryRecipe {
  const texts = textsOf(row);
  return {
    id: row.id,
    slug: row.slug ?? '',
    locales: texts.locales,
    titles: texts.titles,
    descriptions: texts.descriptions,
    steps: texts.steps,
    servings: row.servings,
    mealTypes: row.mealTypes as MealType[],
    prepMinutes: row.prepMinutes,
    cookMinutes: row.cookMinutes,
    difficulty: row.difficulty,
    cuisine: Cuisine.safeParse(row.cuisine).data ?? null,
    traits:
      DishTraits.safeParse({ taste: row.taste, form: row.form, starchBase: row.starchBase }).data ??
      null,
    ingredients: linesOf(row),
    caloriesPerServing: row.caloriesPerServing,
    proteinPerServing: row.proteinPerServing,
    fatPerServing: row.fatPerServing,
    carbsPerServing: row.carbsPerServing,
    allergens: row.allergens,
    dietTags: row.dietTags as DietType[],
    source: row.sourceLicense
      ? { ...(row.sourceUrl ? { url: row.sourceUrl } : {}), license: row.sourceLicense }
      : null,
    plans,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The recipe as an edit would leave it: the content it would be written with and the figures the engine gave it. */
function asRecipe(
  row: Row,
  content: ShippedRecipe,
  facts: Parameters<typeof servingColumns>[0],
  plans: number,
): LibraryRecipe {
  const columns = servingColumns(facts);
  return {
    ...toDto(row, plans),
    titles: content.title,
    descriptions: content.description,
    steps: content.steps,
    servings: content.servings,
    mealTypes: content.mealTypes as MealType[],
    prepMinutes: content.prepMinutes,
    cookMinutes: content.cookMinutes,
    difficulty: content.difficulty,
    cuisine: content.cuisine ?? null,
    traits:
      DishTraits.safeParse({
        taste: content.taste,
        form: content.form,
        starchBase: content.starchBase,
      }).data ?? null,
    ingredients: content.ingredients.map((line) => ({ ...line, note: line.note ?? null })),
    caloriesPerServing: columns.caloriesPerServing,
    proteinPerServing: columns.proteinPerServing,
    fatPerServing: columns.fatPerServing,
    carbsPerServing: columns.carbsPerServing,
    allergens: facts.allergens,
    dietTags: facts.dietTags as DietType[],
  };
}
