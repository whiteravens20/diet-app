// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { dayAfter, type CalorieCalculation, type WeeklyLossTarget } from '@diet-app/shared';
import { describe, expect, it } from 'vitest';
import { goalAdvice } from './goal-pace';

const TODAY = '2027-01-04';

/** What each pace of none, 0.25, 0.5, 0.75 and 1 kg a week loses at first for the body, as the API works it out. */
const losing = (...kg: number[]): CalorieCalculation[] =>
  kg.map((weeklyLossKg) => ({ weeklyLossKg }) as CalorieCalculation);
/** Every pace losing what it names. */
const AS_NAMED = losing(0, 0.25, 0.5, 0.75, 1);

/** 90 kg wanting 85 by `by`, at `paces`, the pace setting the target and none chosen, unless said otherwise. */
const advice = (
  over: Partial<{
    weightKg: number | null;
    targetKg: number | null;
    by: string | null;
    paces: CalorieCalculation[] | undefined;
    paceSets: boolean;
    chosen: WeeklyLossTarget | null;
  }> = {},
) =>
  goalAdvice({
    weightKg: 90,
    targetKg: 85,
    by: dayAfter(TODAY, 70),
    today: TODAY,
    paces: AS_NAMED,
    paceSets: true,
    chosen: null,
    ...over,
  });

describe('what the day of the target weight asks of the pace', () => {
  it('says nothing without a day, without a target weight, or with the target weight reached', () => {
    expect(advice({ by: null })).toBeNull();
    expect(advice({ targetKg: null })).toBeNull();
    expect(advice({ targetKg: 90 })).toBeNull();
    expect(advice({ targetKg: 95 })).toBeNull();
  });

  it('says that a day gone is gone, whatever the pace', () => {
    expect(advice({ by: dayAfter(TODAY, -1) })).toEqual({ kind: 'passed' });
    expect(advice({ by: dayAfter(TODAY, -1), paceSets: false })).toEqual({ kind: 'passed' });
  });

  it('names the slowest pace that gets there: 5 kg in ten weeks is half a kilogram a week', () => {
    expect(advice()).toEqual({
      kind: 'pace',
      neededKg: 0.5,
      pace: '0.5',
      lossKg: 0.5,
      chosen: false,
    });
    // Twice as far, a quarter of a kilogram a week gets there; a day nearer than that, it does not.
    expect(advice({ by: dayAfter(TODAY, 140) })).toMatchObject({ pace: '0.25', neededKg: 0.25 });
    expect(advice({ by: dayAfter(TODAY, 139) })).toMatchObject({ pace: '0.5' });
  });

  it('says the pace chosen loses enough where it loses as much as the one named, and offers the slower one where it loses more', () => {
    expect(advice({ chosen: '0.5' })).toMatchObject({ pace: '0.5', chosen: true });
    expect(advice({ chosen: '1.0' })).toMatchObject({ pace: '0.5', chosen: false });
    expect(advice({ chosen: '0.25' })).toMatchObject({ pace: '0.5', chosen: false });
  });

  it('names a slowed pace by what it really loses', () => {
    // 1 % of the weight a week holds 0.75 and 1 kg at 0.62.
    const slowed = losing(0, 0.25, 0.5, 0.62, 0.62);

    expect(advice({ paces: slowed, by: dayAfter(TODAY, 59) })).toMatchObject({
      kind: 'pace',
      pace: '0.75',
      lossKg: 0.62,
    });
  });

  it('gives the day the fastest pace a plan keeps reaches the target weight around, where none gets there', () => {
    const slowed = losing(0, 0.25, 0.5, 0.62, 0.62);

    // 5 kg in five weeks is a kilogram a week; 0.62 kg a week takes 57 days.
    expect(advice({ paces: slowed, by: dayAfter(TODAY, 35) })).toEqual({
      kind: 'tooNear',
      neededKg: 1,
      pace: '0.75',
      lossKg: 0.62,
      reachedOn: dayAfter(TODAY, 57),
      chosen: false,
    });
    expect(advice({ paces: slowed, by: dayAfter(TODAY, 35), chosen: '1.0' })).toMatchObject({
      pace: '0.75',
      chosen: true,
    });
  });

  it('from 65 counts the faster paces as half a kilogram, and names that one', () => {
    const held = losing(0, 0.25, 0.5, 0.5, 0.5);

    expect(advice({ paces: held, by: dayAfter(TODAY, 49), chosen: '1.0' })).toEqual({
      kind: 'tooNear',
      neededKg: expect.closeTo(0.714, 3),
      pace: '0.5',
      lossKg: 0.5,
      reachedOn: dayAfter(TODAY, 70),
      chosen: true,
    });
    expect(advice({ paces: held, chosen: '0.75' })).toMatchObject({
      kind: 'pace',
      pace: '0.5',
      chosen: true,
    });
  });

  it('names the slowest of the paces the lowest target makes equal', () => {
    const floored = losing(0, 0.25, 0.31, 0.31, 0.31);

    expect(advice({ paces: floored, by: dayAfter(TODAY, 120) })).toMatchObject({
      kind: 'pace',
      pace: '0.5',
      lossKg: 0.31,
    });
  });

  it('says nothing where no pace loses for the body: under 18, underweight, or maintenance under the lowest target', () => {
    expect(advice({ paces: losing(0, 0, 0, 0, 0) })).toBeNull();
  });

  it('says nothing before the paces are known', () => {
    expect(advice({ paces: undefined })).toBeNull();
  });

  it('says what a week has to lose, and names no pace, where the pace sets no target', () => {
    expect(advice({ paceSets: false })).toEqual({ kind: 'needs', neededKg: 0.5 });
    expect(advice({ paceSets: false, by: TODAY })).toBeNull();
  });

  it('gives for the day itself only the day the fastest pace gets there', () => {
    expect(advice({ by: TODAY })).toEqual({
      kind: 'tooNear',
      neededKg: null,
      pace: '1.0',
      lossKg: 1,
      reachedOn: dayAfter(TODAY, 35),
      chosen: false,
    });
  });
});
