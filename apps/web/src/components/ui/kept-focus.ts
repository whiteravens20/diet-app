// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useState, type FocusEvent } from 'react';

/**
 * The keyboard's place on a control its own press switches off. A browser takes the focus from an element that becomes
 * disabled and gives it to the page, so that whoever pressed a button that waits for its answer had to find the way back
 * to it from the top. While the control holds the focus and is `off`, it is `kept`: not disabled, but said to be
 * unavailable (`aria-disabled`), and its press does nothing. Once the focus leaves it, it is disabled as any other.
 * `focus` goes on the control, which is what says whether it holds the focus.
 */
export function useKeptFocus(off: boolean | undefined) {
  const [focused, setFocused] = useState(false);
  return {
    kept: Boolean(off) && focused,
    focus: {
      onFocus: () => setFocused(true),
      // Gone to another window, the page keeps its focus for the way back, and the control with it.
      onBlur: (event: FocusEvent<HTMLElement>) =>
        setFocused(document.activeElement === event.currentTarget),
    },
  };
}
