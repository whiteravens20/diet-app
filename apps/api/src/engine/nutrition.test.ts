// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import {
  calculateBmr,
  calculateCalories,
  calculateMaintenance,
  carbFloor,
  countedMacros,
  countedShares,
  dayMacros,
  deficitForWeeklyTarget,
  distanceOnDiet as distanceOnCounted,
  effectiveDayTarget,
  energyShares,
  estimatedMacros,
  fatCeilingOf,
  heldProtein,
  keptProteinSplit,
  macroSplitOf,
  macrosForCalories,
  profileSplit,
  referenceWeight,
  safetyFloor,
  scaledFigures,
  sharesOf,
  shownTarget as shownTargetOf,
  splitDistance,
  weekScale,
  weekScales,
  type CalorieEngineInput,
  type CountedMacros,
  type CountedShares,
  type DayType,
  type ProteinBody,
} from './nutrition.js';
import { SPLIT_SHARE_LIMITS, type DietType, type Macros } from '@diet-app/shared';

// The band's own tests give shares and carbohydrate as the diet counts them already (`countedMacros` has its own).
const distanceOnDiet = (shares: Macros, aim: Macros, dietType: string) =>
  distanceOnCounted(shares as CountedShares, aim, dietType);
const shownTarget = (aim: Macros, calories: number, dietType: string, carbs?: number | null) =>
  shownTargetOf(
    aim,
    calories,
    dietType,
    carbs === undefined || carbs === null
      ? carbs
      : ({ protein: 0, fat: 0, carbs } as CountedMacros),
  );

describe('the target of one day', () => {
  /** A day of a plan whose base the engine calculated, for somebody whose floor is 1200. */
  const day = (over: Partial<Parameters<typeof effectiveDayTarget>[0]> = {}) =>
    effectiveDayTarget({ base: 2000, baseIsCalculated: true, floor: 1200, ...over });

  it('is the base on a normal day', () => {
    expect(day({ dayType: 'normal' })).toEqual({ target: 2000, belowFloor: false });
    expect(day()).toEqual({ target: 2000, belowFloor: false });
  });

  it('is more on a training day and less on a rest day, rounded to ten', () => {
    expect(day({ dayType: 'training' }).target).toBe(2300);
    expect(day({ dayType: 'rest' }).target).toBe(1700);
    // 2209 × 1.15 = 2540.35
    expect(day({ base: 2209, dayType: 'training' }).target).toBe(2540);
  });

  it('rounds a half up, however the factors of the week and the kind land in floating point', () => {
    // 2297 × 1.15 × (2300 / 2297) is 2645 to the reader, 2644.9999999999995 to the machine.
    expect(day({ base: 2297, dayType: 'training', scale: 2300 / 2297 }).target).toBe(2650);
  });

  it('is not taken under the floor by a rest day when the base was calculated', () => {
    expect(day({ base: 1200, dayType: 'rest' })).toEqual({ target: 1200, belowFloor: false });
    expect(day({ base: 1500, floor: 1500, dayType: 'rest' })).toEqual({
      target: 1500,
      belowFloor: false,
    });
    expect(day({ base: 1350, dayType: 'rest' }).target).toBe(1200);
  });

  it('follows a base somebody typed under the floor, flagged, but never under the least a target may be', () => {
    expect(day({ base: 1000, baseIsCalculated: false, dayType: 'normal' })).toEqual({
      target: 1000,
      belowFloor: true,
    });
    // 800 × 0.85 = 680: under what the contract takes for a target.
    expect(day({ base: 800, baseIsCalculated: false, dayType: 'rest' })).toEqual({
      target: 800,
      belowFloor: true,
    });
    expect(day({ base: 1300, baseIsCalculated: false, dayType: 'rest' })).toEqual({
      target: 1110,
      belowFloor: true,
    });
  });

  it("is the day's own target when the user set one, whatever the kind of day, flagged under the floor", () => {
    expect(day({ ownTarget: 900, dayType: 'training' })).toEqual({ target: 900, belowFloor: true });
    expect(day({ ownTarget: 2600, dayType: 'rest' })).toEqual({ target: 2600, belowFloor: false });
  });

  it("does not take a day's own target under maintenance while the profile's loss goal is held", () => {
    expect(day({ ownTarget: 900, holdUnder: 2000 })).toEqual({ target: 2000, belowFloor: false });
    expect(day({ ownTarget: 2300, holdUnder: 2000 }).target).toBe(2300);
    expect(day({ ownTarget: 900, holdUnder: null }).target).toBe(900);
  });
});

describe('the kinds of day of a week', () => {
  /** The targets of a week of a plan whose calculated base is 2135 kcal, with the floor of a man. */
  const week = (kinds: DayType[]) => {
    const scale = weekScale(kinds.map((dayType) => ({ dayType })));
    return kinds.map(
      (dayType) =>
        effectiveDayTarget({ base: 2135, baseIsCalculated: true, floor: 1500, dayType, scale })
          .target,
    );
  };
  const average = (targets: number[]) => targets.reduce((sum, t) => sum + t, 0) / targets.length;

  it('move calories between its days and leave their average on the base: three training days and four usual ones', () => {
    const targets = week([
      'training',
      'normal',
      'training',
      'normal',
      'training',
      'normal',
      'normal',
    ]);

    expect(targets).toEqual([2310, 2010, 2310, 2010, 2310, 2010, 2010]);
    // Added on top of the base, as they were, the same week came to 2274 kcal a day: 0.37 kg a week instead of 0.5.
    expect(Math.abs(average(targets) - 2135)).toBeLessThan(5);
  });

  it('keep a training day about 15 % over a usual day of its week and a rest day about 15 % under it', () => {
    const targets = week(['training', 'rest', 'normal', 'rest', 'training', 'normal', 'training']);
    const usual = targets[2]!;

    expect(targets[0]! / usual).toBeCloseTo(1.15, 2);
    expect(targets[1]! / usual).toBeCloseTo(0.85, 2);
    expect(Math.abs(average(targets) - 2135)).toBeLessThan(5);
  });

  it('change nothing in a week of usual days, nor in one where training and rest days weigh the same', () => {
    // The base rounded to ten, as a day's target always is.
    expect(week(Array<DayType>(7).fill('normal'))).toEqual(Array(7).fill(2140));
    expect(weekScale([{ dayType: 'training' }, { dayType: 'rest' }, {}])).toBe(1);
  });

  it('leave out of the sharing the days with a target of their own and the skipped ones', () => {
    expect(
      weekScale([{ dayType: 'training' }, { dayType: 'rest', ownTarget: 3000 }, { skip: true }]),
    ).toBeCloseTo(1 / 1.15, 10);
    expect(weekScale([{ ownTarget: 1800 }, { skip: true }])).toBe(1);
  });

  it("count a plan's weeks in sevens from its first day, the last as long as what is left", () => {
    const kinds: DayType[] = [...Array<DayType>(7).fill('normal'), 'training', 'normal', 'normal'];
    const scales = weekScales(kinds.map((dayType) => ({ dayType })));

    expect(scales.slice(0, 7)).toEqual(Array(7).fill(1));
    expect(scales.slice(7)).toEqual(Array(3).fill(3 / 3.15));
  });
});

