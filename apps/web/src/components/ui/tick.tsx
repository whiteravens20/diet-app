// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import type { InputHTMLAttributes } from 'react';
import { useKeptFocus } from './kept-focus';

/**
 * A checkbox or a radio button whose press asks the server something, and which is `disabled` until the answer is there:
 * it keeps the keyboard's place meanwhile, and a press on it does nothing (`useKeptFocus`).
 */
export function Tick({
  disabled,
  onChange,
  onFocus,
  onBlur,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { type: 'checkbox' | 'radio' }) {
  const { kept, focus } = useKeptFocus(disabled);
  return (
    <input
      disabled={disabled && !kept}
      aria-disabled={kept || undefined}
      // What it shows is given to it: a press while it waits changes nothing, and it goes on showing that.
      onChange={(event) => {
        if (!kept) onChange?.(event);
      }}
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
