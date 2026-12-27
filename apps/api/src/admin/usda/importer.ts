// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * USDA FoodData Central importer, used by the admin panel's runner and by the
 * command-line script.
 *
 * It pages through the source, keeps the foods of the categories that are
 * ingredients, products under a brand aside (`brands.ts`), and writes them as
 * catalogue rows. What a food contains and which diets it suits is decided in
 * `classify.ts`, its energy and macronutrients in `nutrients.ts`. A food whose
 * record is incomplete is left out and reported: a row with a made-up zero is
 * worse than no row.
 *
 * The output is the same file for the same input (rows are sorted by slug),
 * and it replaces the old one in one step.
 */
import {
  accessSync,
  constants,
  existsSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { FdcDataTypes } from '@diet-app/shared';
import { isBranded } from './brands.js';
import { classify } from './classify.js';
import { labelOf, macrosOf, type SourceNutrient } from './nutrients.js';

type Category =
  | 'vegetables'
  | 'fruits'
  | 'dairy'
  | 'meat'
  | 'fish'
  | 'grains'
  | 'legumes'
  | 'nuts_seeds'
  | 'fats_oils'
  | 'spices'
  | 'pantry'
  | 'beverages';

const CATEGORY_MAP: Record<string, Category | null> = {
  'Vegetables and Vegetable Products': 'vegetables',
  'Fruits and Fruit Juices': 'fruits',
  'Dairy and Egg Products': 'dairy',
  'Beef Products': 'meat',
  'Pork Products': 'meat',
  'Poultry Products': 'meat',
  'Lamb, Veal, and Game Products': 'meat',
  'Sausages and Luncheon Meats': 'meat',
  'Finfish and Shellfish Products': 'fish',
  'Cereal Grains and Pasta': 'grains',
  'Baked Products': 'grains',
  'Breakfast Cereals': 'grains',
  'Legumes and Legume Products': 'legumes',
  'Nut and Seed Products': 'nuts_seeds',
  'Fats and Oils': 'fats_oils',
  'Spices and Herbs': 'spices',
  Beverages: 'beverages',
  'Soups, Sauces, and Gravies': 'pantry',
  Sweets: 'pantry',
  Snacks: 'pantry',
  'Baby Foods': null,
  'Fast Foods': null,
  'Restaurant Foods': null,
  'Meals, Entrees, and Side Dishes': null,
  'American Indian/Alaska Native Foods': null,
};

function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * The diets a row lists. `balanced` suits everything; the three that depend on
 * what the food is come from its classification; the three that depend on its
 * figures are read off the figures.
 */
function dietCompatibility(
  established: readonly string[],
  macros: { proteinPer100: number; fatPer100: number; carbsPer100: number },
): string[] {
  const tags = ['balanced', ...established];
  if (macros.carbsPer100 < 10) tags.push('low_carb');
  if (macros.carbsPer100 < 5 && macros.fatPer100 > 15) tags.push('keto');
  if (macros.proteinPer100 >= 15) tags.push('high_protein');
  return tags;
}

/** A food as the source's search returns it. */
export interface SourceFood {
  fdcId: number;
  description: string;
  dataType?: string;
  foodCategory?: string;
  foodNutrients: SourceNutrient[];
}
interface SourcePage {
  totalHits: number;
  totalPages: number;
  currentPage: number;
  foods: SourceFood[];
}

const BASE = 'https://api.nal.usda.gov/fdc/v1/foods/search';
const PAGE_SIZE = 200;
/** How long one request may take, how often a page is tried, and the waits in between. */
const REQUEST_TIMEOUT_MS = 30_000;
const TRIES = 4;
const FIRST_WAIT_MS = 2000;
const LONGEST_WAIT_MS = 60_000;
/** The refusals a run lists by name; the count is always complete. */
const LISTED_REFUSALS = 100;

export interface ImportProgress {
  page: number;
  totalPages: number;
  kept: number;
  skipped: number;
  excluded: number;
  refused: number;
}

export interface ImportResult {
  kept: number;
  /** Foods the source lists twice under one description. */
  skipped: number;
  /** Foods that are no ingredients: of categories of dishes, or named by a brand. */
  excluded: number;
  /** Foods left out because their record is incomplete or contradicts itself. */
  refused: number;
  /** The first of them, with the reason. */
  refusals: { name: string; reason: string }[];
  totalPages: number;
  outFile: string;
  dataTypes: string;
  /** True if the supplied key was DEMO_KEY (caller may want to warn). */
  demoKey: boolean;
}

export interface ImportOptions {
  apiKey: string;
  dataTypes: string;
  /** Absolute directory containing `data/*.json`. */
  outDir: string;
  onProgress?: (p: ImportProgress) => void;
  /** Override page-fetch (test injection). */
  fetchPage?: (page: number) => Promise<SourcePage>;
}

/**
 * Why a run could not be completed, in terms somebody can act on:
 *  - `over_limit`   the key has had its requests for now;
 *  - `key_refused`  the source does not accept the key;
 *  - `unavailable`  the source fails or cannot be reached;
 *  - `not_writable` the directory the file goes to cannot be written;
 *  - `failed`       an answer nobody foresaw.
 */
export type ImportFailureReason =
  'over_limit' | 'key_refused' | 'unavailable' | 'not_writable' | 'failed';

export class ImportFailure extends Error {
  constructor(
    message: string,
    readonly reason: ImportFailureReason,
    /** How long the source asks to wait, in seconds, when it said so. */
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ImportFailure';
  }
}

function reasonOf(status: number): ImportFailureReason {
  if (status === 429) return 'over_limit';
  if (status === 401 || status === 403) return 'key_refused';
  return status >= 500 ? 'unavailable' : 'failed';
}

/**
 * The key and the data sets of a run started from the command line, read from
 * the environment the way the API reads its own settings: a variable set to
 * nothing is not set, and a data set the source does not have is refused
 * before anything is asked for.
 */
export function settingsFromEnvironment(env: Record<string, string | undefined>): {
  apiKey: string;
  dataTypes: string;
} {
  const set = (name: string): string | undefined => env[name]?.trim() || undefined;
  const dataTypes = FdcDataTypes.safeParse(set('FDC_DATA_TYPES') ?? 'Foundation');
  if (!dataTypes.success) {
    throw new Error(
      `FDC_DATA_TYPES: ${dataTypes.error.issues.map((issue) => issue.message).join('; ')}`,
    );
  }
  return { apiKey: set('FDC_API_KEY') ?? 'DEMO_KEY', dataTypes: dataTypes.data };
}

/**
 * A function that fetches one page of the source's listing. The key travels in
 * a header, so that it is not written into the logs of everything a request
 * passes. A page is tried again when the source is busy or fails, after a wait
 * that doubles or is as long as the source asks. The run ends at once on an
 * answer that trying again cannot change, and when the source asks for a
 * longer wait than a minute: an allowance that is used up comes back in
 * minutes or hours, and asking meanwhile only uses up more of it.
 */
export function pageFetcher(options: {
  apiKey: string;
  dataTypes: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}): (pageNumber: number) => Promise<SourcePage> {
  const send = options.fetch ?? fetch;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  return async (pageNumber) => {
    const url = `${BASE}?dataType=${encodeURIComponent(options.dataTypes)}&pageSize=${PAGE_SIZE}&pageNumber=${pageNumber}&query=*`;
    let failure = new ImportFailure(`FDC API did not answer on page ${pageNumber}`, 'unavailable');
    for (let attempt = 1; attempt <= TRIES; attempt += 1) {
      let wait = Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** (attempt - 1));
      try {
        const res = await send(url, {
          headers: { 'X-Api-Key': options.apiKey },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (res.ok) return (await res.json()) as SourcePage;
        const asked = Number(res.headers.get('retry-after'));
        failure = new ImportFailure(
          `FDC API ${res.status} on page ${pageNumber}`,
          reasonOf(res.status),
          asked > 0 ? asked : undefined,
        );
        if (res.status !== 429 && res.status < 500) break;
        if (asked * 1000 > LONGEST_WAIT_MS) break;
        if (asked > 0) wait = asked * 1000;
      } catch (err) {
        failure = new ImportFailure(
          `FDC API did not answer on page ${pageNumber}: ${err instanceof Error ? err.message : String(err)}`,
          'unavailable',
        );
      }
      if (attempt < TRIES) await sleep(wait);
    }
    throw failure;
  };
}

/**
 * The version of this importer. Raised when what it writes changes, so that the panel offers a
 * new import over foods an older one wrote.
 */
const IMPORTER_VERSION = 2;

/** The record beside the imported foods: which version of the importer wrote them, and when. */
const IMPORT_RECORD = 'ingredients.generated.record.json';

/**
 * The imported foods in `dir`, or null where there are none: when they were written, and whether
 * this version of the importer wrote them. A file without a record was written by an importer from
 * before the record; its time is then the file's own.
 */
export function importedFoods(dir: string): { writtenAt: string; current: boolean } | null {
  const file = join(dir, 'ingredients.generated.json');
  if (!existsSync(file)) return null;
  let record: { importer?: unknown; writtenAt?: unknown } = {};
  try {
    record = JSON.parse(readFileSync(join(dir, IMPORT_RECORD), 'utf8')) as typeof record;
  } catch {
    // No record, or one that cannot be read: an older importer's file.
  }
  return {
    writtenAt:
      typeof record.writtenAt === 'string' ? record.writtenAt : statSync(file).mtime.toISOString(),
    current: record.importer === IMPORTER_VERSION,
  };
}

/**
 * Run the full import. Writes `ingredients.generated.json` to `outDir` and
 * returns counters. Throws an `ImportFailure` that says why when the source or
 * the directory stands in the way; the runner hands that on to the panel.
 */
export async function runImport(opts: ImportOptions): Promise<ImportResult> {
  // Nothing is asked of the source when its answer could not be written down.
  try {
    accessSync(opts.outDir, constants.W_OK);
  } catch {
    throw new ImportFailure(`Cannot write to ${opts.outDir}`, 'not_writable');
  }
  const fetchPage =
    opts.fetchPage ?? pageFetcher({ apiKey: opts.apiKey, dataTypes: opts.dataTypes });

  const seen = new Set<string>();
  const ingredients: { slug: string }[] = [];
  const refusals: ImportResult['refusals'] = [];
  let kept = 0;
  let skipped = 0;
  let excluded = 0;
  let refused = 0;

  let totalPages = 1;
  for (let page = 1; page <= totalPages; page++) {
    const resp = await fetchPage(page);
    totalPages = resp.totalPages;
    const foods = resp.foods ?? [];
    if (foods.length === 0) break;

    for (const food of foods) {
      const sourceCategory = food.foodCategory ?? '';
      const category = CATEGORY_MAP[sourceCategory];
      const name = food.description.trim();
      if (!category || isBranded(name)) {
        excluded++;
        continue;
      }

      // The catalogue knows a food by its slug: names that differ in a comma alone are one food.
      const slug = slugify(name);
      if (seen.has(slug)) {
        skipped++;
        continue;
      }

      const macros = macrosOf(food.foodNutrients);
      if ('refused' in macros) {
        refused++;
        if (refusals.length < LISTED_REFUSALS) refusals.push({ name, reason: macros.refused });
        continue;
      }
      seen.add(slug);
      const { allergens, diets } = classify(name, sourceCategory);
      const label = labelOf(food.foodNutrients, macros);
      // Meat and fish have no fibre: a blank there is a zero.
      if (label.fiberPer100 === undefined && (category === 'meat' || category === 'fish')) {
        label.fiberPer100 = 0;
      }

      ingredients.push({
        slug,
        name: { en: name },
        category,
        canonicalUnit: 'g',
        ...macros,
        ...label,
        allergens,
        dietCompatibility: dietCompatibility(diets, macros),
        tags: ['usda-imported', `fdc:${food.fdcId}`],
      } as { slug: string });
      kept++;
    }
    opts.onProgress?.({ page, totalPages, kept, skipped, excluded, refused });
    if (page < totalPages) await new Promise((r) => setTimeout(r, 250));
  }

  ingredients.sort((a, b) => a.slug.localeCompare(b.slug));

  // Written beside the old file and moved over it: a run that dies half-way
  // leaves the old file whole.
  const outFile = join(opts.outDir, 'ingredients.generated.json');
  const draft = `${outFile}.${process.pid}.tmp`;
  writeFileSync(draft, `${JSON.stringify(ingredients, null, 2)}\n`);
  renameSync(draft, outFile);
  // Written after the foods: a run that dies between the two leaves a file the panel takes for an older importer's.
  writeFileSync(
    join(opts.outDir, IMPORT_RECORD),
    `${JSON.stringify({ importer: IMPORTER_VERSION, writtenAt: new Date().toISOString(), dataTypes: opts.dataTypes })}\n`,
  );

  return {
    kept,
    skipped,
    excluded,
    refused,
    refusals,
    totalPages,
    outFile,
    dataTypes: opts.dataTypes,
    demoKey: opts.apiKey === 'DEMO_KEY',
  };
}
