// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Writes the curated data into the database. The same code runs from two
 * entry points:
 *
 *   - `prisma/seed.ts` (CLI), for `npm run db:seed` on a fresh database;
 *   - `POST /api/admin/db/update`, the in-app "Update database" action.
 *
 * Three rules hold for both.
 *
 * The data is read and checked in full before the first write (`loadCatalogue`),
 * and everything is written in one transaction: an update either lands whole or
 * leaves the database as it was.
 *
 * Rows are matched by slug and updated in place, so an id never changes. User
 * data points at catalogue rows by id (pantry rows, avoided and favourite
 * ingredients, planned meals, favourites, favourite sets), and none of it may
 * be lost or left pointing at nothing because the catalogue was refreshed.
 *
 * A row the data no longer carries is deleted only when nothing refers to it.
 * Otherwise it is retired: hidden from search and from every candidate pool,
 * still there for whatever uses it. Where the file of a food import is not
 * there at all (a new server, a database restored beside an empty volume), it
 * says nothing of the foods an import brought before: they stay, but for the
 * products under a brand, which an import takes no more.
 *
 * Nutrition and allergens are always recomputed from the ingredient table;
 * recipes never carry hand-authored values.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import {
  RECIPE_DIET_TAGS,
  RECIPE_LIMITS,
  type Allergen,
  type DietType,
  type LabelTotals,
  type Unit,
} from '@diet-app/shared';
import { sameTotals, storedTotals } from '../../engine/label-totals.js';
import { allergensOf, recipeFacts, servingColumns } from '../../engine/recipe-facts.js';
import { UnitConversionError } from '../../engine/units.js';
import { forgetUndosOf, underLeftovers } from '../../recipes/removed-recipes.js';
import { computeFingerprint } from '../drafts/fingerprint.js';
import { sameName } from '../drafts/ship/ingredient-overrides.writer.js';
import { isBranded } from '../usda/brands.js';
import { asNamedToday } from '../usda/classify.js';
import { asLocaleMap, en, loadCatalogue, slugify, type Catalogue } from './catalogue.js';
import { fillEntryLabels } from './entry-labels.js';
import { resolveDataDir } from './data-hash.js';
import { MOVABLE, moveUses, UnitsStandInTheWay, type MovedUses } from './move-uses.js';

type Db = Prisma.TransactionClient;

/**
 * Hold the catalogue until the transaction ends. An update of the catalogue
 * and a restore of the instance's own files each take this, so that the one
 * does not read what the other has half written.
 */
