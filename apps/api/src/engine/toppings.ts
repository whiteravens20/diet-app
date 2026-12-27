// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What may be put on one person's plate beside a dish the two people of a
 * joint plan eat, when that person's day would otherwise stay off its split or
 * its calorie target: a short list of foods of the catalogue, and the one
 * check each passes, whoever picks it, the engine or a model.
 *
 * A topping goes with the dish or not at all: never a second starch beside the
 * dish's own (no bread with rice), the dish's taste (nothing sweet on a savoury
 * plate, no yogurt in a soup), a form it suits, at a meal it goes with (no rice
 * at breakfast), and beside a dish built on tofu, tempeh or seitan only a food
 * of plants (no turkey with tofu); and it fits the person whose plate it is
 * on, who alone eats it: their diet, allergens, the ingredients they rule out
 * or dislike, and the kinds of protein their limits have no more meals of.
 *
 * Pure: the same day and options give the same choice.
 */
import {
  MEAL_SLOTS_BY_COUNT,
  RECIPE_DIET_TAGS,
  type DishTraits,
  type Macros,
  type MealType,
  type RecipeForm,
  type StarchBase,
} from '@diet-app/shared';
import {
  carbFloor,
  countedMacros,
  countedShares,
  dayDistance,
  energyShares,
  MACROS_OFF,
  type DayJudge,
} from './nutrition.js';
import type { Pack } from './packs.js';
import { REBALANCE_TOLERANCE } from './rebalance.js';

export interface Topping {
  /** What a meal keeps of the topping put on it. */
  key: string;
  /** The ingredient of the catalogue it is. */
  slug: string;
  /** The taste of the dishes it goes with: either, where it is `both`. */
  taste: 'savoury' | 'sweet' | 'both';
  /** The forms of the dishes it suits. */
  forms: readonly RecipeForm[];
  /** The starch it is, where it is one: then it goes only beside a dish with no starch base. */
  starch: Exclude<StarchBase, 'none'> | null;
  /** The meals it goes with: it is put only on a plate of one of them. */
  meals: readonly MealType[];
  /** The amounts it is put on a plate in, in its ingredient's canonical unit, smallest first. */
  amounts: readonly number[];
}

