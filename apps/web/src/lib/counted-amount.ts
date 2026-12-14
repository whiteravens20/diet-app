// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { DisplayUnit, Unit } from '@diet-app/shared';
import { useShownAmount } from './ingredient-format';

/*
 * An amount typed in a counted unit (handfuls, cloves, slices, the pieces of a food that has a weight) by somebody who
 * thinks in grams comes out about thirty times too large, and nothing says so: 250 "handfuls" of spinach for a bag of
 * 250 g. The fields of such an amount show its weight while it is typed, and ask before they keep one far beyond what
 * it is held against: what a shopping list's row needs or its packs give, a pack of the food in the pantry.
 */

/** How many times what it is held against an amount may come to before it is asked about. */
const FAR_BEYOND = 3;

/**
 * An amount asked about, as the question says it: what was typed and in what, what it weighs, and what it was held
 * against, a list's need as the row says it or the weight of a pack of the food.
 */
export type FarPart = { amount: number; unit: DisplayUnit; grams: number } & (
  { need: string } | { packGrams: number }
);

/** What an amount weighs, in grams, where it is counted in pieces of `gramsPerPiece` grams; null otherwise. */
export function countedGrams(
  quantity: number,
  unit: Unit,
  gramsPerPiece: number | null | undefined,
): number | null {
  return unit === 'piece' && gramsPerPiece && quantity > 0 ? quantity * gramsPerPiece : null;
}

/**
 * Grams as the API shows an amount to cook with (`engine/display.ts`): to 5 g above 10 g, to the gram up to it, and
 * never none of what is there.
 */
export function kitchenGrams(grams: number): number {
  const step = grams <= 10 ? 1 : 5;
  return Math.max(1, Math.round(grams / step) * step);
}

/**
 * What an amount typed in the pieces of a food that has a weight comes to, as the fields of an amount say it under them
 * while it is typed: "250 handfuls (7500 g)". Its grams are rounded as what the field fills is shown once it is kept:
 * what a pantry holds to the gram (`stock`), an amount to cook with in the API's steps (`kitchen`): a diary entry, a
 * meal of one's own, a line of a recipe. Null for grams and millilitres, for a food whose piece has no weight, and for
 * nothing typed.
 */
export function useCountedWeight(
  as: 'stock' | 'kitchen' = 'stock',
): (
  quantity: number,
  unit: Unit,
  food: { gramsPerPiece?: number | null; displayUnit?: DisplayUnit | null },
) => string | null {
  const shownAmount = useShownAmount();
  return (quantity, unit, food) => {
    const grams = countedGrams(quantity, unit, food.gramsPerPiece);
    if (grams === null) return null;
    return shownAmount({
      quantity,
      unit: food.displayUnit ?? 'piece',
      grams: as === 'kitchen' ? kitchenGrams(grams) : Math.round(grams),
    });
  };
}

/** Whether an amount is so far beyond what it is held against that it is asked about before it is kept. */
export function farBeyond(quantity: number, against: number): boolean {
  return against > 0 && quantity > FAR_BEYOND * against;
}

/**
 * What a pack of a food comes to in its pieces, where the pantry counts it so: its size is in the food's own unit,
 * pieces already for what is sold counted, grams for what is weighed. Null where no pack is known or none converts.
 */
export function piecesInPack(food: {
  packSize?: number | null;
  gramsPerPiece?: number | null;
  canonicalUnit: Unit;
}): number | null {
  if (!food.packSize) return null;
  if (food.canonicalUnit === 'piece') return food.packSize;
  return food.canonicalUnit === 'g' && food.gramsPerPiece
    ? food.packSize / food.gramsPerPiece
    : null;
}

/**
 * What the pantry asks of [quantity] of a food in [unit] before it keeps it: an amount counted in pieces that have a
 * weight, more than three packs of the food. Null for an amount it keeps without asking, and for a food of which no
 * pack is known: a pantry has no need to hold an amount against.
 */
export function packFar(
  food: {
    packSize?: number | null;
    gramsPerPiece?: number | null;
    canonicalUnit: Unit;
    displayUnit?: DisplayUnit | null;
  },
  unit: Unit,
  quantity: number,
): FarPart | null {
  const grams = countedGrams(quantity, unit, food.gramsPerPiece);
  const pack = piecesInPack(food);
  if (grams === null || pack === null || !farBeyond(quantity, pack)) return null;
  return {
    amount: quantity,
    unit: food.displayUnit ?? 'piece',
    grams,
    packGrams: (pack * grams) / quantity,
  };
}
