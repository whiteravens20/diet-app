// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SEARCH_PAUSE_MS, useSought } from './use-sought';

describe('what a search field is asked about', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is what it holds once the typing rests, and an earlier answer is said of nothing typed since', () => {
    const hook = renderHook(({ typed }) => useSought(typed), { initialProps: { typed: '' } });
    for (const typed of ['eg', 'egg', 'eggs']) {
      hook.rerender({ typed });
      act(() => vi.advanceTimersByTime(SEARCH_PAUSE_MS - 1));
      expect(hook.result.current).toEqual({ sought: '', searching: false });
    }
    act(() => vi.advanceTimersByTime(1));
    expect(hook.result.current).toEqual({ sought: 'eggs', searching: true });

    hook.rerender({ typed: 'eggsh' });
    expect(hook.result.current).toEqual({ sought: 'eggs', searching: false });
  });

  it('is nothing under two letters, the spaces around them left out', () => {
    const hook = renderHook(({ typed }) => useSought(typed), { initialProps: { typed: '' } });
    hook.rerender({ typed: ' e ' });
    act(() => vi.advanceTimersByTime(SEARCH_PAUSE_MS));
    expect(hook.result.current.searching).toBe(false);

    hook.rerender({ typed: ' eg ' });
    act(() => vi.advanceTimersByTime(SEARCH_PAUSE_MS));
    expect(hook.result.current).toEqual({ sought: 'eg', searching: true });
  });
});
