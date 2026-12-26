// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What the administrator's panel is told: whether it is on, how a request
 * reached the API, who may use the operator's AI provider, what the catalogue holds and what its plans reach, and
 * where the two long jobs of the panel stand (the catalogue update and the
 * food import).
 */
import * as z from './zod.js';
import { OperatorAiAccess } from './ai.js';
import { emailAddress } from './auth.js';
import { DietType, MealType } from './enums.js';
import { Macros } from './nutrition.js';

/** Whether the panel is on, and what to tell the operator when it is not. Never the configured password. */
export const AdminStatus = z.object({
  enabled: z.boolean(),
  message: z.string().nullable(),
});
export type AdminStatus = z.infer<typeof AdminStatus>;

/** Who may use the operator's AI provider, as the admin panel shows it. */
export const AdminOperatorAi = z.object({
  /** `AI_ADMIN_ACCESS`. */
  access: OperatorAiAccess,
  /** Whether mail is set up: without it every address counts as confirmed when its account is made. */
  mailConfigured: z.boolean(),
  /** How many accounts the operator has approved. */
  approved: z.number().int().min(0),
});
export type AdminOperatorAi = z.infer<typeof AdminOperatorAi>;

/** The account whose use of the operator's AI provider is approved, or no longer approved. */
export const OperatorAiApproval = z.object({ email: emailAddress }).strict();
export type OperatorAiApproval = z.infer<typeof OperatorAiApproval>;

/** How a request reached the API, for an operator setting up a reverse proxy. */
export const AdminConnection = z.object({
  /** The address requests are counted against: the client's, as far as `TRUST_PROXY` lets it be known. */
  clientAddress: z.string().nullable(),
  /** The address of the connection itself: the proxy nearest to the API, or the client when there is none. */
  peerAddress: z.string().nullable(),
  /** `X-Forwarded-For` as it arrived, or null when the request carried none. */
  forwardedFor: z.string().nullable(),
  /** How many addresses that header holds: one for every proxy that wrote into it. */
  forwardedHops: z.number().int().min(0),
  /** What `TRUST_PROXY` is set to: `false`, a number of proxies, or their addresses. */
  trustProxy: z.union([z.literal(false), z.number().int(), z.array(z.string())]),
  /** The request came through a proxy and is counted against that proxy's address: every client behind it shares one allowance. */
  countedAsProxy: z.boolean(),
  /** `TRUST_PROXY` counts more proxies than wrote into the header: a visitor can write the address they are counted by. */
  overTrusted: z.boolean(),
});
export type AdminConnection = z.infer<typeof AdminConnection>;

/** A number for each meal of each diet. */
export const CoverageMatrix = z.record(DietType, z.record(MealType, z.number().int().min(0)));
export type CoverageMatrix = z.infer<typeof CoverageMatrix>;

/** What the plans of a diet reach: the shares of the average day's energy, and how far that is from the diet's split. */
export const MacroReach = Macros.extend({
  distance: z.number().min(0),
  /** Of what the weeks buy in packs that do not keep, the share they use. Null where they buy none. */
  packsUsed: z.number().min(0).max(1).nullable(),
});
export type MacroReach = z.infer<typeof MacroReach>;

/** The curated data as the database holds it and as the files are now. */
export const AdminStats = z.object({
  counts: z.object({
    ingredients: z.number().int(),
    recipes: z.number().int(),
    /** Of `recipes`, those of the base catalogue's data files, and those this instance's curation shipped. */
    recipesBase: z.number().int(),
    recipesOwn: z.number().int(),
    substitutions: z.number().int(),
  }),
  /** How many recipes each diet has for each meal. */
  coverage: CoverageMatrix,
  /** How many a release needs for each. */
  coverageTarget: z.number().int(),
  /** How many recipe drafts wait in the queue for each. */
  coverageWaiting: CoverageMatrix,
  /**
   * For each diet, what its plans aim at and what they reach with the recipes
   * there are, as shares of a day's energy. `reached` is null where no plan
   * can be made. A diet whose `distance` is `outOfReach` or more needs recipes
   * that fit it.
   */
  macros: z.object({
    outOfReach: z.number(),
    diets: z.record(DietType, z.object({ target: Macros, reached: MacroReach.nullable() })),
  }),
  seed: z.object({
    lastSeededAt: z.string().datetime().nullable(),
    storedHash: z.string().nullable(),
    currentHash: z.string(),
    updateAvailable: z.boolean(),
    /** Each data file: whether it is there, and its size. */
    files: z.array(
      z.object({ name: z.string(), present: z.boolean(), bytes: z.number().int().min(0) }),
    ),
  }),
});
export type AdminStats = z.infer<typeof AdminStats>;

/** How the scheduled tasks stand: they last ran well, some of them failed, they have gone quiet, or they never reported. */
export const WorkerState = z.enum(['ok', 'failing', 'silent', 'none']);
export type WorkerState = z.infer<typeof WorkerState>;

/**
 * A field of the catalogue that the application reads and that rows of the
 * database lack: for the time after a version brings it and before
 * "Zaktualizuj bazę" writes it in. `keep_days`: ingredients whose opened pack
 * does not keep, without the days it keeps; the count of packs takes their
 * kind's days for them meanwhile.
 */