export const TOPPINGS: readonly Topping[] = [
  {
    key: 'egg',
    slug: 'large-egg',
    taste: 'savoury',
    forms: ['salad', 'plate', 'sandwich'],
    starch: null,
    meals: ['breakfast', 'second_breakfast', 'lunch', 'dinner'],
    amounts: [55, 110],
  },
  {
    key: 'cottage_cheese',
    slug: 'cottage-cheese',
    taste: 'both',
    forms: ['sandwich', 'salad', 'porridge_dessert'],
    starch: null,
    meals: ['breakfast', 'second_breakfast', 'snack', 'dinner'],
    amounts: [100, 150, 200],
  },
  {
    key: 'curd',
    slug: 'curd-cheese',
    taste: 'both',
    forms: ['sandwich', 'porridge_dessert'],
    starch: null,
    meals: ['breakfast', 'second_breakfast', 'snack', 'dinner'],
    amounts: [50, 100, 150],
  },
  {
    key: 'greek_yogurt',
    slug: 'greek-yogurt',
    taste: 'sweet',
    forms: ['porridge_dessert'],
    starch: null,
    meals: ['breakfast', 'second_breakfast', 'snack'],
    amounts: [100, 150, 200],
  },
  {
    key: 'tuna',
    slug: 'canned-tuna',
    taste: 'savoury',
    forms: ['salad', 'sandwich'],
    starch: null,
    meals: ['second_breakfast', 'lunch', 'dinner'],
    amounts: [70, 145],
  },
  {
    key: 'turkey',
    slug: 'turkey-breast',
    taste: 'savoury',
    forms: ['salad', 'plate', 'sandwich'],
    starch: null,
    meals: ['second_breakfast', 'lunch', 'dinner'],
    amounts: [50, 100, 150],
  },
  {
    key: 'tofu',
    slug: 'tofu',
    taste: 'savoury',
    forms: ['salad', 'plate', 'soup'],
    starch: null,
    meals: ['lunch', 'snack', 'dinner'],
    amounts: [50, 100, 150],
  },
  {
    key: 'chickpeas',
    slug: 'chickpeas',
    taste: 'savoury',
    forms: ['salad', 'plate', 'soup'],
    starch: null,
    meals: ['second_breakfast', 'lunch', 'dinner'],
    amounts: [50, 100, 150],
  },
  {
    key: 'pumpkin_seeds',
    slug: 'pumpkin-seeds',
    taste: 'both',
    forms: ['soup', 'salad', 'porridge_dessert'],
    starch: null,
    meals: ['breakfast', 'second_breakfast', 'lunch', 'snack', 'dinner'],
    amounts: [10, 20, 30],
  },
  {
    key: 'walnuts',
    slug: 'walnuts',
    taste: 'both',
    forms: ['salad', 'porridge_dessert'],
    starch: null,
    meals: ['breakfast', 'second_breakfast', 'lunch', 'snack', 'dinner'],
    amounts: [10, 20, 30],
  },
  {
    key: 'avocado',
    slug: 'avocado',
    taste: 'savoury',
    forms: ['salad', 'plate', 'sandwich'],
    starch: null,
    meals: ['breakfast', 'second_breakfast', 'lunch', 'snack', 'dinner'],
    amounts: [85, 170],
  },
  {
    key: 'olive_oil',
    slug: 'olive-oil',
    taste: 'savoury',
    forms: ['salad', 'plate'],
    starch: null,
    meals: ['second_breakfast', 'lunch', 'dinner'],
    amounts: [10, 20],
  },
  {
    key: 'peanut_butter',
    slug: 'peanut-butter',
    taste: 'sweet',
    forms: ['porridge_dessert', 'sandwich'],
    starch: null,
    meals: ['breakfast', 'second_breakfast', 'snack'],
    amounts: [15, 30],
  },
  {
    key: 'rye_bread',
    slug: 'rye-bread',
    taste: 'savoury',
    forms: ['soup', 'salad', 'plate'],
    starch: 'bread',
    meals: ['breakfast', 'second_breakfast', 'lunch', 'dinner'],
    amounts: [32, 64, 96],
  },
  {
    key: 'buckwheat',
    slug: 'buckwheat-groats',
    taste: 'savoury',
    forms: ['plate'],
    starch: 'groats',
    meals: ['lunch', 'dinner'],
    amounts: [50, 75, 100],
  },
  {
    key: 'rice',
    slug: 'white-rice',
    taste: 'savoury',
    forms: ['plate'],
    starch: 'rice',
    meals: ['lunch', 'dinner'],
    amounts: [50, 75, 100],
  },
  {
    key: 'potatoes',
    slug: 'potato',
    taste: 'savoury',
    forms: ['plate'],
    starch: 'potatoes',
    meals: ['lunch', 'dinner'],
    amounts: [100, 200, 300],
  },
  {
    key: 'banana',
    slug: 'banana',
    taste: 'sweet',
    forms: ['porridge_dessert'],
    starch: null,
    meals: ['breakfast', 'second_breakfast', 'snack'],
    amounts: [120],
  },
  {
    key: 'blueberries',
    slug: 'blueberries',
    taste: 'sweet',
    forms: ['porridge_dessert'],
    starch: null,
    meals: ['breakfast', 'second_breakfast', 'snack'],
    amounts: [50, 100],
  },
];

/** The toppings by what a meal keeps of them. */
export const TOPPING_BY_KEY: ReadonlyMap<string, Topping> = new Map(
  TOPPINGS.map((topping) => [topping.key, topping]),
);

/** The food a topping is, as the check reads it. */
export interface ToppingFood {
  id: string;
  allergens: readonly string[];
  dietCompatibility: readonly string[];
  proteinKind: string | null;
}

/** A dish as the check of a topping reads it: what it is, and whether it is built on a stand-in for meat. */
export interface ToppingDish extends DishTraits {
  /** It holds tofu, tempeh or seitan (`holdsAMeatStandIn`): the plate beside it stays of plants. */
  meatStandIn: boolean;
}

/** The ingredients that stand in for meat in a dish, by their slugs. */
const MEAT_STAND_IN = /(^|-)(tofu|tempeh|seitan)($|-)/;

/** Whether a dish of these ingredients (by their slugs) is built on a stand-in for meat. */
export const holdsAMeatStandIn = (slugs: readonly (string | null)[]): boolean =>
  slugs.some((slug) => slug !== null && MEAT_STAND_IN.test(slug));

/** The person whose plate a topping would be on, as the check reads them, and what their day is judged by. */
export interface ToppingEater extends DayJudge {
  allergens: readonly string[];
  /** Ingredients they rule out. */
  excluded: ReadonlySet<string>;
  /** Ingredients they dislike. */
  disliked: ReadonlySet<string>;
  /** Kinds of protein their limits have no more meals of on that day, or in its seven days. */
  fullKinds: ReadonlySet<string>;
}

