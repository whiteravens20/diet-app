// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readInstanceDirectory } from './instance-directory.js';
import { instanceDataWritable } from './restore.js';

const aDirectory = () => mkdtempSync(join(tmpdir(), 'diet-app-instance-state-'));
/** The superuser may write anywhere: what a mode forbids cannot be seen as one. */
const asSuperuser = process.getuid?.() === 0;

describe("what the instance's data directory holds", () => {
  it('is every row of every file as it stands, with the files that cannot be read named', () => {
    const dir = aDirectory();
    mkdirSync(join(dir, 'recipes'));
    writeFileSync(
      join(dir, 'recipes', 'ship-1.json'),
      JSON.stringify([{ slug: 'a', fromLater: true }, 'no recipe']),
    );
    writeFileSync(join(dir, 'recipes', 'ship-2.json'), '{ not json');
    writeFileSync(join(dir, 'recipes', 'ship-3.json'), '{"slug":"b"}');
    writeFileSync(join(dir, 'recipes', 'notes.txt'), 'not a batch');
    writeFileSync(
      join(dir, 'ingredient-overrides.json'),
      // A language this version does not know is kept as it is.
      JSON.stringify({ tomato: { name: { pl: 'Pomidor', xx: 'Tomate' } } }),
    );
    writeFileSync(
      join(dir, 'products.json'),
      JSON.stringify({ products: [{ code: '1', more: 2 }] }),
    );

    expect(readInstanceDirectory(dir)).toEqual({
      recipeFiles: ['recipes/ship-1.json'],
      recipes: [
        { file: 'recipes/ship-1.json', index: 0, row: { slug: 'a', fromLater: true } },
        { file: 'recipes/ship-1.json', index: 1, row: 'no recipe' },
      ],
      names: { tomato: { name: { pl: 'Pomidor', xx: 'Tomate' } } },
      products: [{ code: '1', more: 2 }],
      unreadable: [
        { file: 'recipes/ship-2.json', reason: 'not-json' },
        { file: 'recipes/ship-3.json', reason: 'not-a-batch' },
      ],
    });
  });

  it('says of the names and the products too when their file is not one', () => {
    const dir = aDirectory();
    writeFileSync(join(dir, 'ingredient-overrides.json'), '{"tomato":"Pomidor"}');
    writeFileSync(join(dir, 'products.json'), '[]');

    expect(readInstanceDirectory(dir).unreadable).toEqual([
      { file: 'ingredient-overrides.json', reason: 'not-an-override-file' },
      { file: 'products.json', reason: 'not-a-product-file' },
    ]);
  });

  it('is nothing, and writable, where the directory is not made yet but can be', () => {
    const dir = join(aDirectory(), 'instance-data');

    expect(readInstanceDirectory(dir)).toEqual({
      recipeFiles: [],
      recipes: [],
      names: {},
      products: [],
      unreadable: [],
    });
    expect(instanceDataWritable(dir)).toBe(true);
  });

  it.skipIf(asSuperuser)(
    'is not writable where the API may not write: a ship there leaves no copy',
    () => {
      const dir = aDirectory();
      chmodSync(dir, 0o500);

      expect(instanceDataWritable(dir)).toBe(false);
      // Nor where the directory would have to be made inside one that is closed.
      expect(instanceDataWritable(join(dir, 'instance-data'))).toBe(false);
    },
  );
});