describe('what a day of a plan aims at of protein, fat and carbohydrate', () => {
  it("is its target split as the diet splits a day, on a day at the plan's target and on one with a target of its own", () => {
    expect(dayMacros({ target: 2000, base: 2000 }, 'balanced')).toEqual(
      macrosForCalories(2000, 'balanced'),
    );
    expect(dayMacros({ target: 2600, base: 2000, ownTarget: 2600 }, 'balanced')).toEqual(
      macrosForCalories(2600, 'balanced'),
    );
  });

  it("keeps the protein of the plan's target on every kind of day, and moves carbohydrate and fat", () => {
    // A week of a plan of 2135 kcal with three training days: usual days 2010 kcal, training days 2310.
    const usual = dayMacros({ target: 2010, base: 2135 }, 'balanced');
    const training = dayMacros({ target: 2310, base: 2135 }, 'balanced');
    const rest = dayMacros({ target: 1710, base: 2135 }, 'balanced');

    // The protein of a day at the plan's target, 2140 kcal as a day's target is rounded: 134 g.
    expect([usual.protein, training.protein, rest.protein]).toEqual([134, 134, 134]);
    expect(training).toEqual({ protein: 134, fat: 82, carbs: 260 });
    expect(rest).toEqual({ protein: 134, fat: 45, carbs: 192 });
  });

  it("is a usual day's target split as the diet splits a day, where the plan's target is not a round ten", () => {
    // A plan of 2297 kcal plans its usual days at 2300.
    expect(dayMacros({ target: 2300, base: 2297 }, 'balanced')).toEqual(
      macrosForCalories(2300, 'balanced'),
    );
  });

  it("holds the carbohydrates of keto and low-carb at their share of the day's energy on every kind of day", () => {
    for (const diet of ['keto', 'low_carb'] as const) {
      const limit = macroSplitOf(diet).carbs;
      for (const target of [2310, 1710]) {
        const aimed = dayMacros({ target, base: 2135 }, diet);
        expect((aimed.carbs * 4) / target).toBeLessThanOrEqual(limit + 0.005);
      }
    }
  });

  it('gives fat nothing rather than less than nothing, for a split of its own heavy in protein', () => {
    const own = { protein: 0.6, fat: 0.1, carbs: 0.3 };

    expect(dayMacros({ target: 1700, base: 2000 }, 'custom', own).fat).toBe(0);
  });
});

describe('what a day aims at, as a person reads it', () => {
  // A low-carbohydrate day of 2170 kcal: 30 % from protein, carbohydrate from 10 % up to 20 %, fat taking the rest.
  const aim = { protein: 163, fat: 121, carbs: 108 };

  it("on low-carb has carbohydrate as a band, and fat as what protein and the day's carbohydrate leave", () => {
    expect(shownTarget(aim, 2170, 'low_carb', 59)).toEqual({
      protein: 163,
      fat: 142,
      carbs: 108,
      carbsFloor: 54,
    });
  });

  it('keeps the carbohydrate it counts for fat inside the band, at its floor and at its ceiling', () => {
    expect(shownTarget(aim, 2170, 'low_carb', 40).fat).toBe(145);
    expect(shownTarget(aim, 2170, 'low_carb', 150).fat).toBe(121);
    // The day's carbohydrate not known: the ceiling, as the split has it.
    expect(shownTarget(aim, 2170, 'low_carb').fat).toBe(121);
  });

  it('on keto has a floor of none, and on a diet whose carbohydrate is an aim no band', () => {
    expect(shownTarget(aim, 2170, 'keto', 20).carbsFloor).toBe(0);
    expect(shownTarget(aim, 2170, 'balanced', 59)).toEqual({ ...aim, carbsFloor: null });
  });

  it('has as the most fat of the band the fat of a day whose carbohydrate is at the floor, and none without a band', () => {
    // (2170 - 163 * 4 - 54 * 4) / 9 = 144.7: the 145 g of a day under the floor, against 121 g at the ceiling.
    expect(fatCeilingOf(shownTarget(aim, 2170, 'low_carb'), 2170)).toBe(145);
    expect(fatCeilingOf(shownTarget(aim, 2170, 'low_carb'), 2170)).toBe(
      shownTarget(aim, 2170, 'low_carb', 40).fat,
    );
    expect(fatCeilingOf(shownTarget(aim, 2170, 'keto'), 2170)).toBe(
      shownTarget(aim, 2170, 'keto', 0).fat,
    );
    expect(fatCeilingOf(shownTarget(aim, 2170, 'balanced'), 2170)).toBeNull();
  });
});

describe('calculateBmr (Mifflin-St Jeor)', () => {
  it('matches the known male reference value', () => {
    // 80 kg, 180 cm, 30 y, male → 10*80 + 6.25*180 - 5*30 + 5 = 1780
    expect(calculateBmr({ weightKg: 80, heightCm: 180, age: 30, sex: 'male' })).toBe(1780);
  });

  it('matches the known female reference value', () => {
    // 65 kg, 165 cm, 30 y, female → 650 + 1031.25 - 150 - 161 = 1370.25 → 1370
    expect(calculateBmr({ weightKg: 65, heightCm: 165, age: 30, sex: 'female' })).toBe(1370);
  });

  it('works out somebody non-binary as where nothing is said, floor and all', () => {
    const body = { weightKg: 70, heightCm: 170, age: 30 };

    expect(calculateBmr({ ...body, sex: 'non_binary' })).toBe(calculateBmr({ ...body, sex: null }));
    expect(safetyFloor('non_binary')).toBe(safetyFloor(null));
  });

  it('uses the unbiased midpoint offset when sex is unknown', () => {
    const known = calculateBmr({ weightKg: 70, heightCm: 170, age: 30, sex: null });
    const male = calculateBmr({ weightKg: 70, heightCm: 170, age: 30, sex: 'male' });
    const female = calculateBmr({ weightKg: 70, heightCm: 170, age: 30, sex: 'female' });
    expect(known).toBe(Math.round((male + female) / 2));
  });
});

describe('calculateMaintenance', () => {
  it('applies the activity multiplier', () => {
    // EFSA's levels of physical activity: a sedentary life 1.4, a moderately active one 1.6.
    expect(calculateMaintenance(1780, { activityLevel: 'moderate', age: 30 })).toBe(2848); // 1780 * 1.6
    expect(calculateMaintenance(1780, { activityLevel: 'sedentary', age: 30 })).toBe(2492); // 1780 * 1.4
  });

  it('counts activity from moderate on under 18, and as it is said above that', () => {
    expect(calculateMaintenance(1500, { activityLevel: 'sedentary', age: 17 })).toBe(2400); // 1500 * 1.6
    expect(calculateMaintenance(1500, { activityLevel: 'light', age: 13 })).toBe(2400);
    expect(calculateMaintenance(1500, { activityLevel: 'active', age: 16 })).toBe(2700); // 1500 * 1.8
    expect(calculateMaintenance(1500, { activityLevel: 'sedentary', age: 18 })).toBe(2100); // 1500 * 1.4
  });
});

describe('deficitForWeeklyTarget', () => {
  it('converts weekly fat-loss kg to a daily kcal deficit', () => {
    expect(deficitForWeeklyTarget('0.5')).toBe(550); // 0.5*7700/7
    expect(deficitForWeeklyTarget('1.0')).toBe(1100);
    expect(deficitForWeeklyTarget('0.25')).toBe(275);
    expect(deficitForWeeklyTarget(null)).toBe(0);
  });
});

describe('macrosForCalories', () => {
  it('splits calories into grams that re-sum to the calorie total', () => {
    const m = macrosForCalories(2000, 'balanced');
    const kcal = m.protein * 4 + m.fat * 9 + m.carbs * 4;
    expect(Math.abs(kcal - 2000)).toBeLessThan(15); // rounding tolerance
  });

  it('keto allocates most calories to fat', () => {
    const m = macrosForCalories(2000, 'keto');
    expect(m.fat * 9).toBeGreaterThan(2000 * 0.6);
  });
});

