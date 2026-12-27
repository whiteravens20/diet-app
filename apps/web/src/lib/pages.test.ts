// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { pageWithin, useLastAsked } from './pages';

describe('the page to show of a list', () => {
  it('is the one asked for, or the last there is where the list has become too short for it', () => {
    expect(pageWithin(2, 3)).toBe(2);
    expect(pageWithin(3, 2)).toBe(2);
    // An empty list has a first page.
    expect(pageWithin(2, 0)).toBe(1);
  });
});

describe('an answer among the answers to questions asked one after another', () => {
  it('is the last while nothing is asked after its question', () => {
    const { result, rerender } = renderHook(() => useLastAsked());
    const first = result.current();
    expect(first()).toBe(true);
    rerender();
    const second = result.current();

    expect(first()).toBe(false);
    expect(second()).toBe(true);
  });
});
