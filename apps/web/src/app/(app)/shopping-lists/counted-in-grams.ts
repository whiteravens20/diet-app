// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useSyncExternalStore } from 'react';
import { ACCOUNT_KEYS } from '@/lib/session';

// Chosen in a browser that keeps nothing for it: held for the page.
let unkept: boolean | null = null;
const listeners = new Set<() => void>();

function kept(): boolean {
  if (unkept !== null) return unkept;
  try {
    return window.localStorage.getItem(ACCOUNT_KEYS.countedInGrams) === '1';
  } catch {
    return false;
  }
}

function watch(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/**
 * Whether the amounts of a shopping list's rows counted in pieces that have a weight are typed in grams in this
 * browser, and the way to choose: one choice for every such row, kept until it is changed or the session ends here.
 */
export function useCountedInGrams(): [boolean, (inGrams: boolean) => void] {
  const inGrams = useSyncExternalStore(watch, kept, () => false);
  const choose = (on: boolean): void => {
    try {
      if (on) window.localStorage.setItem(ACCOUNT_KEYS.countedInGrams, '1');
      else window.localStorage.removeItem(ACCOUNT_KEYS.countedInGrams);
      unkept = null;
    } catch {
      unkept = on;
    }
    listeners.forEach((listener) => listener());
  };
  return [inGrams, choose];
}
