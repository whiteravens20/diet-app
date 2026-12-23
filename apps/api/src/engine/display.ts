// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Quantities as people read them.
 *
 * The engine works with exact numbers: 212.4 g of chicken, 3.2 eggs. Nobody
 * weighs out 212.4 g or buys 3.2 eggs, so everything that leaves the API to be
 * read goes through here once. The exact number stays what nutrition, the
 * pantry and every later calculation use.
 *
 *  - Grams and millilitres: to the nearest 5 above 10, to the nearest 1 up to
 *    10 (a 3 g pinch must not become 5 g or nothing).
 *  - An ingredient that is counted (`displayUnit`): in pieces of its own, to
 *    the nearest half. An amount too small to be half a piece stays in grams.
 *    A clove of garlic is used whole: in whole cloves, the nearest number and
 *    at least one, however little of one the amount is.
 *  - An ingredient measured with a teaspoon (`perTeaspoon`): a quarter or a
 *    half of one, or whole ones to the nearest half, up to four; less than a
 *    quarter of a dry one in pinches, a sixteenth of a teaspoon each; more
 *    than four by weight or volume.
 *  - What one buys is rounded up: whole pieces, the next 5 g or 5 ml.
 *  - A quantity that is not zero is never shown as zero.
 */
import type { DisplayAmount, DisplayUnit, NaturalUnit, Unit } from '@diet-app/shared';
import { convertUnit, unitsOf, UnitConversionError, type ConvertibleIngredient } from './units.js';

/** An ingredient as the display rules need to know it. */
export type DisplayedIngredient = ConvertibleIngredient & {
  /** What a piece of it is called, when it is counted instead of weighed. */
  displayUnit: string | null;
  /** How much a level teaspoon holds, in the canonical unit, when it is measured with one. */
  perTeaspoon?: number | null;
};

/** Below this share of a piece an amount is shown by weight: "5 g onion", not "half an onion". */
const SMALLEST_PIECE = 0.25;

/** The pieces nobody cuts, shown whole whatever the amount: a clove of garlic. */
const NEVER_CUT: ReadonlySet<DisplayUnit> = new Set(['clove']);

/** The noise of converting units: 3.0000000004 pieces are 3. */
const EPSILON = 1e-6;

const nearest = (value: number, step: number): number => Math.round(value / step) * step;
/** What is never cut, in whole pieces: the nearest number and at least one, however little of one it is. */
const uncut = (pieces: number): number => Math.max(1, nearest(pieces, 1));
const up = (value: number, step: number): number => Math.ceil((value - EPSILON) / step) * step;
const down = (value: number, step: number): number => Math.floor((value + EPSILON) / step) * step;

/** The step grams and millilitres are counted in at this size. */
const massStep = (value: number): number => (value <= 10 ? 1 : 5);

/** A pinch is a sixteenth of a teaspoon: four make the quarter of one. */
const PINCHES_PER_TEASPOON = 16;

/** Above this many teaspoons an amount is shown by weight or volume: nobody counts out nine of them. */
const MOST_TEASPOONS = 4;

/**
 * An amount, in the canonical unit, of what is measured with a teaspoon, as
 * teaspoons or pinches; null where it is more than a few teaspoons. Pinches are
 * for what is dry: a liquid that little stays in millilitres.
 */
function spoonAmount(value: number, perTeaspoon: number, dry: boolean): DisplayAmount | null {
  const teaspoons = value / perTeaspoon;
  const pinches = Math.round(teaspoons * PINCHES_PER_TEASPOON);
  if (pinches < PINCHES_PER_TEASPOON / 4) {
    return dry ? { quantity: Math.max(1, pinches), unit: 'pinch' } : null;
  }
  const quantity = teaspoons < 0.375 ? 0.25 : nearest(teaspoons, 0.5);
  return quantity <= MOST_TEASPOONS ? { quantity, unit: 'tsp' } : null;
}

function converted(
  quantity: number,
  unit: Unit,
  target: Unit,
  ingredient: ConvertibleIngredient,
): number | null {
  try {
    return convertUnit(quantity, unit, target, ingredient);
  } catch (err) {
    if (!(err instanceof UnitConversionError)) throw err;
    return null;
  }
}

/** Whether the ingredient is one that is counted in pieces of its own. */
export function isCounted(
  ingredient: DisplayedIngredient,
): ingredient is DisplayedIngredient & { displayUnit: NaturalUnit } {
  return (
    ingredient.displayUnit !== null &&
    converted(1, 'piece', ingredient.canonicalUnit, ingredient) !== null
  );
}

/**
 * The units the pantry takes an ingredient in, the one to offer first first:
 * pieces first for what is counted, and the others it converts from, which the
 * pantry keeps in pieces all the same, so that it is never there twice;
 * otherwise every unit an amount of it converts from.
 */
export function pantryUnitsOf(ingredient: DisplayedIngredient): Unit[] {
  const units = unitsOf(ingredient);
  return isCounted(ingredient) ? ['piece', ...units.filter((unit) => unit !== 'piece')] : units;
}

/** A quantity of at least one step: what is there is never shown as nothing. */
const shown = (value: number, rounded: number, step: number): number =>
  value > EPSILON && rounded < step ? step : rounded;

/**
 * The weight of an amount shown in pieces, rounded as an amount to cook with is (to 5 g above
 * 10 g) or, for what a pantry holds, to the gram; nothing where a piece of it has no weight.
 */
