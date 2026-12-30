// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { substituteCaseAware, validateModeBOutput } from './swap-rewrite.js';

describe('the text a model writes for a recipe with another ingredient', () => {
  const source = {
    description: 'Chicken with rice.',
    steps: ['Fry the chicken for 5 minutes.', 'Serve the chicken with the rice.'],
    oldName: 'chicken',
    newName: 'tofu',
  };
  const good = {
    description: 'Tofu with rice.',
    steps: ['Fry the tofu for 5 minutes.', 'Serve the tofu with the rice.'],
  };
  /** What a model sends is only as it should be once it is looked at. */
  const judged = (sent: Record<string, unknown>) =>
    validateModeBOutput(source, { ...good, ...sent } as unknown as typeof good);

  it('is taken when it says the same of the other ingredient', () => {
    expect(judged({})).toBe(true);
  });

  it.each([
    ['has no description', { description: '' }],
    ['has a description that is no text', { description: { en: 'Tofu with rice.' } }],
    [
      'has no list of steps',
      { steps: 'Fry the tofu for 5 minutes. Serve the tofu with the rice.' },
    ],
    [
      'has a step with nothing in it',
      { steps: ['Fry the tofu for 5 minutes, then serve it.', ' '] },
    ],
    ['has a step that is no text', { steps: ['Fry the tofu for 5 minutes, then serve it.', 7] }],
    ['has a step more', { steps: [...good.steps, 'Enjoy the tofu.'] }],
    ['has a time of its own', { steps: ['Fry the tofu for 12 minutes.', good.steps[1]] }],
    ['still names what was taken out', { description: 'Tofu, like chicken, with rice.' }],
    ['says far less than the recipe did', { description: 'Tofu.', steps: ['Fry it.', 'Eat it.'] }],
  ])('is not taken when it %s', (_what, sent) => {
    expect(judged(sent)).toBe(false);
  });
});

describe('a name put in the place of another', () => {
  it('goes out of the text where the ingredient has no name to put there', () => {
    expect(substituteCaseAware('Chicken with rice.', 'chicken', '')).toBe(' with rice.');
  });

  it.each([
    ['Chicken with chicken.', 'Tofu with tofu.'],
    ['CHICKEN soup', 'Tofu soup'],
    ['A chickens’ egg', 'A tofu’ egg'],
  ])('keeps how the first letter was written: %s', (text, changed) => {
    expect(substituteCaseAware(text, 'chicken', 'tofu')).toBe(changed);
  });
});
