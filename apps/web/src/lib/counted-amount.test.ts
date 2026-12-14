// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { countedGrams, farBeyond, kitchenGrams, packFar, piecesInPack } from './counted-amount';

describe('an amount in a counted unit', () => {
  it('weighs its pieces where they have a weight, and nothing where it is weighed or measured already', () => {
    expect(countedGrams(250, 'piece', 30)).toBe(7500);
    expect(countedGrams(250, 'g', 30)).toBeNull();
    expect(countedGrams(3, 'piece', null)).toBeNull();
    expect(countedGrams(0, 'piece', 30)).toBeNull();
  });

  it('weighs, for an amount to cook with, what the API shows once it is kept: to 5 g above 10 g, the gram below', () => {
    // An egg of 57 g: half of one, one and a half, two and a half.
    expect(kitchenGrams(0.5 * 57)).toBe(30);
    expect(kitchenGrams(1.5 * 57)).toBe(85);
    expect(kitchenGrams(2.5 * 57)).toBe(145);
    expect(kitchenGrams(7.4)).toBe(7);
    expect(kitchenGrams(0.2)).toBe(1);
  });

  it('is far beyond what it is held against only past three times it', () => {
    expect(farBeyond(250, 13)).toBe(true);
    expect(farBeyond(39, 13)).toBe(false);
    expect(farBeyond(40, 13)).toBe(true);
    expect(farBeyond(5, 0)).toBe(false);
  });

  it('counts a pack in pieces as the food is sold: by weight through a piece, or counted already', () => {
    expect(piecesInPack({ packSize: 200, gramsPerPiece: 30, canonicalUnit: 'g' })).toBeCloseTo(
      6.67,
      2,
    );
    expect(piecesInPack({ packSize: 10, gramsPerPiece: 60, canonicalUnit: 'piece' })).toBe(10);
    expect(piecesInPack({ packSize: null, gramsPerPiece: 30, canonicalUnit: 'g' })).toBeNull();
    expect(piecesInPack({ packSize: 1000, gramsPerPiece: null, canonicalUnit: 'ml' })).toBeNull();
  });

  it('is asked about in the pantry past three packs of a food counted in pieces, and never where no pack is known', () => {
    const spinach = {
      packSize: 200,
      gramsPerPiece: 30,
      canonicalUnit: 'g',
      displayUnit: 'handful',
    } as const;

    const far = packFar(spinach, 'piece', 250);
    expect(far).toMatchObject({ amount: 250, unit: 'handful', grams: 7500 });
    expect(far && 'packGrams' in far ? far.packGrams : null).toBeCloseTo(200, 9);
    // Three bags are 20 handfuls, kept without a question; grams typed in grams are never asked about.
    expect(packFar(spinach, 'piece', 19)).toBeNull();
    expect(packFar(spinach, 'g', 2500)).toBeNull();
    // Garlic by the clove, of which no pack is known.
    expect(
      packFar({ ...spinach, packSize: null, gramsPerPiece: 5, displayUnit: 'clove' }, 'piece', 250),
    ).toBeNull();
  });
});
