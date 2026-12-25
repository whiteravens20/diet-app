// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useSettled } from './use-settled';

/** How long the typing rests before what was typed is looked for. */
export const SEARCH_PAUSE_MS = 300;

/** The fewest letters a search of recipes, ingredients or products begins with. */
const LEAST_LETTERS = 2;

/**
 * What a search field holds, to be asked about once the typing rests: `sought` is what was typed last before a pause,
 * and `searching` says that it is what the field holds now and enough to look for. Only then is anything said of the
 * answer: what an earlier search found is not an answer to this one.
 */
export function useSought(typed: string): { sought: string; searching: boolean } {
  const words = typed.trim();
  const sought = useSettled(words, SEARCH_PAUSE_MS);
  return { sought, searching: sought.length >= LEAST_LETTERS && sought === words };
}
