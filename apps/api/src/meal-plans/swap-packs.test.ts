// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { PlanOpenPack, PlanPacks } from '@diet-app/shared';
import { describe, expect, it } from 'vitest';
import {
  byPacksAndDay,
  chooseByPacks,
  firstByPacks,
  MOST_COUNTED,
  packEffect,
  packRank,
  saidOfPacks,
} from './swap-packs.js';

const CHICKEN = '00000000-0000-4000-8000-000000000001';
const SALMON = '00000000-0000-4000-8000-000000000002';
const SPINACH = '00000000-0000-4000-8000-000000000003';

/** An opened pack of `ingredientId`, with `left` grams left of 500, more than a fifth of it where `wasted`. */
const open = (
  ingredientId: string,
  name: string,
  left: number,
  wasted = left > 100,
): PlanOpenPack => ({
  ingredientId,
  name,
  unit: 'g',
  packSize: 500,
  packs: 1,
  left,
  wasted,
  date: '2026-12-10',
  until: '2026-12-11',
  forThePantry: true,
  inPantry: false,
});
const packs = (...opened: PlanOpenPack[]): PlanPacks => ({
  bought: 1000,
  used: 800,
  open: opened,
  frozen: [],
  fromFreezer: [],
  staysFrozen: [],
  thaw: [],
});

describe('packEffect', () => {
  it('says a dish that eats up what a pack had left over a fifth closes it', () => {
    const effect = packEffect(
      packs(open(CHICKEN, 'Chicken', 300)),
      packs(open(CHICKEN, 'Chicken', 40)),
    );

    expect(effect).toEqual({
      more: -1,
      closed: [{ ingredientId: CHICKEN, name: 'Chicken' }],
      opened: [],
    });
  });

  it('says a dish that opens a pack it leaves over a fifth leaves another opened', () => {
    const effect = packEffect(packs(), packs(open(SALMON, 'Salmon', 350)));

    expect(effect).toEqual({
      more: 1,
      closed: [],
      opened: [{ ingredientId: SALMON, name: 'Salmon' }],
    });
  });

  it('counts one pack closed and another opened as the same, and names both', () => {
    const effect = packEffect(
      packs(open(CHICKEN, 'Chicken', 300)),
      packs(open(SALMON, 'Salmon', 350)),
    );

    expect(effect.more).toBe(0);
    expect(effect.closed.map((food) => food.name)).toEqual(['Chicken']);
    expect(effect.opened.map((food) => food.name)).toEqual(['Salmon']);
  });

  it('counts every pack of a food it leaves more of, and names the food once', () => {
    const effect = packEffect(
      packs(open(SALMON, 'Salmon', 350)),
      packs(open(SALMON, 'Salmon', 350), open(SALMON, 'Salmon', 200), open(SALMON, 'Salmon', 250)),
    );

    expect(effect).toEqual({
      more: 2,
      closed: [],
      opened: [{ ingredientId: SALMON, name: 'Salmon' }],
    });
  });

  it('names no food whose packs left over a fifth stay as many, whatever is left in them', () => {
    const effect = packEffect(
      packs(open(SPINACH, 'Spinach', 120)),
      packs(open(SPINACH, 'Spinach', 260)),
    );

    expect(effect).toEqual({ more: 0, closed: [], opened: [] });
  });

  it('leaves out packs left a fifth full or less, before and after', () => {
    const effect = packEffect(
      packs(open(CHICKEN, 'Chicken', 90)),
      packs(open(CHICKEN, 'Chicken', 60)),
    );

    expect(effect).toEqual({ more: 0, closed: [], opened: [] });
  });
});

describe('saidOfPacks', () => {
  const said = (more: number) => saidOfPacks({ more, closed: [], opened: [] });

  it('says which way the count of the packs goes, whatever by', () => {
    expect([-2, -1, 0, 1, 3].map((more) => said(more).standing)).toEqual([
      'closes',
      'closes',
      'same',
      'worsens',
      'worsens',
    ]);
  });

  it('names the foods, and says nothing the contract of an offer does not know', () => {
    const closed = [{ ingredientId: CHICKEN, name: 'Chicken' }];
    const opened = [{ ingredientId: SALMON, name: 'Salmon' }];

    expect(saidOfPacks({ more: 0, closed, opened })).toStrictEqual({
      standing: 'same',
      closed,
      opened,
    });
  });
});

/** The ranks of dishes that leave as many more packs opened as `more` says of each. */
const ranks = (more: Record<string, number>) => (dish: string) => packRank({ more: more[dish]! });

describe('firstByPacks', () => {
  const dishes = ['a', 'b', 'c', 'd'];

  it('keeps, in their order, the dishes that close a pack where any does, however many each closes', () => {
    expect(firstByPacks(dishes, ranks({ a: 1, b: -1, c: 0, d: -2 }))).toEqual(['b', 'd']);
  });

  it('keeps those that leave the packs as they are where none closes one', () => {
    expect(firstByPacks(dishes, ranks({ a: 1, b: 0, c: 2, d: 0 }))).toEqual(['b', 'd']);
  });

  it('keeps those that leave the fewest more opened where each leaves another', () => {
    expect(firstByPacks(dishes, ranks({ a: 3, b: 2, c: 4, d: 2 }))).toEqual(['b', 'd']);
  });

  it('ranks a dish nothing is known of as one that leaves the packs as they are', () => {
    expect(packRank(undefined)).toBe(packRank({ more: 0 }));
  });
});