export async function holdCatalogue(tx: Db): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('catalogue-update'))`;
}

/** A whole catalogue is a few thousand statements; the default five seconds is not enough. */
const TRANSACTION = { timeout: 300_000, maxWait: 30_000 } as const;

export interface SeedCounts {
  ingredients: number;
  recipes: number;
  anchorRecipes: number;
  shippedRecipes: number;
  substitutions: number;
}

export interface UpdateResult extends SeedCounts {
  /** Rows the data dropped and nothing referred to. */
  deletedRecipes: number;
  deletedIngredients: number;
  /** Rows the data dropped while user data still refers to them: kept, hidden. */
  retiredRecipes: number;
  retiredIngredients: number;
  /** Foods of an import whose uses moved to the curated ingredient that is that food. */
  movedToSuccessors: number;
  /** Foods an import brought before that were kept, its file not being there. */
  keptImported: number;
  /** The slugs of the ingredients that were deleted: whatever else is kept of them goes too. */
  deletedSlugs: string[];
  /** Profiles whose preferences or favourite sets pointed at rows that no longer exist. */
  repairedProfiles: number;
  hash: string;
  seededAt: Date;
}

export interface SeedProgress {
  stage: string;
  current?: number;
  total?: number;
}

export type ProgressCallback = (p: SeedProgress) => void;

/**
 * Load the curated data into the database: create what is missing, update what
 * exists, delete nothing. Used on a fresh database and by the tests.
 */
export async function runSeed(
  prisma: PrismaClient,
  dir: string = resolveDataDir(),
  log: (msg: string) => void = console.log,
  onProgress: ProgressCallback = () => {},
): Promise<SeedCounts> {
  const catalogue = loadCatalogue(dir);
  return prisma.$transaction((tx) => applyCatalogue(tx, catalogue, log, onProgress), TRANSACTION);
}

/** Why a retired ingredient was not replaced. */
export class ReplaceRefused extends Error {
  constructor(
    readonly code:
      'INGREDIENT_NOT_RETIRED' | 'REPLACEMENT_NOT_IN_CATALOGUE' | 'UNITS_STAND_IN_THE_WAY',
    readonly units: string[] = [],
  ) {
    super(code);
  }
}

/** What replacing a retired ingredient did. */
export interface Replaced extends MovedUses {
  /** The slug of the retired ingredient where it was deleted, nothing using it any more; null where it stays. */
  deletedSlug: string | null;
  /** Recipes outside the seed whose figures changed with it. */
  recomputedRecipes: number;
}

/**
 * The administrator's replacement of a retired ingredient by one of the
 * catalogue: what uses it moves over (see `moveUses`), what is worked out from
 * the ingredients of recipes outside the seed is worked out again, and the
 * retired ingredient goes once nothing uses it. Throws `ReplaceRefused`, with
 * nothing written.
 */
export async function replaceIngredient(
  prisma: PrismaClient,
  retiredId: string,
  replacementId: string,
): Promise<Replaced> {
  return prisma.$transaction(async (tx) => {
    await holdCatalogue(tx);
    const retired = await tx.ingredient.findUnique({
      where: { id: retiredId },
      select: { ...MOVABLE, retiredAt: true },
    });
    if (!retired || retired.retiredAt === null) throw new ReplaceRefused('INGREDIENT_NOT_RETIRED');
    const replacement = await tx.ingredient.findUnique({
      where: { id: replacementId },
      select: { ...MOVABLE, retiredAt: true },
    });
    if (!replacement?.slug || replacement.retiredAt !== null || replacement.id === retired.id)
      throw new ReplaceRefused('REPLACEMENT_NOT_IN_CATALOGUE');

    let moved: MovedUses;
    try {
      moved = await moveUses(tx, retired, { ...replacement, slug: replacement.slug });
    } catch (err) {
      if (err instanceof UnitsStandInTheWay)
        throw new ReplaceRefused('UNITS_STAND_IN_THE_WAY', err.units);
      throw err;
    }
    const stillUsed =
      (await tx.recipeIngredient.count({ where: { ingredientId: retired.id } })) > 0 ||
      (await tx.inventoryItem.count({ where: { ingredientId: retired.id } })) > 0;
    if (!stillUsed) await tx.ingredient.delete({ where: { id: retired.id } });
    const recomputedRecipes = await recomputeDerivedRecipes(tx);
    await recountDraftDiets(tx);
    await repairDanglingReferences(tx);
    return { ...moved, deletedSlug: stillUsed ? null : retired.slug, recomputedRecipes };
  }, TRANSACTION);
}

/**
 * The admin "Update database" action: bring the catalogue in line with the
 * curated data, retire what the data dropped, and recompute what depends on it.
 */
export async function updateDatabase(
  prisma: PrismaClient,
  dir: string = resolveDataDir(),
  log: (msg: string) => void = console.log,
  onProgress: ProgressCallback = () => {},
): Promise<UpdateResult> {
  // Throws before anything is written when a file is missing, malformed or
  // inconsistent with the others.
  const catalogue = loadCatalogue(dir);

  return prisma.$transaction(async (tx) => {
    // One catalogue update at a time, across every API process.
    await holdCatalogue(tx);

    const counts = await applyCatalogue(tx, catalogue, log, onProgress);

    onProgress({ stage: 'retire' });
    const recipes = await retireRecipes(tx, catalogue);
    log(
      `Recipes the data dropped: ${recipes.deleted} deleted, ${recipes.retired} retired (still in use).`,
    );
    const moved = await moveToSuccessors(tx, catalogue, log);
    const ingredients = await retireIngredients(tx, catalogue);
    log(
      `Ingredients the data dropped: ${ingredients.deleted.length} deleted, ${ingredients.retired} retired (still in use).`,
    );
    if (ingredients.keptImported > 0)
      log(
        `There is no file of a food import: the ${ingredients.keptImported} food(s) an import brought before stay.`,
      );

    onProgress({ stage: 'recompute' });
    const recomputed = await recomputeDerivedRecipes(tx);
    if (recomputed > 0)
      log(
        `Recomputed what is derived from the ingredients of ${recomputed} recipe(s) outside the seed.`,
      );
    const recountedDrafts = await recountDraftDiets(tx);
    if (recountedDrafts > 0)
      log(`Worked out again the diets of ${recountedDrafts} recipe draft(s) not shipped yet.`);

    const filledEntries = await fillEntryLabels(tx);
    if (filledEntries > 0)
      log(
        `Filled in the fibre, sugars, salt and saturated fat of ${filledEntries} diary entr${filledEntries === 1 ? 'y' : 'ies'} written before the catalogue held them.`,
      );

    const repairedProfiles = await repairDanglingReferences(tx);
    if (repairedProfiles > 0)
      log(`Removed references to rows that no longer exist from ${repairedProfiles} profile(s).`);

    const seededAt = new Date();
    const meta = {
      hash: catalogue.state.hash,
      seededAt,
      ingredients: counts.ingredients,
      recipes: counts.recipes,
      substitutions: counts.substitutions,
    };
    await tx.seedMeta.upsert({
      where: { key: 'data' },
      create: { key: 'data', ...meta },
      update: meta,
    });

    return {
      ...counts,
      deletedRecipes: recipes.deleted,
      deletedIngredients: ingredients.deleted.length,
      retiredRecipes: recipes.retired,
      retiredIngredients: ingredients.retired,
      movedToSuccessors: moved,
      keptImported: ingredients.keptImported,
      deletedSlugs: ingredients.deleted,
      repairedProfiles,
      hash: catalogue.state.hash,
      seededAt,
    };
  }, TRANSACTION);
}

async function applyCatalogue(
  db: Db,
  catalogue: Catalogue,
  log: (msg: string) => void,
  onProgress: ProgressCallback,
): Promise<SeedCounts> {
  const ingredientIds = await applyIngredients(db, catalogue, log, onProgress);
  const others = await readOtherImportedToday(db, ingredientIds);
  // A food that stays without the file of its import takes the names of the data as before.
  const staying = importFileThere(catalogue) ? [] : others;
  await applyNameOverrides(
    db,
    catalogue,
    new Map([
      ...staying.flatMap((row) => (row.slug ? [[row.slug, row.id] as const] : [])),
      ...ingredientIds,
    ]),
    log,
  );
  await applyRecipes(db, catalogue, ingredientIds, log, onProgress);

  log('Seeding substitution rules…');
  onProgress({ stage: 'substitutions' });
  const kept: string[] = [];
  for (const sub of catalogue.substitutions) {
    const fromIngredientId = ingredientIds.get(sub.from)!;
    const toIngredientId = ingredientIds.get(sub.to)!;
    const rule = await db.substitutionRule.upsert({
      where: { fromIngredientId_toIngredientId: { fromIngredientId, toIngredientId } },
      create: { fromIngredientId, toIngredientId },
      update: {},
    });
    kept.push(rule.id);
  }
  await db.substitutionRule.deleteMany({ where: { id: { notIn: kept } } });

  return {
    ingredients: catalogue.ingredients.length,
    recipes: catalogue.recipes.length,
    anchorRecipes: catalogue.anchorRecipes,
    shippedRecipes: catalogue.recipes.length - catalogue.anchorRecipes,
    substitutions: catalogue.substitutions.length,
  };
}

/** The tag of a food that an import brought (`usda/importer.ts`). */
const IMPORTED_TAG = 'usda-imported';

/** Whether the file a food import writes is there, and so says which foods it brings. */
const importFileThere = (catalogue: Catalogue): boolean =>
  catalogue.state.files.some((file) => file.name === 'ingredients.generated.json' && file.present);

/**
 * The foods of an import that this run did not write, staying without its file or retired while recipes still use them:
 * they too get the allergens and lose the diets their names decide (`usda/classify.ts`), so that what is worked out of a
 * recipe made with one is right.
 */
async function readOtherImportedToday(
  db: Db,
  written: ReadonlyMap<string, string>,
): Promise<{ id: string; slug: string | null }[]> {
  const others = await db.ingredient.findMany({
    where: { tags: { has: IMPORTED_TAG }, id: { notIn: [...written.values()] } },
    select: { id: true, slug: true, name: true, allergens: true, dietCompatibility: true },
  });
  for (const row of others) {
    const { allergens, dietCompatibility } = asNamedToday(
      {
        allergens: row.allergens as Allergen[],
        dietCompatibility: row.dietCompatibility as DietType[],
      },
      row.name,
    );
    if (
      allergens.length !== row.allergens.length ||
      dietCompatibility.length !== row.dietCompatibility.length
    )
      await db.ingredient.update({
        where: { id: row.id },
        data: { allergens, dietCompatibility },
      });
  }
  return others;
}

/** Create or update every ingredient of the data. Returns their ids by slug. */
async function applyIngredients(
  db: Db,
  catalogue: Catalogue,
  log: (msg: string) => void,
  onProgress: ProgressCallback,
): Promise<Map<string, string>> {
  log(`Seeding ${catalogue.ingredients.length} ingredients…`);
  onProgress({ stage: 'ingredients', current: 0, total: catalogue.ingredients.length });

  const existing = await db.ingredient.findMany({ select: { id: true, slug: true, name: true } });
  const existingBySlug = new Map(
    existing.filter((row) => row.slug).map((row) => [row.slug!, row.id]),
  );
  // A row written before slugs existed is recognised by its English name, once.
  const unslugged = new Map(existing.filter((row) => !row.slug).map((row) => [row.name, row.id]));

  const ids = new Map<string, string>();
  let done = 0;
  for (const ing of catalogue.ingredients) {
    const names = asLocaleMap(ing.name);
    const storage = ing.storageHint ? asLocaleMap(ing.storageHint) : null;
    // Every structural field is written on update as well as on create, so a
    // corrected allergen, diet, unit or conversion factor reaches the database.
    const fields = {
      slug: ing.slug,
      // The English name is kept on the row for queries that do not join the
      // translations.
      name: ing.enName,
      category: ing.category,
      canonicalUnit: ing.canonicalUnit,
      caloriesPer100: ing.caloriesPer100,
      proteinPer100: ing.proteinPer100,
      fatPer100: ing.fatPer100,
      carbsPer100: ing.carbsPer100,
      fiberPer100: ing.fiberPer100 ?? null,
      sugarsPer100: ing.sugarsPer100 ?? null,
      saltPer100: ing.saltPer100 ?? null,
      saturatedFatPer100: ing.saturatedFatPer100 ?? null,
      gramsPerPiece: ing.gramsPerPiece ?? null,
      density: ing.density ?? null,
      displayUnit: ing.displayUnit ?? null,
      perTeaspoon: ing.perTeaspoon ?? null,
      proteinKind: ing.proteinKind ?? null,
      allergens: ing.allergens,
      dietCompatibility: ing.dietCompatibility,
      tags: ing.tags,
      packSize: ing.packSize ?? null,
      perishable: ing.perishable ?? false,
      keepDays: ing.keepDays ?? null,
      storageHint: storage?.en ?? null,
      // Written once every ingredient has its id, below.
      kin: [],
      retiredAt: null,
    };
    const id = existingBySlug.get(ing.slug) ?? unslugged.get(ing.enName);
    if (id) {
      await db.ingredient.update({ where: { id }, data: fields });
      ids.set(ing.slug, id);
    } else {
      const created = await db.ingredient.create({ data: fields });
      ids.set(ing.slug, created.id);
    }

    // Names an operator approved or a model wrote outrank the curated file:
    // only the curated rows are replaced, and never over a locale that has one
    // of the others.
    const ingredientId = ids.get(ing.slug)!;
    const outranking = await db.ingredientTranslation.findMany({
      where: { ingredientId, source: { not: 'CURATED_JSON' } },
      select: { locale: true },
    });
    const taken = new Set(outranking.map((row) => row.locale));
    await db.ingredientTranslation.deleteMany({ where: { ingredientId, source: 'CURATED_JSON' } });
    for (const [locale, name] of Object.entries(names)) {
      if (taken.has(locale)) continue;
      await db.ingredientTranslation.create({
        data: {
          ingredientId,
          locale,
          name,
          storageHint: storage?.[locale] ?? null,
          source: 'CURATED_JSON',
        },
      });
    }

    done += 1;
    if (done % 100 === 0 || done === catalogue.ingredients.length) {
      onProgress({ stage: 'ingredients', current: done, total: catalogue.ingredients.length });
    }
  }
  // Each one's kin by id, now that every ingredient has one.
  for (const ing of catalogue.ingredients) {
    if (!ing.kin?.length) continue;
    await db.ingredient.update({
      where: { id: ids.get(ing.slug)! },
      data: { kin: ing.kin.flatMap((slug) => (ids.has(slug) ? [ids.get(slug)!] : [])) },
    });
  }
  return ids;
}

/**
 * The friendly names the data gives ingredients (`ingredient-overrides.json`),
 * on top of those of the ingredient files, and stored as the data's like them:
 * a name people approved on this instance outranks them.
 */
async function applyNameOverrides(
  db: Db,
  catalogue: Catalogue,
  ingredientIds: Map<string, string>,
  log: (msg: string) => void,
): Promise<void> {
  const entries = Object.entries(catalogue.overrides);
  if (entries.length === 0) return;
  let applied = 0;
  for (const [slug, entry] of entries) {
    const ingredientId = ingredientIds.get(slug);
    if (!ingredientId) continue;
    const approved = new Map(
      (
        await db.ingredientTranslation.findMany({
          where: { ingredientId, source: 'MANUAL' },
          select: { locale: true, name: true, storageHint: true },
        })
      ).map((row) => [row.locale, row]),
    );
    for (const [locale, name] of Object.entries(entry.name)) {
      const storageHint =
        (entry.storageHint as Record<string, string> | undefined)?.[locale] ?? null;
      const mine = approved.get(locale);
      // The same from both is the data's: it goes on following the data.
      if (mine && !sameName(mine, { name, storageHint })) continue;
      await db.ingredientTranslation.upsert({
        where: { ingredientId_locale: { ingredientId, locale } },
        create: { ingredientId, locale, name, storageHint, source: 'CURATED_JSON' },
        update: { name, storageHint, source: 'CURATED_JSON' },
      });
    }
    applied += 1;
  }
  log(
    `Ingredient name overrides: ${applied} applied, ${entries.length - applied} for unknown slugs skipped.`,
  );
}

async function applyRecipes(
  db: Db,
  catalogue: Catalogue,
  ingredientIds: Map<string, string>,
  log: (msg: string) => void,
  onProgress: ProgressCallback,
): Promise<void> {
  const shipped = catalogue.recipes.length - catalogue.anchorRecipes;
  log(
    `Seeding recipes (nutrition computed from the ingredient table): ${catalogue.anchorRecipes} anchor + ${shipped} shipped…`,
  );
  onProgress({ stage: 'recipes', current: 0, total: catalogue.recipes.length });

  // Only rows the seed owns are matched: a personal recipe, or one this
  // instance added, that happens to share a title is never overwritten.
  const existing = await db.recipe.findMany({
    where: { origin: 'seed' },
    select: { id: true, slug: true, title: true },
  });
  const existingBySlug = new Map(
    existing.filter((row) => row.slug).map((row) => [row.slug!, row.id]),
  );
  const unslugged = new Map(existing.filter((row) => !row.slug).map((row) => [row.title, row.id]));

  // A slug is one recipe's. Where the data now uses a slug that a recipe of
  // this instance holds, the two are told apart by what they are made of: the
  // same making is the same recipe, which becomes the data's and keeps its
  // id; another making keeps its row and gets another slug, by which the
  // instance's files go on knowing it.
  const held = await db.recipe.findMany({
    where: {
      slug: { in: catalogue.recipes.map((recipe) => recipe.slug) },
      origin: { not: 'seed' },
    },
    select: { id: true, slug: true, fingerprint: true, createdByUserId: true },
  });
  const heldBySlug = new Map(held.map((row) => [row.slug!, row]));
  const ofTheData = new Set(catalogue.recipes.map((recipe) => recipe.slug));
  let adopted = 0;
  let renamed = 0;
  // One of the instance's library that gave its slug up to an earlier update was left without any.
  const unnamed = await db.recipe.findMany({
    where: { slug: null, origin: 'curated', createdByUserId: null },
    select: { id: true, title: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  for (const row of unnamed)
    await db.recipe.update({
      where: { id: row.id },
      data: { slug: await freeSlug(db, slugify(row.title), ofTheData) },
    });

  let done = 0;
  for (const recipe of catalogue.recipes) {
    const { seed } = recipe;
    const titles = asLocaleMap(seed.title);
    const descriptions = asLocaleMap(seed.description);
    const steps = asLocaleMap(seed.steps);
    const fields = {
      slug: recipe.slug,
      title: en(seed.title),
      description: en(seed.description),
      steps: en(seed.steps),
      servings: seed.servings,
      mealTypes: seed.mealTypes,
      dietTags: recipe.dietTags,
      prepMinutes: seed.prepMinutes,
      cookMinutes: seed.cookMinutes,
      difficulty: seed.difficulty,
      cuisine: seed.cuisine ?? null,
      ...recipe.traits,
      sourceUrl: seed.source?.url ?? null,
      sourceLicense: seed.source?.license ?? null,
      allergens: recipe.allergens,
      // What a personal recipe is compared with: one that turns out to be this
      // recipe is not written a second time.
      fingerprint: computeFingerprint({
        ingredients: recipe.lines,
        mealTypes: seed.mealTypes,
        servings: seed.servings,
      }),
      caloriesPerServing: recipe.nutrition.calories,
      proteinPerServing: recipe.nutrition.protein,
      fatPerServing: recipe.nutrition.fat,
      carbsPerServing: recipe.nutrition.carbs,
      labelPerServing: recipe.labelPerServing,
      retiredAt: null,
    };
    const lines = recipe.lines.map((line) => ({
      ingredientId: ingredientIds.get(line.slug)!,
      quantity: line.quantity,
      unit: line.unit,
      note: line.note ?? null,
    }));

    let id = existingBySlug.get(recipe.slug) ?? unslugged.get(fields.title);
    const holder = heldBySlug.get(recipe.slug);
    if (
      holder &&
      !id &&
      holder.createdByUserId === null &&
      holder.fingerprint === fields.fingerprint
    ) {
      id = holder.id;
      adopted += 1;
    } else if (holder) {
      await db.recipe.update({
        where: { id: holder.id },
        data: { slug: await freeSlug(db, recipe.slug, ofTheData) },
      });
      renamed += 1;
    }
    if (id) {
      await db.recipe.update({
        where: { id },
        data: {
          ...fields,
          origin: 'seed',
          ingredients: {
            deleteMany: {},
            create: lines.map((line, position) => ({ ...line, position })),
          },
        },
      });
    } else {
      id = (
        await db.recipe.create({
          data: {
            ...fields,
            origin: 'seed',
            ingredients: { create: lines.map((line, position) => ({ ...line, position })) },
          },
        })
      ).id;
    }

    const outranking = await db.recipeTranslation.findMany({
      where: { recipeId: id, source: { not: 'CURATED_JSON' } },
      select: { locale: true },
    });
    const taken = new Set(outranking.map((row) => row.locale));
    await db.recipeTranslation.deleteMany({ where: { recipeId: id, source: 'CURATED_JSON' } });
    for (const locale of Object.keys(titles)) {
      if (taken.has(locale)) continue;
      await db.recipeTranslation.create({
        data: {
          recipeId: id,
          locale,
          title: titles[locale]!,
          description: descriptions[locale] ?? descriptions.en!,
          steps: steps[locale] ?? steps.en!,
          source: 'CURATED_JSON',
        },
      });
    }

    done += 1;
    if (done % 50 === 0 || done === catalogue.recipes.length) {
      onProgress({ stage: 'recipes', current: done, total: catalogue.recipes.length });
    }
  }
  if (adopted > 0)
    log(
      `${adopted} recipe(s) this instance added are in the data now, made the same way: they are the data's from here on.`,
    );
  if (renamed > 0)
    log(
      `${renamed} recipe(s) this instance added got another slug, the data now using theirs for another recipe; they stay in the library.`,
    );
}

