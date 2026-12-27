// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/** What a day of a plan and its meals carry of their own, as it is kept with them and read back. */
import {
  KCAL_PER_GRAM,
  LabelTotals,
  PlanOptions,
  PROTEIN_SHORT,
  Unit,
  type DietType,
  type MacroKinds,
  type Macros,
  type MacrosOffCause,
  type MacrosOffWhy,
  type MealType,
  type TargetMacros,
} from '@diet-app/shared';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  storedMacroKinds,
  storedPlanGrams,
  storedProteinGrams,
  storedSplit,
} from '../common/stored-split.js';
import type { HeldTarget } from '../profiles/profile-targets.js';
import {
  aimOnDiet,
  countedMacros,
  countedShares,
  dayDistance,
  dayMacros,
  energyShares,
  gramsOnDay,
  type CountedMacros,
  type CountedShares,
  type DayJudge,
  keptProteinSplit,
  MACROS_OFF,
  macrosOfShares,
  macroSplitOf,
  sharesOf,
  shownTarget,
  sizingKinds,
} from '../engine/nutrition.js';
import {
  labelOfAmount,
  roundLabel,
  scaleLabel,
  storedTotals,
  sumLabels,
  UNKNOWN_LABEL,
} from '../engine/label-totals.js';
import {
  partOf,
  plateChange,
  shareOnPlate,
  type PartIngredient,
  type Plate,
  type PlateDish,
} from '../engine/plates.js';
import { REBALANCE_TOLERANCE } from '../engine/rebalance.js';
import type { PieceUse } from '../engine/whole-pieces.js';

/**
 * Persisted per-day overrides. The resolved per-day calorie target lives in
 * the `MealPlanDay.calorieTarget` column (so swap, favorite-set apply and the
 * rebalancer read it unchanged); this JSON carries the raw advanced inputs + semantics needed to
 * re-roll the day and to render it. `calorieTarget` is stored here only when it
 * was an explicit override, so `regenerate` can pick up profile changes for
 * non-overridden days while preserving deliberate per-day targets.
 */
export type DayOverridesJson = {
  mealCount?: number;
  calorieTarget?: number;
  dayType?: 'normal' | 'rest' | 'training';
  skip?: boolean;
  cookTimeBudgetMinutes?: number;
  useUpBy?: boolean;
  lockedSlots?: { mealType: MealType; recipeId: string }[];
};

/** Narrow a Prisma JSON column to the day-overrides shape (null when absent). */
export function parseDayOverrides(raw: unknown): DayOverridesJson | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as DayOverridesJson;
  }
  return null;
}

/** The date of a day, as the API writes dates. */
const MEAL_RANK: Record<string, number> = {
  breakfast: 0,
  second_breakfast: 1,
  lunch: 2,
  snack: 3,
  dinner: 4,
};

/** Where a time of day comes in a day: breakfast first, dinner last. */
export function mealRank(slot: string): number {
  return MEAL_RANK[slot] ?? 99;
}

export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Of the plans of a profile that hold a day, the one made last: as the calendar and the diary pick it. */
export const MADE_LAST = [{ plan: { createdAt: 'desc' } }, { planId: 'asc' }] as const;

/**
 * The rest of a pack a meal finishes, in a plan that wastes less, as the meal
 * keeps it (`PlannedMeal.rests`): the ingredient, one of its recipe's, the
 * amount of this meal's portion in the ingredient's own unit, and what that
 * holds, as it was when the rest was put in.
 */
export const StoredRest = z.object({
  ingredientId: z.string().uuid(),
  amount: z.number().positive(),
  /** The ingredient's own unit, which the amount is in. */
  unit: Unit,
  figures: z.object({
    calories: z.number().min(0),
    protein: z.number().min(0),
    fat: z.number().min(0),
    carbs: z.number().min(0),
  }),
  label: LabelTotals,
});
export type StoredRest = z.infer<typeof StoredRest>;

/**
 * A person's own plate of a dish both people of a joint plan eat (cooking
 * together), as the meal keeps it (`PlannedMeal.plate`): how much of each part
 * that may move its portion holds against the recipe's proportion
 * (`engine/plates.ts`), and what that changes of one serving at a scale of
 * one, the plate's figures and label less the recipe's, so that they follow the
 * portion's size.
 */
export const StoredPlate = z.object({
  protein: z.number().min(0.5).max(1.5),
  starch: z.number().min(0.5).max(1.5),
  vegetables: z.number().min(1).max(1.5),
  perServing: z.object({
    calories: z.number(),
    protein: z.number(),
    fat: z.number(),
    carbs: z.number(),
  }),
  labelPerServing: z.object({
    fiber: z.number(),
    sugars: z.number(),
    salt: z.number(),
    saturatedFat: z.number(),
  }),
});
export type StoredPlate = z.infer<typeof StoredPlate>;

