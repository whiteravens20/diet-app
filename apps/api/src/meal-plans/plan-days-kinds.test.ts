// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import type { MacroKinds } from '@diet-app/shared';
import { countedMacros } from '../engine/nutrition.js';
import { macrosOff, sizingOfDay } from './plan-days.js';

const HELD: MacroKinds = { protein: 'least', fat: 'most', carbs: 'most' };
/** A balanced plan of 2000 kcal: 125 g of protein, 67 g of fat and 225 g of carbohydrate. */
const plan = { dietType: 'balanced', macroSplit: null, calorieTarget: 2000 };
const aim = { protein: 125, fat: 67, carbs: 225 };

describe('a day of a plan judged by the kinds of its macros', () => {
  // 50 g of protein over its aim, fat and carbohydrate under theirs: off its split by 16 points of energy.
  const richInProtein = countedMacros('balanced', { protein: 205, fat: 50, carbs: 175 }, 0);

  it('is off its split by aims alone, and is not where its kinds allow every way it goes', () => {
    expect(macrosOff(richInProtein, plan, aim)).toBe(true);
    expect(macrosOff(richInProtein, plan, aim, HELD)).toBe(false);
  });

  it('is off where fat goes over its most, as it is by aims', () => {
    // 45 g of fat over: what a most holds against.
    const fatty = countedMacros('balanced', { protein: 110, fat: 112, carbs: 150 }, 0);
    expect(macrosOff(fatty, plan, aim)).toBe(true);
    expect(macrosOff(fatty, plan, aim, HELD)).toBe(true);
  });

  it('counts protein short of its least, with fat and carbohydrate where their kinds let them be', () => {
    // 50 g of protein short, the energy in carbohydrate under its most: off by what the protein lacks alone.
    const short = countedMacros('balanced', { protein: 60, fat: 67, carbs: 290 }, 0);
    expect(macrosOff(short, plan, aim, { ...HELD, carbs: 'aim' })).toBe(true);
    expect(macrosOff(short, plan, aim, { protein: 'aim', fat: 'most', carbs: 'most' })).toBe(true);
  });
});

describe('what a day of a plan is sized against', () => {
  const day = { calorieTarget: 2000, overrides: null, aim: null };
  const of = (macroKinds: unknown, over: Partial<{ dietType: string; macroSplit: unknown }> = {}) =>
    sizingOfDay(day, { ...plan, ...over, profile: { macroKinds } });

  it('holds the kinds of its profile, and nothing where they are all aims or none are kept', () => {
    expect(of(HELD)).toEqual({ aim, dietType: 'balanced', kinds: HELD });
    expect(of({ protein: 'aim', fat: 'aim', carbs: 'aim' }).kinds).toBeNull();
    expect(of(null).kinds).toBeNull();
    expect(sizingOfDay(day, plan).kinds).toBeNull();
  });

  it("leaves carbohydrate to the band of keto's targets, and to its kind with grams that stand", () => {
    expect(of(HELD, { dietType: 'keto' }).kinds).toEqual({ ...HELD, carbs: 'aim' });
    const grams = { grams: { protein: 150, fat: 120, carbs: 60 } };
    expect(of(HELD, { dietType: 'keto', macroSplit: grams }).kinds).toEqual(HELD);
  });
});
