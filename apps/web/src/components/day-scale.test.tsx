// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { dayScale, macroScale } from '@/lib/day-scale';
import { ScaleBar } from './day-scale';

describe('a bar of the day', () => {
  /** The parts of the bar drawn: the field, the fill and the mark, by where they stand. */
  const parts = (container: HTMLElement) => {
    const bar = container.firstElementChild!;
    const track = bar.firstElementChild!;
    return {
      field: track.querySelector<HTMLElement>('.bg-eaten-line'),
      fill: track.querySelector<HTMLElement>('.bg-eaten, .bg-warning'),
      mark: bar.querySelector<HTMLElement>(':scope > .bg-foreground'),
    };
  };

  it("draws the day's target as a mark at five sixths, its bounds around it and the fill to what was eaten", () => {
    const { container } = render(<ScaleBar scale={dayScale(1380, 2300)} thick />);
    const { field, fill, mark } = parts(container);

    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
    // The track is the eaten line at 35%, the share the tokens' test holds apart from the field and the tint.
    expect(container.firstElementChild!.firstElementChild).toHaveClass('bg-eaten-line/35');
    expect(parseFloat(mark!.style.left)).toBeCloseTo(83.333, 2);
    expect(parseFloat(field!.style.left)).toBeCloseTo(75, 2);
    expect(parseFloat(field!.style.width)).toBeCloseTo(16.667, 2);
    expect(parseFloat(fill!.style.width)).toBeCloseTo(50, 2);
    expect(fill).toHaveClass('bg-eaten');
  });

  it("fills a macro in the warning's colour where its words are, and draws a band with no mark", () => {
    const { container } = render(<ScaleBar scale={macroScale(160, 118, 59)} warning />);
    const { field, fill, mark } = parts(container);

    expect(fill).toHaveClass('bg-warning');
    expect(parseFloat(fill!.style.width)).toBeCloseTo(100, 2);
    expect(parseFloat(field!.style.left)).toBeCloseTo(41.667, 2);
    expect(mark).toBeNull();
  });

  it('draws nothing filled where nothing was eaten, and no mark without a target', () => {
    const empty = parts(render(<ScaleBar scale={dayScale(0, 2300)} thick />).container);
    expect(empty.fill).toBeNull();
    expect(empty.mark).not.toBeNull();

    const bare = parts(render(<ScaleBar scale={dayScale(900, 0)} thick />).container);
    expect(bare.mark).toBeNull();
    expect(bare.field).toBeNull();
  });
});
