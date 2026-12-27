// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRun } from './use-run';

interface Run {
  status: 'idle' | 'running' | 'done';
  processed: number;
}
const IDLE: Run = { status: 'idle', processed: 0 };
const at = (processed: number): Run => ({ status: 'running', processed });
const DONE: Run = { status: 'done', processed: 3 };
const EVERY = 1000;
const LOST = new Error('no answer');

/** A run followed by a card, whose questions are answered as `answers` says in turn, the last of them from then on. */
function following(...answers: (Run | Error)[]) {
  const read = vi.fn(async (): Promise<Run> => {
    const answer = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (answer instanceof Error) throw answer;
    return answer;
  });
  const onEnd = vi.fn();
  const { result, unmount } = renderHook(() => useRun(read, EVERY, onEnd));
  return {
    read,
    onEnd,
    result,
    unmount,
    pass: (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms)),
  };
}

describe('following a run of the API', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks once as the card opens, and no more where none is going', async () => {
    const { read, onEnd, result, pass } = following(IDLE);

    await pass(5 * EVERY);

    expect(result.current.run).toEqual(IDLE);
    expect(read).toHaveBeenCalledOnce();
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('follows one that was going already to its end, which it tells once', async () => {
    const { read, onEnd, result, pass } = following(at(1), at(2), DONE);

    await pass(0);
    expect(result.current.run).toEqual(at(1));
    await pass(EVERY);
    expect(result.current.run).toEqual(at(2));
    await pass(5 * EVERY);

    expect(result.current.run).toEqual(DONE);
    expect(read).toHaveBeenCalledTimes(3);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(DONE);
  });

  it('asks again after a question that got no answer, and says why until one is answered', async () => {
    const { onEnd, result, pass } = following(at(1), LOST, LOST, at(2), DONE);
    await pass(0);

    await pass(EVERY);
    expect(result.current).toMatchObject({ run: at(1), unanswered: LOST });
    await pass(2 * EVERY);
    expect(result.current).toMatchObject({ run: at(2), unanswered: null });
    await pass(EVERY);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(DONE);
  });

  it('asks until it knows how things stand where the first question got no answer', async () => {
    const { result, pass } = following(LOST, at(1), DONE);

    await pass(0);
    expect(result.current).toMatchObject({ run: null, unanswered: LOST });
    await pass(EVERY);
    expect(result.current).toMatchObject({ run: at(1), unanswered: null });
  });

  it('follows one it is shown, and tells the end of one that was stopped', async () => {
    const { read, onEnd, result, pass } = following(IDLE, at(1), at(2));
    await pass(0);

    act(() => result.current.show(at(0)));
    await pass(EVERY);
    expect(result.current.run).toEqual(at(1));
    act(() => result.current.show(DONE));
    await pass(5 * EVERY);

    expect(onEnd).toHaveBeenCalledExactlyOnceWith(DONE);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('tells the end of one that was over before its start was answered', async () => {
    const { read, onEnd, result, pass } = following(IDLE);
    await pass(0);

    act(() => result.current.show(DONE));
    await pass(5 * EVERY);

    expect(result.current.run).toEqual(DONE);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(DONE);
    expect(read).toHaveBeenCalledOnce();
  });

  it('takes no answer asked for before a start for how things stand after it', async () => {
    let answer: (run: Run) => void = () => undefined;
    const { read, result, pass } = following(at(1));
    read.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await pass(0);

    // The start is answered first, and the question of the opening in the same moment.
    await act(async () => {
      result.current.show(at(0));
      answer(IDLE);
    });

    expect(result.current.run).toEqual(at(0));
    await pass(EVERY);
    expect(result.current.run).toEqual(at(1));
  });

  it('asks one question at a time, and none once the card is gone', async () => {
    let answer: (run: Run) => void = () => undefined;
    const { read, onEnd, pass, unmount } = following(at(1));
    await pass(0);
    read.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await pass(5 * EVERY);
    expect(read).toHaveBeenCalledTimes(2);

    unmount();
    await act(async () => answer(DONE));
    await pass(5 * EVERY);

    expect(read).toHaveBeenCalledTimes(2);
    expect(onEnd).not.toHaveBeenCalled();
  });
});
