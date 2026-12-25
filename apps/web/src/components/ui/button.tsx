// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import type { VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';
import { buttonVariants } from './button-variants';
import { useKeptFocus } from './kept-focus';

export type PlainButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  /**
   * The button can do nothing now, and keeps the focus. A button that takes a person to the end of a list, a
   * page or a month makes itself unavailable by that click, and a disabled one would drop the focus to the page.
   * This one looks as a disabled one does (`globals.css`), says it is unavailable (`aria-disabled`), and a click
   * or a key on it does nothing, a form's submit included.
   */
  unavailable?: boolean;
};

/**
 * A button with no look of its own. One that is `disabled` while it holds the focus, as one waiting for the answer its
 * own press asked for, is unavailable instead for as long as it holds it (`useKeptFocus`).
 */
export function PlainButton({
  unavailable,
  disabled,
  onClick,
  onFocus,
  onBlur,
  ...props
}: PlainButtonProps) {
  const { kept, focus } = useKeptFocus(disabled);
  const off = unavailable || kept;
  return (
    <button
      disabled={disabled && !kept}
      aria-disabled={off || undefined}
      onClick={off ? (event) => event.preventDefault() : onClick}
      onFocus={(event) => {
        focus.onFocus();
        onFocus?.(event);
      }}
      onBlur={(event) => {
        focus.onBlur(event);
        onBlur?.(event);
      }}
      {...props}
    />
  );
}

export type ButtonProps = PlainButtonProps & VariantProps<typeof buttonVariants>;

/** The single button primitive for the app. */
export function Button({ className, variant, size, ...props }: ButtonProps) {
  return <PlainButton className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
