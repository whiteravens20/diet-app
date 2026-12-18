// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Fragment, type ReactNode } from 'react';
import { heldRuns } from '@/lib/held-runs';

/**
 * A line of a day's figure as `t.rich` gives it, the figure in its tag: each run of its words held together boxed as
 * `heldRuns` boxes it, and the figure set apart from the words beside it by a space a line may break at where they hold
 * it with a no-break one. That is the place such a run breaks at first, between a figure and the word after it; set
 * large, the figure stands on a line of its own before its words do.
 */
export function apart(parts: ReactNode): ReactNode {
  if (!Array.isArray(parts)) return typeof parts === 'string' ? heldRuns(parts) : parts;
  const figure = (part: unknown) => part !== undefined && typeof part !== 'string';
  return parts.map((part: ReactNode, index) => {
    if (typeof part !== 'string') return <Fragment key={index}>{part}</Fragment>;
    let words = part;
    if (figure(parts[index - 1]) && words.startsWith('\u00a0')) words = ` ${words.slice(1)}`;
    if (figure(parts[index + 1]) && words.endsWith('\u00a0')) words = `${words.slice(0, -1)} `;
    return <Fragment key={index}>{heldRuns(words)}</Fragment>;
  });
}

/**
 * The words of a day's line a step down, as a scale reads it: the figure in them is set large by the `figure` tag of
 * their message (`largeFigure`), wherever the language puts it.
 */
export function Reading({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <p className={`text-base font-medium tabular-nums text-muted-foreground ${className}`}>
      {apart(children)}
    </p>
  );
}

/** The `figure` tag of a day's line: its figure large, with `before` it ("≈ " for an estimate), in `colour`. */
export function largeFigure(before = '', colour = 'text-foreground') {
  return function Figure(chunks: ReactNode) {
    return (
      <span className={`text-3xl font-semibold tracking-tight ${colour}`}>
        {before}
        {chunks}
      </span>
    );
  };
}
