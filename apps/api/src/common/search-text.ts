// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Names as a search reads them: by their letters alone, each capital as its small letter and each letter with a mark
 * as the letter without it, so that "ryzem" finds "ryżem" and "JABLKO" finds "jabłko".
 *
 * The database keeps the title and the description of every recipe and of each of its translations folded so, in their
 * `searchText`, written by a trigger whichever path writes them (the migration `20261207160000_recipe_search_text`,
 * whose function `search_folded` carries the letters of `SEARCH_FOLDS` below). A search folds its words the same way
 * and looks for them there, as fast as a search of the words as they were written.
 */

/** The letters made plain whose mark is no mark of Unicode's: the stroke of ł, ø, đ, ħ and ŧ, the dotless ı, the ŀ. */
const STROKED: Record<string, string> = { ł: 'l', ø: 'o', đ: 'd', ħ: 'h', ŧ: 't', ı: 'i', ŀ: 'l' };

/**
 * Each letter of Basic Latin, Latin-1 and Latin Extended-A that a search reads as another, with the letter it reads it
 * as: a capital as its small letter, a letter with a mark as the plain one. A letter that becomes two (ß, ŉ) is left as
 * it is.
 */
export const SEARCH_FOLDS: readonly (readonly [from: string, to: string])[] = (() => {
  const folds: [string, string][] = [];
  for (let code = 0x41; code <= 0x17f; code += 1) {
    const letter = String.fromCodePoint(code);
    if (!/^\p{L}$/u.test(letter)) continue;
    const small = letter.toLowerCase();
    const plain = STROKED[small] ?? small.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');
    if (plain !== letter && [...plain].length === 1) folds.push([letter, plain]);
  }
  return folds;
})();

const FOLDED = new Map(SEARCH_FOLDS);

/** `text` as a search reads it. */
export function searchFolded(text: string): string {
  return [...text].map((sign) => FOLDED.get(sign) ?? sign).join('');
}

/** Text for a LIKE that Prisma's `contains` makes of it, its own `\`, `%` and `_` read as they stand: Prisma leaves them. */
export function likeEscaped(text: string): string {
  return text.replace(/[\\%_]/g, (sign) => `\\${sign}`);
}

/** The words of a search as `contains` looks for them in a `searchText`. */
export function searchWords(words: string): string {
  return likeEscaped(searchFolded(words));
}
