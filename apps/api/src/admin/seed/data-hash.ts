// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Snapshot of the on-disk seed-data files.
 *
 * The hash is sha256 over the byte contents of every file in `SEED_FILES`, in
 * deterministic order, with each file's name prefixed and a marker substituted
 * when a file is absent, and over the way they are read. Same files, read the
 * same way → same hash → the admin panel can flag "update available" by
 * comparing this against `SeedMeta.hash` from the last successful run.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SEED_FILES = [
  'ingredients.json',
  'ingredients.generated.json',
  'ingredient-overrides.json',
  'recipes.json',
  'substitutions.json',
] as const;

/**
 * How the files are read into a catalogue. Raised when the same files come to
 * mean something else (an allergen found in the name of an imported food), so
 * that the panel offers the update that brings it to the database.
 */
const READ_AS = 3;

/** Subdirectory globbed for per-batch recipe files shipped by the curation
 *  queue. Every `<batchId>.json` inside is folded into the seed
 *  hash so newly-shipped batches flip the "update available" flag. */
const SEED_DIRS = ['recipes'] as const;

interface SeedFileSnapshot {
  name: (typeof SEED_FILES)[number];
  present: boolean;
  bytes: number;
}

export interface DataState {
  hash: string;
  files: SeedFileSnapshot[];
}

/**
 * The one place `SEED_DATA_DIR` is read. This helper runs outside the Nest DI
 * container (the seed / validate-data CLI scripts call it before an app exists),
 * so `ConfigService` is unavailable; the single annotated read is the typed
 * boundary. The value is a directory path, never a secret.
 */
function seedDataDirOverride(): string | undefined {
  // eslint-disable-next-line no-restricted-syntax -- non-DI CLI path helper; ConfigService is unavailable here
  const raw = process.env.SEED_DATA_DIR;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw : undefined;
}

/**
 * Resolve the curated `data/` directory. Layouts we support:
 *
 *   - dev (cwd = repo root or `apps/api`): `data/` sits at the repo root.
 *   - container (cwd = `/app`): the Dockerfile copies `data` to `/app/data`.
 *   - CLI run from `apps/api`: cwd two levels up.
 *
 * Override via `SEED_DATA_DIR` for tests / non-standard layouts.
 */
export function resolveDataDir(): string {
  const override = seedDataDirOverride();
  if (override) return resolve(override);
  const candidates = [
    resolve(process.cwd(), 'data'),
    resolve(process.cwd(), '../../data'),
    resolve(process.cwd(), '../../../data'),
  ];
  for (const c of candidates) if (existsSync(c)) return c;
  return candidates[0];
}

/** The seed files as they are on disk at one moment. */
export interface SeedInputs {
  /** Top-level files by name; `null` when a file is absent. */
  files: Map<(typeof SEED_FILES)[number], Buffer | null>;
  /** The per-batch files of each globbed subdirectory, in filename order. */
  batches: { path: string; bytes: Buffer }[];
}

/**
 * Read every seed file once. The update hashes and seeds from these same
 * bytes, so the stored hash always describes what was actually seeded, even if
 * a file changes while the update runs.
 */
export function readSeedInputs(dir = resolveDataDir()): SeedInputs {
  const files: SeedInputs['files'] = new Map();
  for (const name of SEED_FILES) {
    const path = join(dir, name);
    files.set(name, existsSync(path) ? readFileSync(path) : null);
  }
  const batches: SeedInputs['batches'] = [];
  for (const subdir of SEED_DIRS) {
    const subPath = join(dir, subdir);
    if (!existsSync(subPath) || !statSync(subPath).isDirectory()) continue;
    for (const name of readdirSync(subPath)
      .filter((f) => f.endsWith('.json'))
      .sort()) {
      batches.push({ path: `${subdir}/${name}`, bytes: readFileSync(join(subPath, name)) });
    }
  }
  return { files, batches };
}

export function hashSeedInputs(inputs: SeedInputs): DataState {
  const hash = createHash('sha256').update(`read as ${READ_AS}:`);
  const files: SeedFileSnapshot[] = [];
  for (const name of SEED_FILES) {
    const buf = inputs.files.get(name) ?? null;
    if (buf) {
      hash.update(`${name}:`);
      hash.update(buf);
      files.push({ name, present: true, bytes: buf.length });
    } else {
      hash.update(`${name}:missing`);
      files.push({ name, present: false, bytes: 0 });
    }
  }
  for (const batch of inputs.batches) {
    hash.update(`${batch.path}:`);
    hash.update(batch.bytes);
  }
  return { hash: hash.digest('hex'), files };
}

export function computeDataState(dir = resolveDataDir()): DataState {
  return hashSeedInputs(readSeedInputs(dir));
}