/** `base`, or `base` with the first number from 2 on, that no recipe has and `taken` does not hold. */
async function freeSlug(db: Db, base: string, taken: ReadonlySet<string>): Promise<string> {
  for (let number = 1; ; number += 1) {
    const end = number === 1 ? '' : `-${number}`;
    const slug = `${base.slice(0, RECIPE_LIMITS.slug - end.length)}${end}`;
    if (taken.has(slug)) continue;
    if (!(await db.recipe.findUnique({ where: { slug }, select: { id: true } }))) return slug;
  }
}

/**
 * Seed recipes the data no longer carries. One that a plan, a favourite or a
 * favourite set still uses is retired; the rest are deleted, and a change of a
 * plan that took one of them off can no longer be undone.
 */
async function retireRecipes(
  db: Db,
  catalogue: Catalogue,
): Promise<{ deleted: number; retired: number }> {
  const live = new Set(catalogue.recipes.map((recipe) => recipe.slug));
  const seeded = await db.recipe.findMany({
    where: { origin: 'seed' },
    select: { id: true, slug: true, _count: { select: { plannedMeals: true, favorites: true } } },
  });
  const dropped = seeded.filter((row) => !row.slug || !live.has(row.slug));
  if (dropped.length === 0) return { deleted: 0, retired: 0 };

  const inSets = new Set<string>();
  for (const set of await db.favoriteSet.findMany({ select: { slots: true } })) {
    for (const recipeId of recipeIdsOf(set.slots)) inSets.add(recipeId);
  }

  const replaced = await underLeftovers(
    db,
    dropped.map((row) => row.id),
  );
  const inUse = dropped.filter(
    (row) =>
      row._count.plannedMeals > 0 ||
      row._count.favorites > 0 ||
      inSets.has(row.id) ||
      replaced.has(row.id),
  );
  const unused = dropped.filter((row) => !inUse.includes(row));
  await db.recipe.updateMany({
    where: { id: { in: inUse.map((row) => row.id) }, retiredAt: null },
    data: { retiredAt: new Date() },
  });
  const gone = unused.map((row) => row.id);
  await forgetUndosOf(db, gone);
  await db.recipe.deleteMany({ where: { id: { in: gone } } });
  return { deleted: gone.length, retired: inUse.length };
}

