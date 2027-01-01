// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { cva } from 'class-variance-authority';

/**
 * How a button looks, for the button itself (`Button`) and for a link that looks as one
 * (`<Link className={buttonVariants(...)}>`). On its own, so that a page made on the server can use it.
 */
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
      // As high as one line of words, and higher where they take more, as in letters twice as large. `h-fit` and not
      // `h-auto`: beside something higher a button keeps its own height.
      size: {
        sm: 'h-fit min-h-8 px-3 py-1 text-sm',
        md: 'h-fit min-h-10 px-4 py-1 text-sm',
        lg: 'h-fit min-h-12 px-6 py-1 text-base',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);