/** Why a topping may not be put beside a dish for a person; each rule is checked in this order. */
export type ToppingRefusal =
  | 'second_starch'
  | 'taste'
  | 'form'
  | 'meal'
  | 'plant_dish'
  | 'diet'
  | 'allergen'
  | 'excluded'
  | 'disliked'
  | 'protein_kind';

const DIETS_BY_INGREDIENT: ReadonlySet<string> = new Set(RECIPE_DIET_TAGS);

/**
 * The one check: why `topping` may not go beside `dish` on `eater`'s plate, or null where it may. `byDietTag: false`
 * leaves out the rule of the diet's own tag alone, every other rule standing (`bestCarbTopping`).
 */
export function toppingRefusal(
  topping: Topping,
  food: ToppingFood,
  dish: ToppingDish,
  meal: MealType,
  eater: ToppingEater,
  { byDietTag = true }: { byDietTag?: boolean } = {},
): ToppingRefusal | null {
  if (topping.starch !== null && dish.starchBase !== 'none') return 'second_starch';
  if (topping.taste !== 'both' && topping.taste !== dish.taste) return 'taste';
  if (!topping.forms.includes(dish.form)) return 'form';
  if (!topping.meals.includes(meal)) return 'meal';
  if (dish.meatStandIn && !food.dietCompatibility.includes('vegan')) return 'plant_dish';
  // A diet that holds recipes to their ingredients holds a topping to its own; the others take any.
  if (
    byDietTag &&
    DIETS_BY_INGREDIENT.has(eater.diet) &&
    !food.dietCompatibility.includes(eater.diet)
  )
    return 'diet';
  if (food.allergens.some((allergen) => eater.allergens.includes(allergen))) return 'allergen';
  if (eater.excluded.has(food.id)) return 'excluded';
  if (eater.disliked.has(food.id)) return 'disliked';
  if (food.proteinKind !== null && eater.fullKinds.has(food.proteinKind)) return 'protein_kind';
  return null;
}

/** Energy and macronutrients. */
export interface Figures {
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
  /** The known fibre of the catalogue's foods in it, which a diet whose carbohydrate is a ceiling takes off (`countedMacros`). */
  fiber: number;
}

/** A meal of the eater a topping may be put on (shared, not eaten, without one), which meal it is, and its dish's traits. */
export interface ToppingPlace {
  mealId: string;
  meal: MealType;
  dish: ToppingDish;
  /** The one topping this place may be given, where a model named it; it still passes the check, or the place gets none. */
  only?: string;
}

/** A topping that may be given, with what 100 of its canonical unit holds. */
export interface ToppingOption {
  topping: Topping;
  food: ToppingFood;
  per100: Figures;
  /** The pack it comes in, where an opened one does not keep; left out where it keeps. */
  pack?: Pack;
  /** Of 100 of its canonical unit, the sugars and salt its food gives, null where it gives none. */
  label?: { sugars: number | null; salt: number | null };
}

export interface ToppingChoice {
  mealId: string;
  key: string;
  /** In the topping's canonical unit. */
  amount: number;
}

/** A topping that does not bring a day this much nearer its split is not worth a plate. */
export const LEAST_GAIN = 0.01;

/**
 * How far from its split a day is given a topping: half a point before it is said to be off (`MACROS_OFF`). The pot of
 * a shared dish is rounded to whole pieces once its toppings are chosen, which moves the day's shares by about as much.
 */
export const TOPPED_PAST = MACROS_OFF - 0.005;

const scaled = (per100: Figures, amount: number): Figures => ({
  calories: (per100.calories * amount) / 100,
  protein: (per100.protein * amount) / 100,
  fat: (per100.fat * amount) / 100,
  carbs: (per100.carbs * amount) / 100,
  fiber: (per100.fiber * amount) / 100,
});

/**
 * The topping, its place and its amount for a day, the check letting each
 * through. Where the day is too far from its split (`TOPPED_PAST`), each is
 * judged by the split, the rest of the day taken as sized again around it to
 * the calorie target; else, where the day is under its target with its portions
 * sized as far as they go, by its calories, without leaving the split. Of those
 * that bring the day back (onto its split, or into the window of its target),
 * the one the person had least of late (`used`, by key) is taken, then the one
 * that brings it nearest; where none brings it back, the one that brings it
 * nearest. Null where the day stands on both already, or nothing brings it
 * nearer by `LEAST_GAIN`.
 *
 * In a plan that wastes less, `leavesMore` says how much more the kitchen's
 * packs would leave with a topping (`PackKitchen`), and of those that bring the
 * day back, one that takes from what they would leave comes first, then one
 * that changes nothing of them, and one that leaves more only where no other
 * brings the day back.
 */
