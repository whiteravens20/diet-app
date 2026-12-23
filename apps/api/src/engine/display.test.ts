// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import {
  displayAmount,
  displayPantry,
  displayStock,
  isCounted,
  pantryTake,
  quantityToBuy,
  quantityToClaim,
  shoppingUnit,
  type DisplayedIngredient,
} from './display.js';

const CHICKEN: DisplayedIngredient = {
  canonicalUnit: 'g',
  gramsPerPiece: null,
  density: null,
  displayUnit: null,
};
const MILK: DisplayedIngredient = {
  canonicalUnit: 'ml',
  gramsPerPiece: null,
  density: 1.03,
  displayUnit: null,
};
const EGG: DisplayedIngredient = {
  canonicalUnit: 'g',
  gramsPerPiece: 55,
  density: null,
  displayUnit: 'piece',
};
const BREAD: DisplayedIngredient = {
  canonicalUnit: 'g',
  gramsPerPiece: 40,
  density: null,
  displayUnit: 'slice',
};
const GARLIC: DisplayedIngredient = {
  canonicalUnit: 'g',
  gramsPerPiece: 5,
  density: null,
  displayUnit: 'clove',
};
const SPINACH: DisplayedIngredient = {
  canonicalUnit: 'g',
  gramsPerPiece: 30,
  density: null,
  displayUnit: 'handful',
};
const ONION: DisplayedIngredient = {
  canonicalUnit: 'g',
  gramsPerPiece: 110,
  density: null,
  displayUnit: 'piece',
};
/** Has a weight per piece, but is weighed, not counted. */
const TOMATO: DisplayedIngredient = {
  canonicalUnit: 'g',
  gramsPerPiece: 120,
  density: null,
  displayUnit: null,
};
/** Measured with a teaspoon, as the curated data has them: 2.3 g of paprika, 6 g of salt, 5 ml of lemon juice. */
const PAPRIKA: DisplayedIngredient = {
  canonicalUnit: 'g',
  gramsPerPiece: null,
  density: null,
  displayUnit: null,
  perTeaspoon: 2.3,
};
const SALT: DisplayedIngredient = { ...PAPRIKA, perTeaspoon: 6 };
const LEMON_JUICE: DisplayedIngredient = {
  canonicalUnit: 'ml',
  gramsPerPiece: null,
  density: 1.031,
  displayUnit: null,
  perTeaspoon: 5,
};

describe('an amount to cook with', () => {
  it.each([
    [213, 215],
    [212, 210],
    [212.4, 210],
    [1000, 1000],
    [12.4, 10],
    [12.6, 15],
  ])('rounds %s g to the nearest 5 g: %s', (exact, shownAs) => {
    expect(displayAmount(exact, 'g', CHICKEN)).toEqual({ quantity: shownAs, unit: 'g' });
  });

  it.each([
    [3, 3],
    [3.4, 3],
    [7.5, 8],
    [10, 10],
  ])('keeps a small amount of %s g to the gram: %s', (exact, shownAs) => {
    expect(displayAmount(exact, 'g', CHICKEN)).toEqual({ quantity: shownAs, unit: 'g' });
  });

  it('never shows something as nothing', () => {
    expect(displayAmount(0.2, 'g', CHICKEN)).toEqual({ quantity: 1, unit: 'g' });
    expect(displayAmount(0, 'g', CHICKEN)).toEqual({ quantity: 0, unit: 'g' });
  });

  it('rounds millilitres the same way, and shows a volume ingredient in millilitres whatever the line is in', () => {
    expect(displayAmount(248, 'ml', MILK)).toEqual({ quantity: 250, unit: 'ml' });
    expect(displayAmount(206, 'g', MILK)).toEqual({ quantity: 200, unit: 'ml' });
  });

  it('shows eggs, bread, garlic and spinach in pieces of their own, whatever the line is in', () => {
    expect(displayAmount(110, 'g', EGG)).toEqual({ quantity: 2, unit: 'piece', grams: 110 });
    expect(displayAmount(3, 'piece', EGG)).toEqual({ quantity: 3, unit: 'piece', grams: 165 });
    expect(displayAmount(80, 'g', BREAD)).toEqual({ quantity: 2, unit: 'slice', grams: 80 });
    expect(displayAmount(10, 'g', GARLIC)).toEqual({ quantity: 2, unit: 'clove', grams: 10 });
    expect(displayAmount(30, 'g', SPINACH)).toEqual({ quantity: 1, unit: 'handful', grams: 30 });
  });

  it('shows garlic in whole cloves, the nearest number and at least one, however little of one it is', () => {
    expect(displayAmount(7, 'g', GARLIC)).toEqual({ quantity: 1, unit: 'clove', grams: 5 });
    expect(displayAmount(8, 'g', GARLIC)).toEqual({ quantity: 2, unit: 'clove', grams: 10 });
    expect(displayAmount(12.5, 'g', GARLIC)).toEqual({ quantity: 3, unit: 'clove', grams: 15 });
    // A fifth of a clove, which another counted thing shows by weight: a clove is used whole.
    expect(displayAmount(1, 'g', GARLIC)).toEqual({ quantity: 1, unit: 'clove', grams: 5 });
    expect(displayAmount(0.5, 'piece', GARLIC)).toEqual({ quantity: 1, unit: 'clove', grams: 5 });
    // Nothing stays nothing.
    expect(displayAmount(0, 'g', GARLIC)).toEqual({ quantity: 0, unit: 'g' });
  });

  it('rounds pieces to halves', () => {
    expect(displayAmount(176, 'g', EGG)).toEqual({ quantity: 3, unit: 'piece', grams: 175 });
    expect(displayAmount(140, 'g', EGG)).toEqual({ quantity: 2.5, unit: 'piece', grams: 140 });
    expect(displayAmount(20, 'g', EGG)).toEqual({ quantity: 0.5, unit: 'piece', grams: 20 });
  });

  it('shows an amount too small to be half a piece by weight', () => {
    expect(displayAmount(5, 'g', ONION)).toEqual({ quantity: 5, unit: 'g' });
    expect(displayAmount(27, 'g', ONION)).toEqual({ quantity: 25, unit: 'g' });
    expect(displayAmount(28, 'g', ONION)).toEqual({ quantity: 0.5, unit: 'piece', grams: 30 });
  });

  it('shows an ingredient that is weighed in grams even where a recipe counts it', () => {
    expect(displayAmount(2, 'piece', TOMATO)).toEqual({ quantity: 240, unit: 'g' });
  });

  it('shows a line it cannot convert as it was written', () => {
    expect(displayAmount(2.2, 'piece', CHICKEN)).toEqual({ quantity: 2, unit: 'piece' });
    expect(displayAmount(0.1, 'piece', CHICKEN)).toEqual({ quantity: 0.5, unit: 'piece' });
  });
});

