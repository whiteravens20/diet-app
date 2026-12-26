// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { useSyncExternalStore } from 'react';

/**
 * The width from which a page lays two of its parts side by side: Tailwind's `xl`, as those pages' CSS has it, which
 * grows with the size of text the reader set in the browser.
 */
export const SIDE_BY_SIDE = '(min-width: 80rem)';

/**
 * Whether the window matches `query`, followed as it changes. On the server and until the page is hydrated it does
 * not: the narrow layout is drawn first, and the wide one once the browser says the window is wide.
 */
export function useMediaMatch(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', changed);
      return () => media.removeEventListener('change', changed);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
