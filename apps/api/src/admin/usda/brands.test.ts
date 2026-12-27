// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { isBranded } from './brands.js';

describe('a product under a brand', () => {
  it.each([
    'Candies, MARS SNACKFOOD US, SNICKERS Bar',
    "Syrups, chocolate, HERSHEY'S Genuine Chocolate Flavored Lite Syrup",
    'Cereals, farina, enriched, assorted brands including CREAM OF WHEAT, quick (1-3 minutes), dry',
    'Infant Formula, MEAD JOHNSON, ENFAMIL, Newborn, with ARA and DHA, powder',
    // makers the source writes in small letters
    'Pillsbury Golden Layer Buttermilk Biscuits, Artificial Flavor, refrigerated dough',
    'George Weston Bakeries, Thomas English Muffins',
    'Cake, pound, Bimbo Bakeries USA, Panque Casero, home baked style',
    'Reddi Wip Fat Free Whipped Topping',
  ])('is known by its name: %s', (description) => {
    expect(isBranded(description)).toBe(true);
  });

  it.each([
    'Macaroni, vegetable, enriched, dry',
    "Pears, raw, bartlett (Includes foods for USDA's Food Distribution Program)",
    'Chicken, broiler, rotisserie, BBQ, drumstick, meat only',
    'Frostings, glaze, chocolate, prepared-from-recipe, with butter, NFSMI Recipe No. C-32',
    'Candies, chocolate, dark, NFS (45-59% cacao solids 90%; 60-69% cacao solids 5%; 70-85% cacao solids 5%)',
    'Beverages, almond milk, chocolate, ready-to-drink',
    'Luncheon meat, pork with ham, minced, canned, includes Spam (Hormel)',
    'Flour, 00',
  ])('is not seen where there is none: %s', (description) => {
    expect(isBranded(description)).toBe(false);
  });
});
