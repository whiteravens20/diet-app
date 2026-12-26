// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The instance's data directory as it stands: what its files hold, read once
 * for the restore, which takes it into the database (`restore.ts`), and for
 * the writer, which keeps what the database does not have
 * (`instance-export.ts`).
 *
 * Nothing is judged here. A recipe, a name or a product is handed over as the
 * file has it, whatever this version makes of it: the restore holds each to
 * the rules, and the writer puts back what it does not know as it found it.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  INGREDIENT_OVERRIDES_FILE,
  ingredientOverridesPath,
} from './ingredient-overrides.writer.js';
import { recipeBatchesDir, RECIPE_BATCHES_DIR } from './recipe-batches.writer.js';

export const PRODUCTS_FILE = 'products.json';

/** The names of one ingredient as the file has them, languages this version does not know included. */
const NamesAsWritten = z.object({
  name: z.record(z.string(), z.string()),
  storageHint: z.record(z.string(), z.string()).optional(),
});
export type NamesAsWritten = z.infer<typeof NamesAsWritten>;
const NamesFile = z.record(z.string(), NamesAsWritten);

const ProductsFile = z.object({ products: z.array(z.record(z.string(), z.unknown())) });

/** A recipe as a file has it, and where: `file` is a path inside the directory (`recipes/<name>.json`). */
interface RecipeAsWritten {
  file: string;
  index: number;
  row: unknown;
}

/** A file that could not be read, with the reason: one of the panel's words for it. */
export interface UnreadableFile {
  file: string;
  reason: 'not-json' | 'not-a-batch' | 'not-an-override-file' | 'not-a-product-file';
}

export interface InstanceDirectory {
  /** The files of recipes that can be read, in the order of their names. */
  recipeFiles: string[];
  /** Their recipes in that order: of two that hold the same slug the later one counts. */
  recipes: RecipeAsWritten[];
  /** By the slug of the ingredient. */
  names: Record<string, NamesAsWritten>;
  products: Record<string, unknown>[];
  unreadable: UnreadableFile[];
}

/** The JSON of the file at `path`, held to `shape`: `undefined` where there is no file, or the reason it cannot be read. */
function readAs<T>(
  path: string,
  shape: z.ZodType<T>,
  otherwise: UnreadableFile['reason'],
): { value: T } | { reason: UnreadableFile['reason'] } | undefined {
  if (!existsSync(path)) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return { reason: 'not-json' };
  }
  const parsed = shape.safeParse(json);
  return parsed.success ? { value: parsed.data } : { reason: otherwise };
}

/** Everything the directory holds, and the files of it that cannot be read. Nothing is created or changed by asking. */
export function readInstanceDirectory(instanceDataDir: string): InstanceDirectory {
  const held: InstanceDirectory = {
    recipeFiles: [],
    recipes: [],
    names: {},
    products: [],
    unreadable: [],
  };

  const recipesDir = recipeBatchesDir(instanceDataDir);
  const recipeFiles = existsSync(recipesDir)
    ? readdirSync(recipesDir)
        .filter((entry) => entry.endsWith('.json'))
        .sort()
    : [];
  for (const name of recipeFiles) {
    const file = `${RECIPE_BATCHES_DIR}/${name}`;
    const rows = readAs(join(recipesDir, name), z.array(z.unknown()), 'not-a-batch');
    if (!rows) continue;
    if ('reason' in rows) {
      held.unreadable.push({ file, reason: rows.reason });
      continue;
    }
    held.recipeFiles.push(file);
    held.recipes.push(...rows.value.map((row, index) => ({ file, index, row })));
  }

  const names = readAs(ingredientOverridesPath(instanceDataDir), NamesFile, 'not-an-override-file');
  if (names && 'value' in names) held.names = names.value;
  else if (names) held.unreadable.push({ file: INGREDIENT_OVERRIDES_FILE, reason: names.reason });

  const products = readAs(join(instanceDataDir, PRODUCTS_FILE), ProductsFile, 'not-a-product-file');
  if (products && 'value' in products) held.products = products.value.products;
  else if (products) held.unreadable.push({ file: PRODUCTS_FILE, reason: products.reason });

  return held;
}
