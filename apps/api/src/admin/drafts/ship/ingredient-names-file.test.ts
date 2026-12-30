// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ingredientOverridesPath,
  readIngredientOverrides,
  sameName,
} from './ingredient-overrides.writer.js';

describe('the file of the names people gave ingredients', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'names-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const written = (content: string) => {
    writeFileSync(ingredientOverridesPath(dir), content);
    return readIngredientOverrides(ingredientOverridesPath(dir));
  };

  it('is read as it is, whichever languages a name is in', () => {
    const names = {
      salmon: { name: { pl: 'Łosoś' } },
      kale: { name: { en: 'Kale', pl: 'Jarmuż' }, storageHint: { pl: 'W lodówce.' } },
    };

    expect(written(JSON.stringify(names))).toEqual(names);
  });

  it('is no names where there is none', () => {
    expect(readIngredientOverrides(ingredientOverridesPath(dir))).toEqual({});
  });

  it.each([
    ['is no JSON', '{ "salmon": '],
    ['is a list', '[]'],
    ['has a name that is no text', '{"salmon":{"name":{"pl":7}}}'],
    ['has an empty name', '{"salmon":{"name":{"pl":""}}}'],
    ['has a name in a language there is none of', '{"salmon":{"name":{"xx":"Salmo"}}}'],
    ['has an ingredient without a name', '{"salmon":{"storageHint":{"pl":"W lodówce."}}}'],
  ])('is no names, and stops nothing, where it %s', (_what, content) => {
    expect(written(content)).toEqual({});
  });
});

describe('a name in one language', () => {
  it('is the same as another where both the word and how to keep the food are', () => {
    expect(sameName({ name: 'Łosoś' }, { name: 'Łosoś', storageHint: null })).toBe(true);
    expect(
      sameName({ name: 'Łosoś', storageHint: 'Na lodzie.' }, { name: 'Łosoś', storageHint: null }),
    ).toBe(false);
    expect(sameName({ name: 'Łosoś' }, { name: 'Pstrąg' })).toBe(false);
  });
});
