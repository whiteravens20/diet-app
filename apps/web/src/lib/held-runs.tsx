// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ReactNode } from 'react';
import { ONE_LETTER } from './held-letters';

/** The space that holds two words together on one line. */
const NO_BREAK = '\u00a0';

const LETTER = /\p{L}/u;

/**
 * Whether the no-break space at `at` of `run` may become a plain one: it stands between two words, the one after it no
 * figure, the one before it ending in a letter, a per cent or an abbreviation's dot, and longer than a letter.
 */
function mayLetGo(run: string, at: number): boolean {
  const before = run[at - 1];
  const after = run[at + 1];
  if (before === undefined || after === undefined) return false;
  // A figure, or a sign held to the word it stands by, keeps its place: a line starts with neither.
  if (!LETTER.test(after)) return false;
  if (!(LETTER.test(before) || before === '%' || before === '.')) return false;
  const start = Math.max(run.lastIndexOf(' ', at - 1), run.lastIndexOf(NO_BREAK, at - 1)) + 1;
  return !ONE_LETTER.test(run.slice(start, at));
}

/**
 * A text as the web shows it, each run of words its no-break spaces hold together put in a box of its own: the box goes
 * to a new line whole while it fits one, as the run did, and where it is wider than a line, at a large zoom, it breaks
 * between its words rather than inside one. Only spaces between two words are let go in it: a figure keeps its unit and
 * the word before it ("śr. 2286 kcal", "2 300"), a sign keeps the word it stands by ("kcal ·", "– 34"), and a word of
 * one letter the next. A text with no such run comes back as it is. The app on Android breaks a run the same way.
 */
export function heldRuns(text: string): ReactNode {
  if (!text.includes(NO_BREAK)) return text;
  const shown: ReactNode[] = [];
  // The text between the boxes, kept in one piece.
  let between = '';
  text.split(' ').forEach((run, index) => {
    if (index > 0) between += ' ';
    let loose = '';
    for (let at = 0; at < run.length; at++)
      loose += run[at] === NO_BREAK && mayLetGo(run, at) ? ' ' : run[at];
    if (loose === run) {
      between += run;
      return;
    }
    if (between !== '') shown.push(between);
    between = '';
    shown.push(
      <span key={index} className="inline-block max-w-full">
        {loose}
      </span>,
    );
  });
  if (shown.length === 0) return text;
  if (between !== '') shown.push(between);
  return shown;
}
