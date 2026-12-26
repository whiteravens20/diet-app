// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import {
  DAY_VARIATIONS,
  INGREDIENT_SWAP,
  LIST_PROPOSALS,
  MEAL_SWAP,
  SWAP_REWRITE,
  USE_UP_SWAPS,
  USER_WAIT_MS,
  ingredientNames,
  namesPerCall,
  recipeBatch,
  recipeDraft,
  recipeTranslation,
  recipesPerCall,
} from './operations.js';

describe('the limits of a user request', () => {
  const operations = [
    MEAL_SWAP,
    INGREDIENT_SWAP,
    SWAP_REWRITE,
    DAY_VARIATIONS,
    USE_UP_SWAPS,
    LIST_PROPOSALS,
    recipeDraft(1),
    recipeDraft(2),
  ];

  it('names each kind of request by a name of its own in the usage log', () => {
    expect(new Set(operations.slice(0, 6).map((operation) => operation.name)).size).toBe(6);
  });

  it('never waits longer than the web proxy allows', () => {
    // The proxy in front of the API gives up after 90 s (apps/web/next.config.ts).
    expect(USER_WAIT_MS).toBeLessThan(90_000);
    for (const operation of operations) {
      expect(operation.timeoutMs, operation.name).toBeLessThanOrEqual(USER_WAIT_MS);
    }
  });

  it('always carries a token cap and a temperature', () => {
    for (const operation of operations) {
      expect(operation.maxTokens, operation.name).toBeGreaterThan(0);
      expect(operation.temperature, operation.name).toBeGreaterThanOrEqual(0);
      expect(operation.temperature, operation.name).toBeLessThanOrEqual(1);
    }
  });

  it('allows a draft more tokens for every language it is written in', () => {
    expect(recipeDraft(2).maxTokens).toBeGreaterThan(recipeDraft(1).maxTokens);
  });

  it('asks for an answer without thinking, a recipe with a little, and the names and texts of the panel as the model is set up', () => {
    for (const operation of operations.slice(0, 6)) {
      expect(operation.reasoning, operation.name).toBe('none');
    }
    expect(recipeDraft(1).reasoning).toBe('low');
    expect(recipeDraft(2).reasoning).toBe('low');
    expect(recipeBatch(3, 2, 0.2).reasoning).toBe('low');
    for (const run of [ingredientNames(20, 1, 0.2), recipeTranslation(6, 0.2)]) {
      expect(run.reasoning, run.name).toBeUndefined();
    }
  });

  it('leaves a draft room for its thinking: the 564 tokens measured, beside what the answer needs', () => {
    // An answer in two languages took up to 1,141 tokens with its thinking (2026-11-06).
    expect(recipeDraft(2).maxTokens).toBeGreaterThanOrEqual(1_141 + 1_000);
  });

  it('leaves a batch as much room for its thinking, whatever number of recipes it asks for', () => {
    const answer = (recipes: number) =>
      recipes * (recipeBatch(2, 2, 0.2).maxTokens - recipeBatch(1, 2, 0.2).maxTokens);
    for (const recipes of [1, 2, 3])
      expect(recipeBatch(recipes, 2, 0.2).maxTokens - answer(recipes)).toBeGreaterThanOrEqual(
        1_500,
      );
  });

  it('leaves the names and the translations of the panel room for a model that thinks by itself', () => {
    // A name took up to 80 tokens in one language, a translation 100 for its title and description and 40 a step.
    expect(ingredientNames(1, 1, 0.2).maxTokens).toBeGreaterThanOrEqual(80 + 1_500);
    expect(recipeTranslation(6, 0.2).maxTokens).toBeGreaterThanOrEqual(100 + 6 * 40 + 1_500);
  });
});

describe('the size of an admin batch', () => {
  it('asks for fewer recipes per call the more languages each is written in', () => {
    expect(recipesPerCall(1)).toBeGreaterThan(recipesPerCall(2));
    expect(recipesPerCall(2)).toBeGreaterThanOrEqual(recipesPerCall(4));
    expect(recipesPerCall(50)).toBe(1);
  });

  it('keeps the largest call of either kind under one cap', () => {
    for (const locales of [1, 2, 3, 5]) {
      const recipes = recipeBatch(recipesPerCall(locales), locales, 0.2);
      const names = ingredientNames(namesPerCall(locales), locales, 0.2);
      // The answer itself, beside the room for its thinking.
      expect(recipes.maxTokens - 1_500).toBeLessThanOrEqual(6_200);
      expect(names.maxTokens - 1_500).toBeLessThanOrEqual(6_200);
    }
  });

  it('sizes the cap to what a call asks for', () => {
    expect(recipeBatch(1, 2, 0.2).maxTokens).toBeLessThan(recipeBatch(3, 2, 0.2).maxTokens);
    expect(ingredientNames(5, 1, 0.2).maxTokens).toBeLessThan(
      ingredientNames(20, 1, 0.2).maxTokens,
    );
  });
});
