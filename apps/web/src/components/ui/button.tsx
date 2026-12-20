// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/** Exported so links can be styled as buttons (`<Link className={buttonVariants(...)}>`). */
export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-md font-medium transition-all ' +
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ' +
    'disabled:pointer-events-none active:scale-[0.98]',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground hover:brightness-110 shadow-sm',
        outline: 'border border-input bg-transparent hover:bg-muted',
        ghost: 'bg-transparent hover:bg-muted',
        destructive: 'bg-destructive text-destructive-foreground hover:brightness-110',
        // Beside the screen's one primary button, or repeated: a tint of the primary colour, its words in the text's.
        tonal: 'bg-primary/15 text-foreground hover:bg-primary/25',
      },
      size: {
        sm: 'h-8 px-3 text-sm',
        md: 'h-10 px-4 text-sm',
        lg: 'h-12 px-6 text-base',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants> & {
    /**
     * The button can do nothing now, and keeps the focus. A button that takes a person to the end of a list, a
     * page or a month makes itself unavailable by that click, and a disabled one would drop the focus to the page.
     * This one looks as a disabled one does (`globals.css`), says it is unavailable (`aria-disabled`), and a click
     * or a key on it does nothing, a form's submit included.
     */
    unavailable?: boolean;
  };

/** The single button primitive for the app. */
export function Button({ className, variant, size, unavailable, onClick, ...props }: ButtonProps) {
  return (
    <button
      className={cn(buttonVariants({ variant, size }), className)}
      aria-disabled={unavailable || undefined}
      onClick={unavailable ? (event) => event.preventDefault() : onClick}
      {...props}
    />
  );
}
