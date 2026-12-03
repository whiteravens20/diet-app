// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Cuisine } from '@diet-app/shared';

/**
 * The cuisine a text names, when it names one the application knows: "Middle Eastern" and "middle-eastern" are
 * `middle_eastern`. Other words ("something light for summer", "none") and anything but text name none.
 */
export function cuisineNamed(text: unknown): Cuisine | null {
  if (typeof text !== 'string' || text.trim() === '') return null;
  return (
    Cuisine.safeParse(
      text
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_'),
    ).data ?? null
  );
}