/** The slugs the drafts not shipped yet name in their ingredient lines. */
async function slugsOfDrafts(db: Db): Promise<Set<string>> {
  const drafts = await db.recipeDraft.findMany({
    where: { status: { not: 'SHIPPED' } },
    select: { ingredientsJson: true },
  });
  return new Set(
    drafts.flatMap((draft) =>
      (draft.ingredientsJson as unknown as { slug: string }[]).map((line) => line.slug),
    ),
  );
}

/**
 * A food of an import that a curated ingredient is (its `importedAs`): what
 * uses it moves to the curated one, so that the step after deletes it, unused.
 * One whose amounts the curated ingredient cannot be weighed in stays, retired,
 * for the administrator to replace. Returns how many foods moved.
 */
async function moveToSuccessors(
  db: Db,
  catalogue: Catalogue,
  log: (msg: string) => void,
): Promise<number> {
  if (catalogue.successors.size === 0) return 0;
  const imported = await db.ingredient.findMany({
    where: { slug: { in: [...catalogue.successors.keys()] } },
    select: MOVABLE,
  });
  let moved = 0;
  for (const food of imported) {
    const successor = await db.ingredient.findFirst({
      where: { slug: catalogue.successors.get(food.slug!)!, retiredAt: null },
      select: MOVABLE,
    });
    if (!successor?.slug) continue;
    try {
      await moveUses(db, food, { ...successor, slug: successor.slug });
      moved += 1;
    } catch (err) {
      if (!(err instanceof UnitsStandInTheWay)) throw err;
      log(`"${food.slug}" stays, retired: "${successor.slug}" ${err.message}.`);
    }
  }
  if (moved > 0) log(`Moved what used ${moved} food(s) of an import to the curated ingredient.`);
  return moved;
}