describe("a profile's target and the most fat of its band", () => {
  const body = {
    age: 40,
    sex: 'male' as const,
    heightCm: 180,
    weightKg: 90,
    activityLevel: 'light' as const,
    weeklyLossTarget: '0.5' as const,
    manualCalorieTarget: null,
  };

  it('is on low-carb and keto the fat of a day at the floor, at or above the fat at the ceiling', () => {
    for (const dietType of ['low_carb', 'keto'] as const) {
      const r = calculateCalories({ ...body, dietType });
      const t = r.targetMacros;
      expect(t.carbsFloor, dietType).not.toBeNull();
      expect(t.fatCeiling, dietType).toBe(shownTarget(t, r.dailyTarget, dietType, 0).fat);
      expect(t.fatCeiling!, dietType).toBeGreaterThanOrEqual(t.fat);
    }
  });

  it('is none where carbohydrate is an aim, and for grams that stand', () => {
    expect(calculateCalories({ ...body, dietType: 'balanced' }).targetMacros.fatCeiling).toBeNull();
    expect(
      calculateCalories({
        ...body,
        dietType: 'low_carb',
        macroGrams: { protein: 160, fat: 100, carbs: 150 },
      }).targetMacros.fatCeiling,
    ).toBeNull();
  });
});

describe('calculateCalories', () => {
  const person = (over: Partial<CalorieEngineInput> = {}): CalorieEngineInput => ({
    age: 30,
    sex: 'male',
    heightCm: 180,
    weightKg: 80,
    activityLevel: 'moderate',
    dietType: 'balanced',
    weeklyLossTarget: '0.5',
    manualCalorieTarget: null,
    ...over,
  });

  it('splits the target of somebody on the custom diet as they said, and as the balanced diet until they have', () => {
    const balanced = calculateCalories(person()).targetMacros;

    expect(calculateCalories(person({ dietType: 'custom' })).targetMacros).toEqual(balanced);
    // 2,298 kcal: 30 % and 30 % at four a gram, 40 % at nine.
    expect(
      calculateCalories(
        person({ dietType: 'custom', customMacroSplit: { protein: 0.3, fat: 0.4, carbs: 0.3 } }),
      ).targetMacros,
    ).toEqual({ protein: 172, fat: 102, carbs: 172, carbsFloor: null, fatCeiling: null });
    // The split is the custom diet's: it changes nothing for somebody on another.
    expect(
      calculateCalories(person({ customMacroSplit: { protein: 0.3, fat: 0.4, carbs: 0.3 } }))
        .targetMacros,
    ).toEqual(balanced);
  });

  it('derives the target as maintenance minus the deficit of the pace', () => {
    const r = calculateCalories(person());

    expect(r).toMatchObject({
      maintenance: 2848,
      requestedDeficit: 550,
      dailyDeficit: 550,
      dailyTarget: 2298,
      source: 'calculated',
      safetyFloor: 1500,
      deficitCapped: false,
      safetyFloorApplied: false,
      maintenanceUnderFloor: false,
      goalHeld: false,
      paceHeldForAge: false,
      correctionHeld: false,
      leastTypedTarget: 1200,
      warnings: [],
    });
  });

  it('slows a pace that asks for more than a quarter of maintenance, and says so', () => {
    // 190 cm, 113 kg, sedentary, sex not given: BMR 2090, maintenance 2926. A kilogram a week asks for 1100.
    const r = calculateCalories(
      person({
        sex: null,
        heightCm: 190,
        weightKg: 113,
        activityLevel: 'sedentary',
        weeklyLossTarget: '1.0',
      }),
    );

    expect(r).toMatchObject({
      maintenance: 2926,
      requestedDeficit: 1100,
      dailyDeficit: 732,
      dailyTarget: 2194,
      deficitCapped: true,
      safetyFloorApplied: false,
    });
    // Without the limit the target would have been 62 % of maintenance.
    expect(r.dailyTarget / r.maintenance).toBeCloseTo(0.75, 2);
  });

  it('never goes under the floor, and the deficit it reports is the real one', () => {
    // 60 years, 150 cm, 50 kg: BMR 977, maintenance 1368; a quarter of it would leave 1026.
    const r = calculateCalories(
      person({
        age: 60,
        sex: 'female',
        heightCm: 150,
        weightKg: 50,
        activityLevel: 'sedentary',
        weeklyLossTarget: '1.0',
      }),
    );

    expect(r).toMatchObject({
      maintenance: 1368,
      dailyTarget: 1200,
      dailyDeficit: 168,
      requestedDeficit: 1100,
      safetyFloor: 1200,
      safetyFloorApplied: true,
      deficitCapped: true,
      maintenanceUnderFloor: false,
    });
  });

  it('never goes above maintenance: where maintenance is under the floor, no loss is planned', () => {
    // BMR 827, maintenance 1158.
    for (const weeklyLossTarget of [null, '0.25', '0.5'] as const) {
      const r = calculateCalories(
        person({
          age: 80,
          sex: 'female',
          heightCm: 150,
          weightKg: 45,
          activityLevel: 'sedentary',
          weeklyLossTarget,
        }),
      );

      expect(r).toMatchObject({
        maintenance: 1158,
        dailyTarget: 1158,
        dailyDeficit: 0,
        maintenanceUnderFloor: true,
        safetyFloorApplied: false,
      });
    }
  });

  it('honours a target somebody typed, and says how far it is from maintenance', () => {
    expect(calculateCalories(person({ manualCalorieTarget: 1800 }))).toMatchObject({
      dailyTarget: 1800,
      source: 'manual_override',
      dailyDeficit: 1048,
      warnings: [],
    });
    expect(calculateCalories(person({ manualCalorieTarget: 3000 })).dailyDeficit).toBe(-152);
  });

  it('never calculates a target under what the body uses at rest, however fast the pace', () => {
    // A sedentary life is maintenance 1.4 times the resting figure, and a pace takes at most a quarter of it.
    for (const sex of ['male', 'female', null] as const)
      for (const weeklyLossTarget of ['0.25', '0.5', '0.75', '1.0'] as const)
        for (const [heightCm, weightKg] of [
          [160, 55],
          [175, 80],
          [190, 91],
          [190, 130],
        ] as const) {
          const r = calculateCalories(
            person({ sex, heightCm, weightKg, activityLevel: 'sedentary', weeklyLossTarget }),
          );
          expect(
            r.dailyTarget,
            `${sex} ${heightCm} cm ${weightKg} kg ${weeklyLossTarget}`,
          ).toBeGreaterThanOrEqual(r.bmr);
          expect(r.warnings).not.toContain('below_bmr');
        }
  });

  it('plans a sedentary man of 190 cm and 91 kg losing half a kilogram a week on 2135 kcal', () => {
    // Told 1752 kcal under the old factor of 1.2, under his resting 1918.
    expect(
      calculateCalories(
        person({ age: 37, heightCm: 190, weightKg: 91, activityLevel: 'sedentary' }),
      ),
    ).toMatchObject({ bmr: 1918, maintenance: 2685, dailyTarget: 2135, dailyDeficit: 550 });
  });

  it('flags a typed target under the floor or under what the body uses at rest', () => {
    // BMR 1780, floor 1500.
    expect(calculateCalories(person({ manualCalorieTarget: 1600 })).warnings).toEqual([
      'below_bmr',
    ]);
    expect(calculateCalories(person({ manualCalorieTarget: 1200 })).warnings).toEqual([
      'below_floor',
      'below_bmr',
      'low_target',
    ]);
  });

  it('warns of a target under 1550 kcal, typed or calculated, where vitamins and minerals are hard to cover', () => {
    expect(calculateCalories(person({ manualCalorieTarget: 1549 })).warnings).toContain(
      'low_target',
    );
    expect(calculateCalories(person({ manualCalorieTarget: 1550 })).warnings).not.toContain(
      'low_target',
    );
    // 40 years, 160 cm, 60 kg, female, sedentary, half a kilogram a week: 1735 less a quarter is 1301.
    const calculated = calculateCalories(
      person({ age: 40, sex: 'female', heightCm: 160, weightKg: 60, activityLevel: 'sedentary' }),
    );
    expect(calculated.dailyTarget).toBeLessThan(1550);
    expect(calculated.warnings).toEqual(['low_target']);
  });

  it('says what the deficit loses at first in a week, to the hundredth of a kilogram', () => {
    expect(calculateCalories(person()).weeklyLossKg).toBe(0.5);
    expect(calculateCalories(person({ weeklyLossTarget: null })).weeklyLossKg).toBe(0);
    expect(calculateCalories(person({ manualCalorieTarget: 3200 })).weeklyLossKg).toBe(0);
  });

  describe('for somebody under 18 or underweight', () => {
    // 16 years, 165 cm, 55 kg: BMI 20.2. 25 years, 170 cm, 50 kg: BMI 17.3.
    const minor = (over: Partial<CalorieEngineInput> = {}) =>
      person({
        age: 16,
        sex: 'female',
        heightCm: 165,
        weightKg: 55,
        weeklyLossTarget: '1.0',
        ...over,
      });
    const underweight = (over: Partial<CalorieEngineInput> = {}) =>
      person({
        age: 25,
        sex: 'female',
        heightCm: 170,
        weightKg: 50,
        weeklyLossTarget: '0.5',
        ...over,
      });

    it('warns, and holds a loss goal at maintenance: no loss is planned', () => {
      for (const [input, warning] of [
        [minor(), 'minor'],
        [underweight(), 'underweight'],
      ] as const) {
        const r = calculateCalories(input);

        expect(r).toMatchObject({
          goalHeld: true,
          dailyTarget: r.maintenance,
          dailyDeficit: 0,
          deficitCapped: false,
          warnings: [warning],
        });
        expect(r.requestedDeficit).toBeGreaterThan(0);
      }
    });

    it('holds a woman of 30 at a body-mass index of 17, and a girl of 13, at their maintenance', () => {
      // 165 cm, 46.3 kg, sedentary: BMR 1183, maintenance 1183 × 1.4 = 1656.
      expect(
        calculateCalories(
          underweight({ age: 30, heightCm: 165, weightKg: 46.3, activityLevel: 'sedentary' }),
        ),
      ).toMatchObject({ goalHeld: true, maintenance: 1656, dailyTarget: 1656 });
      // 155 cm, 44.5 kg (BMI 18.5), sedentary: BMR 1188, counted at moderate activity: 1188 × 1.6 = 1901.
      expect(
        calculateCalories(
          minor({ age: 13, heightCm: 155, weightKg: 44.5, activityLevel: 'sedentary' }),
        ),
      ).toMatchObject({
        goalHeld: true,
        maintenance: 1901,
        dailyTarget: 1901,
        warnings: ['minor'],
      });
    });

    it('holds a typed target under maintenance the same way, and leaves one at or above it alone', () => {
      const held = calculateCalories(underweight({ manualCalorieTarget: 1200 }));
      expect(held).toMatchObject({
        goalHeld: true,
        dailyTarget: held.maintenance,
        source: 'manual_override',
      });

      const maintenance = held.maintenance;
      expect(
        calculateCalories(underweight({ manualCalorieTarget: maintenance + 200 })),
      ).toMatchObject({ goalHeld: false, dailyTarget: maintenance + 200 });
    });

    it('holds at the maintenance of the formula where a correction from the real expenditure would take it lower', () => {
      const formula = calculateCalories(underweight()).maintenance;
      const corrected = calculateCalories(underweight({ expenditureCorrection: -300 }));

      expect(corrected).toMatchObject({ goalHeld: true, dailyTarget: formula });
      // A typed target under it is held there too.
      expect(
        calculateCalories(underweight({ manualCalorieTarget: 1200, expenditureCorrection: -300 })),
      ).toMatchObject({ goalHeld: true, dailyTarget: formula });
      // A correction upwards is the body's maintenance, and it is held there.
      expect(calculateCalories(underweight({ expenditureCorrection: 200 })).dailyTarget).toBe(
        formula + 200,
      );
    });

    it('holds nothing where no loss is asked for', () => {
      expect(calculateCalories(minor({ weeklyLossTarget: null }))).toMatchObject({
        goalHeld: false,
        warnings: ['minor'],
      });
    });

    it('names both when both are true', () => {
      expect(calculateCalories(minor({ weightKg: 45, weeklyLossTarget: null })).warnings).toEqual([
        'minor',
        'underweight',
      ]);
    });
  });

  describe('from 65 years', () => {
    // 70 years, 180 cm, 85 kg (BMI 26.2), moderate: BMR 1630, maintenance 2608; a quarter allows 652, 1 % 935.
    const older = (over: Partial<CalorieEngineInput> = {}) =>
      person({ age: 70, sex: 'male', heightCm: 180, weightKg: 85, ...over });

    it('plans a faster pace as 0.5 kg a week, and says so, with what the pace asks for as it counts', () => {
      for (const pace of ['0.75', '1.0'] as const) {
        expect(calculateCalories(older({ weeklyLossTarget: pace }))).toMatchObject({
          paceHeldForAge: true,
          requestedDeficit: 550,
          dailyDeficit: 550,
          deficitCapped: false,
        });
      }
      expect(calculateCalories(older({ weeklyLossTarget: '0.5' }))).toMatchObject({
        paceHeldForAge: false,
        dailyDeficit: 550,
      });
      expect(calculateCalories(older({ weeklyLossTarget: '1.0', age: 64 })).paceHeldForAge).toBe(
        false,
      );
    });

    it('caps the pace as it counts, and says that it asked for half a kilogram', () => {
      // 70 years, 165 cm, 71 kg, a woman, moderate: BMR 1230, maintenance 1968; a quarter allows 492, 1 % 781.
      expect(
        calculateCalories(
          older({ sex: 'female', heightCm: 165, weightKg: 71, weeklyLossTarget: '1.0' }),
        ),
      ).toMatchObject({
        paceHeldForAge: true,
        requestedDeficit: 550,
        dailyDeficit: 492,
        deficitCapped: true,
        weeklyLossKg: 0.45,
      });
    });

    it('says nothing of the pace for a typed target', () => {
      expect(
        calculateCalories(older({ weeklyLossTarget: '1.0', manualCalorieTarget: 1500 }))
          .paceHeldForAge,
      ).toBe(false);
    });

    it('warns under a body-mass index of 30, where the guidelines advise against losing weight', () => {
      expect(calculateCalories(older()).warnings).toEqual(['older']);
      // 180 cm, 98 kg: BMI 30.2.
      expect(calculateCalories(older({ weightKg: 98 })).warnings).toEqual([]);
      expect(calculateCalories(older({ age: 64 })).warnings).toEqual([]);
    });
  });

  describe('the pace, at most 1 % of the weight a week', () => {
    it('slows the pace of a light body to 11 kcal a day for each kilogram', () => {
      // 25 years, 160 cm, 52 kg, very active: BMR 1234, maintenance 2468; a quarter would allow 617, 1 % allows 572.
      const r = calculateCalories(
        person({
          age: 25,
          sex: 'female',
          heightCm: 160,
          weightKg: 52,
          activityLevel: 'very_active',
          weeklyLossTarget: '1.0',
        }),
      );
      expect(r).toMatchObject({ maintenance: 2468, deficitCapped: true, dailyDeficit: 572 });
    });

    it('takes the quarter of maintenance where that is the less', () => {
      // 190 cm, 113 kg, sedentary, sex not given: maintenance 2926; a quarter allows 732, 1 % allows 1243.
      const r = calculateCalories(
        person({
          sex: null,
          heightCm: 190,
          weightKg: 113,
          activityLevel: 'sedentary',
          weeklyLossTarget: '1.0',
        }),
      );
      expect(r).toMatchObject({ deficitCapped: true, dailyDeficit: 732 });
    });
  });

  describe('the least a target may be typed at', () => {
    it('is 1200 kcal, or the maintenance of a body whose maintenance is lower', () => {
      expect(calculateCalories(person()).leastTypedTarget).toBe(1200);
      // 85 years, 150 cm, 45 kg, sedentary: BMR 802, maintenance 1123.
      const small = calculateCalories(
        person({ age: 85, sex: 'female', heightCm: 150, weightKg: 45, activityLevel: 'sedentary' }),
      );
      expect(small).toMatchObject({ maintenance: 1123, leastTypedTarget: 1123 });
    });

    it('goes by the formula, not by a correction from the real expenditure', () => {
      expect(calculateCalories(person({ expenditureCorrection: -2000 })).leastTypedTarget).toBe(
        1200,
      );
      const small = {
        age: 85,
        sex: 'female',
        heightCm: 150,
        weightKg: 45,
        activityLevel: 'sedentary',
      } as const;
      expect(
        calculateCalories(person({ ...small, expenditureCorrection: -200 })).leastTypedTarget,
      ).toBe(1123);
    });
  });

  describe('a correction from the real expenditure', () => {
    it('never takes a target nobody typed under what the body uses at rest', () => {
      // 30 years, 180 cm, 80 kg, moderate: BMR 1780, maintenance 2848, floor 1500.
      const r = calculateCalories(person({ expenditureCorrection: -1200 }));
      expect(r).toMatchObject({ bmr: 1780, correctionHeld: true, dailyTarget: 1780 });
      expect(calculateCalories(person({ expenditureCorrection: -300 }))).toMatchObject({
        correctionHeld: false,
        dailyTarget: 1998,
      });
    });

    it('nor under the floor, where the maintenance of the formula reaches it', () => {
      // 85 years, 150 cm, 45 kg, sedentary: BMR 802, maintenance 1123, under the floor of 1200.
      const small = person({
        age: 85,
        sex: 'female',
        heightCm: 150,
        weightKg: 45,
        activityLevel: 'sedentary',
        expenditureCorrection: -250,
      });
      expect(calculateCalories(small)).toMatchObject({ correctionHeld: true, dailyTarget: 1123 });
      // A body big enough to reach the floor is held at it, not at its rest.
      // 40 years, 160 cm, 60 kg, female, sedentary: BMR 1239, maintenance 1735, floor 1200.
      expect(
        calculateCalories(
          person({
            age: 40,
            sex: 'female',
            heightCm: 160,
            weightKg: 60,
            activityLevel: 'sedentary',
            expenditureCorrection: -700,
          }),
        ),
      ).toMatchObject({ correctionHeld: true, dailyTarget: 1239 });
    });

    it('leaves a typed target as it was typed', () => {
      expect(
        calculateCalories(person({ manualCalorieTarget: 1300, expenditureCorrection: -1500 })),
      ).toMatchObject({ correctionHeld: false, dailyTarget: 1300 });
    });
  });

  describe('over a grid of bodies', () => {
    const ages = [13, 15, 17, 18, 25, 40, 64, 65, 70, 85];
    const heights = [150, 165, 180, 195];
    const bmis = [16, 18, 18.5, 22, 27, 31, 38];
    const levels = ['sedentary', 'light', 'moderate', 'active', 'very_active'] as const;
    const paces = [null, '0.25', '0.5', '0.75', '1.0'] as const;
    const bodies = ages.flatMap((age) =>
      heights.flatMap((heightCm) =>
        bmis.flatMap((bmi) =>
          (['male', 'female', null] as const).flatMap((sex) =>
            levels.map((activityLevel) => ({
              age,
              heightCm,
              weightKg: Math.max(30, Math.round(bmi * (heightCm / 100) ** 2 * 10) / 10),
              sex,
              activityLevel,
            })),
          ),
        ),
      ),
    );
    const formulaOf = (body: (typeof bodies)[number]) =>
      calculateMaintenance(calculateBmr(body), body);

    it('plans no loss for a body under 18 or underweight, by a pace, a typed target or a correction', () => {
      let held = 0;
      for (const body of bodies) {
        const atRisk = body.age < 18 || body.weightKg / (body.heightCm / 100) ** 2 < 18.5;
        if (!atRisk) continue;
        const formula = formulaOf(body);
        for (const weeklyLossTarget of paces)
          for (const expenditureCorrection of [0, -400]) {
            const r = calculateCalories(
              person({ ...body, weeklyLossTarget, expenditureCorrection }),
            );
            expect(r.dailyTarget).toBeGreaterThanOrEqual(formula);
            if (r.goalHeld) held += 1;
          }
        const typed = calculateCalories(person({ ...body, manualCalorieTarget: 1200 }));
        expect(typed.dailyTarget).toBeGreaterThanOrEqual(formula);
      }
      expect(held).toBeGreaterThan(0);
    });

    it('loses no adult more than 1 % of the weight a week, and nobody from 65 more than 0.5 kg', () => {
      for (const body of bodies) {
        if (body.age < 18) continue;
        for (const weeklyLossTarget of paces) {
          const r = calculateCalories(person({ ...body, weeklyLossTarget }));
          expect(r.dailyDeficit).toBeLessThanOrEqual(Math.round(body.weightKg * 11));
          if (body.age >= 65) expect(r.dailyDeficit).toBeLessThanOrEqual(550);
        }
      }
    });

    it('never puts a target nobody typed under what the body uses at rest', () => {
      for (const body of bodies)
        for (const expenditureCorrection of [0, -600, -1500]) {
          const r = calculateCalories(
            person({ ...body, weeklyLossTarget: '1.0', expenditureCorrection }),
          );
          expect(r.dailyTarget).toBeGreaterThanOrEqual(r.bmr);
        }
    });
  });
});

