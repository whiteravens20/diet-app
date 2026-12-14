// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CLIENT_NAMESPACES, messagesOf, type Part } from './client-namespaces';

/**
 * What each part of the site reads of the catalogue in the browser, worked out from its source:
 * every module of the part that runs in the browser (marked `'use client'`, or imported by one that
 * is, lazily too) and the namespaces it names with `useTranslations`. A namespace a part reads and
 * its list leaves out would be a key shown in the place of a text; one it lists and nobody reads
 * is weight for nothing. Both fail here.
 */
const SRC = resolve(__dirname, '..');
const APP = join(SRC, 'app');

interface Module {
  imports: string[];
  namespaces: string[];
  /** `useTranslations` called with something other than one namespace written out. */
  unnamed: boolean;
  client: boolean;
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function resolved(from: string, spec: string): string | null {
  const base = spec.startsWith('@/')
    ? join(SRC, spec.slice(2))
    : spec.startsWith('.')
      ? resolve(dirname(from), spec)
      : null;
  if (!base) return null;
  return (
    [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')].find(
      (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
    ) ?? null
  );
}

const modules = new Map<string, Module>();
function moduleAt(file: string): Module {
  let found = modules.get(file);
  if (!found) {
    const text = readFileSync(file, 'utf8');
    const specs = [
      ...text.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^'";]*?from\s*['"]([^'"]+)['"]/gm),
      ...text.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm),
      ...text.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g),
    ].map(([, spec]) => spec!);
    found = {
      imports: specs.flatMap((spec) => resolved(file, spec) ?? []),
      namespaces: [...text.matchAll(/useTranslations\(\s*'([^']+)'\s*\)/g)].map(
        ([, name]) => name!.split('.')[0]!,
      ),
      unnamed: /useTranslations\((?!\s*'[^']+'\s*\))/.test(text),
      client: /^\s*['"]use client['"]/m.test(text.split('\n').slice(0, 5).join('\n')),
    };
    modules.set(file, found);
  }
  return found;
}

/** The namespaces the modules of `entries` read in the browser, and the modules that name none in writing. */
function readInTheBrowser(entries: string[]): { namespaces: string[]; unnamed: string[] } {
  const seen = new Set<string>();
  const namespaces = new Set<string>();
  const unnamed = new Set<string>();
  const stack: [string, boolean][] = entries.map((file) => [file, false]);
  while (stack.length > 0) {
    const [file, importedByClient] = stack.pop()!;
    const found = moduleAt(file);
    const client = importedByClient || found.client;
    if (seen.has(`${client}:${file}`)) continue;
    seen.add(`${client}:${file}`);
    if (client) {
      found.namespaces.forEach((name) => namespaces.add(name));
      if (found.unnamed) unnamed.add(relative(SRC, file));
    }
    stack.push(...found.imports.map((next): [string, boolean] => [next, client]));
  }
  return { namespaces: [...namespaces].sort(), unnamed: [...unnamed] };
}

/** The files Next.js renders by their names: pages, layouts and the boundaries around them. */
const ENTRIES = sources(APP).filter((file) =>
  /\/(page|layout|template|loading|error|global-error|not-found|default)\.tsx$/.test(file),
);
const GROUPS: Record<Exclude<Part, 'root'>, string> = {
  auth: '(auth)/',
  app: '(app)/',
  admin: 'admin/',
  review: 'review/',
};
const entriesOf = (part: Part): string[] =>
  part === 'root'
    ? // What no group holds, a new page outside them too, and what the root layout renders.
      [
        ...ENTRIES.filter((file) =>
          Object.values(GROUPS).every((prefix) => !relative(APP, file).startsWith(prefix)),
        ),
        join(APP, 'providers.tsx'),
      ]
    : ENTRIES.filter((file) => relative(APP, file).startsWith(GROUPS[part]));

describe('the texts each part of the site hands to the browser', () => {
  for (const part of Object.keys(CLIENT_NAMESPACES) as Part[]) {
    it(`are, for ${part}, the namespaces its components read there, and no others`, () => {
      const { namespaces, unnamed } = readInTheBrowser(entriesOf(part));

      expect(entriesOf(part).length).toBeGreaterThan(0);
      expect(unnamed).toEqual([]);
      expect([...CLIENT_NAMESPACES[part]].sort()).toEqual(namespaces);
    });
  }

  it('are namespaces the catalogue has', () => {
    const catalogue = JSON.parse(
      readFileSync(join(SRC, '..', 'messages', 'en.json'), 'utf8'),
    ) as Record<string, unknown>;
    const unknown = Object.values(CLIENT_NAMESPACES)
      .flat()
      .filter((name) => !(name in catalogue));
    expect(unknown).toEqual([]);
  });

  it('are taken out of the catalogue whole, and nothing else of it', () => {
    const catalogue = { auth: { a: 'A' }, admin: { b: 'B' }, common: { c: 'C' } };

    expect(messagesOf(catalogue, 'review')).toEqual({ admin: { b: 'B' }, common: { c: 'C' } });
    expect(messagesOf(catalogue, 'root')).toEqual({});
  });
});
