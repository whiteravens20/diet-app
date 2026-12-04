// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { ranked, type Eaten } from './diary-recent.service.js';

/** A recipe eaten on `date` at `mealType`, in `servings`, written `order`-th that day. */
const recipe = (id: string, date: string, mealType: string, servings = 1, order = 1): Eaten => ({
  key: `recipe:${id}`,
  date,
  order,
  mealType,
  amount: { kind: 'recipe', servings },
});

describe('what the add window offers again', () => {
  it('counts as frequent what was eaten at its meal at least twice, the most often first', () => {
    const { frequent, recent } = ranked(
      [
        recipe('oats', '2026-12-01', 'breakfast'),
        recipe('oats', '2026-12-02', 'breakfast'),
        recipe('oats', '2026-12-03', 'breakfast'),
        recipe('eggs', '2026-12-01', 'breakfast'),
        recipe('eggs', '2026-12-02', 'breakfast'),
        recipe('toast', '2026-12-03', 'breakfast'),
        // Eaten often, but at another meal: of the recent ones here.
        recipe('soup', '2026-12-01', 'lunch'),
        recipe('soup', '2026-12-02', 'lunch'),
        recipe('soup', '2026-12-03', 'lunch'),
      ],
      'breakfast',
    );

    expect(frequent).toEqual(['recipe:oats', 'recipe:eggs']);
    expect(recent).toEqual(['recipe:soup', 'recipe:toast']);
  });

  it('puts the later eaten first among as often, then the later written of a day, and the key last', () => {
    const { frequent, recent } = ranked(
      [
        recipe('b', '2026-12-01', 'dinner', 1, 1),
        recipe('b', '2026-12-02', 'dinner', 1, 1),
        recipe('a', '2026-12-01', 'dinner', 1, 1),
        recipe('a', '2026-12-02', 'dinner', 1, 2),
        recipe('d', '2026-12-03', 'snack', 1, 5),
        recipe('c', '2026-12-03', 'snack', 1, 5),
        recipe('e', '2026-12-03', 'snack', 1, 9),
      ],
      'dinner',
    );

    expect(frequent).toEqual(['recipe:a', 'recipe:b']);
    expect(recent).toEqual(['recipe:e', 'recipe:c', 'recipe:d']);
  });

  it("offers each in the amount it was eaten in last at the window's meal, and last at all where never there", () => {
    const { amounts } = ranked(
      [
        recipe('oats', '2026-12-01', 'breakfast', 1.5),
        recipe('oats', '2026-12-03', 'snack', 0.5),
        recipe('oats', '2026-12-02', 'breakfast', 2),
        recipe('soup', '2026-12-01', 'lunch', 1),
        recipe('soup', '2026-12-02', 'lunch', 3),
      ],
      'breakfast',
    );

    expect(amounts.get('recipe:oats')).toEqual({ kind: 'recipe', servings: 2 });
    expect(amounts.get('recipe:soup')).toEqual({ kind: 'recipe', servings: 3 });
  });

  it('offers nothing where nothing was eaten', () => {
    expect(ranked([], 'lunch')).toEqual({ frequent: [], recent: [], amounts: new Map() });
  });
});