/** How much of a line of a meal its plate holds against the recipe's proportion: its part's share, one for the rest. */
export function plateShare(
  plate: StoredPlate | null,
  ingredient: Pick<PartIngredient, 'name'> & {
    slug?: string | null;
    category?: string | null;
    proteinKind?: string | null;
  },
): number {
  if (!plate) return 1;
  const part = partOf({
    slug: ingredient.slug ?? null,
    name: ingredient.name,
    category: ingredient.category ?? null,
    proteinKind: ingredient.proteinKind ?? null,
  });
  return part === 'rest' ? 1 : plate[part];
}

/** A person's plate of a dish as the meal keeps it: its shares, and what they change of a serving, to a tenth and a hundredth of a gram. */
export function storedPlateOf(dish: PlateDish, plate: Plate): StoredPlate {
  const { perServing, labelPerServing } = plateChange(dish, plate);
  const tenth = (value: number): number => Math.round(value * 10) / 10 || 0;
  const hundredth = (value: number): number => Math.round(value * 100) / 100 || 0;
  return {
    protein: plate.protein,
    starch: plate.starch,
    vegetables: plate.vegetables,
    perServing: {
      calories: tenth(perServing.calories),
      protein: tenth(perServing.protein),
      fat: tenth(perServing.fat),
      carbs: tenth(perServing.carbs),
    },
    labelPerServing: {
      fiber: hundredth(labelPerServing.fiber),
      sugars: hundredth(labelPerServing.sugars),
      salt: hundredth(labelPerServing.salt),
      saturatedFat: hundredth(labelPerServing.saturatedFat),
    },
  };
}

/** How much of each ingredient of a dish (by its id) a plate holds against the recipe's proportion. */
export function plateSharesOf(dish: PlateDish, plate: Plate): Map<string, number> {
  return new Map(
    [...dish.partOf].map(([ingredientId, part]) => [ingredientId, shareOnPlate(plate, part)]),
  );
}

