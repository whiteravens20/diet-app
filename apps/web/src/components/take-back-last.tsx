// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * Takes back the last entry of a card: `label` and, smaller and in brackets, `which` entry it is, as one run of words
 * that a narrow card wraps as a line of text; the entry stays whole while it fits a line, and breaks between its words
 * where it does not, at a large text. Two texts side by side would each keep a column of their own and break inside it.
 */
export function TakeBackLast({
  label,
  which,
  onClick,
  disabled,
  title,
}: {
  label: string;
  which: string;
  onClick: () => void;
  disabled: boolean;
  title?: string;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="h-auto min-h-8 py-1 text-left text-muted-foreground"
    >
      <Undo2 size={14} aria-hidden className="shrink-0" />
      <span>
        {label} <span className="inline-block max-w-full text-xs">({which})</span>
      </span>
    </Button>
  );
}
