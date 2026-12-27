// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useState, type ComponentProps } from 'react';
import { Input } from './input';

/**
 * A field of a number that stands as it is typed. Emptied to take another number, or half typed ("0."), it has none to
 * give for a moment: `onNumber` is given `empty` then, and the field is left alone, where a number written into it at
 * every key would turn 0.5 into 5 and put a 1 before the 3. Left, it shows the number that is kept.
 */
export function NumberInput({
  value,
  onNumber,
  empty = 0,
  onBlur,
  ...field
}: Omit<ComponentProps<typeof Input>, 'type' | 'value' | 'onChange'> & {
  value: number;
  onNumber: (value: number) => void;
  /** What an empty field counts as. */
  empty?: number;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <Input
      {...field}
      type="number"
      value={typed ?? String(value)}
      onChange={(e) => {
        setTyped(e.target.value);
        onNumber(e.target.value === '' ? empty : Number(e.target.value));
      }}
      onBlur={(e) => {
        setTyped(null);
        onBlur?.(e);
      }}
    />
  );
}
