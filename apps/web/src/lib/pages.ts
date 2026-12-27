// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { useCallback, useRef } from 'react';

/**
 * The page to show of a list that has `pages` of them: the one asked for, or the last there is where the list has become
 * too short for it, as once the only item of its last page is gone. An empty page past the end reads as an empty list.
 */
export const pageWithin = (page: number, pages: number): number =>
  Math.max(1, Math.min(page, pages));

/**
 * Tells the answer to the question asked last from the answers to those before it, which may come after it: called as a
 * question is asked, it gives what says once the answer came whether nothing was asked since.
 */
export function useLastAsked(): () => () => boolean {
  const asked = useRef(0);
  return useCallback(() => {
    asked.current += 1;
    const mine = asked.current;
    return () => mine === asked.current;
  }, []);
}