/** The lists of a profile that name ingredients by their ids alone, without a foreign key. */
const NAMED_BY_A_PROFILE = {
  favoriteIngredientIds: true,
  excludedIngredientIds: true,
  dislikedIngredientIds: true,
} as const satisfies Prisma.ProfilePreferenceSelect;

/**
 * Ingredients the data no longer carries. One that a recipe, a pantry row, a
 * preference, a shopping list or a draft still uses is retired; the rest are
 * deleted.
 *
 * Without the file of a food import the data does not say that the foods an
 * import brought are gone, only that nobody ran one here: they are kept. One
 * that a curated ingredient is (its `importedAs`) goes all the same, its uses
 * having moved, and so does a product under a brand.
 */
async function retireIngredients(
  db: Db,
  catalogue: Catalogue,
): Promise<{ deleted: string[]; retired: number; keptImported: number }> {
  const live = new Set(catalogue.ingredients.map((ingredient) => ingredient.slug));
  const all = await db.ingredient.findMany({
    select: {
      id: true,
      slug: true,
      name: true,
      tags: true,
      _count: { select: { recipeIngredients: true, inventoryItems: true } },
    },
  });
  const gone = all.filter((row) => !row.slug || !live.has(row.slug));
  const saysOfImported = importFileThere(catalogue);
  const kept = gone.filter(
    (row) =>
      !saysOfImported &&
      row.slug !== null &&
      row.tags.includes(IMPORTED_TAG) &&
      !catalogue.successors.has(row.slug) &&
      !isBranded(row.name),
  );
  const dropped = gone.filter((row) => !kept.includes(row));
  if (dropped.length === 0) return { deleted: [], retired: 0, keptImported: kept.length };

  const referenced = new Set<string>();
  for (const named of await db.profilePreference.findMany({ select: NAMED_BY_A_PROFILE }))
    for (const id of Object.values(named).flat()) referenced.add(id);
  for (const item of await db.shoppingListItem.findMany({
    distinct: ['ingredientId'],
    select: { ingredientId: true },
  })) {
    referenced.add(item.ingredientId);
  }
  // A draft not shipped yet names its ingredients by slug: one it names is kept, for it to be moved to another.
  const drafted = await slugsOfDrafts(db);

  const inUse = dropped.filter(
    (row) =>
      row._count.recipeIngredients > 0 ||
      row._count.inventoryItems > 0 ||
      referenced.has(row.id) ||
      (row.slug !== null && drafted.has(row.slug)),
  );
  const unused = dropped.filter((row) => !inUse.includes(row));
  await db.ingredient.updateMany({
    where: { id: { in: inUse.map((row) => row.id) }, retiredAt: null },
    data: { retiredAt: new Date() },
  });
  await db.ingredient.deleteMany({ where: { id: { in: unused.map((row) => row.id) } } });
  return {
    deleted: unused.flatMap((row) => row.slug ?? []),
    retired: inUse.length,
    keptImported: kept.length,
  };
}