export const CatalogueGapKind = z.enum(['keep_days']);
export type CatalogueGapKind = z.infer<typeof CatalogueGapKind>;

/**
 * How the instance stands, for its administrator: nothing of an account or an
 * address. The memory and the figures of the requests are those of the process
 * that answered, when several run.
 */
export const AdminHealth = z.object({
  checkedAt: z.string().datetime(),
  database: z.object({
    up: z.boolean(),
    pingMs: z.number().min(0).nullable(),
    bytes: z.number().min(0).nullable(),
  }),
  worker: z.object({
    state: WorkerState,
    lastPassAt: z.string().datetime().nullable(),
    /** How many jobs failed in that pass. */
    failedJobs: z.number().int().min(0),
  }),
  api: z.object({
    version: z.string(),
    startedAt: z.string().datetime(),
    memoryBytes: z.number().min(0),
  }),
  /** Over the latest requests this process answered, the health checks left out. */
  requests: z.object({
    counted: z.number().int().min(0),
    medianMs: z.number().min(0).nullable(),
    p95Ms: z.number().min(0).nullable(),
    serverErrors: z.number().int().min(0),
  }),
  /** The calls of the operator's provider in the rolling 30 days, against what the instance may make. */
  ai: z.object({
    configured: z.boolean(),
    used: z.number().int().min(0),
    limit: z.number().int().min(0),
  }),
  /** What the catalogue in the database lacks of what the application reads, how many rows of each: none where it holds all. */
  catalogue: z.object({
    gaps: z.array(z.object({ kind: CatalogueGapKind, count: z.number().int().min(1) })),
  }),
  mail: z.object({ configured: z.boolean() }),
});
export type AdminHealth = z.infer<typeof AdminHealth>;

/** Where a long job of the panel stands. */
export const JobStatus = z.enum(['idle', 'running', 'done', 'error']);
export type JobStatus = z.infer<typeof JobStatus>;

/** Why the import of products from Open Food Facts failed, so that the panel can say what to do about it. */
export const ProductImportFailure = z.enum([
  /** The export could not be read to its end. */
  'source',
  /** The export does not hold the columns this version reads. */
  'format',
  /** Not one product of the countries named. */
  'nothing',
  /** Less than half of what the last import brought, so nothing was removed. */
  'shrunk',
]);
export type ProductImportFailure = z.infer<typeof ProductImportFailure>;

/** Where the weekly import of products stands, and what the last run came to. */
export const ProductImportState = z.object({
  status: JobStatus,
  startedAt: z.string().datetime().nullable(),
  finishedAt: z.string().datetime().nullable(),
  /** What went wrong, for the log and as detail on the panel. */
  error: z.string().nullable(),
  reason: ProductImportFailure.nullable(),
  /** The countries the run read. */
  countries: z.array(z.string()),
  /** How many products each of them brought; one that brought none is probably misspelt. */
  perCountry: z.record(z.string(), z.number().int().min(0)),
  /** The rows of the export read so far, whatever their country. */
  read: z.number().int().min(0),
  /** The rows of the countries left out: without a usable code, without a name, without figures. */
  leftOut: z.object({
    code: z.number().int().min(0),
    name: z.number().int().min(0),
    figures: z.number().int().min(0),
  }),
  /** What the run did to the instance's products, once it has read the export through. */
  added: z.number().int().min(0),
  changed: z.number().int().min(0),
  removed: z.number().int().min(0),
});
export type ProductImportState = z.infer<typeof ProductImportState>;

/** What the instance holds of products and how it gets them, for its administrator. */
export const AdminProducts = z.object({
  /** Whether a code the instance does not hold is asked of Open Food Facts. */
  lookups: z.boolean(),
  /** The countries the settings name for the import. */
  countries: z.array(z.string()),
  held: z.object({
    /** Brought by the import. */
    imported: z.number().int().min(0),
    /** Brought by a lookup, of a code no import brings. */
    lookedUp: z.number().int().min(0),
    /** Codes remembered as ones Open Food Facts does not know. */
    unknownCodes: z.number().int().min(0),
    /** Written by people and accepted by the instance. */
    accepted: z.number().int().min(0),
    /** Sent by people and waiting for review. */
    waiting: z.number().int().min(0),
  }),
  /** The lookups of the last 24 hours, of every account. */
  lookupsToday: z.number().int().min(0),
  import: ProductImportState,
  /** The administrator asked for a run, which the worker has not begun yet. */
  askedAt: z.string().datetime().nullable(),
  /** When a run can be asked for again; null when it can be now. */
  askAgainAt: z.string().datetime().nullable(),
});
export type AdminProducts = z.infer<typeof AdminProducts>;

