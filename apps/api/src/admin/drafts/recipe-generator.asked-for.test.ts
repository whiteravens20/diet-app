// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import {
  buildRecipeGeneratorPrompt,
  type RecipeGeneratorPromptInput,
} from './recipe-generator.prompt.js';

describe('what a run of recipes asks the model for beside their number', () => {
  const constraints = (asked: Partial<RecipeGeneratorPromptInput> = {}): string[] => {
    const prompt = buildRecipeGeneratorPrompt({
      targetLocales: ['en'],
      targets: { simple: 1, medium: 0, complex: 0 },
      catalogue: [],
      ...asked,
    });
    const from = prompt.indexOf('Additional constraints:\n');
    return from < 0
      ? []
      : prompt
          .slice(from)
          .split('\n\n')[0]!
          .split('\n')
          .filter((line) => line.startsWith('- '));
  };

  it('is nothing where the administrator asked for nothing', () => {
    expect(constraints()).toEqual([]);
    expect(constraints({ dietTags: [], mealTypes: [], preferSlugs: [], avoidSlugs: [] })).toEqual(
      [],
    );
  });

  it.each<[string, Partial<RecipeGeneratorPromptInput>, RegExp]>([
    ['a kitchen', { cuisine: 'polish' }, /^- Cuisine direction: polish\.$/],
    ['a way of cooking', { cookingMethod: 'one_pot' as never }, /^- Cooking method: one pot\.$/],
    ['the energy of a serving', { kcalRange: { min: 300, max: 450 } }, /300–450 kcal/],
    [
      'foods to lean on',
      { preferSlugs: ['kale', 'oats'] },
      /^- Lean on these slugs .*: kale, oats\./,
    ],
    [
      'foods to leave out',
      { avoidSlugs: ['pork', 'lard'] },
      /^- NEVER use these slugs: pork, lard\.$/,
    ],
    ['a meal', { mealTypes: ['lunch'] }, /at least one of these meals: lunch\./],
  ])('is %s, in a line of its own', (_what, asked, line) => {
    const said = constraints(asked);

    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(line);
  });

  it('is all of it together, each once', () => {
    const said = constraints({
      cuisine: 'polish',
      kcalRange: { min: 300, max: 450 },
      preferSlugs: ['kale'],
      avoidSlugs: ['pork'],
      mealTypes: ['lunch'],
    });

    expect(said).toHaveLength(5);
    expect(new Set(said).size).toBe(5);
  });
});
