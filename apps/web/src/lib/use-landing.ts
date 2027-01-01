// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useCallback, useEffect, useRef } from 'react';

/** Whether the focus is nowhere: on the page as a whole or, as Safari leaves it, in a form that was folded away. */
export const focusIsLost = (): boolean => {
  const held = document.activeElement;
  return held === null || held === document.body || held.closest('[hidden]') !== null;
};

/**
 * Where the focus goes once a form that opens in its own place closes, sent or put aside: the button pressed there takes
 * the focus away with it, and a screen reader is left with nothing. Called with the id of what came of the form, or of
 * what opens it, which may still be on its way: it is given the focus once it is on the page, which does not scroll for
 * it. A focus that is somewhere by then stays there.
 */
export function useLanding(): (id: string) => void {
  const place = useRef<string | null>(null);
  useEffect(() => {
    const part = place.current && document.getElementById(place.current);
    if (!part) return;
    place.current = null;
    if (focusIsLost()) part.focus({ preventScroll: true });
  });
  return useCallback((id) => {
    place.current = id;
  }, []);
}