export function bestTopping(
  day: Figures,
  target: number,
  aim: Macros,
  places: readonly ToppingPlace[],
  options: readonly ToppingOption[],
  eater: ToppingEater,
  used: ReadonlyMap<string, number> = new Map(),
  leavesMore?: (option: ToppingOption, amount: number) => number,
): ToppingChoice | null {
  const aimed = energyShares(aim);
  if (aimed === null || target <= 0) return null;
  const distance = (held: Macros & { fiber: number }): number => {
    const shares = countedShares(countedMacros(eater.diet, held, held.fiber));
    return shares === null ? Number.POSITIVE_INFINITY : dayDistance(shares, aimed, eater);
  };
  const off = distance(day) > TOPPED_PAST;
  const under = day.calories < target * (1 - REBALANCE_TOLERANCE);
  if (!off && !under) return null;

  let best: ToppingChoice | null = null;
  let bestScore = off ? distance(day) - LEAST_GAIN : (target - day.calories) / target - LEAST_GAIN;
  // Of those that bring the day back: the kindest to the packs, the least used of late, then the nearest.
  let back: { choice: ToppingChoice; packs: number; times: number; score: number } | null = null;
  /** 0 for a topping that takes from what the packs would leave, 1 for one that changes nothing of them, 2 for one that leaves more. */
  const packsOf = (option: ToppingOption, amount: number): number => {
    const more = leavesMore?.(option, amount) ?? 0;
    return more < -1e-6 ? 0 : more > 1e-6 ? 2 : 1;
  };
  const backAt = off ? TOPPED_PAST : REBALANCE_TOLERANCE;
  for (const place of places) {
    for (const option of options) {
      if (place.only !== undefined && option.topping.key !== place.only) continue;
      if (toppingRefusal(option.topping, option.food, place.dish, place.meal, eater) !== null)
        continue;
      for (const amount of option.topping.amounts) {
        const added = scaled(option.per100, amount);
        let score: number;
        if (off) {
          // The rest of the day sized around the topping to the target.
          const rest = day.calories > 0 ? Math.max(0, (target - added.calories) / day.calories) : 0;
          score = distance({
            protein: day.protein * rest + added.protein,
            fat: day.fat * rest + added.fat,
            carbs: day.carbs * rest + added.carbs,
            fiber: day.fiber * rest + added.fiber,
          });
        } else {
          const held = {
            protein: day.protein + added.protein,
            fat: day.fat + added.fat,
            carbs: day.carbs + added.carbs,
            fiber: day.fiber + added.fiber,
          };
          if (distance(held) > TOPPED_PAST) continue;
          score = Math.abs(target - day.calories - added.calories) / target;
        }
        if (score < bestScore) {
          bestScore = score;
          best = { mealId: place.mealId, key: option.topping.key, amount };
        }
        if (score > backAt) continue;
        const times = used.get(option.topping.key) ?? 0;
        const packs = packsOf(option, amount);
        if (
          back === null ||
          packs < back.packs ||
          (packs === back.packs &&
            (times < back.times || (times === back.times && score < back.score)))
        ) {
          back = {
            choice: { mealId: place.mealId, key: option.topping.key, amount },
            packs,
            times,
            score,
          };
        }
      }
    }
  }
  return back?.choice ?? best;
}

/**
 * The toppings a low-carb day under its band's floor may be given, by key: carbohydrate of good quality, whole grain,
 * whole fruit and legumes, never white rice or potatoes. None carries the catalogue's low-carb tag, which keeps them out
 * of the diet's recipes; a measured portion that brings the day to the floor the band itself asks for is no recipe.
 */
export const BAND_CARB_TOPPINGS: ReadonlySet<string> = new Set([
  'rye_bread',
  'buckwheat',
  'blueberries',
  'banana',
  'chickpeas',
]);

/** The times of day in the order a day eats them, breakfast first. */
const DAY_ORDER: readonly MealType[] = MEAL_SLOTS_BY_COUNT[5]!;

/**
 * What the profile's limits of a label leave the day of sugars and salt, in grams, below nothing where the day is over
 * one already; a limit not set leaves it out.
 */
export interface LabelRoom {
  sugars?: number;
  salt?: number;
}

/**
 * Whether `amount` of a topping keeps within `room`: it adds no more than is left, nothing at all where the day is over
 * the limit already; a figure its food does not give is no figure to keep a limit by.
 */