/**
 * Recipes the seed does not own (personal, AI-drafted, promoted) store their
 * nutrition, allergens, diets and fingerprint too. After the ingredient table
 * changed, bring them back in line with it. Returns how many rows changed.
 */
async function recomputeDerivedRecipes(db: Db): Promise<number> {
  const recipes = await db.recipe.findMany({
    where: { origin: { not: 'seed' } },
    include: { ingredients: { orderBy: { position: 'asc' }, include: { ingredient: true } } },
    // The order decides which of two identical recipes of one owner keeps the
    // fingerprint: one that is not deleted, then the older.
    orderBy: [{ deletedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }, { id: 'asc' }],
  });

  const fingerprints = new Map<string, string | null>();
  const taken = new Set<string>();
  for (const recipe of recipes) {
    const lines = recipe.ingredients.map((line) => ({
      slug: line.ingredient.slug,
      quantity: line.quantity,
      unit: line.unit,
    }));
    const named = lines.filter(
      (line): line is typeof line & { slug: string } => line.slug !== null,
    );
    let fingerprint =
      lines.length > 0 && named.length === lines.length
        ? computeFingerprint({
            ingredients: named,
            mealTypes: recipe.mealTypes,
            servings: recipe.servings,
          })
        : null;
    // One owner holds a fingerprint once. A second recipe of theirs with the
    // same content keeps none: it stays theirs, it is just not recognised.
    if (fingerprint && recipe.createdByUserId) {
      const key = `${recipe.createdByUserId}:${fingerprint}`;
      if (taken.has(key)) fingerprint = null;
      else taken.add(key);
    }
    fingerprints.set(recipe.id, fingerprint);
  }
  // Cleared first, so that no row waits for a value another row still holds.
  const moved = recipes.filter(
    (recipe) => recipe.fingerprint !== null && recipe.fingerprint !== fingerprints.get(recipe.id),
  );
  await db.recipe.updateMany({
    where: { id: { in: moved.map((recipe) => recipe.id) } },
    data: { fingerprint: null },
  });

  let changed = 0;
  for (const recipe of recipes) {
    const lines = recipe.ingredients.map((line) => ({
      quantity: line.quantity,
      unit: line.unit,
      ingredient: line.ingredient,
    }));
    const servings = Math.max(1, recipe.servings);
    const fingerprint = fingerprints.get(recipe.id) ?? null;
    let next: Pick<
      typeof recipe,
      | 'caloriesPerServing'
      | 'proteinPerServing'
      | 'fatPerServing'
      | 'carbsPerServing'
      | 'allergens'
      | 'dietTags'
    > & { labelPerServing?: LabelTotals };
    const storedLabel = storedTotals(recipe.labelPerServing);
    try {
      const facts = recipeFacts(lines, servings);
      next = {
        ...servingColumns(facts),
        allergens: facts.allergens,
        dietTags: facts.dietTags,
      };
    } catch (err) {
      if (!(err instanceof UnitConversionError)) throw err;
      // A line that can no longer be converted leaves the stored numbers alone:
      // a partial sum would be worse than the last complete one. The allergens
      // do not depend on quantities and are still brought up to date; a recipe
      // whose numbers cannot be worked out qualifies for no diet.
      next = {
        caloriesPerServing: recipe.caloriesPerServing,
        proteinPerServing: recipe.proteinPerServing,
        fatPerServing: recipe.fatPerServing,
        carbsPerServing: recipe.carbsPerServing,
        ...(storedLabel ? { labelPerServing: storedLabel } : {}),
        allergens: allergensOf(lines),
        dietTags: [],
      };
    }
    const same =
      sameTotals(next.labelPerServing ?? null, storedLabel) &&
      next.caloriesPerServing === recipe.caloriesPerServing &&
      next.proteinPerServing === recipe.proteinPerServing &&
      next.fatPerServing === recipe.fatPerServing &&
      next.carbsPerServing === recipe.carbsPerServing &&
      next.allergens.join() === [...recipe.allergens].sort().join() &&
      next.dietTags.join() === recipe.dietTags.join() &&
      fingerprint === recipe.fingerprint;
    if (same) continue;
    await db.recipe.update({ where: { id: recipe.id }, data: { ...next, fingerprint } });
    changed += 1;
  }
  return changed;
}

