// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Follows a run the API does in the background. Its state is asked for when the card opens, since one may be going that
 * was started before a reload or in another browser, and then every `everyMs` while it goes, one question at a time. A
 * question that gets no answer says nothing of the run: why is `unanswered` until the next one is answered, and it is
 * asked again. `show` takes the state a start or a stop answered with. `onEnd` is given a run that goes no more: one
 * that was going when it was asked about, and one a start or a stop answered of, which may be over by then.
 */
export function useRun<State extends { status: string }>(
  read: () => Promise<State>,
  everyMs: number,
  onEnd: (ended: State) => void,
): { run: State | null; unanswered: unknown; show: (state: State) => void } {
  const [run, setRun] = useState<State | null>(null);
  const [unanswered, setUnanswered] = useState<unknown>(null);
  const given = useRef({ read, onEnd });
  useEffect(() => {
    given.current = { read, onEnd };
  });
  // How many starts and stops were answered: a question asked before one of them tells how things stood before it.
  const shown = useRef(0);

  const ask = useCallback(
    (firstAfterMs: number, wasGoing: boolean): (() => void) => {
      let left = false;
      let timer = setTimeout(question, firstAfterMs);
      async function question(): Promise<void> {
        const before = shown.current;
        let state: State | null = null;
        try {
          state = await given.current.read();
          if (left) return;
          if (before === shown.current) {
            setUnanswered(null);
            setRun(state);
          } else state = null;
        } catch (err) {
          if (left) return;
          setUnanswered(err);
        }
        if (!state || state.status === 'running') timer = setTimeout(question, everyMs);
        else if (wasGoing) given.current.onEnd(state);
      }
      return () => {
        left = true;
        clearTimeout(timer);
      };
    },
    [everyMs],
  );
  const known = run !== null;
  const going = run?.status === 'running';
  useEffect(() => (known ? undefined : ask(0, false)), [ask, known]);
  useEffect(() => (going ? ask(everyMs, true) : undefined), [ask, everyMs, going]);

  const show = useCallback((state: State): void => {
    shown.current += 1;
    setUnanswered(null);
    setRun(state);
    if (state.status !== 'running') given.current.onEnd(state);
  }, []);
  return { run, unanswered, show };
}
