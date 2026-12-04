// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The units a quantity is kept in, and the energy a gram of each
 * macronutrient gives. The schema that checks a unit is built on this list
 * (`enums.ts`).
 *
 * This file needs nothing else of the contract. A page that only has to know
 * them takes them from `@diet-app/shared/units`, and loads no schema and no
 * validation library with them.
 */

/** The units a quantity is kept in, and the engine converts everything into. */
export const UNITS = ['g', 'ml', 'piece'] as const;

/** kcal in 1 g of each macronutrient (Atwater factors): how a target is split into grams, and grams into shares of energy. */
export const KCAL_PER_GRAM = { protein: 4, fat: 9, carbs: 4 } as const;

/**
 * Alcohol as a label words it and as it is eaten: a label (and Open Food Facts) gives it in % vol, a share of the
 * volume; a gram of ethanol holds 7 kcal, and 100 ml of a drink of 1 % vol hold 0.789 g of it, ethanol's density. A
 * product measured in grams is taken as near enough to a drink's density.
 */
export const ALCOHOL = { kcalPerGram: 7, gramsIn100PerPercent: 0.789 } as const;

/** The grams of alcohol in 100 of a product's unit, from what its label says in % vol. */
export const alcoholGramsIn100 = (byVolume: number): number =>
  byVolume * ALCOHOL.gramsIn100PerPercent;
