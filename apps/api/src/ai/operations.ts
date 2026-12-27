// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The limits of every kind of model request: how many tokens the answer may
 * use, how much the model may improvise, and how long the caller waits.
 *
 * A token cap is a ceiling, not an estimate: a provider bills what the model
 * wrote. Each cap is about twice a typical answer, so an answer that reaches
 * it has gone wrong and is reported as cut off.
 */
export interface Operation {
  /** Names the request in the usage log. */
  name: string;
  maxTokens: number;
  temperature: number;
  /**
   * How long the caller waits. For a request made on behalf of a user this
   * covers the whole failover chain, not each provider in it.
   */
  timeoutMs: number;
  /**
   * How much the model thinks before it answers, where it has a setting for
   * that. What a user waits for is mostly short, and a model that thinks about
   * it spends the cap, and the user's time, on the thinking: those are asked
   * with `none`, and a model that cannot do without gets the least it takes,
   * with room for it beside the answer. A recipe draft is asked with `low`: a little
   * thinking measurably keeps it to what was asked (`docs/ops/ai-models.md`).
   * The other runs of the administrator's panel leave a model as its provider
   * sets it up, and hold room for what it thinks beside the answer.
   */
  reasoning?: Reasoning;
}

/** How much a model is asked to think before it answers. */
export type Reasoning = 'none' | 'low';

/**
 * The room left beside the answer for a model that cannot answer without
 * thinking first: what it thinks counts against the cap, and a cap measured
 * for the answer alone can be spent before a word of it is written. Only what
 * is used of it is billed.
 */
export const THINKING_ROOM_TOKENS = 1_500;

/**
 * What the cap of a request asked with `low` holds for its thinking: a recipe draft was measured at no more than 564
 * tokens of it on 2026-11-06. A model that is told not to think at all has no use for this part of the cap.
 */
export const LITTLE_THINKING_TOKENS = 1_000;

/**
 * The longest a user's request waits for a model. The web front-end proxies
 * API calls with a timeout of its own (`proxyTimeout` in its Next
 * configuration), which has to stay above this.
 */
export const USER_WAIT_MS = 60_000;

/** One id and one sentence, chosen from a list the engine built. */
export const MEAL_SWAP: Operation = {
  name: 'meal-swap',
  maxTokens: 400,
  temperature: 0.2,
  timeoutMs: USER_WAIT_MS,
  reasoning: 'none',
};

export const INGREDIENT_SWAP: Operation = {
  name: 'ingredient-swap',
  maxTokens: 400,
  temperature: 0.2,
  timeoutMs: USER_WAIT_MS,
  reasoning: 'none',
};

/**
 * An order of a handful of options the engine made, and a sentence on each:
 * other ways to fill a day, swaps that use up what a plan opens, what a
 * shopping list could do without.
 */
const weighing = (name: string): Operation => ({
  name,
  maxTokens: 700,
  temperature: 0.2,
  timeoutMs: USER_WAIT_MS,
  reasoning: 'none',
});
export const DAY_VARIATIONS = weighing('day-variations');
export const USE_UP_SWAPS = weighing('use-up-swaps');
export const LIST_PROPOSALS = weighing('list-proposals');

/**
 * The description and steps of one recipe in one language, reworded around a
 * substituted ingredient. The wording has a template fallback, so the wait is
 * short: it is not worth holding a swap for.
 */
export const SWAP_REWRITE: Operation = {
  name: 'swap-rewrite',
  maxTokens: 3_000,
  temperature: 0.3,
  timeoutMs: 20_000,
  reasoning: 'none',
};

/** One recipe, written in `locales` languages. Its thinking counts against the cap, which holds room for a little. */
export function recipeDraft(locales: number): Operation {
  return {
    name: 'recipe-draft',
    maxTokens: 600 + LITTLE_THINKING_TOKENS + 1_200 * locales,
    temperature: 0.7,
    timeoutMs: USER_WAIT_MS,
    reasoning: 'low',
  };
}

// ── Admin batches ───────────────────────────────────────────────────────────
// These run in the background, outside any HTTP request, so they may wait
// longer. A batch is split into calls small enough for one answer: an answer
// much longer than this is where models start to cut their JSON short.

const BATCH_WAIT_MS = 180_000;
const BATCH_ANSWER_TOKENS = 6_000;

const recipeTokens = (locales: number): number => 400 + 700 * locales;
const nameTokens = (locales: number): number => 40 + 40 * locales;

/** How many recipes one call may ask for, each written in `locales` languages. */
export function recipesPerCall(locales: number): number {
  return Math.max(1, Math.floor(BATCH_ANSWER_TOKENS / recipeTokens(locales)));
}

/**
 * `recipes` curated-recipe drafts in one answer. The model is asked for a little thinking, as for a user's draft: left
 * as it is set up, one that thinks at length over a hard ask spends the whole cap before the last recipe is written.
 */
export function recipeBatch(recipes: number, locales: number, temperature: number): Operation {
  return {
    name: 'admin-recipe-batch',
    maxTokens: 200 + THINKING_ROOM_TOKENS + recipes * recipeTokens(locales),
    temperature,
    timeoutMs: BATCH_WAIT_MS,
    reasoning: 'low',
  };
}

/** How many ingredient names one call may ask for, each in `locales` languages. */
export function namesPerCall(locales: number): number {
  return Math.max(1, Math.floor(BATCH_ANSWER_TOKENS / nameTokens(locales)));
}

/** `names` friendly ingredient names in one answer. */
export function ingredientNames(names: number, locales: number, temperature: number): Operation {
  return {
    name: 'admin-ingredient-names',
    maxTokens: 200 + THINKING_ROOM_TOKENS + names * nameTokens(locales),
    temperature,
    timeoutMs: BATCH_WAIT_MS,
  };
}

/** The text of one recipe in another language: its title, its description and its `steps` steps. */
export function recipeTranslation(steps: number, temperature: number): Operation {
  return {
    name: 'admin-recipe-translation',
    maxTokens: 300 + THINKING_ROOM_TOKENS + 120 * steps,
    temperature,
    timeoutMs: BATCH_WAIT_MS,
  };
}
