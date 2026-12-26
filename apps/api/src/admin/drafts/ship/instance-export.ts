// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The instance's own files, written from its database. They hold what the
 * instance's library has that the catalogue's data does not, in the shape of
 * the catalogue's data files, and the version of the application that wrote
 * them:
 *
 *  - `recipes/library.json`: every recipe of the instance's own library
 *    (`origin: curated`), in the order of their slugs, each with its lines in
 *    their order;
 *  - `ingredient-overrides.json`: the names of ingredients this instance
 *    gave, without those the catalogue's data gives as they are;
 *  - `products.json`: what people added to the instance's base of products, without who added it;
 *  - `manifest.json`: the version of the application, and how many recipes,
 *    names and products the files hold.
 *
 * They are written again after every ship into the instance, every restore
 * and every update of the catalogue, in the shape the running version writes.
 * A restore refuses files that a newer version wrote (`restore.ts`).
 *
 * What the files hold and the database does not stays in them, as it was
 * written: the files of another server that nobody restored yet, what a
 * restore had to leave out, what was added after the day the database's dump
 * is of. A write that dropped it would lose the one copy there is, and a
 * restore takes it in at any time. Only what the instance itself has just
 * removed (`Removed`) goes from the files with it.
 *
 * The directory may still hold files of an earlier layout, one
 * `recipes/<batch>.json` for each ship: what they hold is in `library.json`
 * from the first write on, and they are removed. While a file cannot be read,
 * nothing is written: what it holds could not be kept.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { ProductAdditions } from '@diet-app/shared';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import { computeFingerprint } from '../fingerprint.js';
import { buildCurrentIngredientOverrides, mergeNames } from './current-overrides.js';
import {
  INGREDIENT_OVERRIDES_FILE,
  ingredientOverridesPath,
  readIngredientOverrides,
  sameName,
  type IngredientOverrideFile,
} from './ingredient-overrides.writer.js';
import {
  PRODUCTS_FILE,
  readInstanceDirectory,
  type InstanceDirectory,
  type NamesAsWritten,
} from './instance-directory.js';
import { recipeBatchesDir, RECIPE_BATCHES_DIR, ShippedRecipe } from './recipe-batches.writer.js';

type Db = Prisma.TransactionClient;

/** The file of the instance's library, among the recipe files of its directory. */
const LIBRARY_FILE = 'library.json';
const MANIFEST_FILE = 'manifest.json';

/** What the manifest says: which version wrote the files, and how much they hold. */
export const InstanceManifest = z.object({
  app: z.literal('diet-app'),
  version: z.string().min(1).max(40),
  recipes: z.number().int().min(0),
  names: z.number().int().min(0),
  products: z.number().int().min(0).default(0),
});
export type InstanceManifest = z.infer<typeof InstanceManifest>;

/** What the instance itself has just removed, by code and by slug: the files lose it too. */
export interface Removed {
  products?: readonly string[];
  ingredients?: readonly string[];
}

/** What the files hold and the database does not, each as it was written. */
export interface Waiting {
  recipes: unknown[];
  names: Record<string, NamesAsWritten>;
  products: Record<string, unknown>[];
}

export interface InstanceExport {
  /** The files written, as paths inside the data directory. */
  written: string[];
  /** The files of the earlier layout that were removed, what they held being in the library's file. */
  removed: string[];
  /** Why nothing was written: the files that cannot be read. */
  unreadable: string[];
}

