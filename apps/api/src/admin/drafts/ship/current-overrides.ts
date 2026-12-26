// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The names people approved on this instance, from its database, in the shape
 * of `ingredient-overrides.json`.
 *
 * Unlike the ship runners (which operate on draft *status* — approved rows
 * become shipped and then disappear from the queue), this reads the
 * authoritative current state: every `IngredientTranslation` row with
 * `source = 'MANUAL'`, grouped by ingredient slug. That covers everything an
 * operator has shipped locally or restored, whether or not the instance's own
 * file was ever written. The names the catalogue's data gives are not among
 * them: they are stored as the data's (`seeder.ts`).
 *
 * Used by the "download current overrides" admin action, which puts them on
 * top of the data's so that the file can take the place of a repository's, and
 * by the instance's own files (`instance-export.ts`).
 */
import type { Prisma } from '@prisma/client';
import type { IngredientOverrideFile } from './ingredient-overrides.writer.js';
import type { NamesAsWritten } from './instance-directory.js';

/** Names by slug, those of `over` on top of those of `under` in each language, in the order of the slugs. */
export function mergeNames(
  under: Record<string, NamesAsWritten>,
  over: IngredientOverrideFile,
): Record<string, NamesAsWritten> {
  const merged: Record<string, NamesAsWritten> = {};
  const slugs = [...new Set([...Object.keys(under), ...Object.keys(over)])];
  // By code unit, so that the order of a file does not depend on where it is written.
  for (const slug of slugs.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const hints = { ...under[slug]?.storageHint, ...over[slug]?.storageHint };
    merged[slug] = {
      name: { ...under[slug]?.name, ...over[slug]?.name },
      ...(Object.keys(hints).length > 0 ? { storageHint: hints } : {}),
    };
  }
  return merged;
}

/** Query all MANUAL ingredient translations and fold them into the slug-keyed
 *  override file shape. Keys are sorted for stable, diff-friendly output. */
export async function buildCurrentIngredientOverrides(
  db: Prisma.TransactionClient,
): Promise<IngredientOverrideFile> {
  const rows = await db.ingredientTranslation.findMany({
    where: { source: 'MANUAL' },
    select: {
      locale: true,
      name: true,
      storageHint: true,
      ingredient: { select: { slug: true } },
    },
    orderBy: [{ ingredientId: 'asc' }, { locale: 'asc' }],
  });

  const file: Record<
    string,
    { name: Record<string, string>; storageHint?: Record<string, string> }
  > = {};
  for (const r of rows) {
    const slug = r.ingredient?.slug;
    if (!slug || !r.name) continue;
    const entry = (file[slug] ??= { name: {} });
    entry.name[r.locale] = r.name;
    if (r.storageHint) {
      (entry.storageHint ??= {})[r.locale] = r.storageHint;
    }
  }

  const sorted = Object.fromEntries(
    Object.entries(file)
      .filter(([, e]) => Object.keys(e.name).length > 0)
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  return sorted as IngredientOverrideFile;
}
