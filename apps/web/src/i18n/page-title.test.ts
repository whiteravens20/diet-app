// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { asTitle } from './page-title';

const APP = resolve(__dirname, '../app');

/** The folder of every page of the site, under `app`. */
const pages = readdirSync(APP, { recursive: true, encoding: 'utf8' })
  .filter((file) => /(^|\/)page\.tsx$/.test(file))
  .map((file) => relative(APP, resolve(APP, file, '..')) || '.');

/** The text a key of the catalogue names. */
const textOf = (key: string): unknown =>
  key
    .split('.')
    .reduce<unknown>((at, name) => (at as Record<string, unknown> | undefined)?.[name], messages);

describe("the name of a page in the browser's tab", () => {
  it.each(pages)('is its own: %s', (page) => {
    // Named by itself or by the layout beside it: one further up is another page's.
    const written = ['page.tsx', 'layout.tsx']
      .map((file) => join(APP, page, file))
      .filter((file) => existsSync(file))
      .map((file) => readFileSync(file, 'utf8'))
      .join('\n');

    expect(written).toMatch(/\bgenerateMetadata\b/);
    for (const [, key] of written.matchAll(/\btitled\('([^']+)'\)/g))
      expect(textOf(key!), key).toEqual(expect.any(String));
  });

  it('is its heading without the mark the heading ends with', () => {
    expect(asTitle('A week of meals, counted to the calorie.')).toBe(
      'A week of meals, counted to the calorie',
    );
    expect(asTitle('Confirming your email…')).toBe('Confirming your email');
    expect(asTitle('Diary')).toBe('Diary');
  });
});