/** The manifest of the directory; null where there is none, or none that can be read. */
export function readManifest(instanceDataDir: string): InstanceManifest | null {
  const path = join(instanceDataDir, MANIFEST_FILE);
  if (!existsSync(path)) return null;
  try {
    const parsed = InstanceManifest.safeParse(JSON.parse(readFileSync(path, 'utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** When the manifest, the last of the files to be written, was written; null where there is none. */
export function manifestWrittenAt(instanceDataDir: string): Date | null {
  const path = join(instanceDataDir, MANIFEST_FILE);
  return existsSync(path) ? statSync(path).mtime : null;
}

/** The recipes of the instance's own library, which a ship or a restore wrote. */
const LIBRARY = {
  origin: 'curated',
  createdByUserId: null,
  deletedAt: null,
  retiredAt: null,
} as const;

/** The slug a row of a recipe file says, where it says one. */
function slugOf(row: unknown): string | null {
  const slug =
    typeof row === 'object' && row !== null ? (row as { slug?: unknown }).slug : undefined;
  return typeof slug === 'string' ? slug : null;
}

/** What a row of a recipe file is made of, as recipes are compared by it; null for a row that is no recipe. */
function makingOf(row: unknown): string | null {
  const recipe = ShippedRecipe.safeParse(row);
  return recipe.success ? computeFingerprint(recipe.data) : null;
}

/**
 * What the files hold and the database does not. A recipe is in the database
 * when the instance's library has its slug, or when a shared recipe is made
 * the same way (the catalogue's data took it over, or it was given another
 * slug). A name is there when the instance gave its ingredient one in that
 * language, or the catalogue's data gives the same, and a product when the
 * base has its code from here or from an import. Of two recipes the files hold
 * under one slug the later counts.
 */
export async function waitingOf(
  db: Db,
  held: InstanceDirectory,
  removed: Removed = {},
): Promise<Waiting> {
  const rows = held.recipes.map(({ row }) => ({ row, slug: slugOf(row), making: makingOf(row) }));
  const known = await db.recipe.findMany({
    where: {
      createdByUserId: null,
      deletedAt: null,
      retiredAt: null,
      OR: [
        { origin: LIBRARY.origin, slug: { in: rows.flatMap((row) => row.slug ?? []) } },
        { fingerprint: { in: rows.flatMap((row) => row.making ?? []) } },
      ],
    },
    select: { slug: true, fingerprint: true, origin: true },
  });
  const slugs = new Set(known.flatMap((row) => (row.origin === LIBRARY.origin ? row.slug : [])));
  const makings = new Set(known.map((row) => row.fingerprint));
  const recipes = new Map<string, unknown>();
  for (const [index, { row, slug, making }] of rows.entries()) {
    if ((slug !== null && slugs.has(slug)) || (making !== null && makings.has(making))) continue;
    recipes.set(slug ?? `[${index}]`, row);
  }

  const given = new Map(
    (
      await db.ingredientTranslation.findMany({
        where: { ingredient: { slug: { in: Object.keys(held.names) } } },
        select: {
          locale: true,
          name: true,
          storageHint: true,
          source: true,
          ingredient: { select: { slug: true } },
        },
      })
    ).map((row) => [`${row.ingredient.slug} ${row.locale}`, row]),
  );
  const names: Waiting['names'] = {};
  for (const [slug, entry] of Object.entries(held.names)) {
    if (removed.ingredients?.includes(slug)) continue;
    const missing = Object.keys(entry.name).filter((locale) => {
      const row = given.get(`${slug} ${locale}`);
      if (row?.source === 'MANUAL') return false;
      const written = { name: entry.name[locale], storageHint: entry.storageHint?.[locale] };
      return row?.source !== 'CURATED_JSON' || !sameName(row, written);
    });
    if (missing.length > 0) names[slug] = inLanguages(entry, missing);
  }

  const codes = held.products.flatMap((product) =>
    typeof product.code === 'string' ? product.code : [],
  );
  const inBase = new Set(
    (
      await db.product.findMany({
        where: { code: { in: codes }, origin: { in: ['accepted', 'imported'] } },
        select: { code: true },
      })
    ).map((row) => row.code),
  );
  const products = held.products.filter(
    ({ code }) =>
      typeof code === 'string' && !inBase.has(code) && !removed.products?.includes(code),
  );
  return { recipes: [...recipes.values()], names, products };
}

/** An entry of names with the languages of `locales` alone. */
function inLanguages(entry: NamesAsWritten, locales: readonly string[]): NamesAsWritten {
  const pick = (map: Record<string, string>) =>
    Object.fromEntries(Object.entries(map).filter(([locale]) => locales.includes(locale)));
  const hints = pick(entry.storageHint ?? {});
  return {
    name: pick(entry.name),
    ...(Object.keys(hints).length > 0 ? { storageHint: hints } : {}),
  };
}

/** What people added to the base, without who added it. */
export async function addedProducts(db: Db): Promise<ProductAdditions> {
  const rows = await db.product.findMany({
    where: { origin: 'accepted' },
    orderBy: { code: 'asc' },
  });
  return {
    license: 'ODbL-1.0',
    products: rows.map((row) => ({
      code: row.code,
      name: row.name,
      brand: row.brand,
      pack: row.pack,
      unit: row.unit as 'g' | 'ml',
      packAmount: row.packAmount,
      servingAmount: row.servingAmount,
      per100: {
        calories: row.calories,
        protein: row.protein,
        fat: row.fat,
        carbs: row.carbs,
        fiber: row.fiber,
        sugars: row.sugars,
        salt: row.salt,
        saturatedFat: row.saturatedFat,
      },
      alcoholByVolume: row.alcoholByVolume,
      acceptedAt: row.acceptedAt?.toISOString() ?? null,
    })),
  };
}

/** Every recipe of the instance's own library, as a row of the catalogue's data files. */
async function libraryRows(db: Db): Promise<ShippedRecipe[]> {
  const recipes = await db.recipe.findMany({
    where: { ...LIBRARY, slug: { not: null } },
    orderBy: { slug: 'asc' },
    include: {
      translations: { orderBy: { locale: 'asc' } },
      ingredients: {
        orderBy: { position: 'asc' },
        include: { ingredient: { select: { slug: true } } },
      },
    },
  });
  return recipes.map((recipe) => {
    // The row's own text is English; a translation of a language, English too, stands for it.
    const texts = [{ locale: 'en', ...recipe }, ...recipe.translations];
    const byLocale = <T>(pick: (text: (typeof texts)[number]) => T): Record<string, T> =>
      Object.fromEntries(texts.map((text) => [text.locale, pick(text)]));
    return {
      slug: recipe.slug!,
      title: byLocale((text) => text.title),
      description: byLocale((text) => text.description),
      servings: recipe.servings,
      mealTypes: recipe.mealTypes as ShippedRecipe['mealTypes'],
      prepMinutes: recipe.prepMinutes,
      cookMinutes: recipe.cookMinutes,
      difficulty: recipe.difficulty,
      ...(recipe.cuisine ? { cuisine: recipe.cuisine as ShippedRecipe['cuisine'] } : {}),
      ...(recipe.taste ? { taste: recipe.taste as ShippedRecipe['taste'] } : {}),
      ...(recipe.form ? { form: recipe.form as ShippedRecipe['form'] } : {}),
      ...(recipe.starchBase
        ? { starchBase: recipe.starchBase as ShippedRecipe['starchBase'] }
        : {}),
      ingredients: recipe.ingredients.map((line) => ({
        slug: line.ingredient.slug!,
        quantity: line.quantity,
        unit: line.unit,
        ...(line.note ? { note: line.note } : {}),
      })),
      steps: byLocale((text) => text.steps),
      ...(recipe.sourceLicense
        ? {
            source: {
              ...(recipe.sourceUrl ? { url: recipe.sourceUrl } : {}),
              license: recipe.sourceLicense,
            },
          }
        : {}),
    };
  });
}

/** Of the names the database holds, the languages in which they are not what the catalogue's data says. */
export function namesOfTheInstance(
  held: IngredientOverrideFile,
  catalogue: IngredientOverrideFile,
): IngredientOverrideFile {
  const own: IngredientOverrideFile = {};
  for (const [slug, entry] of Object.entries(held)) {
    const theirs = catalogue[slug];
    const names: Record<string, string | undefined> = entry.name;
    const hints: Record<string, string | undefined> = entry.storageHint ?? {};
    const theirNames: Record<string, string | undefined> = theirs?.name ?? {};
    const theirHints: Record<string, string | undefined> = theirs?.storageHint ?? {};
    const locales = Object.keys(names).filter(
      (locale) =>
        !sameName(
          { name: names[locale], storageHint: hints[locale] },
          { name: theirNames[locale], storageHint: theirHints[locale] },
        ),
    );
    if (locales.length === 0) continue;
    const pick = (map: Record<string, string | undefined>) =>
      Object.fromEntries(
        locales.flatMap((locale) => (map[locale] === undefined ? [] : [[locale, map[locale]!]])),
      );
    const hint = pick(hints);
    own[slug] = {
      name: pick(names),
      ...(Object.keys(hint).length > 0 ? { storageHint: hint } : {}),
    };
  }
  return own;
}

/** Write a file whole or not at all: a reader never finds half of it. */
function writeWhole(path: string, value: unknown): void {
  const partial = `${path}.writing`;
  writeFileSync(partial, JSON.stringify(value, null, 2) + '\n', 'utf8');
  renameSync(partial, path);
}

/** By code unit, so that the order of a file does not depend on where it is written. */
const inOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A catalogue is read and a few files are written; the default five seconds could be short on a slow disk. */
const TRANSACTION = { timeout: 60_000, maxWait: 30_000 } as const;

/**
 * Write the instance's files from its database, with what they hold and the
 * database does not (`waitingOf`) left in them. Nothing is written while a
 * file there cannot be read; the answer names it.
 *
 * One writer at a time, across every process of the API: each reads the
 * database and the files once the one before it has written, so the last to
 * write says what the database says then.
 */
export async function exportInstanceData(
  prisma: PrismaService,
  instanceDataDir: string,
  version: string,
  seedDataDir: string,
  removed: Removed = {},
): Promise<InstanceExport> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('instance-files'))`;
    const held = readInstanceDirectory(instanceDataDir);
    if (held.unreadable.length > 0)
      return { written: [], removed: [], unreadable: held.unreadable.map((entry) => entry.file) };
    const waiting = await waitingOf(tx, held, removed);

    const recipes = [...(await libraryRows(tx)), ...waiting.recipes].sort((a, b) =>
      inOrder(slugOf(a) ?? '', slugOf(b) ?? ''),
    );
    const names = mergeNames(
      waiting.names,
      namesOfTheInstance(
        await buildCurrentIngredientOverrides(tx),
        // The names of the catalogue's own data are left out: the catalogue gives them.
        readIngredientOverrides(join(seedDataDir, INGREDIENT_OVERRIDES_FILE)),
      ),
    );
    const added = await addedProducts(tx);
    const products = {
      ...added,
      products: [...added.products, ...waiting.products].sort((a, b) =>
        inOrder(String(a.code), String(b.code)),
      ),
    };
    const manifest: InstanceManifest = {
      app: 'diet-app',
      version,
      recipes: recipes.length,
      names: Object.keys(names).length,
      products: products.products.length,
    };

    const library = `${RECIPE_BATCHES_DIR}/${LIBRARY_FILE}`;
    mkdirSync(recipeBatchesDir(instanceDataDir), { recursive: true });
    writeWhole(join(instanceDataDir, library), recipes);
    writeWhole(ingredientOverridesPath(instanceDataDir), names);
    writeWhole(join(instanceDataDir, PRODUCTS_FILE), products);
    writeWhole(join(instanceDataDir, MANIFEST_FILE), manifest);
    const earlier = held.recipeFiles.filter((file) => file !== library);
    for (const file of earlier) rmSync(join(instanceDataDir, file));

    return {
      written: [library, INGREDIENT_OVERRIDES_FILE, PRODUCTS_FILE, MANIFEST_FILE],
      removed: earlier,
      unreadable: [],
    };
  }, TRANSACTION);
}

/**
 * Whether files that `written` wrote may be read by the running `version`: a
 * newer version may have written what this one does not know. Versions that
 * are not three numbers cannot be told apart, and do not stand in the way.
 */
export function readableBy(version: string, written: string): boolean {
  const parts = (value: string) => /^(\d+)\.(\d+)\.(\d+)$/.exec(value)?.slice(1).map(Number);
  const running = parts(version);
  const writer = parts(written);
  if (!running || !writer) return true;
  for (let index = 0; index < 3; index += 1) {
    if (writer[index]! !== running[index]!) return writer[index]! < running[index]!;
  }
  return true;
}
