// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SIDE_BY_SIDE, useMediaMatch } from './media-match';

/** A window that answers `SIDE_BY_SIDE` as narrow until it `grows`. */
function aWindow() {
  const listeners = new Set<() => void>();
  let wide = false;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === SIDE_BY_SIDE && wide,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }));
  return {
    grows: () => {
      wide = true;
      listeners.forEach((listener) => listener());
    },
    listening: () => listeners.size,
  };
}

describe('useMediaMatch', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('follows the window as it changes, and stops listening when the page goes', () => {
    const window = aWindow();
    const { result, unmount } = renderHook(() => useMediaMatch(SIDE_BY_SIDE));
    expect(result.current).toBe(false);

    act(() => window.grows());
    expect(result.current).toBe(true);

    unmount();
    expect(window.listening()).toBe(0);
  });
});
