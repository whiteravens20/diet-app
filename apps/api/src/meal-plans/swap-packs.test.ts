// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { PlanOpenPack, PlanPacks } from '@diet-app/shared';
import { describe, expect, it } from 'vitest';
import { chooseByPacks, firstByPacks, packEffect, type PackStanding } from './swap-packs.js';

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
      standing: 'closes',
      closed: [{ ingredientId: CHICKEN, name: 'Chicken' }],
      opened: [],
    });
  });

  it('says a dish that opens a pack it leaves over a fifth leaves another opened', () => {
    const effect = packEffect(packs(), packs(open(SALMON, 'Salmon', 350)));

    expect(effect).toEqual({
      standing: 'worsens',
      closed: [],
      opened: [{ ingredientId: SALMON, name: 'Salmon' }],
    });
  });

  it('counts one pack closed and another opened as the same, and names both', () => {
    const effect = packEffect(
      packs(open(CHICKEN, 'Chicken', 300)),
      packs(open(SALMON, 'Salmon', 350)),
    );

    expect(effect.standing).toBe('same');
    expect(effect.closed.map((food) => food.name)).toEqual(['Chicken']);
    expect(effect.opened.map((food) => food.name)).toEqual(['Salmon']);
  });

  it('names no food whose packs left over a fifth stay as many, whatever is left in them', () => {
    const effect = packEffect(
      packs(open(SPINACH, 'Spinach', 120)),
      packs(open(SPINACH, 'Spinach', 260)),
    );

    expect(effect).toEqual({ standing: 'same', closed: [], opened: [] });
  });

  it('leaves out packs left a fifth full or less, before and after', () => {
    const effect = packEffect(
      packs(open(CHICKEN, 'Chicken', 90)),
      packs(open(CHICKEN, 'Chicken', 60)),
    );

    expect(effect).toEqual({ standing: 'same', closed: [], opened: [] });
  });
});

describe('firstByPacks', () => {
  const dishes = ['a', 'b', 'c', 'd'];
  const of = (standings: Record<string, PackStanding>) => (dish: string) => standings[dish]!;

  it('keeps, in their order, the dishes that close a pack where any does', () => {
    expect(firstByPacks(dishes, of({ a: 'worsens', b: 'closes', c: 'same', d: 'closes' }))).toEqual(
      ['b', 'd'],
    );
  });

  it('keeps those that leave the packs as they are where none closes one', () => {
    expect(firstByPacks(dishes, of({ a: 'worsens', b: 'same', c: 'worsens', d: 'same' }))).toEqual([
      'b',
      'd',
    ]);
  });

  it('keeps every dish where each leaves another pack opened', () => {
    expect(
      firstByPacks(dishes, of({ a: 'worsens', b: 'worsens', c: 'worsens', d: 'worsens' })),
    ).toEqual(dishes);
  });
});

describe('chooseByPacks', () => {
  const dishes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const said = (standing: PackStanding) => ({ standing });
  /** The first dish of the best standing, as an offer of the dishes in their order picks. */
  const first = (standingOf: (dish: { id: string }) => PackStanding) =>
    firstByPacks(dishes, standingOf)[0]!;
  const counts = (...standings: PackStanding[]) =>
    new Map(dishes.map((dish, at) => [dish.id, said(standings[at]!)]));

  it('offers the dish the quick count puts first where nothing is counted fully', async () => {
    const quick = counts('same', 'closes', 'worsens');
    expect(await chooseByPacks(first, (dish) => quick.get(dish.id), null)).toEqual({
      dish: { id: 'b' },
      packs: said('closes'),
    });
  });

  it('weighs a dish the full count finds worse by what it found, and offers one that stands where it is counted', async () => {
    const quick = counts('closes', 'closes', 'same');
    const fully = counts('worsens', 'same', 'same');
    const asked: string[] = [];
    const chosen = await chooseByPacks(
      first,
      (dish) => quick.get(dish.id),
      async (dish) => {
        asked.push(dish.id);
        return fully.get(dish.id)!;
      },
    );
    // a closes by the quick count and leaves another pack opened by the full one; b closes and leaves them as they
    // are: of the dishes that leave them as they are, b comes first, and its full count is known.
    expect(asked).toEqual(['a', 'b']);
    expect(chosen).toEqual({ dish: { id: 'b' }, packs: said('same') });
  });

  it('offers at once a dish the full count finds better than the quick one said', async () => {
    const quick = counts('same', 'worsens', 'worsens');
    const fully = counts('closes', 'worsens', 'worsens');
    const asked: string[] = [];
    const chosen = await chooseByPacks(
      first,
      (dish) => quick.get(dish.id),
      async (dish) => {
        asked.push(dish.id);
        return fully.get(dish.id)!;
      },
    );
    expect(asked).toEqual(['a']);
    expect(chosen).toEqual({ dish: { id: 'a' }, packs: said('closes') });
  });

  it('counts every dish fully where each comes out worse, and offers the first of what is left', async () => {
    const quick = counts('closes', 'closes', 'closes');
    const fully = counts('worsens', 'worsens', 'worsens');
    const asked: string[] = [];
    const chosen = await chooseByPacks(
      first,
      (dish) => quick.get(dish.id),
      async (dish) => {
        asked.push(dish.id);
        return fully.get(dish.id)!;
      },
    );
    expect(asked).toEqual(['a', 'b', 'c']);
    expect(chosen).toEqual({ dish: { id: 'a' }, packs: said('worsens') });
  });

  it("keeps a dish chosen whatever it does, counted fully once (a model's pick)", async () => {
    const quick = counts('closes', 'closes', 'closes');
    const fully = counts('worsens', 'closes', 'closes');
    const asked: string[] = [];
    const chosen = await chooseByPacks(
      () => dishes[0]!,
      (dish) => quick.get(dish.id),
      async (dish) => {
        asked.push(dish.id);
        return fully.get(dish.id)!;
      },
    );
    expect(asked).toEqual(['a']);
    expect(chosen).toEqual({ dish: { id: 'a' }, packs: said('worsens') });
  });
});
