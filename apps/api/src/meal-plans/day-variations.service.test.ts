// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { nearestTheBand } from './day-variations.service.js';

const way = (name: string, countedCarbs: number | null) => ({ name, countedCarbs });
const names = (ways: readonly { name: string }[]): string[] => ways.map((one) => one.name);

describe("the ways of a day nearest its diet's band", () => {
  const band = { floor: 50, ceiling: 100 };

  it('come first when they are inside the band, then the others by how many grams they are off it', () => {
    const ways = [
      way('over by 30', 130),
      way('inside', 70),
      way('under by 10', 40),
      way('over by 5', 105),
      way('at the floor', 50),
      way('at the ceiling', 100),
    ];

    expect(names(nearestTheBand(ways, band))).toEqual([
      'inside',
      'at the floor',
      'at the ceiling',
      'over by 5',
      'under by 10',
      'over by 30',
    ]);
  });

  it('count a gram under the floor as far as a gram over the ceiling', () => {
    expect(names(nearestTheBand([way('over by 20', 120), way('under by 15', 35)], band))).toEqual([
      'under by 15',
      'over by 20',
    ]);
    expect(names(nearestTheBand([way('under by 20', 30), way('over by 15', 115)], band))).toEqual([
      'over by 15',
      'under by 20',
    ]);
  });

  it('keep the order they were drawn in among ways as near, so that the same plan gives the same ways in the same order', () => {
    const ways = [
      way('first inside', 90),
      way('first over by 10', 110),
      way('second inside', 60),
      way('under by 10', 40),
    ];

    expect(names(nearestTheBand(ways, band))).toEqual([
      'first inside',
      'second inside',
      'first over by 10',
      'under by 10',
    ]);
  });

  it('stay in the order they were drawn in on a diet without a band', () => {
    const ways = [way('first', 230), way('second', 120), way('third', null)];

    const offered = nearestTheBand(ways, null);

    expect(names(offered)).toEqual(['first', 'second', 'third']);
    expect(names(ways)).toEqual(['first', 'second', 'third']);
  });

  it('leave the ways they are given as they were', () => {
    const ways = [way('over', 130), way('inside', 70)];

    nearestTheBand(ways, band);

    expect(names(ways)).toEqual(['over', 'inside']);
  });
});