describe('the protein of a named diet, held for the body', () => {
  /** 40 years, 160 cm, 90 kg (BMI 35.2), sedentary, on the vegan diet: maintenance 2155 kcal; a BMI of 25 is 64 kg. */
  const woman = (over: Partial<CalorieEngineInput> = {}): CalorieEngineInput => ({
    age: 40,
    sex: 'female',
    heightCm: 160,
    weightKg: 90,
    activityLevel: 'sedentary',
    dietType: 'vegan',
    weeklyLossTarget: null,
    manualCalorieTarget: null,
    ...over,
  });

  it("cuts the audit's man of 70 kg on the high-protein diet from 291 g to 3.0 g a kilogram, the rest in the diet's ratio", () => {
    // 30 years, 178 cm, 69.7 kg (BMI 22), very active, keeping his weight: 3330 kcal, of which 35 % would be 291 g.
    const r = calculateCalories({
      age: 30,
      sex: 'male',
      heightCm: 178,
      weightKg: 69.7,
      activityLevel: 'very_active',
      dietType: 'high_protein',
      weeklyLossTarget: null,
      manualCalorieTarget: null,
    });
    expect(r.dailyTarget).toBe(3330);
    // His 69.7 kg are under the 79.2 kg of a BMI of 25: counted on his own weight.
    expect(r.proteinHeld).toEqual({ held: 'cut', grams: 209, perKg: 3, onRealWeight: true });
    // 209.1 g are 25.1 % of the energy; fat and carbohydrate share the other 74.9 % thirty to thirty-five.
    expect(r.targetMacros).toEqual({
      protein: 209,
      fat: 128,
      carbs: 336,
      carbsFloor: null,
      fatCeiling: null,
    });
  });

  it('lifts the protein of somebody losing weight to 1.2 g a kilogram of the weight at a body-mass index of 25', () => {
    // 1400 kcal typed under a maintenance of 2155: 20 % of it, 70 g, is under 1.2 g for each of the 64 kg.
    const r = calculateCalories(woman({ manualCalorieTarget: 1400 }));
    expect(r.proteinHeld).toEqual({ held: 'lifted', grams: 77, perKg: 1.2, onRealWeight: false });
    // 76.8 g are 21.9 % of the energy; fat and carbohydrate share the other 78.1 % twenty-eight to fifty-two.
    expect(r.targetMacros).toEqual({
      protein: 77,
      fat: 42,
      carbs: 178,
      carbsFloor: null,
      fatCeiling: null,
    });
  });

  it("leaves the diet's share where it lies between the least and the most", () => {
    // 2600 kcal, over maintenance: 20 % is 130 g, between 0.83 and 2.5 g a kilogram of 64 kg.
    const r = calculateCalories(woman({ manualCalorieTarget: 2600 }));
    expect(r.proteinHeld).toBeNull();
    expect(r.targetMacros).toEqual({
      ...macrosForCalories(2600, 'vegan'),
      carbsFloor: null,
      fatCeiling: null,
    });
  });

  it('counts a target under maintenance as a loss, and one at maintenance as keeping the weight', () => {
    // 1400 kcal: 70 g is over 0.83 g a kilogram of 64 kg (53 g) and under 1.2 g (77 g).
    expect(profileSplit(woman(), 1400, 1400).named?.held).toBeNull();
    expect(profileSplit(woman(), 1400, 1401).named).toMatchObject({ held: 'lifted', perKg: 1.2 });
  });

  it('holds 0.83 g a kilogram for somebody keeping their weight, and 1.2 g for somebody losing it', () => {
    const body: ProteinBody = { age: 40, weightKg: 90, heightCm: 160, losing: false };
    // 1000 kcal of the vegan diet: 50 g.
    expect(heldProtein('vegan', 1000, body)).toMatchObject({ held: 'lifted', perKg: 0.83 });
    expect(heldProtein('vegan', 1000, body).grams).toBeCloseTo(0.83 * 64, 9);
    expect(heldProtein('vegan', 1000, { ...body, losing: true }).grams).toBeCloseTo(1.2 * 64, 9);
  });

  it('from 65 years holds the least on the real weight: 1.0 g a kilogram keeping the weight, 1.2 g losing it', () => {
    // 70 years, 1400 kcal typed under a maintenance of 1945: 1.2 g for each of the 90 kg, not of the 64 kg.
    const r = calculateCalories(woman({ age: 70, manualCalorieTarget: 1400 }));
    expect(r.proteinHeld).toEqual({ held: 'lifted', grams: 108, perKg: 1.2, onRealWeight: true });
    expect(r.targetMacros.protein).toBe(108);
    const body: ProteinBody = { age: 65, weightKg: 90, heightCm: 160, losing: false };
    expect(heldProtein('vegan', 1000, body).grams).toBeCloseTo(90, 9);
    // A day before 65, on the reference weight.
    expect(heldProtein('vegan', 1000, { ...body, age: 64 }).grams).toBeCloseTo(0.83 * 64, 9);
  });

  it('lets the most win where the least from 65 on the real weight passes it, and counts it on the reference weight', () => {
    // 70 years, 140 kg (BMI 54.7), 2000 kcal typed: 1.2 g for each of 140 kg is 168 g, over 2.5 g for each of 64 kg.
    const r = calculateCalories(
      woman({ age: 70, weightKg: 140, dietType: 'balanced', manualCalorieTarget: 2000 }),
    );
    expect(r.proteinHeld).toEqual({ held: 'lifted', grams: 160, perKg: 2.5, onRealWeight: false });
    expect(r.targetMacros.protein).toBe(160);
  });

  it('holds somebody under 18 at 0.9 g a kilogram, whatever the target', () => {
    // 16 years, 170 cm, 60 kg: 1000 kcal of the vegan diet is 50 g.
    for (const losing of [false, true])
      expect(
        heldProtein('vegan', 1000, { age: 16, weightKg: 60, heightCm: 170, losing }).grams,
      ).toBeCloseTo(54, 9);
  });

  it('counts per kilogram on the weight at a body-mass index of 25 at most', () => {
    expect(referenceWeight({ weightKg: 90, heightCm: 160 })).toBeCloseTo(64, 9);
    expect(referenceWeight({ weightKg: 55, heightCm: 160 })).toBe(55);
  });

  it('keeps the share of protein inside the limits of a split, 45 % at most', () => {
    // 1000 kcal for 140 kg at 70 years losing: 160 g would be 64 % of the day.
    const r = heldProtein('vegan', 1000, { age: 70, weightKg: 140, heightCm: 160, losing: true });
    expect(r).toMatchObject({ held: 'lifted', grams: 112.5 });
    expect(r.shares.protein).toBe(SPLIT_SHARE_LIMITS.protein.max / 100);
  });

  it("holds keto's carbohydrate at its ceiling of 5 %, fat taking what a cut gives up", () => {
    // 4500 kcal for 70 kg: a quarter would be 281 g, over 2.5 g a kilogram, 175 g.
    const r = heldProtein('keto', 4500, { age: 30, weightKg: 70, heightCm: 178, losing: false });
    expect(r).toMatchObject({ held: 'cut', grams: 175, perKg: 2.5 });
    expect(r.shares.carbs).toBe(0.05);
    expect(r.shares.fat).toBeCloseTo(1 - 0.05 - 700 / 4500, 12);
  });

  it('leaves the custom diet to its own rule', () => {
    // Half of 4000 kcal in protein, 500 g, 6.3 g a kilogram of 80 kg: the custom diet's own limits hold it, not these.
    const r = calculateCalories({
      age: 30,
      sex: 'male',
      heightCm: 180,
      weightKg: 80,
      activityLevel: 'moderate',
      dietType: 'custom',
      customMacroSplit: { protein: 0.45, fat: 0.3, carbs: 0.25 },
      weeklyLossTarget: null,
      manualCalorieTarget: 4000,
    });
    expect(r.proteinHeld).toBeNull();
    expect(r.targetMacros.protein).toBe(450);
  });

  it("keeps the grams of a plan on a day of any target, held inside the limits, the rest in the diet's ratio", () => {
    // 160 g of protein, 640 kcal: a quarter of a day of 2560 kcal, a share of 45 % of one of 1200 kcal.
    const day = keptProteinSplit('balanced', null, 640, 2560);
    expect(day.protein).toBeCloseTo(0.25, 12);
    expect(day.fat).toBeCloseTo(0.3, 12);
    expect(day.carbs).toBeCloseTo(0.45, 12);
    expect(keptProteinSplit('balanced', null, 640, 1200).protein).toBe(0.45);
    // The custom diet's grams keep its share of fat.
    expect(keptProteinSplit('custom', { protein: 0.3, fat: 0.3, carbs: 0.4 }, 640, 2560)).toEqual({
      protein: 0.25,
      fat: 0.3,
      carbs: 0.45,
    });
  });

  describe('over a grid of bodies', () => {
    const DIETS: DietType[] = [
      'balanced',
      'high_protein',
      'low_carb',
      'vegetarian',
      'vegan',
      'keto',
      'mediterranean',
    ];
    const ceiling: Partial<Record<DietType, number>> = { low_carb: 0.2, keto: 0.05 };
    const bodies = [16, 18, 30, 64, 65, 80].flatMap((age) =>
      [150, 165, 180, 195].flatMap((heightCm) =>
        [18.5, 22, 27, 35, 45, 55].flatMap((bmi) =>
          (['sedentary', 'moderate', 'very_active'] as const).flatMap((activityLevel) =>
            ([null, '0.5', '1.0'] as const).flatMap((weeklyLossTarget) =>
              ([null, 1200, 4500] as const).map((manualCalorieTarget) => ({
                age,
                sex: 'female' as const,
                heightCm,
                weightKg: Math.round(bmi * (heightCm / 100) ** 2 * 10) / 10,
                activityLevel,
                weeklyLossTarget,
                manualCalorieTarget,
              })),
            ),
          ),
        ),
      ),
    );

    it("holds protein between the body's least and most, inside the limits of a split, and the rest in the diet's ratio", () => {
      const moved = { lifted: 0, cut: 0, kept: 0 };
      for (const body of bodies)
        for (const dietType of DIETS) {
          const r = calculateCalories({ ...body, dietType });
          const losing = r.dailyTarget < r.maintenance;
          const reference = Math.min(body.weightKg, 25 * (body.heightCm / 100) ** 2);
          const leastPerKg =
            body.age < 18 ? 0.9 : body.age >= 65 ? (losing ? 1.2 : 1.0) : losing ? 1.2 : 0.83;
          const least = leastPerKg * (body.age >= 65 ? body.weightKg : reference);
          const most = (dietType === 'high_protein' ? 3 : 2.5) * reference;
          const split = macroSplitOf(dietType);
          const asked = (r.dailyTarget * split.protein) / 4;
          const share = Math.min(
            0.45,
            Math.max(0.1, (Math.min(most, Math.max(least, asked)) * 4) / r.dailyTarget),
          );
          const { shares, named } = profileSplit(
            { ...body, dietType },
            r.dailyTarget,
            r.maintenance,
          );
          const held = named!;
          const at = `${dietType} ${JSON.stringify(body)}`;
          expect(shares.protein + shares.fat + shares.carbs, at).toBeCloseTo(1, 12);
          if (held.held === null) {
            expect(shares, at).toEqual(split);
            expect(Math.abs(share - split.protein) * r.dailyTarget, at).toBeLessThan(4);
            expect(r.proteinHeld, at).toBeNull();
            moved.kept += 1;
            continue;
          }
          moved[held.held] += 1;
          expect(shares.protein, at).toBeCloseTo(share, 12);
          expect(held.grams, at).toBeCloseTo((share * r.dailyTarget) / 4, 9);
          expect(r.targetMacros.protein, at).toBe(Math.round(held.grams));
          expect(r.proteinHeld, at).toMatchObject({
            held: held.held,
            grams: Math.round(held.grams),
          });
          // Per kilogram of the body's own weight where it is the reference, or the least from 65 years set the grams.
          const own =
            reference === body.weightKg ||
            (held.held === 'lifted' && body.age >= 65 && least <= most);
          expect(held.onRealWeight, at).toBe(own);
          expect(held.perKg, at).toBeCloseTo(held.grams / (own ? body.weightKg : reference), 9);
          const top = ceiling[dietType];
          if (top !== undefined && shares.carbs >= top - 1e-12) {
            expect(shares.carbs, at).toBeCloseTo(top, 12);
          } else {
            expect(shares.carbs / shares.fat, at).toBeCloseTo(split.carbs / split.fat, 9);
          }
        }
      // The grid reaches every way out.
      expect(moved.lifted).toBeGreaterThan(0);
      expect(moved.cut).toBeGreaterThan(0);
      expect(moved.kept).toBeGreaterThan(0);
    });
  });
});