function weightOf(
  quantity: number,
  unit: Unit,
  ingredient: ConvertibleIngredient,
  stock = false,
): { grams?: number } {
  const grams = converted(quantity, unit, 'g', ingredient);
  if (grams === null || grams <= EPSILON) return {};
  const step = stock ? 1 : massStep(grams);
  return { grams: shown(grams, nearest(grams, step), 1) };
}

/** An amount to cook with: a line of a recipe, or what a planned meal takes. */
export function displayAmount(
  quantity: number,
  unit: Unit,
  ingredient: DisplayedIngredient,
): DisplayAmount {
  if (isCounted(ingredient)) {
    const pieces = converted(quantity, unit, 'piece', ingredient);
    if (pieces !== null && pieces > EPSILON && NEVER_CUT.has(ingredient.displayUnit)) {
      const whole = uncut(pieces);
      return {
        quantity: whole,
        unit: ingredient.displayUnit,
        ...weightOf(whole, 'piece', ingredient),
      };
    }
    if (pieces !== null && pieces >= SMALLEST_PIECE) {
      return {
        quantity: nearest(pieces, 0.5),
        unit: ingredient.displayUnit,
        ...weightOf(quantity, unit, ingredient),
      };
    }
  }
  const amount = converted(quantity, unit, ingredient.canonicalUnit, ingredient);
  if (amount !== null && amount > EPSILON && ingredient.perTeaspoon) {
    const spoons = spoonAmount(amount, ingredient.perTeaspoon, ingredient.canonicalUnit === 'g');
    if (spoons) return spoons;
  }
  // What cannot be converted is shown as it was written.
  const [value, inUnit] = amount === null ? [quantity, unit] : [amount, ingredient.canonicalUnit];
  if (inUnit === 'piece')
    return {
      quantity: shown(value, nearest(value, 0.5), 0.5),
      unit: 'piece',
      ...weightOf(value, 'piece', ingredient),
    };
  const step = massStep(value);
  return { quantity: shown(value, nearest(value, step), 1), unit: inUnit };
}

/** What a pantry row holds: in the row's own unit, a piece called what the ingredient calls it. */
export function displayStock(
  quantity: number,
  unit: Unit,
  ingredient: DisplayedIngredient,
): DisplayAmount {
  if (unit === 'piece') {
    const name: DisplayUnit = isCounted(ingredient) ? ingredient.displayUnit : 'piece';
    return {
      quantity: shown(quantity, nearest(quantity, 0.5), 0.5),
      unit: name,
      ...weightOf(quantity, 'piece', ingredient, true),
    };
  }
  return { quantity: shown(quantity, nearest(quantity, 1), 1), unit };
}

/**
 * An amount of the pantry's, in the canonical unit, in the unit the pantry counts the food in (`shoppingUnit`): what
 * is counted in its pieces, the rest by weight or volume; null where it cannot be converted.
 */
function inPantryUnit(
  quantity: number,
  ingredient: DisplayedIngredient,
): { value: number; unit: Unit } | null {
  const { unit } = shoppingUnit(ingredient);
  const value = converted(quantity, ingredient.canonicalUnit, unit, ingredient);
  return value === null ? null : { value, unit };
}

/** An amount of the pantry's, in the canonical unit, as a row of the pantry shows it: what is counted in its pieces. */
export function displayPantry(quantity: number, ingredient: DisplayedIngredient): DisplayAmount {
  const counted = inPantryUnit(quantity, ingredient);
  return counted === null
    ? displayStock(quantity, ingredient.canonicalUnit, ingredient)
    : displayStock(counted.value, counted.unit, ingredient);
}

/**
 * What taking `quantity`, in the canonical unit, off the pantry takes, back in the canonical unit: the amount as the
 * pantry shows it (`displayPantry`), to the gram, the millilitre or half a piece, since what is shown as taken is
 * what is taken; nothing where that comes to nothing. Of what is never cut, the whole pieces a meal shows
 * (`displayAmount`).
 */
export function pantryTake(quantity: number, ingredient: DisplayedIngredient): number {
  const counted = inPantryUnit(quantity, ingredient);
  const { value, unit } = counted ?? { value: quantity, unit: ingredient.canonicalUnit };
  if (value <= EPSILON) return 0;
  const whole = unit === 'piece' && isCounted(ingredient) && NEVER_CUT.has(ingredient.displayUnit);
  const rounded = whole ? uncut(value) : nearest(value, unit === 'piece' ? 0.5 : 1);
  if (rounded <= EPSILON) return 0;
  return converted(rounded, unit, ingredient.canonicalUnit, ingredient) ?? rounded;
}

/** The unit a shopping row of the ingredient is counted in, and what to call it. */
export function shoppingUnit(ingredient: DisplayedIngredient): {
  unit: Unit;
  displayUnit: DisplayUnit;
} {
  if (isCounted(ingredient)) return { unit: 'piece', displayUnit: ingredient.displayUnit };
  return { unit: ingredient.canonicalUnit, displayUnit: ingredient.canonicalUnit };
}

/** How much to buy for a need of `quantity` in a shopping row's unit: rounded up to what one buys. */
export function quantityToBuy(quantity: number, unit: Unit): number {
  if (quantity <= EPSILON) return 0;
  return unit === 'piece' ? up(quantity, 1) : up(quantity, massStep(quantity));
}

/**
 * How much of a need the pantry may be counted on for: rounded down to what
 * one counts, so that a list never claims a fraction of an egg, and never
 * more than the need.
 */
export function quantityToClaim(available: number, unit: Unit, need: number): number {
  const counted = unit === 'piece' ? down(available, 1) : down(available, massStep(available));
  return Math.max(0, Math.min(counted, need));
}
