// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ReactNode } from 'react';
import { ONE_LETTER } from './held-letters';

/** The space that holds two words together on one line. */
const NO_BREAK = '\u00a0';

const LETTER = /\p{L}/u;
const DIGIT = /\p{Nd}/u;

// The places a run held together breaks at, in the order they are taken: a place is taken only where the ones before
// it leave a part of the run wider than a line.
/** Between two words, or after the slash of a unit of two words ("kcal/dzień"). */
const WORDS = 1;
/** Between a word and the figure after it ("Dzień: 1850"), after an arrow ("→ 640"), before a word of one letter. */
const FIGURE = 2;
/** Between a figure and its unit ("2100 kcal"). */
const UNIT = 3;

/** A group of figures this long or shorter fits any line: it is never broken at a figure or its unit. */
const SHORT = 8;

/** The word of `run` that starts after the last space before `at`, of either kind. */
function wordBefore(run: string, at: number): string {
  return run.slice(
    Math.max(run.lastIndexOf(' ', at - 1), run.lastIndexOf(NO_BREAK, at - 1)) + 1,
    at,
  );
}

/** The word of `run` that starts at `at` and ends before the next space of either kind. */
function wordFrom(run: string, at: number): string {
  const end = run.slice(at).search(/[ \u00a0]/u);
  return run.slice(at, end < 0 ? undefined : at + end);
}

/**
 * Which place the no-break space at `at` of `run` is ([WORDS], [FIGURE], [UNIT]), or 0 where the run never breaks:
 * inside a number ("2 300"), before a sign ("kcal ·", "512 →"), after a sign other than an arrow ("– 34"), or after a
 * word of one letter, which keeps the next.
 */
function placeAt(run: string, at: number): number {
  const before = run[at - 1];
  const after = run[at + 1];
  if (before === undefined || after === undefined || ONE_LETTER.test(wordBefore(run, at))) return 0;
  if (LETTER.test(after)) {
    if (LETTER.test(before) || before === '%' || before === '.') return WORDS;
    if (DIGIT.test(before)) return ONE_LETTER.test(wordFrom(run, at + 1)) ? FIGURE : UNIT;
    return 0;
  }
  if (
    DIGIT.test(after) &&
    (LETTER.test(before) || before === ':' || before === '.' || before === '→')
  )
    return FIGURE;
  return 0;
}

/**
 * `run` broken at its places of `level`: in a box, its spaces there plain and a place to break after a slash of a unit,
 * each part between them broken the same way at the next level. A part that has none of a level's places is tried at
 * the next; one that has none at all, or is a group of figures no longer than [SHORT], comes back as it is.
 */
function broken(run: string, level: number, key: string): ReactNode {
  if (level > UNIT || (level > WORDS && run.length <= SHORT)) return run;
  const parts: ReactNode[] = [];
  let part = '';
  const end = (place: ReactNode) => {
    parts.push(broken(part, level + 1, `${key}.${parts.length}`), place);
    part = '';
  };
  for (let at = 0; at < run.length; at++) {
    const sign = run[at]!;
    if (sign === NO_BREAK && placeAt(run, at) === level) {
      end(' ');
      continue;
    }
    part += sign;
    if (
      level === WORDS &&
      sign === '/' &&
      LETTER.test(run[at - 1] ?? '') &&
      LETTER.test(run[at + 1] ?? '')
    )
      end(<wbr key={`${key}/${at}`} />);
  }
  if (parts.length === 0) return broken(run, level + 1, key);
  parts.push(broken(part, level + 1, `${key}.${parts.length}`));
  return (
    <span key={key} className="inline-block max-w-full">
      {parts}
    </span>
  );
}

/**
 * A text as the web shows it, each run of words its no-break spaces hold together put in a box of its own: the box goes
 * to a new line whole while it fits one, as the run did, and where it is wider than a line, at a large zoom, it breaks
 * at its places rather than inside a word or a number. It breaks between its words first, or after the slash of a unit
 * of two words ("kcal/dzień"); a part still wider than a line, a group of figures longer than eight characters, then
 * between a word and its figure ("Dzień: | 1850"), after an arrow ("512 → | 640") or before a word of one letter
 * ("1850 | z 2100"); and only a part wider still between a figure and its unit ("2100 | kcal"). It never breaks inside
 * a number ("2 300"), before a sign ("kcal ·") or after a word of one letter. A text with no such run comes back as it
 * is. The app on Android breaks a run the same way, and in its narrow cards lets a word of one letter go last, before a
 * long word that would be cut.
 */
export function heldRuns(text: string): ReactNode {
  if (!text.includes(NO_BREAK)) return text;
  const shown: ReactNode[] = [];
  // The text between the boxes, kept in one piece.
  let between = '';
  text.split(' ').forEach((run, index) => {
    if (index > 0) between += ' ';
    // A slash outside a run held together is left to the browser.
    const built = run.includes(NO_BREAK) ? broken(run, WORDS, String(index)) : run;
    if (built === run) {
      between += run;
      return;
    }
    if (between !== '') shown.push(between);
    between = '';
    shown.push(built);
  });
  if (shown.length === 0) return text;
  if (between !== '') shown.push(between);
  return shown;
}
