// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/** How long a press is waited for, in milliseconds: one held longer is no press of a button. */
const LONGEST = 1000;

/** How long after a finger is lifted its click may still come, in milliseconds. */
const CLICK_COMES = 300;

/** How often it is looked at whether the press has ended, in milliseconds. */
const LOOK = 20;

/** Until when the press under way is waited for, on the clock of `performance.now()`; nothing while none is. */
let until = 0;

if (typeof window !== 'undefined') {
  const hears = (event: string, left: () => number) =>
    window.addEventListener(event, () => (until = left()), { capture: true, passive: true });
  hears('pointerdown', () => performance.now() + LONGEST);
  hears('pointerup', () => performance.now() + CLICK_COMES);
  hears('pointercancel', () => 0);
  hears('click', () => 0);
}

/**
 * Resolves once no press is under way: at once where nothing is pressed. What moves a page waits for it: a button that
 * moves between the press and the release is not clicked, for the pointer goes up over something else, and to whoever
 * pressed it nothing happens.
 */
export async function pressOver(): Promise<void> {
  while (performance.now() < until) await new Promise((later) => setTimeout(later, LOOK));
}
