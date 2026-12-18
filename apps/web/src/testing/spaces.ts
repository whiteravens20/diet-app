// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Texts as the eye reads them, for a test: a line of figures holds its pairs with no-break spaces
 * (`lib/figure-line.ts`), which a reader sees as plain ones, and the two numbers of a range with a
 * word joiner after its dash, which a reader does not see at all.
 */

/** A text with its no-break spaces read as plain ones, and its word joiners as nothing. */
export const plain = (text: string | null | undefined): string =>
  (text ?? '').replaceAll('\u00a0', ' ').replaceAll('\u2060', '');

/**
 * A name to find an element by, each space matching a plain or a no-break one; `start` matches its
 * beginning only, `anywhere` any part of it.
 */
export function spaced(
  text: string,
  { start = false, anywhere = false }: { start?: boolean; anywhere?: boolean } = {},
): RegExp {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll(' ', '[ \\u00a0]');
  return new RegExp(anywhere ? escaped : `^${escaped}${start ? '' : '$'}`);
}

/**
 * An element's own text as Testing Library reads it, the text of its own nodes and not of the elements in it, save the
 * boxes a run of words held together is put in (`lib/held-runs.tsx`): their words are the element's as before.
 */
const ownText = (element: Element): string =>
  [...element.childNodes]
    .map((child) =>
      child.nodeType === Node.TEXT_NODE ||
      (child instanceof HTMLElement &&
        child.classList.contains('inline-block') &&
        child.classList.contains('max-w-full'))
        ? (child.textContent ?? '')
        : '',
    )
    .join('');

/**
 * A matcher of the element that shows `text` (or, for a pattern, a text it matches) as its own, read as the eye reads it
 * and with its spaces trimmed and collapsed as Testing Library's are: where a run of words held together stands in a
 * box of its own, the element is still found by its whole text.
 */
export const wholeText =
  (text: string | RegExp) =>
  (_: string, element: Element | null): boolean => {
    if (element === null) return false;
    const read = plain(ownText(element)).trim().replace(/ +/g, ' ');
    return typeof text === 'string' ? read === plain(text) : text.test(read);
  };
