// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pressOver } from './press';

const sends = (...events: string[]) => {
  for (const event of events) window.dispatchEvent(new Event(event));
};
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** Whether the press asked about has ended by now. */
const asked = () => {
  let over = false;
  void pressOver().then(() => (over = true));
  return () => over;
};

describe('the end of a press', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // No press is left over from the test before.
    sends('click');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('is there at once where nothing is pressed', async () => {
    const over = asked();
    await pass(0);
    expect(over()).toBe(true);
  });

  it('comes with the click, however long the button is held under a second', async () => {
    sends('pointerdown');
    const over = asked();
    await pass(900);
    expect(over()).toBe(false);

    sends('pointerup', 'click');
    await pass(20);
    expect(over()).toBe(true);
  });

  it('waits a moment for the click of a finger that was lifted, and no longer where none comes', async () => {
    sends('pointerdown', 'pointerup');
    const over = asked();
    await pass(280);
    expect(over()).toBe(false);

    await pass(20);
    expect(over()).toBe(true);
  });

  it('comes at once where the browser takes the touch for a scroll', async () => {
    sends('pointerdown', 'pointercancel');
    const over = asked();
    await pass(0);
    expect(over()).toBe(true);
  });

  it('is waited for a second at the most: a press whose end is never heard of holds nothing for good', async () => {
    sends('pointerdown');
    const over = asked();
    await pass(980);
    expect(over()).toBe(false);

    await pass(20);
    expect(over()).toBe(true);
  });
});
