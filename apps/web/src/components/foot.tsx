// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useTranslations } from 'next-intl';
import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { FOOT } from '@/components/foot-place';
import { Button } from '@/components/ui/button';
import { focusIsLost } from '@/lib/use-landing';

/**
 * Puts a card over the foot of the screen (`FootPlace`), from whatever part of the page it is of; where nothing holds that
 * place, it stands where it is written. A card comes of something that was pressed: the place is there by then.
 */
export function AtTheFoot({ children }: { children: ReactNode }) {
  const place = globalThis.document?.getElementById(FOOT);
  // A card a key closes takes the focus away with it: it goes back to where it was as the card came, to what was pressed
  // or, where that is gone by now, to what the focus went on to. Not after a finger: a field that is given the focus
  // opens the keyboard of a phone.
  useEffect(() => {
    let before = document.activeElement;
    let byKey = false;
    const gone = new AbortController();
    const heard = { capture: true, signal: gone.signal };
    document.addEventListener('click', ({ detail }) => (byKey = detail === 0), heard);
    document.addEventListener(
      'focusin',
      ({ target }) => {
        const lost = !before?.isConnected || before === document.body;
        if (lost && !(target as Element).closest(`#${FOOT}`)) before = target as Element;
      },
      heard,
    );
    return () => {
      gone.abort();
      if (byKey && focusIsLost() && before instanceof HTMLElement)
        before.focus({ preventScroll: true });
    };
  }, []);
  return place ? createPortal(children, place) : children;
}

/** A card at the foot as wide as a line reads well: what a change came to, and what can be done about it. */
export function FootCard({ children }: { children: ReactNode }) {
  return (
    <AtTheFoot>
      <div className="mx-auto max-h-[50dvh] w-full max-w-xl space-y-2 overflow-y-auto rounded-lg border border-border bg-background p-3 shadow-lg">
        {children}
      </div>
    </AtTheFoot>
  );
}

/** What a change came to, or why it was not made, with the way to put that away. */
export function Outcome({
  said,
  ok = false,
  onClose,
}: {
  said: string;
  ok?: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('common');
  return (
    // The button goes under the words where the two have no room beside each other, as in letters twice as large.
    <div className="flex flex-wrap items-start justify-end gap-x-2">
      <p
        role={ok ? 'status' : 'alert'}
        className={`min-w-0 flex-[1_1_12rem] pt-1.5 text-sm wrap-anywhere ${ok ? '' : 'text-destructive'}`}
      >
        {said}
      </p>
      <Button type="button" size="sm" variant="ghost" onClick={onClose}>
        {t('close')}
      </Button>
    </div>
  );
}
