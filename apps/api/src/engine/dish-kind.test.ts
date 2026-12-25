// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import type { DishTraits, ProteinKind } from '@diet-app/shared';
import { dishKindOf } from './dish-kind.js';
import type { ProteinLine } from './optimizer.js';

const PLATE: DishTraits = { taste: 'savoury', form: 'plate', starchBase: 'none' };

/** So many grams of a food with this much protein in a hundred of them. */
const grams = (
  quantity: number,
  proteinPer100: number,
  proteinKind: ProteinKind | null,
): ProteinLine => ({
  quantity,
  unit: 'g',
  ingredient: {
    canonicalUnit: 'g',
    gramsPerPiece: null,
    density: null,
    proteinPer100,
    proteinKind,
  },
});

const chicken = grams(150, 22.5, 'chicken');
const egg: ProteinLine = {
  quantity: 2,
  unit: 'piece',
  ingredient: {
    canonicalUnit: 'g',
    gramsPerPiece: 55,
    density: null,
    proteinPer100: 12.6,
    proteinKind: 'eggs',
  },
};
const rice = grams(80, 7, null);

describe('what is drawn for a dish', () => {
  it('is its form where the form says it, whatever is in it', () => {
    for (const form of ['soup', 'salad', 'sandwich'] as const)
      expect(dishKindOf('Chicken and rice', { ...PLATE, form }, [chicken, rice])).toBe(form);
  });

  it('is what its title names, in either language', () => {
    expect(dishKindOf('Placuszki jaglane z tofu', PLATE, [chicken])).toBe('pancakes');
    expect(dishKindOf('French toast with apple', PLATE, [egg])).toBe('pancakes');
    expect(dishKindOf('Red lentil stew with tofu', PLATE, [chicken])).toBe('stew');
    expect(dishKindOf('Gulasz z soczewicy', PLATE, [chicken])).toBe('stew');
    expect(dishKindOf('Chickpea curry', PLATE, [chicken])).toBe('stew');
  });

  it('takes no spice in a title for a stew', () => {
    expect(dishKindOf('Curry-roasted chicken', PLATE, [chicken])).toBe('meat');
    expect(dishKindOf('Chicken with chili and lime', PLATE, [chicken])).toBe('meat');
  });

  it('is pasta where the dish is built on it, whatever goes with it', () => {
    expect(dishKindOf('Chicken penne', { ...PLATE, starchBase: 'pasta' }, [chicken])).toBe('pasta');
  });

  it('is a porridge or a yogurt bowl where the dish is a sweet one, by what it is built on', () => {
    const sweet: DishTraits = { taste: 'sweet', form: 'porridge_dessert', starchBase: 'groats' };
    const yogurt = grams(200, 9, 'dairy');
    expect(dishKindOf('Overnight oats', sweet, [yogurt])).toBe('porridge');
    expect(dishKindOf('Rice pudding', { ...sweet, starchBase: 'rice' }, [yogurt])).toBe('porridge');
    expect(dishKindOf('Greek yogurt', { ...sweet, starchBase: 'none' }, [yogurt])).toBe('yogurt');
  });

  it('is what the dish has most of its protein from', () => {
    expect(dishKindOf('A', PLATE, [grams(150, 20, 'fish'), egg])).toBe('fish');
    expect(dishKindOf('B', PLATE, [grams(100, 18, 'seafood'), rice])).toBe('fish');
    expect(dishKindOf('C', PLATE, [egg, grams(20, 37, 'pork')])).toBe('eggs');
    expect(dishKindOf('D', PLATE, [grams(150, 14, 'legumes'), rice])).toBe('pulses');
    // Two meats are one drawing: together they outweigh the eggs.
    expect(dishKindOf('E', PLATE, [egg, grams(40, 22, 'turkey'), grams(20, 37, 'pork')])).toBe(
      'meat',
    );
  });

  it('is a bowl of rice or groats where no such food gives a fifth of the protein, and else a plate', () => {
    const cheese = grams(120, 25, 'dairy');
    const spoon = grams(20, 14, 'legumes');
    expect(dishKindOf('F', { ...PLATE, starchBase: 'rice' }, [cheese, rice, spoon])).toBe('grains');
    expect(dishKindOf('G', PLATE, [cheese, spoon])).toBe('plate');
    expect(dishKindOf('H', PLATE, [])).toBe('plate');
  });
});