describe('the split of energy between protein, fat and carbohydrate', () => {
  it('is what each carries of the energy the three hold: four, nine and four kilocalories a gram', () => {
    // 50 g of protein, 20 g of fat and 55 g of carbohydrate: 200, 180 and 220 kcal of 600.
    const shares = energyShares({ protein: 50, fat: 20, carbs: 55 })!;

    expect(shares.protein).toBeCloseTo(200 / 600);
    expect(shares.fat).toBeCloseTo(180 / 600);
    expect(shares.carbs).toBeCloseTo(220 / 600);
  });

  it('is not there for nothing at all', () => {
    expect(energyShares({ protein: 0, fat: 0, carbs: 0 })).toBeNull();
  });

  it('on low-carb, holds a day from a tenth of its energy from carbohydrate up to its ceiling to its protein alone, and a day under the tenth to the tenth', () => {
    const lowCarb = macroSplitOf('low_carb');
    // Inside the band: protein on its share, fat the rest.
    expect(
      distanceOnDiet({ protein: 0.3, fat: 0.58, carbs: 0.12 }, lowCarb, 'low_carb'),
    ).toBeCloseTo(0);
    expect(
      distanceOnDiet({ protein: 0.25, fat: 0.63, carbs: 0.12 }, lowCarb, 'low_carb'),
    ).toBeCloseTo(0.05);
    // Under the floor, as far as from the split with a tenth from carbohydrate.
    const eggs = { protein: 0.3, fat: 0.65, carbs: 0.05 };
    expect(splitDistance(eggs, lowCarb)).toBeCloseTo(0.15);
    expect(distanceOnDiet(eggs, lowCarb, 'low_carb')).toBeCloseTo(0.05);
    // Over the ceiling, as far as it always was.
    const bread = { protein: 0.25, fat: 0.4, carbs: 0.35 };
    expect(distanceOnDiet(bread, lowCarb, 'low_carb')).toBe(splitDistance(bread, lowCarb));
    // The distances meet at the ceiling and at the floor.
    const atTheCeiling = { protein: 0.27, fat: 0.53, carbs: 0.2 };
    expect(
      distanceOnDiet({ protein: 0.27, fat: 0.5301, carbs: 0.1999 }, lowCarb, 'low_carb'),
    ).toBeCloseTo(splitDistance(atTheCeiling, lowCarb), 3);
    expect(
      distanceOnDiet({ protein: 0.27, fat: 0.63, carbs: 0.1 }, lowCarb, 'low_carb'),
    ).toBeCloseTo(0.03);
    expect(
      distanceOnDiet({ protein: 0.27, fat: 0.6301, carbs: 0.0999 }, lowCarb, 'low_carb'),
    ).toBeCloseTo(0.03, 3);
  });

  it('on keto, holds any day under its carbohydrate to its protein alone', () => {
    const keto = macroSplitOf('keto');
    expect(distanceOnDiet({ protein: 0.25, fat: 0.73, carbs: 0.02 }, keto, 'keto')).toBeCloseTo(0);
    expect(distanceOnDiet({ protein: 0.3, fat: 0.7, carbs: 0 }, keto, 'keto')).toBeCloseTo(0.05);
    const over = { protein: 0.25, fat: 0.6, carbs: 0.15 };
    expect(distanceOnDiet(over, keto, 'keto')).toBe(splitDistance(over, keto));
  });

  it('is the plain distance on every diet whose carbohydrate is an aim', () => {
    const eggs = { protein: 0.3, fat: 0.65, carbs: 0.05 };
    for (const diet of [
      'balanced',
      'high_protein',
      'vegetarian',
      'vegan',
      'mediterranean',
      'custom',
    ] as const) {
      expect(carbFloor(diet)).toBeNull();
      expect(distanceOnDiet(eggs, macroSplitOf(diet), diet)).toBe(
        splitDistance(eggs, macroSplitOf(diet)),
      );
    }
    expect(carbFloor('low_carb')).toBe(0.1);
    expect(carbFloor('keto')).toBe(0);
  });

  it('is as far from another as the share of energy that would have to move', () => {
    const balanced = macroSplitOf('balanced');

    expect(splitDistance(balanced, balanced)).toBe(0);
    // 10 points from carbohydrate to protein.
    expect(splitDistance(balanced, macroSplitOf('high_protein'))).toBeCloseTo(0.1);
    expect(splitDistance({ protein: 1, fat: 0, carbs: 0 }, { protein: 0, fat: 1, carbs: 0 })).toBe(
      1,
    );
  });

  it('is, for the custom diet, the one its profile said, and the balanced one until it has said one', () => {
    const own = { protein: 0.3, fat: 0.4, carbs: 0.3 };

    expect(macroSplitOf('custom')).toEqual(macroSplitOf('balanced'));
    expect(macroSplitOf('custom', null)).toEqual(macroSplitOf('balanced'));
    expect(macroSplitOf('custom', own)).toEqual(own);
    // Another diet keeps its own, whatever a profile keeps for the custom one.
    expect(macroSplitOf('keto', own)).toEqual(macroSplitOf('keto'));
    // 600, 800 and 600 of 2,000 kcal, at four, nine and four a gram.
    expect(macrosForCalories(2000, 'custom', own)).toEqual({ protein: 150, fat: 89, carbs: 150 });
    expect(macrosForCalories(2000, 'keto', own)).toEqual(macrosForCalories(2000, 'keto'));
  });

  it('is kept in whole per cent and worked with as shares of one', () => {
    expect(sharesOf({ protein: 30, fat: 40, carbs: 30 })).toEqual({
      protein: 0.3,
      fat: 0.4,
      carbs: 0.3,
    });
    expect(sharesOf(null)).toBeNull();
    expect(sharesOf(undefined)).toBeNull();
  });

  it('is given for every diet, and adds up to the whole', () => {
    for (const diet of [
      'balanced',
      'high_protein',
      'low_carb',
      'vegetarian',
      'vegan',
      'keto',
      'mediterranean',
      'custom',
    ] as const) {
      const { protein, fat, carbs } = macroSplitOf(diet);
      expect(protein + fat + carbs).toBeCloseTo(1);
    }
  });
});

