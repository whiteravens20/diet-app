// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Has the page go along with each fold (`<details>`) that a press opens. How it goes is fetched with the first such press
 * (`fold-along.ts`): no page needs it before. Returns what ends it.
 */
export function foldsGoAlong(): () => void {
  const onPress = ({ target }: MouseEvent): void => {
    const fold = target instanceof Element && target.closest('summary')?.parentElement;
    if (!(fold instanceof HTMLDetailsElement) || fold.open) return;
    const pressed = performance.now();
    // Told by the fold itself once it is open: what a press does comes after everything that hears the press.
    fold.addEventListener(
      'toggle',
      () =>
        import('./fold-along').then(
          ({ goAlong }) => goAlong(fold, pressed),
          () => undefined,
        ),
      { once: true },
    );
  };
  // Heard on its way down to the fold, which it has not opened yet.
  document.addEventListener('click', onPress, true);
  return () => document.removeEventListener('click', onPress, true);
}
