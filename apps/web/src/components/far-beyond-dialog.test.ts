// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { weightOf } from './far-beyond-dialog';

/** A formatter that says what it was asked to write: the number, the unit and the most digits after the point. */
const unit = (value: number, kind: string, digits = 0) => `${value} ${kind} ${digits}`;

describe('the weight the question says', () => {
  it('is in whole grams below a kilogram and in kilograms to a tenth from one', () => {
    expect(weightOf(7500, unit as never)).toBe('7.5 kilogram 1');
    expect(weightOf(420.4, unit as never)).toBe('420 gram 0');
    expect(weightOf(999.6, unit as never)).toBe('1 kilogram 1');
    expect(weightOf(1000, unit as never)).toBe('1 kilogram 1');
  });
});