describe('byPacksAndDay', () => {
  // In the order of how near each brings the day to its aim: the first two are the nearest of the four.
  const dishes = ['a', 'b', 'c', 'd'];
  const nearest = (list: readonly string[]) => list.slice(0, Math.ceil(list.length / 2));

  it('takes the packs before the day in a plan that wastes less, while a dish closes one or leaves them as they are', () => {
    expect(byPacksAndDay(dishes, nearest, ranks({ a: 0, b: 1, c: -1, d: -1 }), true)).toEqual([
      'c',
    ]);
    expect(byPacksAndDay(dishes, nearest, ranks({ a: 1, b: 1, c: 2, d: 0 }), true)).toEqual(['d']);
  });

  it('takes the day before the packs where every dish leaves another opened: of the nearest, those that leave the fewest', () => {
    expect(byPacksAndDay(dishes, nearest, ranks({ a: 3, b: 2, c: 1, d: 1 }), true)).toEqual(['b']);
  });

  it('takes the day before the packs in any other plan', () => {
    expect(byPacksAndDay(dishes, nearest, ranks({ a: 0, b: 1, c: -1, d: -1 }), false)).toEqual([
      'a',
    ]);
  });
});

describe('chooseByPacks', () => {
  const dishesOf = (ids: string) => [...ids].map((id) => ({ id }));
  /**
   * An offer of the dishes of `quick`, which says how many more packs the quick count has each leave, the first of the
   * least rank chosen; `fully` says the same of the full count. What is offered, and which dishes were counted fully.
   */
  async function offer(
    quick: Record<string, number>,
    fully: Record<string, number> | null,
    choose = (rankOf: (dish: { id: string }) => number) =>
      firstByPacks(dishesOf(Object.keys(quick).join('')), rankOf)[0]!,
  ) {
    const asked: string[] = [];
    const chosen = await chooseByPacks(
      choose,
      (dish) => ({ more: quick[dish.id]! }),
      fully &&
        (async (dish) => {
          asked.push(dish.id);
          return { more: fully[dish.id]! };
        }),
    );
    return { asked: asked.join(''), dish: chosen.dish.id, more: chosen.packs!.more };
  }

  it('offers the dish the quick count puts first where nothing is counted fully', async () => {
    expect(await offer({ a: 0, b: -1, c: 1 }, null)).toEqual({ asked: '', dish: 'b', more: -1 });
  });

  it('weighs a dish the full count finds worse by what it found, and offers one that stands where it is counted', async () => {
    // a closes by the quick count and leaves another pack opened by the full one; b closes and leaves them as they
    // are: of the dishes that leave them as they are, b comes first, and its full count is known.
    expect(await offer({ a: -1, b: -1, c: 0 }, { a: 1, b: 0, c: 0 })).toEqual({
      asked: 'ab',
      dish: 'b',
      more: 0,
    });
  });

  it('offers at once a dish the full count finds better than the quick one said', async () => {
    expect(await offer({ a: 0, b: 1, c: 1 }, { a: -1, b: 1, c: 1 })).toEqual({
      asked: 'a',
      dish: 'a',
      more: -1,
    });
  });

  it('offers the dish that leaves the fewest packs where each leaves another', async () => {
    expect(await offer({ a: 3, b: 1, c: 2 }, { a: 3, b: 1, c: 2 })).toEqual({
      asked: 'b',
      dish: 'b',
      more: 1,
    });
  });

  it('goes on to the next where a dish leaves more than its quick count said, and comes back to the one that leaves the fewest', async () => {
    // a leaves three where one was counted, b two where two were: b is what the counts leave as the best.
    expect(await offer({ a: 1, b: 2, c: 4 }, { a: 3, b: 2, c: 4 })).toEqual({
      asked: 'ab',
      dish: 'b',
      more: 2,
    });
  });

  it('counts every dish fully where each comes out worse, and offers the first of those that leave the fewest', async () => {
    expect(await offer({ a: -1, b: -1, c: -1 }, { a: 2, b: 1, c: 1 })).toEqual({
      asked: 'abc',
      dish: 'b',
      more: 1,
    });
  });

  it('counts a few fully where each comes out worse, and offers the best of those it counted', async () => {
    const quick = Object.fromEntries([...'abcdefgh'].map((id) => [id, 0]));
    // g, past the few, would leave the packs as they are: it is never counted, so nothing is known of it.
    const fully = { a: 2, b: 3, c: 1, d: 2, e: 1, f: 4, g: 0, h: 1 };

    expect(MOST_COUNTED).toBe(6);
    expect(await offer(quick, fully)).toEqual({ asked: 'abcdef', dish: 'c', more: 1 });
  });

  it("keeps a dish chosen whatever it does, counted fully once (a model's pick)", async () => {
    expect(
      await offer({ a: -1, b: -1, c: -1 }, { a: 1, b: -1, c: -1 }, () => ({ id: 'a' })),
    ).toEqual({ asked: 'a', dish: 'a', more: 1 });
  });
});
