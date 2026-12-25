// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useEffect, useState } from 'react';

/** How long a wait lasts before it is said: an answer sooner than that changes nothing on the screen. */
export const WAIT_SAID_AFTER_MS = 300;

/**
 * Whether `active` has held for `ms`: a wait said only once it lasts long enough to notice, so that an answer that
 * comes sooner changes nothing on the screen. False again as soon as `active` is.
 */
export function useShownAfter(active: boolean, ms: number): boolean {
  // Each wait numbered as it starts or ends: a new one starts unsaid, whatever an earlier one came to.
  const [wait, setWait] = useState({ active, number: 0 });
  if (wait.active !== active) setWait({ active, number: wait.number + 1 });
  // The number of the wait whose time has passed.
  const [passed, setPassed] = useState<number | null>(null);
  useEffect(() => {
    if (!active) return;
    const time = setTimeout(() => setPassed(wait.number), ms);
    return () => clearTimeout(time);
  }, [active, wait.number, ms]);
  return active && passed === wait.number;
}
