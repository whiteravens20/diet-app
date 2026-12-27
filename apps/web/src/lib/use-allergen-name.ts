// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import type { Allergen } from '@diet-app/shared';
import { ALLERGENS } from '@diet-app/shared/constants';

/** The name of an allergen in the reader's language; one this version has no name for is shown as the API wrote it. */
export function useAllergenName(): (allergen: string) => string {
  const t = useTranslations('enums.allergen');
  return useCallback(
    (allergen) =>
      (ALLERGENS as readonly string[]).includes(allergen) ? t(allergen as Allergen) : allergen,
    [t],
  );
}