/** The diets the engine works out from a recipe's ingredients (`recipeFacts`); any other a draft holds stays. */
const WORKED_OUT_DIETS: readonly string[] = RECIPE_DIET_TAGS;

/**
 * A recipe draft keeps the diets its ingredients gave it when it was written (`RecipeDraft.dietTags`), and a ship
 * holds back a draft whose diets moved since. After the ingredient table changed, the diets of every draft not shipped
 * yet are worked out again with it, as those of the recipes are: nothing else of a draft, never its status or its
 * reviews. A draft whose figures cannot be worked out any more keeps the diets it has, the last complete answer.
 * Returns how many drafts changed.
 */
async function recountDraftDiets(db: Db): Promise<number> {
  const drafts = await db.recipeDraft.findMany({
    where: { status: { not: 'SHIPPED' } },
    select: { id: true, servings: true, dietTags: true, ingredientsJson: true },
  });
  const linesOf = (stored: Prisma.JsonValue) =>
    (Array.isArray(stored) ? stored : []) as unknown as {
      slug: string;
      quantity: number;
      unit: Unit;
    }[];
  const slugs = [
    ...new Set(drafts.flatMap((draft) => linesOf(draft.ingredientsJson).map((line) => line.slug))),
  ];
  const bySlug = new Map(
    (await db.ingredient.findMany({ where: { slug: { in: slugs } } })).map((row) => [
      row.slug!,
      row,
    ]),
  );

  let changed = 0;
  for (const draft of drafts) {
    const lines = linesOf(draft.ingredientsJson);
    if (lines.length === 0 || lines.some((line) => !bySlug.has(line.slug))) continue;
    let worked: readonly string[];
    try {
      worked = recipeFacts(
        lines.map((line) => ({
          quantity: line.quantity,
          unit: line.unit,
          ingredient: bySlug.get(line.slug)!,
        })),
        Math.max(1, draft.servings),
      ).dietTags;
    } catch (err) {
      if (err instanceof UnitConversionError) continue;
      throw err;
    }
    const next = [...draft.dietTags.filter((tag) => !WORKED_OUT_DIETS.includes(tag)), ...worked];
    const same =
      next.length === draft.dietTags.length && next.every((tag) => draft.dietTags.includes(tag));
    if (same) continue;
    await db.recipeDraft.update({ where: { id: draft.id }, data: { dietTags: next } });
    changed += 1;
  }
  return changed;
}

