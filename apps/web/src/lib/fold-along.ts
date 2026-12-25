// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/** For how long after a press the page goes along with the fold it opened, in milliseconds: what a fold holds may be read only then. */
const GROWS_FOR = 1000;

/** What is seen under the end of a fold the page went along with, in pixels. */
const UNDER = 16;

/** What the user does that has the page to itself from then on. */
const OWN = ['wheel', 'touchmove', 'pointerdown', 'keydown'];

/** Leaves the fold the page goes along with now, if with any. */
let leave = (): void => undefined;

/** What scrolls `fold`: the nearest box around it with a scroll of its own, as a window over the page has, or the page. */
function scrolledAround(fold: Element): Element {
  for (let box = fold.parentElement; box && box !== document.body; box = box.parentElement) {
    const scrolls = /auto|scroll/.test(getComputedStyle(box).overflowY);
    if (scrolls && box.scrollHeight > box.clientHeight) return box;
  }
  return document.documentElement;
}

/** Moves on by as much as the end of `fold` needs to be seen, and no further than until its line stands at the top. */
function follow(fold: Element, behavior: ScrollBehavior): void {
  const box = scrolledAround(fold);
  const seen =
    box === document.documentElement
      ? { top: 0, bottom: window.innerHeight }
      : box.getBoundingClientRect();
  const { top, bottom } = fold.getBoundingClientRect();
  if (bottom <= seen.bottom) return;
  box.scrollBy({ top: Math.min(bottom - seen.bottom + UNDER, top - seen.top), behavior });
}

/**
 * The page goes along with `fold`, which a press at `pressed` opened: it moves on by as much as all the fold holds needs
 * to be seen, and no further than until the fold's own line stands at the top. Where some of what it holds is still
 * being read as it opens, the page goes along as that comes, too. A fold that fits where it is moves nothing. A user who
 * scrolls or presses something meanwhile has the page to themselves.
 */
export function goAlong(fold: HTMLDetailsElement, pressed: number): void {
  const left = pressed + GROWS_FOR - performance.now();
  if (!fold.open || left <= 0) return;
  leave();
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // It is told of the fold's size at once, and again whenever that changes.
  const size = new ResizeObserver(() => follow(fold, still ? 'instant' : 'smooth'));
  const own = new AbortController();
  const over = setTimeout(() => leave(), left);
  leave = () => {
    size.disconnect();
    own.abort();
    clearTimeout(over);
  };
  for (const what of OWN)
    window.addEventListener(what, leave, { capture: true, passive: true, signal: own.signal });
  size.observe(fold);
}
