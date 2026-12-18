// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { WITHIN_TARGET_SHARE } from '@diet-app/shared/constants';

/**
 * How far a bar of the day reaches, as a share of what it is held against: a fifth past it, so that the mark of the
 * target stands at five sixths of the bar and a day past its bounds shows as one. A full bar says the day went past
 * that; the mark says where the target is.
 */
const SCALE_END = 1.2;

/** What a bar of the day draws, each as a share of its width: how far it is filled, what counts as within, the mark. */
export interface Scale {
  fill: number;
  within: { from: number; to: number } | null;
  mark: number | null;
}

/** Where `value` stands on a bar held against `reference`: its share of the bar, nothing against a reference of nothing. */
function onScale(value: number, reference: number): number {
  if (reference <= 0) return 0;
  return Math.min(1, Math.max(0, value / (reference * SCALE_END)));
}

/** The day's energy, `value` against its `target`: the mark at the target and its bounds within; a bare bar without one. */
export function dayScale(value: number, target: number): Scale {
  if (target <= 0) return { fill: 0, within: null, mark: null };
  return {
    fill: onScale(value, target),
    within: {
      from: onScale(target * (1 - WITHIN_TARGET_SHARE), target),
      to: onScale(target * (1 + WITHIN_TARGET_SHARE), target),
    },
    mark: onScale(target, target),
  };
}

/**
 * A macro's `grams` against the figure its words name: a mark at `target`, which is an aim, a least, a most or keto's
 * ceiling, or a diet's band from `floor` up to `target`, its ceiling, drawn as what counts as within.
 */
export function macroScale(grams: number, target: number, floor: number | null): Scale {
  if (target <= 0) return { fill: 0, within: null, mark: null };
  if (floor !== null && floor > 0)
    return {
      fill: onScale(grams, target),
      within: { from: onScale(floor, target), to: onScale(target, target) },
      mark: null,
    };
  return { fill: onScale(grams, target), within: null, mark: onScale(target, target) };
}