/** The plate a meal keeps: none where it keeps none, or none in this shape. */
export function plateOfMeal(stored: unknown): StoredPlate | null {
  const parsed = StoredPlate.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

/** A plate as a meal's row keeps it: none is no value at all. */
export const plateAsJson = (
  plate: StoredPlate | null,
): Prisma.InputJsonValue | typeof Prisma.DbNull =>
  plate ? (plate as unknown as Prisma.InputJsonValue) : Prisma.DbNull;

/** The rests a meal keeps: none where it keeps none, or none in this shape. */
export function restsOf(stored: unknown): StoredRest[] {
  const parsed = z.array(StoredRest).safeParse(stored);
  return parsed.success ? parsed.data : [];
}

/** A rest as a meal keeps it: its amount and what that holds, to a tenth; null for one too small to keep. */
export function storedRestOf(
  food: {
    canonicalUnit: Unit;
    caloriesPer100: number;
    proteinPer100: number;
    fatPer100: number;
    carbsPer100: number;
    fiberPer100: number | null;
    sugarsPer100: number | null;
    saltPer100: number | null;
    saturatedFatPer100: number | null;
  },
  rest: { ingredientId: string; amount: number },
): StoredRest | null {
  const tenth = (value: number): number => Math.round(value * 10) / 10;
  const amount = tenth(rest.amount);
  if (amount <= 0) return null;
  return {
    ingredientId: rest.ingredientId,
    amount,
    unit: food.canonicalUnit,
    figures: {
      calories: tenth((food.caloriesPer100 * amount) / 100),
      protein: tenth((food.proteinPer100 * amount) / 100),
      fat: tenth((food.fatPer100 * amount) / 100),
      carbs: tenth((food.carbsPer100 * amount) / 100),
    },
    label: roundLabel(labelOfAmount(food, amount)),
  };
}

/** Rests as a meal's row keeps them: none is no value. */
export const restsAsJson = (
  rests: readonly StoredRest[],
): Prisma.InputJsonValue | typeof Prisma.JsonNull =>
  rests.length > 0 ? (rests as unknown as Prisma.InputJsonValue) : Prisma.JsonNull;

/**
 * After meals were given another recipe: each keeps the rests of packs whose
 * ingredient its new recipe holds as well, and loses the others, and loses its
 * plate and what a pot was cooked with for it, which were of the dish before.
 * Run in the write that changed the recipes.
 */
export async function settleNewRecipes(
  tx: Pick<Prisma.TransactionClient, 'plannedMeal'>,
  mealIds: readonly string[],
): Promise<void> {
  if (mealIds.length === 0) return;
  await tx.plannedMeal.updateMany({
    where: { id: { in: [...mealIds] }, plate: { not: Prisma.DbNull } },
    data: { plate: Prisma.DbNull },
  });
  await tx.plannedMeal.updateMany({
    where: { id: { in: [...mealIds] }, cookedServings: { not: null } },
    data: { cookedServings: null },
  });
  const meals = await tx.plannedMeal.findMany({
    where: { id: { in: [...mealIds] }, rests: { not: Prisma.DbNull } },
    select: {
      id: true,
      rests: true,
      recipe: { select: { ingredients: { select: { ingredientId: true } } } },
    },
  });
  for (const meal of meals) {
    const held = new Set(meal.recipe?.ingredients.map((line) => line.ingredientId) ?? []);
    const rests = restsOf(meal.rests);
    const kept = rests.filter((rest) => held.has(rest.ingredientId));
    if (kept.length !== rests.length)
      await tx.plannedMeal.update({ where: { id: meal.id }, data: { rests: restsAsJson(kept) } });
  }
}

/** The rests of a meal of which a share goes elsewhere, or stays: each amount and what it holds in that share, to a tenth. */
export function scaleRests(stored: unknown, share: number): StoredRest[] {
  const tenth = (value: number): number => Math.round(value * share * 10) / 10;
  return restsOf(stored).flatMap((rest) => {
    const amount = tenth(rest.amount);
    return amount > 0
      ? [
          {
            ...rest,
            amount,
            figures: {
              calories: tenth(rest.figures.calories),
              protein: tenth(rest.figures.protein),
              fat: tenth(rest.figures.fat),
              carbs: tenth(rest.figures.carbs),
            },
            label: roundLabel(scaleLabel(rest.label, share)),
          },
        ]
      : [];
  });
}

/** As much of a planned meal as says what it amounts to. */
export interface MealAmount {
  servings: number;
  quantityScale: number;
  /** The rests of packs it finishes (`restsOf`), counted beside its recipe. */
  rests: unknown;
  /** A person's own plate of a shared dish (`plateOfMeal`), which changes what a serving holds. */
  plate: unknown;
  /** What it takes of eggs and tortillas, which its pot takes whole (`pieceUsesOf`). */
  pieces: readonly PieceUse[];
  source: string;
  customMacros: unknown;
  recipe: {
    caloriesPerServing: number;
    proteinPerServing: number;
    fatPerServing: number;
    carbsPerServing: number;
  } | null;
}

/** A planned meal as a read of it holds it, before what it takes whole is put beside it (`pieced`). */
export type MealRow = Omit<MealAmount, 'pieces'>;

interface Amounts {
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
}

/** A number to the hundredth, as a portion is said. */
export const hundredths = (value: number): number => Math.round(value * 100) / 100;

/**
 * What a planned meal amounts to: one serving of its recipe, or the macros
 * somebody typed for a meal of their own, times its servings and the factor
 * a rebalance left on it, and what its pot's whole eggs and tortillas add to
 * or take from that.
 */
export function mealNutrition(meal: MealAmount): Amounts {
  const factor = meal.servings * meal.quantityScale;
  const per =
    meal.source === 'USER_CUSTOM' || !meal.recipe
      ? customMacros(meal.customMacros)
      : {
          calories: meal.recipe.caloriesPerServing,
          protein: meal.recipe.proteinPerServing,
          fat: meal.recipe.fatPerServing,
          carbs: meal.recipe.carbsPerServing,
        };
  const rests = restsOf(meal.rests);
  const plate = meal.source === 'USER_CUSTOM' ? null : plateOfMeal(meal.plate);
  const plus = (of: keyof Amounts): number =>
    rests.reduce((sum, rest) => sum + rest.figures[of], 0) +
    (plate ? plate.perServing[of] * factor : 0) +
    wholeAddition(meal.pieces, of);
  return {
    calories: Math.round(per.calories * factor + plus('calories')),
    protein: Math.round(per.protein * factor + plus('protein')),
    fat: Math.round(per.fat * factor + plus('fat')),
    carbs: Math.round(per.carbs * factor + plus('carbs')),
  };
}

/** What a meal's pots taking its eggs and tortillas whole add to a figure of it, against what it takes exactly: less where a pot rounds down. */
export function wholeAddition(uses: readonly PieceUse[], of: keyof Amounts): number {
  return uses.reduce((sum, use) => sum + (use.factor - 1) * (use.exact / 100) * use.per100[of], 0);
}

/** As much of a planned meal as says what it holds of fibre, sugars, salt and saturated fat. */
export interface MealLabelAmount {
  servings: number;
  quantityScale: number;
  /** The rests of packs it finishes (`restsOf`), counted beside its recipe. */
  rests: unknown;
  /** A person's own plate of a shared dish (`plateOfMeal`), which changes what a serving holds. */
  plate: unknown;
  /** What it takes of eggs and tortillas, which its pot takes whole (`pieceUsesOf`). */
  pieces: readonly PieceUse[];
  source: string;
  recipe: { labelPerServing: unknown } | null;
}

/**
 * What a planned meal holds of fibre, sugars, salt and saturated fat: a serving of its recipe
 * times its servings and the factor a rebalance left on it, to a tenth of a gram. Nothing of them
 * is known of a meal of one's own, nor of a recipe they were not worked out for yet.
 */
export function mealLabel(meal: MealLabelAmount): LabelTotals {
  if (meal.source === 'USER_CUSTOM' || !meal.recipe) return UNKNOWN_LABEL;
  const serving = storedTotals(meal.recipe.labelPerServing);
  if (!serving) return UNKNOWN_LABEL;
  const factor = meal.servings * meal.quantityScale;
  const plate = plateOfMeal(meal.plate);
  const dish = piecesLabel(
    scaleLabel(plate ? plateLabel(serving, plate) : serving, factor),
    meal.pieces,
  );
  const rests = restsOf(meal.rests);
  return roundLabel(
    rests.length > 0 ? sumLabels([dish, ...rests.map((rest) => rest.label)]) : dish,
  );
}

/** A dish's label with what its pot's whole eggs and tortillas add or take: each known figure moved, never under none. */
function piecesLabel(dish: LabelTotals, uses: readonly PieceUse[]): LabelTotals {
  if (uses.length === 0) return dish;
  const by = (nutrient: keyof PieceUse['label']): number =>
    uses.reduce(
      (sum, use) => sum + (use.factor - 1) * (use.exact / 100) * (use.label[nutrient] ?? 0),
      0,
    );
  const moved = (figure: LabelTotals[keyof LabelTotals], change: number) =>
    figure ? { ...figure, grams: Math.max(0, figure.grams + change) } : figure;
  return {
    fiber: moved(dish.fiber, by('fiber')),
    sugars: moved(dish.sugars, by('sugars')),
    salt: moved(dish.salt, by('salt')),
    saturatedFat: moved(dish.saturatedFat, by('saturatedFat')),
  };
}

/** A serving's label with a plate's change: each known figure moved by the plate's grams, never under none. */
function plateLabel(serving: LabelTotals, plate: StoredPlate): LabelTotals {
  const moved = (figure: LabelTotals[keyof LabelTotals], by: number) =>
    figure ? { ...figure, grams: Math.max(0, figure.grams + by) } : figure;
  return {
    fiber: moved(serving.fiber, plate.labelPerServing.fiber),
    sugars: moved(serving.sugars, plate.labelPerServing.sugars),
    salt: moved(serving.salt, plate.labelPerServing.salt),
    saturatedFat: moved(serving.saturatedFat, plate.labelPerServing.saturatedFat),
  };
}

export function sumNutrition(items: Amounts[]): Amounts {
  return items.reduce(
    (acc, n) => ({
      calories: acc.calories + n.calories,
      protein: acc.protein + n.protein,
      fat: acc.fat + n.fat,
      carbs: acc.carbs + n.carbs,
    }),
    {
      calories: 0,
      protein: 0,
      fat: 0,
      carbs: 0,
    },
  );
}

/** What a plan's day keeps of the plan as it was before a change of its diet, split or base target (`MealPlanDay.aim`). */
const KeptAim = z.object({
  dietType: z.string(),
  macroSplit: z.unknown(),
  calorieTarget: z.number(),
});

/** What a day aims at of its plan: the plan's diet, split and base target. */
type PlanAim = { dietType: string; macroSplit: unknown; calorieTarget: number };

/**
 * The plan as a day of it aims: as the plan is, or for a day before a change of the plan's diet, split or base target
 * from a later day, as the plan was then (`MealPlanDay.aim`, kept by `keepDayAims`).
 */
export function planOfDay<P extends Omit<PlanAim, 'calorieTarget'>>(
  day: { aim: unknown },
  plan: P,
): P {
  const kept = KeptAim.safeParse(day.aim);
  return kept.success ? { ...plan, ...kept.data } : plan;
}

/**
 * Before a change of a plan's diet, split or base target from `today`: each day of the plan before `today` that does
 * not keep an aim of its own yet keeps the plan's as it is (`planOfDay`), so that what it aimed at stays as it was.
 */
export async function keepDayAims(
  tx: Prisma.TransactionClient,
  plan: PlanAim & { id: string },
  today: string,
): Promise<void> {
  await tx.mealPlanDay.updateMany({
    where: { planId: plan.id, date: { lt: new Date(today) }, aim: { equals: Prisma.DbNull } },
    data: {
      aim: {
        dietType: plan.dietType,
        macroSplit: (plan.macroSplit ?? null) as Prisma.InputJsonValue | null,
        calorieTarget: plan.calorieTarget,
      },
    },
  });
}

/**
 * What a day of a plan aims at of protein, fat and carbohydrate, in grams: the
 * protein of the plan's target, whatever the kind of day, and its own
 * calories in carbohydrate and fat (`dayMacros`). A day before a change of the
 * plan's diet, split or base target aims as the plan did then (`planOfDay`).
 */
export const aimOfDay = (
  day: { calorieTarget: number; overrides: unknown; aim: unknown },
  plan: PlanAim,
): Macros => {
  const aimed = planOfDay(day, plan);
  // A plan made for grams that stand keeps them on every day: carbohydrate takes the difference of a day of another
  // energy than the usual day of its target, rounded to ten as a day's target is.
  const grams = storedPlanGrams(aimed.macroSplit);
  if (grams) return gramsOnDay(grams, day.calorieTarget, Math.round(aimed.calorieTarget / 10) * 10);
  // A plan that keeps grams of protein (the custom diet's per kilogram, a named diet's held for the body) keeps them
  // on every day, whatever its kind or its own target, and splits the rest of the day's calories as its diet does.
  return storedProteinGrams(aimed.macroSplit) !== null
    ? macrosOfShares(day.calorieTarget, sharesOfPlanDay(aimed, day.calorieTarget))
    : dayMacros(
        {
          target: day.calorieTarget,
          base: aimed.calorieTarget,
          ownTarget: parseDayOverrides(day.overrides)?.calorieTarget ?? null,
        },
        aimed.dietType as DietType,
        sharesOf(storedSplit(aimed.macroSplit)),
      );
};

/**
 * What a day of a plan is sized against (`sizeDay`, `rebalanceDays`, the ranking of a swap): its aim, its diet, and the
 * kinds its profile judges its macros by (`judgeOfDay`). Every sizing of a plan's day takes them from here, so that
 * none of them sizes a day of kinds as one of aims.
 */
export function sizingOfDay(
  day: { calorieTarget: number; overrides: unknown; aim: unknown },
  plan: PlanAim & { profile?: { macroKinds: unknown } | null },
): { aim: Macros; dietType: string; kinds: MacroKinds | null } {
  const { diet, kinds } = judgeOfDay(day, plan);
  return { aim: aimOfDay(day, plan), dietType: diet, kinds };
}

/** What a day of a plan is judged by (`dayDistance`), by the kinds of its profile now. */
export const judgeOfDay = (
  day: { aim: unknown },
  plan: Omit<PlanAim, 'calorieTarget'> & { profile?: { macroKinds: unknown } | null },
): DayJudge => judgeOn(planOfDay(day, plan), storedMacroKinds(plan.profile?.macroKinds));

/**
 * What a day of a plan of this diet and split is judged by, its macros held to `kinds`: carbohydrate an aim where the
 * diet's band rules it, and by aims alone where no kind is left. A plan made for grams that stand is held to them as
 * they are, not inside its diet's band.
 */
export function judgeOn(
  { dietType, macroSplit }: Omit<PlanAim, 'calorieTarget'>,
  kinds: MacroKinds | null,
): DayJudge {
  const banded = storedPlanGrams(macroSplit) === null;
  return { diet: dietType, kinds: sizingKinds(kinds, dietType, banded), banded };
}

/**
 * Whether sizing keeps a day of the plan that is on its target as it is, whatever its macros (`sizeDay`): a plan that
 * wastes less, whose portions close the packs that were bought for them (`closePacks`), which the macros alone do not
 * open again.
 */
export function keepsOnTarget(plan: { options: unknown }): boolean {
  const options = PlanOptions.safeParse(plan.options);
  return options.success && (options.data.lessWaste || options.data.noWaste);
}

/**
 * The shares of its energy a day of `calories` of a plan aims at: its diet's
 * split, or on the custom diet its own; for a plan that keeps grams of protein,
 * protein the energy of those grams and the rest as its diet splits it
 * (`keptProteinSplit`): on the custom diet fat its share and carbohydrate what
 * is left, held inside the limits of a split, on a named diet fat and
 * carbohydrate in the diet's own ratio.
 */
export function sharesOfPlanDay(
  plan: { dietType: string; macroSplit: unknown; calorieTarget?: number },
  calories: number,
): Macros {
  // A plan made for grams that stand: the shares of what its grams come to on a day of these calories.
  const standing = storedPlanGrams(plan.macroSplit);
  if (standing)
    return energyShares(
      gramsOnDay(standing, calories, Math.round((plan.calorieTarget ?? calories) / 10) * 10),
    )!;
  const own = sharesOf(storedSplit(plan.macroSplit));
  const grams = storedProteinGrams(plan.macroSplit);
  return grams !== null
    ? keptProteinSplit(plan.dietType as DietType, own, grams * KCAL_PER_GRAM.protein, calories)
    : macroSplitOf(plan.dietType as DietType, own);
}

/**
 * What a day of a plan aims at, as a person reads it (`shownTarget`): its grams with the band of the plan's diet, or,
 * for a plan made for grams that stand, the grams alone with no least of carbohydrate (`held` as `shownTarget` takes it).
 */
export function shownTargetOfDay(
  aim: Macros,
  calories: number,
  plan: { dietType: string; macroSplit: unknown },
  held?: CountedMacros | null,
): TargetMacros {
  return storedPlanGrams(plan.macroSplit) !== null
    ? { ...aim, carbsFloor: null }
    : shownTarget(aim, calories, plan.dietType, held);
}

/**
 * What a day of a plan aims at, as the diary reads it: its calories, its grams of the macros with the least
 * carbohydrate of a diet whose carbohydrate is a ceiling, the shares an estimate of it goes by, and the plan's diet.
 */
export function targetOfPlanDay(
  day: { calorieTarget: number; overrides: unknown; aim: unknown },
  plan: PlanAim,
): HeldTarget {
  const aimed = planOfDay(day, plan);
  return {
    calories: day.calorieTarget,
    ...shownTargetOfDay(aimOfDay(day, plan), day.calorieTarget, aimed),
    // Grams that stand are no diet's band: whoever shows the day again keeps it without one.
    ...(storedPlanGrams(aimed.macroSplit) !== null ? { standing: true } : {}),
    split: sharesOfPlanDay(aimed, day.calorieTarget),
    dietType: aimed.dietType,
  };
}

/** A day the user skips is no day of eating and no shortfall, whatever was eaten of it before it was skipped. */
export function isSkipped(day: { overrides: unknown }): boolean {
  return parseDayOverrides(day.overrides)?.skip === true;
}

/**
 * How many meals a day is set for: its own number, the plan's, or else as
 * many as it has from the catalogue (two to five), and the profile's for a day
 * that has none. A day made again, and a change of its settings, start from
 * this.
 */
export function dayMealCount(
  day: { overrides: unknown; meals: { source: string }[] },
  planCount: number | null,
  profileCount: number,
): number {
  const own = parseDayOverrides(day.overrides)?.mealCount;
  if (own !== undefined) return own;
  if (planCount !== null) return planCount;
  const fromCatalogue = day.meals.filter((meal) => meal.source === 'CATALOGUE').length;
  return fromCatalogue > 0 ? Math.min(5, Math.max(2, fromCatalogue)) : profileCount;
}

/** The number of meals a day a plan's report keeps (`StoredReport.mealCount`). */
const MadeCount = z.number().int().min(2).max(5);

/**
 * How many meals a day of a plan made again is set for where it has no number of its own: the profile's now where the
 * whole plan is made again and its number was not asked for it, so that "Ułóż ponownie" takes a new number of the
 * profile for the days from today; the plan's otherwise (`planMealCount`).
 */
export function rerollMealCount(
  plan: Parameters<typeof planMealCount>[0],
  whole: boolean,
  profileCount: number,
): number | null {
  return whole && PlanOptions.parse(plan.options).mealCount === null
    ? profileCount
    : planMealCount(plan);
}

/**
 * How many meals a day of a plan is set for where it has no number of its own (`dayMealCount`): the plan's, asked
 * for it; the number its days were made with, as its report keeps it; or, of a plan from before that was kept, the
 * number of meals of the catalogue most of its days without a number of their own hold, the larger where two numbers
 * are as common. A day that lost a meal, or gave one to a meal of the user's own, keeps the plan's number. Null for a
 * plan none of whose days holds a meal of the catalogue.
 */
export function planMealCount(plan: {
  options: unknown;
  report: unknown;
  days: readonly { overrides: unknown; meals: readonly { source: string }[] }[];
}): number | null {
  const asked = PlanOptions.parse(plan.options).mealCount;
  if (asked !== null) return asked;
  const made = MadeCount.safeParse((plan.report as { mealCount?: unknown } | null)?.mealCount);
  if (made.success) return made.data;
  const often = new Map<number, number>();
  for (const day of plan.days) {
    if (parseDayOverrides(day.overrides)?.mealCount !== undefined) continue;
    const meals = day.meals.filter((meal) => meal.source === 'CATALOGUE').length;
    if (meals === 0) continue;
    const count = Math.min(5, Math.max(2, meals));
    often.set(count, (often.get(count) ?? 0) + 1);
  }
  let found: number | null = null;
  for (const [count, days] of often) {
    const most = found === null ? 0 : often.get(found)!;
    if (days > most || (days === most && count > found!)) found = count;
  }
  return found;
}

/**
 * Where a day stands against its target: how far over or under it is, and
 * whether that is outside the window a rebalance brings a day back into. A
 * skipped day is neither over nor under.
 */
export function standingOf(
  calories: number,
  target: number,
  skipped: boolean,
): { calorieDelta: number; offTarget: 'over' | 'under' | null } {
  const calorieDelta = skipped ? 0 : calories - target;
  return {
    calorieDelta,
    offTarget:
      Math.abs(calorieDelta) <= REBALANCE_TOLERANCE * target
        ? null
        : calorieDelta > 0
          ? 'over'
          : 'under',
  };
}

/**
 * What a day of a plan holds of protein, fat and carbohydrate is far from what
 * it aims at: `aim`, the grams of a day (`aimOfDay`), or else the plan's split,
 * by what the day is judged by (`dayDistance`).
 */
export function macrosOff(
  held: CountedMacros,
  plan: { dietType: string; macroSplit: unknown; calorieTarget?: number },
  aim?: Macros,
  /** How the day's macros are judged (`kindsOn`): a direction a kind allows is no miss. Null for aims alone. */
  kinds: MacroKinds | null = null,
): boolean {
  const shares = countedShares(held);
  // Without a target, a plan of protein per kilogram is measured against its split as it was made.
  const split = (aim && energyShares(aim)) ?? sharesOfPlanDay(plan, plan.calorieTarget ?? 0);
  return shares !== null && dayDistance(shares, split, judgeOn(plan, kinds)) > MACROS_OFF;
}

/**
 * Whether a day holds more than a fifth less protein than it aims at (`MealPlanDay.proteinShort`), where its split is not
 * off (`off`), which says more: on a fifth of days that lack it, 2.3 % of the days of new plans and 4.2 % of those with
 * the user's own meals said so, none of which the split showed (seven diets, 952 days, 2026-11-23).
 */
export function proteinShortOf(
  held: Pick<Macros, 'protein'>,
  aim: Pick<Macros, 'protein'>,
  off: boolean,
): boolean {
  return !off && aim.protein > 0 && held.protein < (1 - PROTEIN_SHORT) * aim.protein;
}

/** The settings of a plan and its profile that keep its days off their split (`whyMacrosOff`). */
export interface PlanSettingsOff {
  noWaste: boolean;
  /** The most times the plan takes a recipe, where that few keeps it off; null otherwise. */
  repeats: number | null;
  proteinKinds: boolean;
}

/**
 * The most times a plan may take a recipe that keeps its days off their split by the dishes it leaves: plans of every
 * diet with the limit at 1 had 6.0 % of their days off it, without it 1.0 % (840 days each); at 2 and 3 the
 * Mediterranean, vegetarian and balanced plans came to 0.6 and 0.4 %, without it 0.4 % (504 days each, 2026-11-23).
 */
const REPEATS_OFF = 1;

/**
 * Which settings of a plan and its profile keep its days off their split, as measured on 840 days of each against
 * the same plans without it (2026-11-23): wasting nothing (13.9 % of the days off, without it 1.0 %), a recipe at most
 * `REPEATS_OFF` times (6.0 %), and every kind of protein held to `KINDS_PER_DAY_OFF` meals a day or
 * `KINDS_PER_WEEK_OFF` in seven days (at one and five 5.0 %; at two and ten 11.7 % of the Mediterranean, vegetarian
 * and balanced plans' days, vegetarian 31.5 %, without them 0.4 %). Wasting less, cooking ahead, the pantry,
 * favourites, cuisines, foods ruled out and a plan made together came to between 0 and 1.4 %, and are no cause.
 */
export function planSettingsOff(
  options: { noWaste?: boolean; maxRepeatsPerRecipe?: number | null },
  limits: { maxMealsPerDaySameKind: number | null; maxMealsPerWeekSameKind: number | null } | null,
): PlanSettingsOff {
  const perDay = limits?.maxMealsPerDaySameKind ?? null;
  const perWeek = limits?.maxMealsPerWeekSameKind ?? null;
  return {
    noWaste: options.noWaste === true,
    repeats:
      options.maxRepeatsPerRecipe != null && options.maxRepeatsPerRecipe <= REPEATS_OFF
        ? options.maxRepeatsPerRecipe
        : null,
    proteinKinds:
      (perDay !== null && perDay <= KINDS_PER_DAY_OFF) ||
      (perWeek !== null && perWeek <= KINDS_PER_WEEK_OFF),
  };
}

/** Limits on meals with one kind of protein as strict as these keep a plan's days off their split (`planSettingsOff`). */
const KINDS_PER_DAY_OFF = 2;
const KINDS_PER_WEEK_OFF = 10;

/** A meal of a day as the causes of its macros read it (`whyMacrosOff`). */
export interface MealOfDay {
  nutrition: Amounts;
  /** The fibre its diet takes off its carbohydrate (`countedMacros`): none for a meal of one's own. */
  fiber: number;
  /** The plan leaves it as it is: eaten, a meal of one's own, a leftover. */
  fixed: boolean;
  /** Chosen by hand: swapped, or a dish off the plan's diet. */
  byHand: boolean;
}

/** Of what the plan does not change, at least this share of the day's energy says the day was held to it. */
const FIXED_SHARE = 0.25;

/**
 * Why the macros of a day off its split (`macrosOff`) are off (`MacrosOffWhy`): what it holds the most too much and
 * the most too little of against the split as its diet measures it (`aimOnDiet`), first of what its kinds hold against
 * it, and which of the two that is; and what makes it so: what the plan does not change, where it holds a quarter of
 * the day or more and is far from the split itself; the day's settings; meals chosen by hand; times of day a single
 * dish fit when the plan was made; and, where nothing of these, the diet's dishes themselves.
 */
export function whyMacrosOff(day: {
  /** What the day holds, its diary and other plans' eaten meals included, with the fibre its diet takes off. */
  held: Amounts & { fiber: number };
  /** The shares of energy the day aims at. */
  aim: Macros;
  /** What the day is judged by, as it was found to be off (`macrosOff`). */
  judge: DayJudge;
  meals: readonly MealOfDay[];
  /** What the diary holds of the day and other plans' meals eaten on it, with the fibre its diet takes off. */
  besides: (Amounts & { fiber: number }) | null;
  overrides: { mealCount?: number; cookTimeBudgetMinutes?: number; useUpBy?: boolean } | null;
  /** How many meals the plan's days have where a day says nothing of its own. */
  usualMeals: number;
  /** The times of day of the day that a single dish fit when the plan was made, the dish still there. */
  single: readonly MealType[];
  /**
   * The settings of the plan and of its profile that keep it from the split by the choice of dishes they leave, as
   * measured (`planSettingsOff`): none where it has none of them.
   */
  settings?: PlanSettingsOff;
}): MacrosOffWhy {
  const { diet, kinds, banded } = day.judge;
  const shares =
    countedShares(countedMacros(diet, day.held, day.held.fiber)) ?? (day.aim as CountedShares);
  const against = banded ? aimOnDiet(shares, day.aim, diet) : day.aim;
  const leans = (['protein', 'fat', 'carbs'] as const).map((part) => ({
    part,
    by: shares[part] - against[part],
  }));
  /** The macro furthest off one way, first of those it counts against: over a least and under a most is allowed. */
  const furthest = (way: 1 | -1) => {
    const counts = ({ part, by }: (typeof leans)[number]) =>
      way * by > 0 && kinds?.[part] !== (way > 0 ? 'least' : 'most');
    const lean = [...leans].sort(
      (a, b) => Number(counts(b)) - Number(counts(a)) || way * (b.by - a.by),
    )[0]!;
    return { part: lean.part, counts: counts(lean) };
  };
  const over = furthest(1);
  const under = furthest(-1);
  const causes: MacrosOffCause[] = [];
  const fixedMeals = day.meals.filter((meal) => meal.fixed);
  const fixed = sumNutrition([
    ...fixedMeals.map((meal) => meal.nutrition),
    ...(day.besides ? [day.besides] : []),
  ]);
  const fixedFiber =
    fixedMeals.reduce((sum, meal) => sum + meal.fiber, 0) + (day.besides?.fiber ?? 0);
  const energy = (of: Macros) =>
    of.protein * KCAL_PER_GRAM.protein +
    of.fat * KCAL_PER_GRAM.fat +
    of.carbs * KCAL_PER_GRAM.carbs;
  const share = energy(day.held) > 0 ? energy(fixed) / energy(day.held) : 0;
  const fixedShares = countedShares(countedMacros(diet, fixed, fixedFiber));
  if (
    share >= FIXED_SHARE &&
    fixedShares &&
    dayDistance(fixedShares, day.aim, day.judge) > MACROS_OFF
  )
    causes.push({ kind: 'fixed', share: Math.min(100, Math.round(share * 100)) });
  const own = day.overrides;
  if (own?.cookTimeBudgetMinutes !== undefined)
    causes.push({ kind: 'cookTime', minutes: own.cookTimeBudgetMinutes });
  if (own?.mealCount !== undefined && own.mealCount < day.usualMeals)
    causes.push({ kind: 'fewerMeals', count: own.mealCount });
  if (own?.useUpBy === true) causes.push({ kind: 'useUp' });
  const byHand = day.meals.filter((meal) => !meal.fixed && meal.byHand).length;
  if (byHand > 0) causes.push({ kind: 'byHand', count: byHand });
  if (day.single.length > 0) causes.push({ kind: 'singleDish', slots: [...day.single] });
  if (day.settings?.noWaste) causes.push({ kind: 'noWaste' });
  if (day.settings?.repeats) causes.push({ kind: 'repeats', count: day.settings.repeats });
  if (day.settings?.proteinKinds) causes.push({ kind: 'proteinKinds' });
  if (causes.length === 0) causes.push({ kind: 'diet' });
  return {
    over: over.part,
    under: under.part,
    missed: over.counts === under.counts ? 'both' : over.counts ? 'over' : 'under',
    causes,
  };
}

/**
 * What a day of a plan holds as it stands, as the plan shows the day: its meals, the toppings eaten with them, and
 * what the diary holds of the day, which a day resized around the diary needs to stand at its target.
 */
export function dayAsItStands(
  meals: readonly MealAmount[],
  toppings: readonly Amounts[],
  diary: Amounts | null,
): Amounts {
  return sumNutrition([...meals.map(mealNutrition), ...toppings, ...(diary ? [diary] : [])]);
}

/**
 * What a day of a plan holds on average, each day as it stands (`dayAsItStands`), over the days that are not
 * skipped: the average a plan's days are measured by, so that a day resized around its diary is no shortfall.
 */
export function averageDay(days: readonly { skipped: boolean; nutrition: Amounts }[]): Amounts {
  const eaten = days.filter((day) => !day.skipped);
  if (eaten.length === 0) return { calories: 0, protein: 0, fat: 0, carbs: 0 };
  const total = sumNutrition(eaten.map((day) => day.nutrition));
  return {
    calories: Math.round(total.calories / eaten.length),
    protein: Math.round(total.protein / eaten.length),
    fat: Math.round(total.fat / eaten.length),
    carbs: Math.round(total.carbs / eaten.length),
  };
}

/** Read frozen, user-entered macros off a custom meal row (defaults to zero). */
export function customMacros(raw: unknown): {
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
} {
  const o = (raw ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return {
    calories: num(o.calories),
    protein: num(o.protein),
    fat: num(o.fat),
    carbs: num(o.carbs),
  };
}
