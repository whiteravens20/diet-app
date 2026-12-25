// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { foldsGoAlong } from './folds-go-along';

/** The height of what is seen of the page. */
const SEEN = 800;

/** The page moved by: how far down, and how. */
const moved = vi.fn<(options: ScrollToOptions) => void>();
let sizeChanged: () => void;
let watched: Element[];
let end: () => void;

/** Stands `element` where the page shows it, from `top` to `bottom`. */
function stand(element: Element, top: number, bottom: number): void {
  element.getBoundingClientRect = () => ({ top, bottom, height: bottom - top }) as DOMRect;
}

/** A fold on the page, whose line stands 500 px down, and which ends `end` px down once it is open. */
function aFold(ends: number, inside = '', around: Element = document.body): HTMLDetailsElement {
  const fold = document.createElement('details');
  fold.innerHTML = `<summary>More <b>of it</b></summary>${inside}`;
  around.append(fold);
  stand(fold, 500, ends);
  return fold;
}

/** A press on the line of `fold`, which then tells that it opened or closed. */
async function press(fold: HTMLDetailsElement): Promise<void> {
  fold.querySelector('b')!.click();
  await vi.advanceTimersByTimeAsync(1);
  await vi.dynamicImportSettled();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  watched = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(changed: () => void) {
        sizeChanged = changed;
      }
      observe(element: Element) {
        watched.push(element);
        sizeChanged();
      }
      disconnect() {
        watched = [];
      }
    },
  );
  vi.stubGlobal('innerHeight', SEEN);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  document.documentElement.scrollBy = moved as never;
  end = foldsGoAlong();
});

afterEach(() => {
  end();
  document.body.replaceChildren();
  moved.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a fold that a press opens', () => {
  it('has the page move on until all it holds is seen, with a little room under it', async () => {
    await press(aFold(900));

    expect(moved.mock.calls).toEqual([[{ top: 116, behavior: 'smooth' }]]);
  });

  it('has it move no further than until its own line stands at the top', async () => {
    await press(aFold(2000));

    expect(moved.mock.calls).toEqual([[{ top: 500, behavior: 'smooth' }]]);
  });

  it('has it move each time it is opened, not the first time alone', async () => {
    const fold = aFold(2000);
    await press(fold);
    await press(fold);
    expect(fold.open).toBe(false);
    expect(moved).toHaveBeenCalledTimes(1);

    await press(fold);

    expect(fold.open).toBe(true);
    expect(moved).toHaveBeenCalledTimes(2);
  });

  it('moves nothing where it fits as it is', async () => {
    await press(aFold(SEEN));

    expect(moved).not.toHaveBeenCalled();
  });

  it('moves nothing as it closes', async () => {
    const fold = aFold(2000);
    fold.open = true;
    await vi.advanceTimersByTimeAsync(1);

    await press(fold);

    expect(fold.open).toBe(false);
    expect(moved).not.toHaveBeenCalled();
  });

  it('is the one the page goes by, not one that stands open in what it holds', async () => {
    const fold = aFold(2000, '<details open><summary>Inside</summary></details>');
    stand(fold.querySelector('details')!, 600, 5000);

    await press(fold);

    expect(watched).toEqual([fold]);
    expect(moved.mock.calls).toEqual([[{ top: 500, behavior: 'smooth' }]]);
  });

  it('moves the window it stands in, where that has a scroll of its own', async () => {
    const around = document.createElement('div');
    around.style.overflowY = 'auto';
    Object.defineProperties(around, {
      scrollHeight: { value: 900 },
      clientHeight: { value: 300 },
    });
    stand(around, 400, 700);
    const within = vi.fn();
    around.scrollBy = within as never;
    document.body.append(around);

    await press(aFold(2000, '', around));

    expect(within.mock.calls).toEqual([[{ top: 100, behavior: 'smooth' }]]);
    expect(moved).not.toHaveBeenCalled();
  });

  it('moves the page at once for whoever asked for less motion', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }));

    await press(aFold(900));

    expect(moved.mock.calls).toEqual([[{ top: 116, behavior: 'instant' }]]);
  });
});

describe('a fold that no press opened', () => {
  it('moves nothing, opened by the page itself', async () => {
    aFold(2000).open = true;
    await vi.advanceTimersByTimeAsync(1);
    await vi.dynamicImportSettled();

    expect(moved).not.toHaveBeenCalled();
  });

  it('moves nothing where a link in its line was pressed', async () => {
    const fold = aFold(2000);
    fold.addEventListener('click', (event) => event.preventDefault());

    await press(fold);
    expect(fold.open).toBe(false);

    // Nor when the page opens the fold later on.
    vi.advanceTimersByTime(1000);
    fold.open = true;
    await vi.advanceTimersByTimeAsync(1);
    await vi.dynamicImportSettled();
    expect(moved).not.toHaveBeenCalled();
  });
});

describe('what comes to a fold just after it opened', () => {
  it('is gone along with too, for a second', async () => {
    const fold = aFold(700);
    await press(fold);
    expect(moved).not.toHaveBeenCalled();

    stand(fold, 500, 900);
    sizeChanged();
    expect(moved.mock.calls).toEqual([[{ top: 116, behavior: 'smooth' }]]);

    // A second from the press, of which the fold took a moment to open.
    vi.advanceTimersByTime(998);
    expect(watched).toEqual([fold]);
    vi.advanceTimersByTime(1);
    expect(watched).toEqual([]);
  });

  it('is not gone along with where how to was fetched for longer than that', async () => {
    const fold = aFold(2000);
    fold.querySelector('b')!.click();
    vi.advanceTimersByTime(1001);

    await vi.advanceTimersByTimeAsync(1);
    await vi.dynamicImportSettled();

    expect(fold.open).toBe(true);
    expect(moved).not.toHaveBeenCalled();
  });

  it.each(['wheel', 'touchmove', 'pointerdown', 'keydown'])(
    'moves nothing once the user has the page to themselves: %s',
    async (what) => {
      const fold = aFold(700);
      await press(fold);
      expect(watched).toEqual([fold]);

      fold.dispatchEvent(new Event(what, { bubbles: true }));

      expect(watched).toEqual([]);
    },
  );
});