describe('what something eaten comes to', () => {
  it('is its figures as many times as it was taken', () => {
    expect(scaledFigures({ calories: 400, protein: 20, fat: 10, carbs: 50 }, 1.5)).toEqual({
      calories: 600,
      protein: 30,
      fat: 15,
      carbs: 75,
    });
  });

  it('leaves the macronutrients given as they are, and shares what is left of the energy among the others as the split does', () => {
    const balanced = macroSplitOf('balanced');
    // 30 g of protein carry 120 kcal of 500; fat and carbohydrate take the 380 left, 30 to 45.
    const macros = estimatedMacros(500, { protein: 30 }, balanced)!;

    expect(macros.protein).toBe(30);
    expect(macros.fat * 9).toBeCloseTo(380 * (30 / 75));
    expect(macros.carbs * 4).toBeCloseTo(380 * (45 / 75));
  });

  it('splits the whole of the energy when only the energy is known', () => {
    const macros = estimatedMacros(2000, {}, macroSplitOf('balanced'))!;

    // What the day's target would give the same energy, before rounding.
    expect(macros.protein).toBeCloseTo(125);
    expect(macros.fat).toBeCloseTo(600 / 9);
    expect(macros.carbs).toBeCloseTo(225);
  });

  it('estimates nothing when all three are given', () => {
    expect(estimatedMacros(300, { protein: 10, fat: 10, carbs: 30 }, macroSplitOf('keto'))).toEqual(
      { protein: 10, fat: 10, carbs: 30 },
    );
  });

  it('gives the missing ones nothing when the ones given carry the whole energy, as a label rounds them', () => {
    // 25 g of fat carry 225 kcal of 220: a label's rounding, not a contradiction.
    expect(estimatedMacros(220, { fat: 25 }, macroSplitOf('balanced'))).toEqual({
      protein: 0,
      fat: 25,
      carbs: 0,
    });
  });

  it('refuses figures whose macronutrients carry clearly more energy than the whole', () => {
    // 50 g of protein carry 200 kcal; the whole is said to be 100.
    expect(estimatedMacros(100, { protein: 50 }, macroSplitOf('balanced'))).toBeNull();
    // A tenth and five kilocalories over is still a label's rounding.
    expect(estimatedMacros(100, { protein: 28.75 }, macroSplitOf('balanced'))).not.toBeNull();
    expect(estimatedMacros(100, { protein: 29 }, macroSplitOf('balanced'))).toBeNull();
  });

  it('gives the missing ones equal parts where the split gives them none', () => {
    const macros = estimatedMacros(400, { protein: 25 }, { protein: 1, fat: 0, carbs: 0 })!;

    // 300 kcal left: 150 to fat and 150 to carbohydrate.
    expect(macros.fat * 9).toBeCloseTo(150);
    expect(macros.carbs * 4).toBeCloseTo(150);
  });
});