/** Where the catalogue update stands, and what it did once it is done. */
export const CatalogueUpdateState = z.object({
  status: JobStatus,
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  /** The stage the update is at (`ingredients`, `recipes`, ...). */
  stage: z.string().nullable(),
  /** How far the stage is, when the stage knows its total. */
  current: z.number().int().nullable(),
  total: z.number().int().nullable(),
  /** Once the update is done. */
  result: z
    .object({
      /** Rows the data dropped and nothing referred to. */
      deletedRecipes: z.number().int(),
      deletedIngredients: z.number().int(),
      /** Rows the data dropped while user data still refers to them: kept, hidden. */
      retiredRecipes: z.number().int(),
      retiredIngredients: z.number().int(),
      /** Foods of an import whose uses moved to the curated ingredient that is that food. */
      movedToSuccessors: z.number().int(),
      /** Foods an import brought before, left as they are: the file it wrote is not on this server. */
      keptImported: z.number().int(),
      /** Profiles whose preferences or favourite sets pointed at rows that are gone. */
      repairedProfiles: z.number().int(),
      counts: z.object({
        ingredients: z.number().int(),
        recipes: z.number().int(),
        substitutions: z.number().int(),
      }),
      hash: z.string(),
      seededAt: z.string(),
    })
    .nullable(),
  /** Once the update has failed. */
  error: z.string().nullable(),
});
export type CatalogueUpdateState = z.infer<typeof CatalogueUpdateState>;

/**
 * A retired ingredient that something of the instance still uses: the data no
 * longer carries it, so the administrator can move what uses it to an
 * ingredient of the catalogue.
 */
export const RetiredIngredient = z.object({
  id: z.string().uuid(),
  slug: z.string().nullable(),
  /** In the language of the request, or in English. */
  name: z.string(),
  retiredAt: z.string(),
  /** How many of each use it has. */
  uses: z.object({
    libraryRecipes: z.number().int().min(0),
    ownRecipes: z.number().int().min(0),
    drafts: z.number().int().min(0),
    pantryRows: z.number().int().min(0),
    profiles: z.number().int().min(0),
    shoppingRows: z.number().int().min(0),
  }),
  /** The titles of the recipes of the library and of the drafts that use it: their text may name it. */
  usedIn: z.array(z.string()),
});
export type RetiredIngredient = z.infer<typeof RetiredIngredient>;

/** The ingredient of the catalogue a retired one is replaced by. */
export const ReplaceIngredientRequest = z.object({ by: z.string().uuid() }).strict();
export type ReplaceIngredientRequest = z.infer<typeof ReplaceIngredientRequest>;

/** What replacing a retired ingredient moved, and whether the retired one is gone. */
export const ReplacedIngredient = z.object({
  recipeLines: z.number().int().min(0),
  draftLines: z.number().int().min(0),
  pantryRows: z.number().int().min(0),
  preferences: z.number().int().min(0),
  shoppingRows: z.number().int().min(0),
  deleted: z.boolean(),
  recomputedRecipes: z.number().int().min(0),
});
export type ReplacedIngredient = z.infer<typeof ReplacedIngredient>;

/** Why a food import failed, so that the panel can say what to do about it. */
export const FoodImportFailure = z.enum([
  'over_limit',
  'key_refused',
  'unavailable',
  'not_writable',
  'failed',
]);
export type FoodImportFailure = z.infer<typeof FoodImportFailure>;

/** Where the import of foods from USDA FoodData Central stands. */
export const FoodImportState = z.object({
  status: JobStatus,
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  /** The page the import is at and how many there are, while it runs. */
  page: z.number().int().nullable(),
  totalPages: z.number().int().nullable(),
  kept: z.number().int(),
  skipped: z.number().int(),
  excluded: z.number().int(),
  /** Foods left out because their record is incomplete; `result.refusals` names the first of them. */
  refused: z.number().int(),
  /** The data types of this run, with commas between them. */
  dataTypes: z.string().nullable(),
  /** The key was the demonstration key. */
  demoKey: z.boolean(),
  /** Once the import is done. */
  result: z
    .object({
      kept: z.number().int(),
      /** Foods the source lists twice under one description. */
      skipped: z.number().int(),
      /** Foods of categories that are dishes or products, not ingredients. */
      excluded: z.number().int(),
      refused: z.number().int(),
      refusals: z.array(z.object({ name: z.string(), reason: z.string() })),
      totalPages: z.number().int(),
      outFile: z.string(),
      dataTypes: z.string(),
      demoKey: z.boolean(),
    })
    .nullable(),
  /** Once the import has failed: what went wrong, and why. */
  error: z.string().nullable(),
  errorReason: FoodImportFailure.nullable(),
  /** How long the source asks to wait before the next try, in seconds, when it said so. */
  retryAfterSeconds: z.number().nullable(),
  /**
   * The imported foods on disk, or null where there are none: when they were written, and whether
   * this version of the importer wrote them. Foods an older one wrote are offered an import again.
   */
  file: z.object({ writtenAt: z.string(), current: z.boolean() }).nullable(),
});
export type FoodImportState = z.infer<typeof FoodImportState>;

/** How many rows a request changed. */
export const Updated = z.object({ updated: z.number().int().min(0) });
export type Updated = z.infer<typeof Updated>;

/** What the health probe answers: 200 with the database up, 503 with it down. */
export const Health = z.object({
  status: z.string(),
  db: z.enum(['up', 'down']),
  time: z.string().datetime(),
});
export type Health = z.infer<typeof Health>;
