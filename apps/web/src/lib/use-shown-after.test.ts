// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useShownAfter } from './use-shown-after';

describe('a wait said once it lasts long enough to notice', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('says nothing of a wait shorter than its time', () => {
    const hook = renderHook(({ active }) => useShownAfter(active, 300), {
      initialProps: { active: true },
    });
    act(() => vi.advanceTimersByTime(299));
    expect(hook.result.current).toBe(false);
    hook.rerender({ active: false });
    act(() => vi.advanceTimersByTime(1000));
    expect(hook.result.current).toBe(false);
  });

  it('says a wait that lasts its time, until it ends', () => {
    const hook = renderHook(({ active }) => useShownAfter(active, 300), {
      initialProps: { active: true },
    });
    act(() => vi.advanceTimersByTime(300));
    expect(hook.result.current).toBe(true);
    hook.rerender({ active: false });
    expect(hook.result.current).toBe(false);
  });

  it('counts a new wait from its own start', () => {
    const hook = renderHook(({ active }) => useShownAfter(active, 300), {
      initialProps: { active: true },
    });
    act(() => vi.advanceTimersByTime(300));
    hook.rerender({ active: false });
    hook.rerender({ active: true });
    act(() => vi.advanceTimersByTime(200));
    expect(hook.result.current).toBe(false);
    act(() => vi.advanceTimersByTime(100));
    expect(hook.result.current).toBe(true);
  });
});
