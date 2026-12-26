// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Restoring what an instance added to its catalogue, from the files it wrote.
 *
 * The instance's files hold every recipe of its own library and every name
 * it gave, in the shape of the catalogue's data files, written from its
 * database (`instance-export.ts`). This reads them back: on a new server,
 * after the catalogue's own data is in, it brings the instance's recipes and
 * names with it, without the old database. It reads the files of the earlier
 * layout, one for each ship, the same way.
 *
 * It can be run again at any time. A recipe the library does not have is
 * added; one it has, under the same slug, is written over from the file and
 * keeps its id, so plans that use it go on working. The files are read in the
 * order of their names, which is the order they were written in, so of two
 * files that hold the same slug the later one counts.
 *
 * A file is no more trusted than a draft: each recipe is held to the rules of
 * every recipe and to the terms of the library (`library.ts`), each name to
 * the rules for names. What does not pass is left out and reported; it never
 * stops the rest, and it stays in the files (`instance-export.ts`), for a
 * later restore to take in once what it lacks is there.
 */
import { accessSync, constants, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { ProductAdditions } from '@diet-app/shared';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import { searchTextOf } from '../../../products/product-row.js';
import { holdCatalogue } from '../../seed/seeder.js';
import {
  readInstanceDirectory,
  type InstanceDirectory,
  type UnreadableFile,
} from './instance-directory.js';
import { assessForLibrary, writeToLibrary } from './library.js';
import { recipeOfBatchRow, shippableIngredientName } from './shippable.js';

export interface RestoreResult {
  recipes: {
    added: number;
    rewritten: number;
    /** Recipes left out, with the file they are in and the reasons as a skipped draft carries them. */
    skipped: { file: string; slug: string; reasons: string[] }[];
  };
  names: {
    applied: number;
    /** Names for ingredients the catalogue does not have. */
    skippedSlugs: string[];
    /** Names that break a rule, with the reason. */
    refused: { slug: string; reason: string }[];
  };
  /** Products people added: taken in, and left where the base has the code from elsewhere. */
  products: { added: number; skipped: number };
  /** Files that could not be read at all, with the reason. */
  unreadable: UnreadableFile[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether the API can write to the instance's data directory: a ship that cannot leaves no copy to restore from. */
export function instanceDataWritable(instanceDataDir: string): boolean {
  // A directory that is not there yet is made by the first ship, if its parent lets it.
  const target = existsSync(instanceDataDir) ? instanceDataDir : dirname(instanceDataDir);
  try {
    accessSync(target, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** Read the instance's files back into the database. */
export async function restoreInstanceData(
  prisma: PrismaService,
  instanceDataDir: string,
): Promise<RestoreResult> {
  const held = readInstanceDirectory(instanceDataDir);
  const recipes: RestoreResult['recipes'] = { added: 0, rewritten: 0, skipped: [] };

  for (const { file, index, row } of held.recipes) {
    const named = isRecord(row) && typeof row.slug === 'string' ? row.slug : `[${index}]`;
    const shippable = recipeOfBatchRow(row);
    if (!shippable.ok) {
      recipes.skipped.push({ file, slug: named, reasons: [shippable.reason] });
      continue;
    }
    const content = shippable.content;
    const outcome = await prisma.$transaction(async (tx) => {
      await holdCatalogue(tx);
      // The library's own recipe of this slug is written over; anybody
      // else's slug (a recipe of the catalogue's data) is not taken.
      const mine = await tx.recipe.findFirst({
        where: { slug: content.slug, createdByUserId: null, origin: { not: 'seed' } },
        select: { id: true },
      });
      const assessed = await assessForLibrary(tx, content, { own: mine?.id });
      if (!assessed.ok) return assessed.reasons;
      await writeToLibrary(tx, assessed.recipe, mine?.id);
      return mine ? ('rewritten' as const) : ('added' as const);
    });
    if (outcome === 'added' || outcome === 'rewritten') recipes[outcome] += 1;
    else recipes.skipped.push({ file, slug: content.slug, reasons: outcome });
  }

  return {
    recipes,
    names: await storeNames(prisma, held.names),
    products: await storeProducts(prisma, held.products),
    unreadable: held.unreadable,
  };
}

/** Take what people added back into the base. A code the base has from an import is left: it is the same code, in one place. */
async function storeProducts(
  prisma: PrismaService,
  products: InstanceDirectory['products'],
): Promise<RestoreResult['products']> {
  let added = 0;
  let skipped = 0;
  for (const row of products) {
    const read = ProductAdditions.shape.products.element.safeParse(row);
    const code = read.success ? read.data.code : null;
    if (!read.success || code === null) {
      skipped += 1;
      continue;
    }
    const product = read.data;
    const held = await prisma.product.findUnique({ where: { code }, select: { origin: true } });
    if (held?.origin === 'imported') {
      skipped += 1;
      continue;
    }
    const columns = {
      name: product.name,
      brand: product.brand,
      searchText: searchTextOf(product.name, product.brand),
      pack: product.pack,
      unit: product.unit,
      packAmount: product.packAmount,
      servingAmount: product.servingAmount,
      ...product.per100,
      alcoholByVolume: product.alcoholByVolume,
      origin: 'accepted' as const,
      acceptedAt: product.acceptedAt === null ? null : new Date(product.acceptedAt),
    };
    await prisma.product.upsert({
      where: { code },
      create: { code, ...columns },
      update: columns,
    });
    added += 1;
  }
  return { added, skipped };
}

/**
 * Store the names of the file as names approved by people: all of them, or
 * none when the database refuses one.
 *
 * Each entry is held to the rules for names in the languages it carries. One
 * that breaks a rule is refused, one for an ingredient this instance does not
 * have is skipped, and both are reported.
 */
async function storeNames(
  prisma: PrismaService,
  file: InstanceDirectory['names'],
): Promise<{
  applied: number;
  skippedSlugs: string[];
  refused: { slug: string; reason: string }[];
}> {
  const skippedSlugs: string[] = [];
  const refused: { slug: string; reason: string }[] = [];
  let applied = 0;

  await prisma.$transaction(
    async (tx) => {
      for (const [slug, entry] of Object.entries(file)) {
        const checked = shippableIngredientName({
          suggestions: entry,
          locales: Object.keys(entry.name),
        });
        if (!checked.ok) {
          refused.push({ slug, reason: checked.reason });
          continue;
        }
        const target = await tx.ingredient.findFirst({ where: { slug }, select: { id: true } });
        if (!target) {
          skippedSlugs.push(slug);
          continue;
        }
        const hints: Record<string, string> = checked.content.storageHint ?? {};
        for (const [locale, name] of Object.entries(checked.content.name)) {
          const storageHint = hints[locale] ?? null;
          await tx.ingredientTranslation.upsert({
            where: { ingredientId_locale: { ingredientId: target.id, locale } },
            create: { ingredientId: target.id, locale, name, storageHint, source: 'MANUAL' },
            update: { name, storageHint, source: 'MANUAL' },
          });
        }
        applied += 1;
      }
    },
    { timeout: 120_000 },
  );

  return { applied, skippedSlugs, refused };
}