describe('carbohydrate as a diet counts it', () => {
  const day = { protein: 100, fat: 150, carbs: 60 };

  it('takes the known fibre off on a diet whose carbohydrate is a ceiling, and nothing off on any other', () => {
    expect(countedMacros('keto', day, 20)).toEqual({ protein: 100, fat: 150, carbs: 40 });
    expect(countedMacros('low_carb', day, 20)).toEqual({ protein: 100, fat: 150, carbs: 40 });
    for (const diet of [
      'balanced',
      'high_protein',
      'vegetarian',
      'vegan',
      'mediterranean',
      'custom',
    ])
      expect(countedMacros(diet, day, 20)).toEqual(day);
  });

  it('never counts less than no carbohydrate', () => {
    expect(countedMacros('keto', { protein: 10, fat: 10, carbs: 3 }, 5).carbs).toBe(0);
  });

  it("gives the shares of the energy it counts, which a day's split is measured by", () => {
    const shares = countedShares(countedMacros('keto', day, 20))!;
    expect(shares.protein + shares.fat + shares.carbs).toBeCloseTo(1);
    expect(shares.carbs).toBeCloseTo((40 * 4) / (100 * 4 + 150 * 9 + 40 * 4));
  });

  it('puts a keto day over its ceiling by its fibre alone inside it', () => {
    const keto = macroSplitOf('keto');
    // About 2000 kcal at a quarter protein, with 30 g of carbohydrate of which 12 g are fibre.
    const held = { protein: 125, fat: 155.6, carbs: 30 };
    expect(energyShares(held)!.carbs).toBeGreaterThan(keto.carbs);
    const counted = countedShares(countedMacros('keto', held, 12))!;
    expect(counted.carbs).toBeLessThan(keto.carbs);
    expect(distanceOnCounted(counted, keto, 'keto')).toBeLessThan(
      distanceOnCounted(countedShares(countedMacros('keto', held, 0))!, keto, 'keto'),
    );
  });

  it("shows a low-carbohydrate day's fat by the carbohydrate it counts", () => {
    const aim = { protein: 150, fat: 111, carbs: 100 };
    const held = { protein: 150, fat: 100, carbs: 90 };
    // 90 g with 30 g of fibre count as 60 g: fat takes what protein and those 60 g leave of 2000 kcal.
    expect(shownTargetOf(aim, 2000, 'low_carb', countedMacros('low_carb', held, 30)).fat).toBe(
      Math.round((2000 - 150 * 4 - 60 * 4) / 9),
    );
  });
});