/**
 * Preferences and favourite sets hold catalogue ids without a foreign key. An
 * id that points at nothing filters nothing and plans nothing, silently, so it
 * is removed and the profile is told to review what it had set. Returns how
 * many profiles were touched.
 */
async function repairDanglingReferences(db: Db): Promise<number> {
  const ingredientIds = new Set(
    (await db.ingredient.findMany({ select: { id: true } })).map((row) => row.id),
  );
  const recipeIds = new Set(
    (await db.recipe.findMany({ select: { id: true } })).map((row) => row.id),
  );
  const lost = new Map<string, { ingredients: number; recipes: number }>();
  const note = (profileId: string, kind: 'ingredients' | 'recipes', count: number) => {
    const entry = lost.get(profileId) ?? { ingredients: 0, recipes: 0 };
    entry[kind] += count;
    lost.set(profileId, entry);
  };

  const there = (ids: readonly string[]) => ids.filter((id) => ingredientIds.has(id));
  for (const { id, profileId, ...named } of await db.profilePreference.findMany({
    select: { id: true, profileId: true, ...NAMED_BY_A_PROFILE },
  })) {
    const kept = {
      favoriteIngredientIds: there(named.favoriteIngredientIds),
      excludedIngredientIds: there(named.excludedIngredientIds),
      dislikedIngredientIds: there(named.dislikedIngredientIds),
    };
    const gone = Object.values(named).flat().length - Object.values(kept).flat().length;
    if (gone === 0) continue;
    await db.profilePreference.update({ where: { id }, data: kept });
    note(profileId, 'ingredients', gone);
  }

  for (const set of await db.favoriteSet.findMany({
    select: { id: true, profileId: true, slots: true },
  })) {
    const slots = set.slots as Record<string, unknown>;
    const kept = Object.fromEntries(
      Object.entries(slots).filter(
        ([, recipeId]) => typeof recipeId !== 'string' || recipeIds.has(recipeId),
      ),
    );
    const gone = Object.keys(slots).length - Object.keys(kept).length;
    if (gone === 0) continue;
    if (Object.keys(kept).length === 0) await db.favoriteSet.delete({ where: { id: set.id } });
    else
      await db.favoriteSet.update({
        where: { id: set.id },
        data: { slots: kept as Prisma.InputJsonValue },
      });
    note(set.profileId, 'recipes', gone);
  }

  for (const [profileId, payload] of lost) {
    await db.notification.create({ data: { profileId, type: 'preferences_review', payload } });
  }
  return lost.size;
}

/** The recipe ids a favourite set's `{ mealType → recipeId }` map holds. */
function recipeIdsOf(slots: unknown): string[] {
  if (!slots || typeof slots !== 'object' || Array.isArray(slots)) return [];
  return Object.values(slots).filter((value): value is string => typeof value === 'string');
}
