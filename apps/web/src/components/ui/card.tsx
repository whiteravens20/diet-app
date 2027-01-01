// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ComponentProps, HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/** Elevated surface used for panels, stats and list items. */
export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-lg border border-border bg-card text-card-foreground shadow-sm [--field-surface:var(--card)]',
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('flex flex-col gap-1 px-[min(1.25rem,5.6vw)] pb-3 pt-5', className)}
      {...props}
    />
  );
}

/** The heading of a card. On a page that is a card and nothing more, as that of signing in, it heads the page: `level={1}`. */
export function CardTitle({
  level = 3,
  className,
  ...props
}: ComponentProps<'h3'> & { level?: 1 | 3 }) {
  const Heading = level === 1 ? 'h1' : 'h3';
  return <Heading className={cn('text-base font-semibold tracking-tight', className)} {...props} />;
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('px-[min(1.25rem,5.6vw)] pb-5', className)} {...props} />;
}
