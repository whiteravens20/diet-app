// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * An error that comes after a press is read out by a screen reader only where its element says it is one: the red it is
 * set in says it to the eye alone, and a reader stays on the button that was pressed.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');

function sources(dir: string = SRC): { path: string; text: string }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    if (!entry.name.endsWith('.tsx') || entry.name.endsWith('.test.tsx')) return [];
    return [{ path: relative(SRC, full), text: readFileSync(full, 'utf8') }];
  });
}

/** The red lines of a page whose whole text is an error as it came: `<p className="… text-destructive">{error}</p>`. */
const errorLines = (text: string): string[] =>
  text.match(
    /<(?:p|span|div)\b[^>]*\btext-destructive\b[^>]*>\s*\{\w*[eE]rror(?:Of\([^)]*\))?\}\s*<\//g,
  ) ?? [];

describe('an error as it came', () => {
  it('is announced wherever a page shows one', () => {
    // One stands in a region that is read out whole.
    const inARegion = join('app', 'admin', 'recipe-import.tsx');
    const silent = sources()
      .filter(({ path }) => path !== inARegion)
      .flatMap(({ path, text }) =>
        errorLines(text)
          .filter((line) => !/role="alert"/.test(line))
          .map((line) => `${path}: ${line}`),
      );

    expect(silent).toEqual([]);
  });

  it('is found in the pages, whatever its line is called', () => {
    const found = sources().reduce((count, { text }) => count + errorLines(text).length, 0);

    expect(found).toBeGreaterThanOrEqual(30);
    expect(errorLines('<p className="text-sm text-destructive">{loginError}</p>')).toHaveLength(1);
    expect(errorLines('<p className="text-sm text-muted-foreground">{error}</p>')).toEqual([]);
  });
});
