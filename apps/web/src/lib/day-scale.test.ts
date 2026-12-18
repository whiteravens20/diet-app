// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { dayScale, macroScale } from './day-scale';

/** Where a value of `share` of what a bar is held against stands on the bar: the bar reaches a fifth past it. */
const at = (share: number) => share / 1.2;

describe('the day’s scale', () => {
  it('marks the target at five sixths and its bounds a tenth either side', () => {
    const scale = dayScale(0, 2300);
    expect(scale.fill).toBe(0);
    expect(scale.mark).toBeCloseTo(5 / 6, 6);
    expect(scale.within!.from).toBeCloseTo(at(0.9), 6);
    expect(scale.within!.to).toBeCloseTo(at(1.1), 6);
  });

  it('fills the bar to where what was eaten stands against the target', () => {
    expect(dayScale(976, 2298).fill).toBeCloseTo(at(976 / 2298), 6);
    // The day on its target ends at the mark, and one on the edge of its bounds at the edge of the field.
    expect(dayScale(2300, 2300).fill).toBeCloseTo(dayScale(2300, 2300).mark!, 6);
    expect(dayScale(2530, 2300).fill).toBeCloseTo(dayScale(2530, 2300).within!.to, 6);
    expect(dayScale(2070, 2300).fill).toBeCloseTo(dayScale(2070, 2300).within!.from, 6);
  });

  it('fills a day past the scale whole and leaves one of nothing empty', () => {
    expect(dayScale(2900, 2300).fill).toBe(1);
    expect(dayScale(2760, 2300).fill).toBeCloseTo(1, 6);
    expect(dayScale(-50, 2300).fill).toBe(0);
  });

  it('is a bare bar for a day without a target', () => {
    expect(dayScale(1200, 0)).toEqual({ fill: 0, within: null, mark: null });
    expect(dayScale(1200, -1)).toEqual({ fill: 0, within: null, mark: null });
  });
});

describe('a macro’s scale', () => {
  it('marks the figure its words name', () => {
    // An aim, a least and a most each name one figure: "z 144 g", "od 144 g", "do 77 g".
    const aim = macroScale(96, 144, null);
    expect(aim.fill).toBeCloseTo(at(96 / 144), 6);
    expect(aim.mark).toBeCloseTo(5 / 6, 6);
    expect(aim.within).toBeNull();
    expect(macroScale(13, 77, null).fill).toBeCloseTo(at(13 / 77), 6);
  });

  it('marks keto’s ceiling and draws low-carb’s band from its floor to its ceiling', () => {
    const keto = macroScale(24, 29, 0);
    expect(keto.mark).toBeCloseTo(5 / 6, 6);
    expect(keto.within).toBeNull();
    const band = macroScale(90, 118, 59);
    expect(band.mark).toBeNull();
    expect(band.within!.from).toBeCloseTo(at(59 / 118), 6);
    expect(band.within!.to).toBeCloseTo(5 / 6, 6);
    expect(band.fill).toBeCloseTo(at(90 / 118), 6);
    expect(macroScale(160, 118, 59).fill).toBe(1);
  });

  it('is a bare bar without a target', () => {
    expect(macroScale(30, 0, null)).toEqual({ fill: 0, within: null, mark: null });
    expect(macroScale(30, 0, 10)).toEqual({ fill: 0, within: null, mark: null });
  });
});
