// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { listedButNotUsed } from './model-recipe-rules.js';

describe('an ingredient a step uses', () => {
  it.each([
    ['Baking powder', 'Spread it on a baking tray.', 'Sift in the baking powder.'],
    ['Dark chocolate', 'Fry until dark at the edges.', 'Melt the chocolate.'],
    ['Grated horseradish', 'Scatter with the grated cheese.', 'Stir in the horseradish.'],
    ['Low-sugar jam', 'Simmer over a low heat.', 'Spread with the jam.'],
    ['Pearl barley', 'Add the pearl onions.', 'Cook the barley.'],
    ['Duck meat, skinless', 'Slice the skinless chicken.', 'Slice the duck.'],
  ])('is not %s where a step says only what something is like', (name, without, using) => {
    const nameOf = new Map([['it', name]]);

    expect(listedButNotUsed(without, ['it'], nameOf)).toBe('it');
    expect(listedButNotUsed(using, ['it'], nameOf)).toBeNull();
  });
});
