// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Reading, largeFigure } from './reading';

describe('a reading of the day', () => {
  it('sets the figure large and apart from its words, which keep their runs held together', () => {
    const figure = largeFigure('≈ ');
    const { container } = render(
      <Reading>{[figure('1160'), '\u00a0z\u00a02170\u00a0kcal']}</Reading>,
    );
    const line = container.querySelector('p')!;
    const large = line.querySelector('.text-3xl')!;

    expect(large.textContent).toBe('≈ 1160');
    // The no-break space that held the figure to its words is a plain one: a line may break there first.
    expect(line.textContent).toBe('≈ 1160 z\u00a02170 kcal');
    // The words stay one run, boxed as every run held together is: a word of one letter held to the figure after it, the
    // unit let go only where the run is wider than a line.
    expect(line.querySelector('.inline-block.max-w-full')?.textContent).toBe('z\u00a02170 kcal');
  });

  it('keeps a no-break space inside the words, and the words before a figure apart from it too', () => {
    const { container } = render(
      <Reading>{['Dzień:\u00a0', largeFigure()('1850'), '\u00a0kcal']}</Reading>,
    );

    expect(container.querySelector('p')!.textContent).toBe('Dzień: 1850 kcal');
  });
});
