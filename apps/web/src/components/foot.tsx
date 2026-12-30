// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { FOOT } from '@/components/foot-place';
import { Button } from '@/components/ui/button';

/**
 * Puts a card over the foot of the screen (`FootPlace`), from whatever part of the page it is of; where nothing holds that
 * place, it stands where it is written. A card comes of something that was pressed: the place is there by then.
 */
export function AtTheFoot({ children }: { children: ReactNode }) {
  const place = globalThis.document?.getElementById(FOOT);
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
    <div className="flex items-start justify-between gap-2">
      <p
        role={ok ? 'status' : 'alert'}
        className={`text-sm wrap-anywhere ${ok ? '' : 'text-destructive'}`}
      >
        {said}
      </p>
      <Button type="button" size="sm" variant="ghost" onClick={onClose}>
        {t('close')}
      </Button>
    </div>
  );
}