describe('an ingredient measured with a teaspoon', () => {
  it('is shown in a quarter or a half of one, then in whole ones to the nearest half, up to four', () => {
    expect(displayAmount(0.6, 'g', PAPRIKA)).toEqual({ quantity: 0.25, unit: 'tsp' });
    expect(displayAmount(1.15, 'g', PAPRIKA)).toEqual({ quantity: 0.5, unit: 'tsp' });
    expect(displayAmount(2.3, 'g', PAPRIKA)).toEqual({ quantity: 1, unit: 'tsp' });
    expect(displayAmount(3.6, 'g', PAPRIKA)).toEqual({ quantity: 1.5, unit: 'tsp' });
    expect(displayAmount(9.4, 'g', PAPRIKA)).toEqual({ quantity: 4, unit: 'tsp' });
    expect(displayAmount(12, 'ml', LEMON_JUICE)).toEqual({ quantity: 2.5, unit: 'tsp' });
  });

  it('is shown in pinches, a sixteenth of a teaspoon each, below a quarter of one when it is dry', () => {
    expect(displayAmount(0.3, 'g', PAPRIKA)).toEqual({ quantity: 2, unit: 'pinch' });
    expect(displayAmount(1, 'g', SALT)).toEqual({ quantity: 3, unit: 'pinch' });
    expect(displayAmount(0.05, 'g', PAPRIKA)).toEqual({ quantity: 1, unit: 'pinch' });
    // Four pinches are a quarter of a teaspoon.
    expect(displayAmount(1.4, 'g', SALT)).toEqual({ quantity: 0.25, unit: 'tsp' });
  });

  it('shows a liquid too little for a quarter of a teaspoon in millilitres, not in pinches', () => {
    expect(displayAmount(1, 'ml', LEMON_JUICE)).toEqual({ quantity: 1, unit: 'ml' });
  });

  it('shows more than four teaspoons by weight or volume', () => {
    expect(displayAmount(11.5, 'g', PAPRIKA)).toEqual({ quantity: 10, unit: 'g' });
    expect(displayAmount(47, 'ml', LEMON_JUICE)).toEqual({ quantity: 45, unit: 'ml' });
  });

  it('measures a line written in another unit after converting it', () => {
    expect(displayAmount(12.4, 'g', LEMON_JUICE)).toEqual({ quantity: 2.5, unit: 'tsp' });
  });

  it('is bought, listed and stocked by weight or volume all the same', () => {
    expect(shoppingUnit(PAPRIKA)).toEqual({ unit: 'g', displayUnit: 'g' });
    expect(shoppingUnit(LEMON_JUICE)).toEqual({ unit: 'ml', displayUnit: 'ml' });
    expect(displayStock(40, 'g', PAPRIKA)).toEqual({ quantity: 40, unit: 'g' });
  });
});

