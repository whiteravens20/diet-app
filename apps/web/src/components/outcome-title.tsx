// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useEffect, useRef, type ComponentProps } from 'react';
import { CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

/**
 * The title of what a form or a link came to, on the card that takes the form's or the waiting's place. It takes the
 * focus, which the button pressed there took away with it: a screen reader says the title, and the reader goes on from it.
 */
export function OutcomeTitle({ className, ...props }: ComponentProps<typeof CardTitle>) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <CardTitle
      ref={title}
      tabIndex={-1}
      className={cn('focus:outline-none', className)}
      {...props}
    />
  );
}