function withinRoom(option: ToppingOption, amount: number, room: LabelRoom): boolean {
  for (const figure of ['sugars', 'salt'] as const) {
    const left = room[figure];
    if (left === undefined) continue;
    const per100 = option.label?.[figure] ?? null;
    if (per100 === null || (per100 * amount) / 100 > Math.max(0, left)) return false;
  }
  return true;
}

/**
 * Whether `amount` of a topping may go on `place` as the topping of carbohydrate of a day (`bestCarbTopping`): one of
 * good carbohydrate, at an amount of its own, the one the place names if it names one, past the check (`toppingRefusal`,
 * the diet's own tag left aside) and within what the limits leave the day (`room`).
 */
export function carbToppingFits(
  option: ToppingOption,
  amount: number,
  place: ToppingPlace,
  eater: ToppingEater,
  room: LabelRoom,
): boolean {
  return (
    BAND_CARB_TOPPINGS.has(option.topping.key) &&
    option.topping.amounts.includes(amount) &&
    (place.only === undefined || option.topping.key === place.only) &&
    toppingRefusal(option.topping, option.food, place.dish, place.meal, eater, {
      byDietTag: false,
    }) === null &&
    withinRoom(option, amount, room)
  );
}

/**
 * The carbohydrate topping, its place and its amount, for a day of a diet whose carbohydrate is a band with a floor
 * above nothing (low-carb; keto's floor is none) whose carbohydrate, as the diet counts it, is under that floor. Of the
 * toppings that may go on a place (`carbToppingFits`), the rest of the day taken as sized again around each to the
 * calorie target, those that bring its carbohydrate nearer the floor and leave the day no further off its split than
 * it is, nor off it where it is on it: the one that brings it to the floor, of those the one at the day's earliest
 * meal (breakfast first: carbohydrate is borne best in the morning), then the one the person had least of late
 * (`used`), then the nearest the split; where none brings it there, the one that brings it nearest. A choice `passed`
 * names is left out. Null where the day keeps to the band, or nothing brings it nearer.
 */
export function bestCarbTopping(
  day: Figures,
  target: number,
  aim: Macros,
  places: readonly ToppingPlace[],
  options: readonly ToppingOption[],
  eater: ToppingEater,
  used: ReadonlyMap<string, number> = new Map(),
  room: LabelRoom = {},
  passed: (choice: ToppingChoice) => boolean = () => false,
): ToppingChoice | null {
  const floor = carbFloor(eater.diet);
  const aimed = energyShares(aim);
  if (floor === null || floor <= 0 || aimed === null || target <= 0 || day.calories <= 0)
    return null;
  const sharesOf = (held: Macros & { fiber: number }) =>
    countedShares(countedMacros(eater.diet, held, held.fiber));
  const before = sharesOf(day);
  if (before === null || before.carbs >= floor) return null;
  // Never off the split where the day is on it, nor further off where it is off.
  const offAt = Math.max(MACROS_OFF, dayDistance(before, aimed, eater));

  let best: {
    choice: ToppingChoice;
    reaches: boolean;
    carbs: number;
    early: number;
    times: number;
    score: number;
  } | null = null;
  for (const place of places) {
    for (const option of options) {
      for (const amount of option.topping.amounts) {
        if (!carbToppingFits(option, amount, place, eater, room)) continue;
        if (passed({ mealId: place.mealId, key: option.topping.key, amount })) continue;
        const added = scaled(option.per100, amount);
        // The rest of the day sized around the topping to the target.
        const rest = Math.max(0, (target - added.calories) / day.calories);
        const after = sharesOf({
          protein: day.protein * rest + added.protein,
          fat: day.fat * rest + added.fat,
          carbs: day.carbs * rest + added.carbs,
          fiber: day.fiber * rest + added.fiber,
        });
        if (after === null || after.carbs <= before.carbs) continue;
        const score = dayDistance(after, aimed, eater);
        if (score > offAt) continue;
        const reaches = after.carbs >= floor;
        const early = DAY_ORDER.indexOf(place.meal);
        const times = used.get(option.topping.key) ?? 0;
        const better =
          best === null ||
          (reaches && !best.reaches) ||
          (reaches === best.reaches &&
            (reaches
              ? early < best.early ||
                (early === best.early &&
                  (times < best.times || (times === best.times && score < best.score)))
              : after.carbs > best.carbs));
        if (better)
          best = {
            choice: { mealId: place.mealId, key: option.topping.key, amount },
            reaches,
            carbs: after.carbs,
            early,
            times,
            score,
          };
      }
    }
  }
  return best?.choice ?? null;
}