describe('an ingredient that is counted', () => {
  it('needs both a name for a piece and a weight for one', () => {
    expect(isCounted(EGG)).toBe(true);
    expect(isCounted(TOMATO)).toBe(false);
    expect(isCounted({ ...CHICKEN, displayUnit: 'piece' })).toBe(false);
  });
});

describe('what a pantry row holds', () => {
  it('is shown in the unit of the row, a piece called what the ingredient calls it', () => {
    expect(displayStock(6, 'piece', EGG)).toEqual({ quantity: 6, unit: 'piece', grams: 330 });
    expect(displayStock(4, 'piece', BREAD)).toEqual({ quantity: 4, unit: 'slice', grams: 160 });
    expect(displayStock(220, 'g', EGG)).toEqual({ quantity: 220, unit: 'g' });
    expect(displayStock(2, 'piece', TOMATO)).toEqual({ quantity: 2, unit: 'piece', grams: 240 });
  });

  it('is rounded to the gram and to half a piece, not to 5 g: it is a count of what is there', () => {
    expect(displayStock(213.4, 'g', CHICKEN)).toEqual({ quantity: 213, unit: 'g' });
    expect(displayStock(6.5454, 'piece', EGG)).toEqual({
      quantity: 6.5,
      unit: 'piece',
      grams: 360,
    });
    expect(displayStock(0.1, 'piece', EGG)).toEqual({ quantity: 0.5, unit: 'piece', grams: 6 });
    expect(displayStock(0, 'g', CHICKEN)).toEqual({ quantity: 0, unit: 'g' });
  });
});

describe('an amount of the pantry in the canonical unit', () => {
  it('is shown as the pantry keeps the food: what is counted in its pieces, the rest by weight or volume', () => {
    expect(displayPantry(110, EGG)).toEqual({ quantity: 2, unit: 'piece', grams: 110 });
    expect(displayPantry(80, BREAD)).toEqual({ quantity: 2, unit: 'slice', grams: 80 });
    expect(displayPantry(213.4, CHICKEN)).toEqual({ quantity: 213, unit: 'g' });
    expect(displayPantry(250, MILK)).toEqual({ quantity: 250, unit: 'ml' });
    expect(displayPantry(240, TOMATO)).toEqual({ quantity: 240, unit: 'g' });
  });

  it('is taken as it is shown: to the gram, the millilitre or half a piece, given back in the canonical unit', () => {
    expect(pantryTake(110, EGG)).toBe(110);
    expect(pantryTake(100, EGG)).toBe(110);
    expect(pantryTake(70, BREAD)).toBe(80);
    expect(pantryTake(147.6, CHICKEN)).toBe(148);
    expect(pantryTake(249.4, MILK)).toBe(249);
    expect(pantryTake(0.4, CHICKEN)).toBe(0);
    expect(pantryTake(10, EGG)).toBe(0);
    expect(pantryTake(0, EGG)).toBe(0);
  });

  it('is taken in the whole cloves the meal shows, of garlic, which nobody cuts', () => {
    expect(pantryTake(8, GARLIC)).toBe(10);
    expect(pantryTake(7, GARLIC)).toBe(5);
    expect(pantryTake(1, GARLIC)).toBe(5);
    expect(pantryTake(0, GARLIC)).toBe(0);
  });
});

describe('a shopping row', () => {
  it('is counted in pieces for what is counted, and in the canonical unit otherwise', () => {
    expect(shoppingUnit(EGG)).toEqual({ unit: 'piece', displayUnit: 'piece' });
    expect(shoppingUnit(BREAD)).toEqual({ unit: 'piece', displayUnit: 'slice' });
    expect(shoppingUnit(CHICKEN)).toEqual({ unit: 'g', displayUnit: 'g' });
    expect(shoppingUnit(MILK)).toEqual({ unit: 'ml', displayUnit: 'ml' });
    expect(shoppingUnit(TOMATO)).toEqual({ unit: 'g', displayUnit: 'g' });
  });

  it.each([
    [3.2, 'piece', 4],
    [4, 'piece', 4],
    [4.0000000004, 'piece', 4],
    [0.1, 'piece', 1],
    [212.4, 'g', 215],
    [215, 'g', 215],
    [3.2, 'g', 4],
    [10.5, 'ml', 15],
    [0, 'g', 0],
  ] as const)('asks to buy at least the need: %s %s becomes %s', (need, unit, buy) => {
    expect(quantityToBuy(need, unit)).toBe(buy);
  });

  it.each([
    [2.5, 'piece', 6, 2],
    [8, 'piece', 6, 6],
    [0.9, 'piece', 6, 0],
    [237.5, 'g', 500, 235],
    [700, 'g', 500, 500],
    [4.9, 'g', 500, 4],
    [-3, 'g', 500, 0],
  ] as const)(
    'counts on %s %s of the pantry for a need of %s as %s',
    (available, unit, need, claim) => {
      expect(quantityToClaim(available, unit, need)).toBe(claim);
    },
  );
});
