// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Deterministic meal-plan optimiser.
 *
 * A plan is filled day by day, and a day meal by meal. For each meal the
 * recipes that may go there are scored, and the best one is placed. Given the
 * same input the result is the same plan; another `seed` gives another. The
 * draw of a seed goes by the recipes' slugs, which name them alike on every
 * instance, so one catalogue and one seed give one plan whatever ids a
 * database gave the recipes.
 *
 * How a day keeps to its target. A meal has a budget: its share of what is
 * still left of the day. After every meal that is placed, the meals still to
 * come share what is left, so one meal that runs over is made up for by the
 * next. A recipe costs nothing while its meal is inside a tenth of the
 * budget, and more the further outside it is: a dish is not trimmed to hit a
 * number. The snack is placed last and takes what the day has left.
 *
 * How a plan stays varied. Limits that hold across the whole plan: a recipe
 * is used at most so many days in a row and so many times in any seven days,
 * counted over all meals; not twice on one day unless the plan is for
 * cooking ahead; at most so many times in the plan; within the day's cooking
 * time; and a kind of protein (eggs, chicken, fish and so on) is in at most
 * so many meals of a day and of any seven days. When no recipe is left for a
 * meal inside the limits, one limit after
 * another gives way in a fixed order, if the caller allows it; what gave way
 * is reported, and the recipe used least so far is preferred. When it may
 * not give way, the plan is not made and the caller is told what stood in
 * the way.
 */
import {
  fitsBreakfast,
  fitsDiet,
  KCAL_PER_GRAM,
  PLAN_RELAXATIONS,
  type BreakfastRule,
  type DietType,
  type LabelLimits,
  type LabelTotals,
  type LessWasteEffect,
  type MacroKinds,
  type Macros,
  type MealType,
  type NamedDiet,
  type PlanRelaxation,
  type ProteinKind,
  type Unit,
} from '@diet-app/shared';
import {
  carbFloor,
  countedMacros,
  countedShares,
  dayDistance,
  KINDS_PULL,
  energyShares,
} from './nutrition.js';
import {
  averageDensities,
  dayRows,
  holdNutrients,
  keptNutrients,
  noDayNutrients,
  NUTRIENT_ROWS,
  nutrientsFit,
  type DayNutrients,
  type DayRows,
  type HeldApart,
  type NutrientFigures,
  type NutrientRow,
} from './nutrient-rows.js';
import { packPull, packStep, type Opened, type Pack } from './packs.js';
import { toCanonical, UnitConversionError, type ConvertibleIngredient } from './units.js';

export interface OptimizerRecipe {
  id: string;
  /** What names the recipe on every instance: the draw of a seed, and a tie, go by it. The id stands in where there is none. */
  slug?: string | null;
  mealTypes: MealType[];
  /** The diets the recipe qualifies for; see `fitsDiet` for the ones that need no tag. */
  dietTags: string[];
  /** Whether the dish is sweet or savoury (`RecipeTaste`). Left out: no plan of sweet breakfasts takes it for one. */
  taste?: string | null;
  caloriesPerServing: number;
  proteinPerServing: number;
  fatPerServing: number;
  carbsPerServing: number;
  /** The known fibre of the catalogue's foods in a serving, which a diet whose carbohydrate is a ceiling takes off (`countedMacros`). */
  fiberPerServing: number;
  /** Fibre, sugars, salt and saturated fat of a serving, as the rows weigh them (`recipeNutrients`). Left out: none of them is known. */
  nutrients?: NutrientFigures;
  ingredientIds: string[];
  /**
   * What one serving takes of each ingredient, in the ingredient's own unit
   * (grams or millilitres). Left out: the packs of the plan do not see the
   * recipe.
   */
  amounts?: ReadonlyMap<string, number>;
  /** The kinds of protein the recipe counts as (`proteinKindsOf`). Left out: the limits on one kind do not see it. */
  proteinKinds?: readonly ProteinKind[];
  difficulty: 'easy' | 'medium' | 'hard';
  isFavorite: boolean;
  /** The user marked the recipe as one they eat often: it counts on top of being a favourite. */
  eatenOften?: boolean;
  /** The cuisine the recipe belongs to, when it belongs to one. */
  cuisine?: string | null;
  /** Total prep + cook minutes — used by the per-day cook-time budget. */
  totalMinutes: number;
}

/**
 * What one day asks for: its meals and its calorie target, and what the user
 * set for it. Ingredient reuse, variety and the limits are counted across all
 * days of the plan. A day with `skip` gets no meals.
 */
export interface OptimizerDay {
  mealSlots: MealType[];
  dailyCalorieTarget: number;
  /**
   * What the day aims at of protein, fat and carbohydrate, in grams, where it
   * is not its target split as the plan's split splits it: a training or rest
   * day keeps the protein of a usual day (`dayMacros`). The choice of its
   * recipes and their portions go by it.
   */
  macroAim?: Macros;
  /** The most minutes of preparing and cooking a recipe of this day may take. */
  cookTimeBudgetMinutes?: number;
  /** Recipes pinned to slots before the greedy fill (the rest fills around them). */
  lockedSlots?: Array<{ slot: MealType; recipeId: string }>;
  /** Per-day inventory-coverage map (use-up-by); falls back to the plan map. */
  inventoryCoverage?: ReadonlyMap<string, number>;
  /** Produce no meals for this day. */
  skip?: boolean;
  /**
   * Recipes that fill a meal of this day only where the limits leave no
   * other: what the day holds already, when another way to fill it is asked
   * for. They order the choice and rule nothing out.
   */
  avoid?: ReadonlySet<string>;
  /**
   * Meals that are on this day already and stay there. They are not chosen
   * again: `mealSlots` names the meals to fill. They count for the limits of
   * the plan, on the days before them and after, and what they hold is taken
   * from the day's target before the meals to fill are budgeted.
   */
  kept?: KeptMeal[];
}

export interface KeptMeal {
  /** Left out for a meal of the user's own, which is no recipe. */
  recipeId?: string;
  calories: number;
  /** How many servings of the recipe the meal is; one when left out. */
  servings?: number;
  /** The protein, fat and carbohydrate the meal holds, in grams; left out when that is not known. */
  macros?: Macros;
  /** The known fibre of the catalogue's foods in the meal, in grams: none for a meal of the user's own. */
  fiber: number;
  /**
   * What the meal holds of fibre, sugars, salt and saturated fat (`mealLabel`), beside what is held apart. Left out:
   * none of them is known.
   */
  label?: LabelTotals;
  /**
   * A part of the meal held apart from `label`, its energy within `calories`: the topping of a meal, or the whole of what
   * the diary holds of the day, whose parts each say what they know (`heldApart`).
   */
  apart?: HeldApart;
}

export interface OptimizerInput {
  recipes: OptimizerRecipe[];
  /** One descriptor per day (length = plan duration). See {@link OptimizerDay}. */
  days: OptimizerDay[];
  /**
   * The split of a day's energy between protein, fat and carbohydrate that
   * the plan aims at, as shares that add up to one. Omitted: the split plays
   * no part in the choice of recipes.
   */
  macroSplit?: Macros;
  dietType: DietType;
  /**
   * Whether the plan's diet holds a day's carbohydrate in its band (keto, low-carb): a plan made for grams that stand
   * aims at them as they are, carbohydrate under them as far off as over them. Omitted: it does.
   */
  banded?: boolean;
  /**
   * How the day's macros are judged (`Profile.macroKinds`): a least of protein and a most of fat or carbohydrate are
   * held (`kindsHold`), and a direction a kind allows is no distance from the split. Omitted: aims alone.
   */
  kinds?: MacroKinds | null;
  mealPrepFriendly: boolean;
  /**
   * What every breakfast the planner chooses is held to (`breakfastRule` of the plan's settings): sweet, or without
   * meat or fish. Omitted or null: as any other meal.
   */
  breakfasts?: BreakfastRule;
  /**
   * The limits the profile sets on a day's fibre, sugars, salt and saturated fat, in grams: a row of
   * `NUTRIENT_ROWS` keeps to the profile's own where it is set. Omitted or null: where each starts.
   */
  labelLimits?: Partial<LabelLimits>;
  /**
   * Ingredients the user has marked as favourites — recipes containing them
   * receive a small scoring bonus. Empty / omitted disables the bias.
   */
  favoriteIngredientIds?: ReadonlySet<string>;
  /**
   * Ingredients the user would rather not eat. A recipe that holds one fills
   * a meal only where every recipe the limits leave for it holds one: it
   * orders the choice and rules nothing out. Empty or omitted: no part in it.
   */
  dislikedIngredientIds?: ReadonlySet<string>;
  /**
   * Cuisines the user prefers: a recipe of one of them scores a little
   * higher. Empty or omitted: no part in the choice.
   */
  preferredCuisines?: ReadonlySet<string>;
  /**
   * Pantry-coverage map: `recipeId → [0..1]` share of the recipe's
   * required ingredient mass already covered by the profile's inventory.
   * Caller pre-computes this from the inventory snapshot + recipe
   * requirements (the optimiser stays pure / unit-test friendly). Omitted or
   * empty disables the bias — users with an empty pantry see no change.
   */
  inventoryCoverage?: ReadonlyMap<string, number>;
  /**
   * The most days in a row, and the most times in any seven days, that one
   * recipe is eaten, at whichever meal. Omitted: seven of each, which is no
   * limit within a week.
   */
  maxConsecutiveDaysSameMeal?: number;
  maxTimesPerWeekSameMeal?: number;
  /**
   * The most times one recipe may appear in the whole plan, over all days and
   * meals. Omitted: no such limit.
   */
  maxRepeatsPerRecipe?: number;
  /** Whether one recipe may fill two meals of a day. Omitted: in a plan made for cooking ahead, where a dish is cooked for two. */
  twiceADay?: boolean;
  /**
   * For each kind of protein, the most meals of one day and of any seven days
   * that may hold it, over all meals. A number left out, a kind it does not
   * name, or the map omitted: no such limit.
   */
  maxMealsPerKind?: ReadonlyMap<ProteinKind, { perDay?: number; perWeek?: number }>;
  /**
   * The pack of each ingredient whose opened pack does not keep: its size in
   * the ingredient's own unit and the days an opened one keeps. A recipe that
   * takes from a pack the plan has opened and mostly left, while it keeps,
   * scores higher, and one that would open a pack with few of its days left
   * in the plan to be eaten from scores lower (`packs.ts`). Omitted or
   * empty: packs play no part in the choice.
   */
  perishablePacks?: ReadonlyMap<string, Pack>;
  /**
   * The limits that may give way when no recipe is left for a meal inside
   * them. `all` (the default) lets any of them. A limit that may give way
   * does so before one that may not; a plan in which one that may not had to
   * is refused, with what stood in the way.
   */
  allowRelaxations?: ReadonlySet<Relaxation> | 'all';
  /** Changes the deterministic tie-break order so "regenerate" yields a new plan. */
  seed: number;
}

/**
 * A limit that can give way, in the order in which they do: the meals of seven
 * days with the same kind of protein first, then those of one day, then the
 * most a recipe appears in the plan, the day's cooking time, a recipe twice on
 * one day, days in a row, and the times a recipe is eaten in seven days last.
 */
const RELAXATION_ORDER = PLAN_RELAXATIONS;
export type Relaxation = PlanRelaxation;

/** A meal whose recipe is outside limits of the plan, and which. */
export interface RelaxedSlot {
  dayIndex: number;
  slot: MealType;
  gaveWay: Relaxation[];
}

/** What a run had to do to fill the plan, for whoever made it to read. */
interface OptimizerReport {
  /** Meals for which a limit gave way, and which. */
  relaxations: RelaxedSlot[];
  /** Meals for which the diet and the meal left one recipe to choose from. */
  singleCandidate: { dayIndex: number; slot: MealType }[];
}

/** Build a uniform per-day descriptor list (the basic, no-overrides flow). */
export function uniformDays(
  days: number,
  mealSlots: MealType[],
  dailyCalorieTarget: number,
): OptimizerDay[] {
  return Array.from({ length: days }, () => ({ mealSlots, dailyCalorieTarget }));
}

export interface OptimizerAssignment {
  dayIndex: number;
  slot: MealType;
  recipeId: string;
  servings: number;
}

export interface OptimizerResult {
  assignments: OptimizerAssignment[];
  /** 0-1 — share of ingredients that more than one recipe of the plan uses. */
  ingredientReuseScore: number;
  report: OptimizerReport;
}

/** Fraction of daily calories nominally allocated to each meal slot. */
export const SLOT_WEIGHT: Record<MealType, number> = {
  breakfast: 0.25,
  second_breakfast: 0.1,
  lunch: 0.35,
  dinner: 0.3,
  snack: 0.1,
};

export const SCORE_WEIGHTS = {
  calorieFit: 0.45,
  // How near the day comes to the split it aims at. Chosen with
  // `scripts/tune-macro-weight.ts` on a catalogue of 183 recipes: past this
  // weight the days of a plan still come nearer their split, but a week starts
  // to lose recipes faster than it gains.
  macroFit: 1.25,
  reuse: 0.25,
  variety: 0.15,
  favorite: 0.1,
  // On top of `favorite`, for a recipe marked as eaten often: together as much as the pull of the pantry and of a favourite.
  often: 0.1,
  favoriteIngredient: 0.08,
  // As much as a recipe made of favourite ingredients: a lean, not a rule.
  cuisine: 0.08,
  // Weighted equal to favorite (0.10) so a 100%-covered recipe and a
  // favourited recipe weigh comparably. Lower would let day-to-day variety
  // overrule the pantry; higher would risk monotony before the anti-monotony
  // reset triggers.
  inventoryCoverage: 0.1,
  // The pull of what goes off by a day set to use it up (`OptimizerDay.inventoryCoverage`), which that day has in the
  // place of the pantry's. Chosen with `scripts/tune-use-up-weight.ts`: at the pantry's own weight such a day ate that
  // food as seldom as any other, on 14 days of 100 against 13; at this one on 46 (balanced), for 1 more that comes off
  // its split.
  useUp: 0.6,
  complexity: 0.05,
  // What a meal does to the packs of the plan, from -1 to 1. Chosen with
  // `scripts/tune-pack-weight.ts`: at this weight a week leaves about a third
  // fewer packs more than a fifth full where the catalogue gives it a
  // choice, and a day is at most a point further from its split. More weight
  // goes on taking from the split and from the variety of a week.
  packs: 0.15,
  // The nutrients besides the macros, each with its own weight.
  nutrients: NUTRIENT_ROWS,
  // How near the day comes to its protein (`proteinHold`): beside the nutrient rows, which lean from dishes rich in
  // protein, as much as one of them weighs.
  proteinHold: 0.5,
  // How well a keto day keeps its carbohydrate less fibre under its ceiling (`carbHold`): the least weight measured
  // that holds keto days in their band as often as before the nutrient rows had dishes to lean to.
  carbHold: 2,
  // How well a day keeps to the least and the most its kinds set (`kindsHold`): 4 where 8 held all three kinds on 2
  // points more of the days and gave plans a tenth fewer dishes (kinds-tune, 2026-12-03).
  kindsHold: 4,
  // How well a meal keeps each kind of protein limited in seven days to its pace (`kindsPace`). With every kind at two
  // meals a day and ten in seven days, the vegan days short of their protein went from 26.7 to 5.5 % and the
  // vegetarian ones from 6.1 to 2.6 %, the packs used of other diets by up to 3 points fewer and keto days off their
  // split from 0.6 to 2.5 % (`scripts/tune-protein-weights.ts`); twice the weight held about as many to it. At one
  // meal a day and five in seven days it changes nothing: a day's first meal of a kind is never held back.
  kindsPace: 1,
};
export type ScoreWeights = Omit<typeof SCORE_WEIGHTS, 'nutrients'> & {
  nutrients: readonly NutrientRow[];
};

/**
 * The weights of a plan that wastes less (`GeneratePlanRequest.lessWaste`):
 * the packs and the pantry weigh much more. Chosen with
 * `scripts/tune-pack-weight.ts` and `scripts/tune-pantry-weight.ts`: past 0.6
 * the packs used stay near 90 % while the variety of a week keeps falling, and
 * the pantry has to rise with the packs, which alone pull away from it. What
 * they do on each diet is `LESS_WASTE_EFFECT`.
 */
export const LESS_WASTE_WEIGHTS: ScoreWeights = {
  ...SCORE_WEIGHTS,
  packs: 0.6,
  inventoryCoverage: 0.6,
  // Above the packs, which pull a day towards what it opened: 47 days of 100 eat what goes off by them, against 22.
  useUp: 1.1,
};

/**
 * The weights of a plan that wastes nothing (`GeneratePlanRequest.noWaste`):
 * those of `LESS_WASTE_WEIGHTS`, the packs five times as heavy, as the measures
 * behind the level were made with: a meal that takes from an open pack wins
 * over one that does not almost whatever else the two are. So heavy, they
 * leave a day to dishes that open no pack, which hold less protein than those
 * that do: the hold of a day's protein (`proteinHold`) weighs six times as much
 * as in a plan made as ever. On the catalogue of 364 recipes, at 1400 and 2000
 * kcal, against twice as much the days that held less than four fifths of their
 * protein went from 17.1 to 3.1 % of the balanced ones, from 39.5 to 17.6 % of
 * the high-protein ones, from 5.4 to 3.3 % of the vegetarian ones, from 5.4 to
 * 1.5 % of the low-carb ones and from 3.6 to 1.7 % of the vegan ones. It costs
 * two points of the packs used, and on the balanced and keto diets three points
 * more of the days come off their split (`scripts/tune-protein-weights.ts`).
 * Past it more vegetarian and low-carb days come off theirs.
 */
export const NO_WASTE_WEIGHTS: ScoreWeights = {
  ...LESS_WASTE_WEIGHTS,
  packs: 3,
  proteinHold: 3,
  // Beside packs so heavy, 34 days of 100 eat what goes off by them, against 10; more takes further days off their split.
  useUp: 2,
};

/**
 * What a plan that wastes less does against one that does not, on each diet
 * with a split of its own: `LESS_WASTE_WEIGHTS` against `SCORE_WEIGHTS`, its
 * packs closed after the planner (`closePacks`), the rests of packs put into
 * the meals that finish them (`packRests`) and what it freezes of meat and fish
 * and does not eat in the week counting as not used, as `scripts/tune-pantry-weight.ts`
 * measured them on the base catalogue (364 recipes, weeks of 2000 kcal at three
 * to five meals a day, a pantry of eight of the diet's ingredients): the rows
 * "now" and 0.60 of its table, the different recipes of a week as the share
 * they fall by. Measured again whenever the weights, the closing, the rests or
 * the catalogue's figures change; the configuration serves it, so that a
 * client says what the option costs before it is chosen.
 */
export const LESS_WASTE_EFFECT: Record<NamedDiet, LessWasteEffect> = {
  balanced: { pantry: { now: 33, less: 57 }, packs: { now: 79, less: 89 }, fewerRecipes: 19 },
  high_protein: { pantry: { now: 39, less: 56 }, packs: { now: 79, less: 92 }, fewerRecipes: 16 },
  low_carb: { pantry: { now: 57, less: 68 }, packs: { now: 75, less: 91 }, fewerRecipes: 22 },
  vegetarian: { pantry: { now: 43, less: 64 }, packs: { now: 79, less: 91 }, fewerRecipes: 21 },
  vegan: { pantry: { now: 52, less: 68 }, packs: { now: 82, less: 91 }, fewerRecipes: 23 },
  keto: { pantry: { now: 53, less: 57 }, packs: { now: 67, less: 84 }, fewerRecipes: 22 },
  mediterranean: { pantry: { now: 46, less: 69 }, packs: { now: 65, less: 84 }, fewerRecipes: 19 },
};

/**
 * What a plan that wastes nothing does against one that does not, measured as
 * `LESS_WASTE_EFFECT` is: the rows "now" and "no waste" of the same table, at
 * the level `NO_WASTE` (its weights, its days to eat an opened pack within, its
 * repeats, its closing, its rests and its freezer, what is frozen and not eaten
 * in the week counting as not used). `less` is the level's own figure.
 */
export const NO_WASTE_EFFECT: Record<NamedDiet, LessWasteEffect> = {
  balanced: { pantry: { now: 33, less: 40 }, packs: { now: 79, less: 94 }, fewerRecipes: 38 },
  high_protein: { pantry: { now: 39, less: 40 }, packs: { now: 79, less: 95 }, fewerRecipes: 30 },
  low_carb: { pantry: { now: 57, less: 53 }, packs: { now: 75, less: 94 }, fewerRecipes: 39 },
  vegetarian: { pantry: { now: 43, less: 47 }, packs: { now: 79, less: 94 }, fewerRecipes: 42 },
  vegan: { pantry: { now: 52, less: 47 }, packs: { now: 82, less: 93 }, fewerRecipes: 51 },
  keto: { pantry: { now: 53, less: 41 }, packs: { now: 67, less: 88 }, fewerRecipes: 42 },
  mediterranean: { pantry: { now: 46, less: 50 }, packs: { now: 65, less: 93 }, fewerRecipes: 35 },
};

/** A day that is this far from its split, or further, gets nothing for it. */
const MACRO_REACH = 0.5;

export const SERVING_MIN = 0.5;
export const SERVING_MAX = 3;

export class OptimizerError extends Error {
  constructor(
    message: string,
    /**
     * The meal no recipe could fill and the diet it was wanted for, when that is what went wrong; `breakfasts` where it
     * is a breakfast held to a rule of its own (`OptimizerInput.breakfasts`).
     */
    readonly gap?: { slot: MealType; dietType: DietType; breakfasts?: BreakfastRule },
    /**
     * The meals that could only be filled by letting limits give way that may
     * not, with everything that gave way at each, and the limits that may not.
     */
    readonly blocked?: { meals: RelaxedSlot[]; needs: Relaxation[] },
  ) {
    super(message);
  }
}

/** A meal inside this share of its budget, either way, costs nothing. */
const CALORIE_WINDOW = 0.1;
/** A recipe that cannot reach this share of a meal's budget at the largest serving is no candidate for it. */
const MIN_REACH = 0.7;
/** How many draws a plan is tried with before limits are taken to have to give way. */
const ATTEMPTS = 12;

/** Per-slot calorie budgets that sum to the daily target. */
export function slotBudgets(slots: MealType[], dailyTarget: number): Map<MealType, number> {
  const totalWeight = slots.reduce((s, slot) => s + SLOT_WEIGHT[slot], 0);
  const budgets = new Map<MealType, number>();
  for (const slot of slots) {
    budgets.set(slot, (SLOT_WEIGHT[slot] / totalWeight) * dailyTarget);
  }
  return budgets;
}

/** Servings (quarter increments) that bring a recipe closest to a budget. */
export function fitServings(caloriesPerServing: number, budget: number): number {
  if (caloriesPerServing <= 0) return 1;
  const raw = budget / caloriesPerServing;
  const quantised = Math.round(raw * 4) / 4;
  return Math.min(SERVING_MAX, Math.max(SERVING_MIN, quantised));
}

function eligible(
  recipe: OptimizerRecipe,
  slot: MealType,
  dietType: DietType,
  breakfasts: BreakfastRule,
): boolean {
  return (
    recipe.mealTypes.includes(slot) &&
    fitsDiet(recipe.dietTags, dietType) &&
    fitsBreakfast(recipe, slot, breakfasts)
  );
}

/** One meal that was placed: what the limits across the plan are counted from. */
interface Use {
  day: number;
  recipeId: string;
}

/** What a recipe that is on no day of the plan has for meals, and what a kind of protein no meal of the plan holds has for days. */
const NO_USES: readonly Use[] = [];
const NO_DAYS: readonly number[] = [];

/** How many meals of a day hold a kind of protein, and the most that the meals of any seven days that hold the day do. */
interface KindMeals {
  onTheDay: number;
  inSevenDays: number;
}

/**
 * How far one more meal of a kind of protein on `day` keeps to the kind's pace: in each seven days that hold the day,
 * what the limit leaves after the meals of the kind on their other days is shared evenly among the days still to be
 * filled from this one on (`filled`), a meal at the least, and the meals of the kind on this day with this one are
 * held to that share. 1 where they keep to it in all of them, else the part of them the tightest of them allows. A
 * day's first meal of a kind always keeps to it: a second one keeps only where the limit leaves as many for each day
 * to come. Filled day by day, a plan would otherwise take two meals of a kind on each of the first days of a week and
 * leave its last days none, to be filled with dishes of no kind, which hold less protein.
 */
export function kindPace(
  days: readonly number[],
  day: number,
  perWeek: number,
  filled: readonly boolean[],
): number {
  let today = 0;
  for (const d of days) if (d === day) today += 1;
  let pace = 1;
  for (let first = day - 6; first <= day; first += 1) {
    let elsewhere = 0;
    for (const d of days) if (d !== day && d >= first && d <= first + 6) elsewhere += 1;
    let toFill = 0;
    for (let d = day; d <= first + 6 && d < filled.length; d += 1) if (filled[d]) toFill += 1;
    if (toFill > 0)
      pace = Math.min(pace, Math.max(1, (perWeek - elsewhere) / toFill) / (today + 1));
  }
  return Math.max(0, pace);
}

/** `KindMeals` for `day`, from the day of each meal that holds the kind. */
export function kindMealsAround(days: readonly number[], day: number): KindMeals {
  let onTheDay = 0;
  for (const d of days) if (d === day) onTheDay += 1;
  let inSevenDays = 0;
  for (let first = day - 6; first <= day; first += 1) {
    let inThem = 0;
    for (const d of days) if (d >= first && d <= first + 6) inThem += 1;
    inSevenDays = Math.max(inSevenDays, inThem);
  }
  return { onTheDay, inSevenDays };
}

/**
 * Generate a plan. Throws `OptimizerError` when a meal has no recipe for the
 * diet at all (`gap`), or when the plan could only be filled by letting
 * limits give way that may not (`blocked`).
 *
 * Meals are filled one after another, and what one takes narrows what the
 * next may: a run can leave a meal without a recipe inside the limits where
 * other choices would not have. A run in which a limit gave way is therefore
 * tried again with other draws, and of the runs the one stands in which the
 * fewest meals are outside a limit, counting first the limits that may not
 * give way.
 */
export function optimisePlan(
  input: OptimizerInput,
  weights: ScoreWeights = SCORE_WEIGHTS,
): OptimizerResult {
  const mayGiveWay = (kind: Relaxation): boolean => {
    const allowed = input.allowRelaxations ?? 'all';
    return allowed === 'all' || allowed.has(kind);
  };
  const refusedIn = (run: Filled): RelaxedSlot[] =>
    run.report.relaxations.filter((entry) => !entry.gaveWay.every(mayGiveWay));

  let best = fill(input, input.seed, mayGiveWay, weights);
  for (let attempt = 1; attempt < ATTEMPTS && best.report.relaxations.length > 0; attempt += 1) {
    const other = fill(input, input.seed + attempt, mayGiveWay, weights);
    const fewer =
      refusedIn(other).length - refusedIn(best).length ||
      other.report.relaxations.length - best.report.relaxations.length;
    if (fewer < 0) best = other;
  }

  const refused = refusedIn(best);
  if (refused.length > 0) {
    const needs = RELAXATION_ORDER.filter(
      (kind) => !mayGiveWay(kind) && refused.some((entry) => entry.gaveWay.includes(kind)),
    );
    throw new OptimizerError(
      `limits that may not give way would have to: ${needs.join(', ')}`,
      undefined,
      { meals: refused, needs },
    );
  }
  return {
    assignments: best.assignments,
    ingredientReuseScore: reuseScore(best.uses, input.recipes),
    report: best.report,
  };
}

interface Filled {
  assignments: OptimizerAssignment[];
  report: OptimizerReport;
  /** Every meal of the plan that holds a recipe: those that stay and those the run placed. */
  uses: readonly Use[];
}

/** One run over the plan, with the draws of `seed`: every meal filled, whatever had to give way for it. */
function fill(
  input: OptimizerInput,
  seed: number,
  mayGiveWay: (kind: Relaxation) => boolean,
  weights: ScoreWeights,
): Filled {
  const recipeById = new Map(input.recipes.map((r) => [r.id, r]));
  // What the recipes of the plan's diet hold on average of each nutrient a row weighs, for what is not known of one.
  const dietAverages = averageDensities(
    weights.nutrients,
    input.recipes.filter((recipe) => fitsDiet(recipe.dietTags, input.dietType)),
  );
  const assignments: OptimizerAssignment[] = [];
  const report: OptimizerReport = { relaxations: [], singleCandidate: [] };
  const planIngredients = new Set<string>(); // ingredients already "purchased"
  const uses: Use[] = [];
  // The same meals by their recipe: a meal asks about each of some hundreds
  // of recipes, and all but a few of them are on no day of the plan yet.
  const usesByRecipe = new Map<string, Use[]>();
  const usesOf = (recipeId: string): readonly Use[] => usesByRecipe.get(recipeId) ?? NO_USES;
  const useCount = new Map<string, number>();
  // What the meals placed so far take of each ingredient whose pack does not keep, on each day: a dish cooked
  // ahead on the day it is cooked.
  const needsByDay = new Map<string, number[]>();
  const kindDays = new Map<ProteinKind, number[]>(); // kind of protein → the day of each meal placed so far that holds it
  const place = (day: number, recipeId: string, servings: number, cookedOn = day): void => {
    const use = { day, recipeId };
    uses.push(use);
    const mine = usesByRecipe.get(recipeId);
    if (mine) mine.push(use);
    else usesByRecipe.set(recipeId, [use]);
    useCount.set(recipeId, (useCount.get(recipeId) ?? 0) + 1);
    const recipe = recipeById.get(recipeId);
    recipe?.ingredientIds.forEach((id) => planIngredients.add(id));
    for (const [ingredientId, perServing] of recipe?.amounts ?? []) {
      if (!input.perishablePacks?.has(ingredientId)) continue;
      let row = needsByDay.get(ingredientId);
      if (!row) {
        row = Array.from({ length: input.days.length }, () => 0);
        needsByDay.set(ingredientId, row);
      }
      row[cookedOn] = (row[cookedOn] ?? 0) + perServing * servings;
      openedCache.delete(ingredientId);
    }
    for (const kind of recipe?.proteinKinds ?? []) {
      const days = kindDays.get(kind);
      if (days) days.push(day);
      else kindDays.set(kind, [day]);
    }
  };
  // What is open of an ingredient on a day, after the meals of the day placed so far: the packs walked from the
  // first day on. Kept for the day it was asked on until a meal that takes the ingredient is placed.
  const openedCache = new Map<string, Opened | undefined>();
  let openedOnDay = -1;
  const openedOn =
    (day: number) =>
    (ingredientId: string): Opened | undefined => {
      if (openedOnDay !== day) {
        openedCache.clear();
        openedOnDay = day;
      }
      if (openedCache.has(ingredientId)) return openedCache.get(ingredientId);
      const pack = input.perishablePacks?.get(ingredientId);
      const row = needsByDay.get(ingredientId);
      let opened: Opened | undefined;
      if (pack && row)
        for (let d = 0; d <= day && d < row.length; d++)
          if (row[d]! > 0) opened = packStep(opened, row[d]!, pack, d).opened;
      openedCache.set(ingredientId, opened);
      return opened;
    };
  // What the draw adds to a recipe's score is the same at every meal of the run.
  const jitters = new Map<string, number>();
  const jitterOf = (recipe: OptimizerRecipe): number => {
    let jitter = jitters.get(recipe.id);
    if (jitter === undefined) {
      jitter = seededJitter(nameOf(recipe), seed);
      jitters.set(recipe.id, jitter);
    }
    return jitter;
  };
  // What stays in the plan is in it from the start, whichever day it is on.
  input.days.forEach((spec, day) => {
    for (const meal of spec.kept ?? [])
      if (meal.recipeId !== undefined) place(day, meal.recipeId, meal.servings ?? 1);
  });
  // Without a limit of the caller's a recipe may fill a week.
  const limits = {
    consecutive: input.maxConsecutiveDaysSameMeal ?? 7,
    perWeek: input.maxTimesPerWeekSameMeal ?? 7,
    perPlan: input.maxRepeatsPerRecipe,
    twiceADay: input.twiceADay ?? input.mealPrepFriendly,
    perKind: input.maxMealsPerKind,
  };

  const disliked = input.dislikedIngredientIds;
  const holdsDisliked = (recipe: OptimizerRecipe): boolean =>
    disliked !== undefined &&
    disliked.size > 0 &&
    recipe.ingredientIds.some((id) => disliked.has(id));

  // The recipes of a meal are looked up once, however many days ask for them.
  const eligibleBySlot = new Map<MealType, OptimizerRecipe[]>();
  const eligibleFor = (slot: MealType): OptimizerRecipe[] => {
    let found = eligibleBySlot.get(slot);
    if (!found) {
      found = input.recipes.filter((r) =>
        eligible(r, slot, input.dietType, input.breakfasts ?? null),
      );
      eligibleBySlot.set(slot, found);
    }
    return found;
  };

  // The days the run fills: a pack that a meal opens can be used on those that come after the meal's own.
  const filled = input.days.map((spec) => !spec.skip && spec.mealSlots.length > 0);

  // The kinds of protein limited in seven days, each with its limit, kept to their pace (`kindsPace`).
  const weekly = new Map<ProteinKind, number>();
  for (const [kind, limit] of input.maxMealsPerKind ?? [])
    if (limit.perWeek !== undefined) weekly.set(kind, limit.perWeek);
  /** `PickContext.paceOf` for a meal of `day` as the plan stands: each kind counted once for all the recipes. */
  const paceOn = (day: number): PickContext['paceOf'] => {
    if (weekly.size === 0) return undefined;
    const counted = new Map<ProteinKind, number>();
    return (kind) => {
      const perWeek = weekly.get(kind);
      if (perWeek === undefined) return undefined;
      let pace = counted.get(kind);
      if (pace === undefined) {
        pace = kindPace(kindDays.get(kind) ?? NO_DAYS, day, perWeek, filled);
        counted.set(kind, pace);
      }
      return pace;
    };
  };

  // Cooking ahead: the days the run fills go in twos, meal by meal. A dish is
  // cooked on the first day of two, the same meal of the second is that dish
  // again, and the day after begins two more. A day the run does not fill pairs
  // with none: a day made again by itself gets other meals, as it was asked.
  // `cooking` holds, for each meal, the last dish it had, its day, and whether
  // that day was the first of two.
  const cooking = new Map<MealType, { day: number; recipeId: string; first: boolean }>();
  const cook = (slot: MealType, day: number, recipeId: string): void => {
    const before = cooking.get(slot);
    const second =
      before !== undefined &&
      before.first &&
      before.day === day - 1 &&
      before.recipeId === recipeId;
    cooking.set(slot, { day, recipeId, first: !second });
  };
  /** The dish the meal had the day before as the first of two days: what it is again today. */
  const cookedTheDayBefore = (slot: MealType, day: number): string | undefined => {
    const before = cooking.get(slot);
    return before !== undefined && before.first && before.day === day - 1
      ? before.recipeId
      : undefined;
  };
  /** Whether the meal is filled again tomorrow by this run, so that a dish begun today has its second day. */
  const filledTomorrow = (slot: MealType, day: number): boolean => {
    const next = input.days[day + 1];
    return (
      next !== undefined &&
      !next.skip &&
      next.mealSlots.includes(slot) &&
      !(next.lockedSlots ?? []).some((lock) => lock.slot === slot)
    );
  };
  /** Whether a recipe on this meal today could be on it again tomorrow, inside every limit. */
  const forTwoDays = (recipe: OptimizerRecipe, day: number): boolean => {
    const today: Use = { day, recipeId: recipe.id };
    return (
      broken(recipe, {
        day: day + 1,
        usesOf: (recipeId) =>
          recipeId === recipe.id ? [...usesOf(recipeId), today] : usesOf(recipeId),
        useCount: new Map([[recipe.id, (useCount.get(recipe.id) ?? 0) + 1]]),
        mealsOfKind: (kind) => {
          const days = kindDays.get(kind) ?? NO_DAYS;
          return kindMealsAround(
            recipe.proteinKinds?.includes(kind) ? [...days, day] : days,
            day + 1,
          );
        },
        limits,
        cookTimeBudget: input.days[day + 1]?.cookTimeBudgetMinutes,
      }).length === 0
    );
  };

  for (let day = 0; day < input.days.length; day++) {
    const spec = input.days[day]!;
    if (spec.skip) continue;
    const daysToCome = filled.slice(day + 1).filter(Boolean).length;

    const coverage = spec.inventoryCoverage ?? input.inventoryCoverage;
    const ofTheDay = spec.inventoryCoverage
      ? { ...weights, inventoryCoverage: weights.useUp }
      : weights;
    const lockedBySlot = new Map(
      (spec.lockedSlots ?? []).map((l) => [l.slot, l.recipeId] as const),
    );
    // Locked meals first, so that the rest of the day is planned around them;
    // the snack last, so that it takes what the day has left.
    const open = spec.mealSlots.filter((slot) => !lockedBySlot.has(slot));
    const order = [
      ...spec.mealSlots.filter((slot) => lockedBySlot.has(slot)),
      ...open.filter((slot) => slot !== 'snack'),
      ...open.filter((slot) => slot === 'snack'),
    ];

    let left =
      spec.dailyCalorieTarget - (spec.kept ?? []).reduce((sum, meal) => sum + meal.calories, 0);
    // What the day holds so far of protein, fat and carbohydrate, and of the fibre its diet may take off, in grams.
    const dayMacros: Macros = { protein: 0, fat: 0, carbs: 0 };
    const dayFiber = { grams: 0 };
    const hold = (macros: Macros, fiber: number, servings: number): void => {
      dayMacros.protein += macros.protein * servings;
      dayMacros.fat += macros.fat * servings;
      dayMacros.carbs += macros.carbs * servings;
      dayFiber.grams += fiber * servings;
    };
    for (const meal of spec.kept ?? []) if (meal.macros) hold(meal.macros, meal.fiber, 1);
    // What the day holds so far of the nutrients the rows weigh, and of energy, and what each row keeps it to.
    const dayNutrients = noDayNutrients();
    const dayKcal = { kcal: 0 };
    // The protein the day aims at, and the energy of the day so far whose protein is known: a meal of one's own
    // without its macros counts as holding what the day aims at.
    const proteinAim =
      spec.macroAim?.protein ??
      (input.macroSplit
        ? (input.macroSplit.protein * spec.dailyCalorieTarget) / KCAL_PER_GRAM.protein
        : 0);
    const proteinKcal = { kcal: 0 };
    for (const meal of spec.kept ?? []) if (meal.macros) proteinKcal.kcal += meal.calories;
    // What the day aims at of each macro, as its kinds are held to it (`kindsHold`).
    const dayAim =
      spec.macroAim ??
      (input.macroSplit
        ? {
            protein: (input.macroSplit.protein * spec.dailyCalorieTarget) / KCAL_PER_GRAM.protein,
            fat: (input.macroSplit.fat * spec.dailyCalorieTarget) / KCAL_PER_GRAM.fat,
            carbs: (input.macroSplit.carbs * spec.dailyCalorieTarget) / KCAL_PER_GRAM.carbs,
          }
        : undefined);
    for (const meal of spec.kept ?? []) {
      const share =
        meal.recipeId !== undefined ? recipeById.get(meal.recipeId)?.nutrients : undefined;
      // What is held apart counts by itself, and the label the rest of the meal's energy.
      const apart = meal.apart;
      holdNutrients(
        dayNutrients,
        keptNutrients(meal.label, share),
        Math.max(0, meal.calories - (apart?.calories ?? 0)),
        1,
      );
      if (apart)
        for (const nutrient of Object.keys(apart.grams) as (keyof HeldApart['grams'])[]) {
          dayNutrients[nutrient].grams += apart.grams[nutrient];
          dayNutrients[nutrient].unknownKcal += apart.unknownKcal[nutrient];
        }
      dayKcal.kcal += meal.calories;
    }
    const nutrientRows = dayRows(
      weights.nutrients,
      spec.dailyCalorieTarget,
      input.labelLimits,
      dietAverages,
    );
    for (const [index, slot] of order.entries()) {
      // What is left of the day, shared among the meals still to come by their weights.
      const toCome = order.slice(index);
      const budget =
        Math.max(0, left) *
        (SLOT_WEIGHT[slot] / toCome.reduce((sum, other) => sum + SLOT_WEIGHT[other], 0));

      let recipe: OptimizerRecipe;
      // A dish cooked the day before for this meal takes its ingredients on that day.
      let cookedOn = day;
      const lockedId = lockedBySlot.get(slot);
      if (lockedId !== undefined) {
        const locked = recipeById.get(lockedId);
        if (!locked) throw new OptimizerError(`locked recipe ${lockedId} not in candidate set`);
        recipe = locked;
      } else {
        const candidates = eligibleFor(slot);
        if (candidates.length === 0) {
          throw new OptimizerError(`no eligible recipe for ${slot} (diet ${input.dietType})`, {
            slot,
            dietType: input.dietType,
            ...(slot === 'breakfast' && input.breakfasts ? { breakfasts: input.breakfasts } : {}),
          });
        }
        if (candidates.length === 1) report.singleCandidate.push({ dayIndex: day, slot });
        const pool = withinLimits(candidates, {
          day,
          usesOf,
          useCount,
          kindDays,
          limits,
          cookTimeBudget: spec.cookTimeBudgetMinutes,
          mayGiveWay,
        });
        // Of the recipes the limits leave, those the day is to do without
        // come after every other.
        const others = spec.avoid
          ? pool.recipes.filter((r) => !spec.avoid!.has(r.id))
          : pool.recipes;
        const offered = others.length > 0 ? others : pool.recipes;
        // Of those, the ones that hold nothing the user would rather not eat
        // come before any that does, however well the others score.
        const welcome = offered.filter((r) => !holdsDisliked(r));
        const liked = welcome.length > 0 ? welcome : offered;
        // Of those, one that stays far under the budget even at the largest
        // serving is left out, unless nothing else is there. Lunch, the day's
        // main meal, takes a dish that reaches its whole budget where there is
        // one: what it cannot hold would go to dinner, the meal after it.
        const reaching = liked.filter(
          (r) => r.caloriesPerServing * SERVING_MAX >= MIN_REACH * budget,
        );
        const whole =
          slot === 'lunch'
            ? reaching.filter((r) => r.caloriesPerServing * SERVING_MAX >= budget)
            : [];
        const choosable = whole.length > 0 ? whole : reaching.length > 0 ? reaching : liked;
        // In a plan made for cooking ahead the second day of two is the dish of
        // the first, where the limits leave it. A first day takes another dish
        // than the meal had the day before, and of those one that could be on
        // the meal tomorrow as well, where there are any.
        const again = input.mealPrepFriendly ? cookedTheDayBefore(slot, day) : undefined;
        const repeated = again !== undefined ? liked.find((r) => r.id === again) : undefined;
        const yesterday =
          input.mealPrepFriendly && repeated === undefined ? cooking.get(slot) : undefined;
        const another =
          yesterday !== undefined && yesterday.day === day - 1
            ? choosable.filter((r) => r.id !== yesterday.recipeId)
            : [];
        const fresh = another.length > 0 ? another : choosable;
        const lasting =
          input.mealPrepFriendly && repeated === undefined && filledTomorrow(slot, day)
            ? fresh.filter((r) => forTwoDays(r, day))
            : [];
        recipe =
          repeated ??
          pickBest(lasting.length > 0 ? lasting : fresh, {
            budget,
            day,
            planIngredients,
            usesOf,
            packs: input.perishablePacks,
            daysToCome,
            opened: openedOn(day),
            dayMacros,
            dayFiber: dayFiber.grams,
            dayNutrients,
            dayKcal: dayKcal.kcal,
            nutrientRows,
            proteinAim,
            proteinKcal: proteinKcal.kcal,
            macroSplit: (spec.macroAim && energyShares(spec.macroAim)) ?? input.macroSplit,
            dietType: input.dietType,
            banded: input.banded ?? true,
            kinds: input.kinds ?? null,
            dayAim,
            dayTarget: spec.dailyCalorieTarget,
            laterKcal: Math.max(0, left - budget),
            weights: ofTheDay,
            mealPrepFriendly: input.mealPrepFriendly,
            favoriteIngredientIds: input.favoriteIngredientIds,
            preferredCuisines: input.preferredCuisines,
            inventoryCoverage: coverage,
            paceOf: paceOn(day),
            jitterOf,
          });
        if (repeated !== undefined) cookedOn = day - 1;
        const gaveWay = pool.outside(recipe);
        if (gaveWay.length > 0)
          report.relaxations.push({ dayIndex: day, slot, gaveWay: [...gaveWay] });
      }

      const servings = fitServings(recipe.caloriesPerServing, budget);
      assignments.push({ dayIndex: day, slot, recipeId: recipe.id, servings });
      left -= recipe.caloriesPerServing * servings;
      hold(
        {
          protein: recipe.proteinPerServing,
          fat: recipe.fatPerServing,
          carbs: recipe.carbsPerServing,
        },
        recipe.fiberPerServing,
        servings,
      );
      holdNutrients(dayNutrients, recipe.nutrients, recipe.caloriesPerServing * servings, servings);
      dayKcal.kcal += recipe.caloriesPerServing * servings;
      proteinKcal.kcal += recipe.caloriesPerServing * servings;
      place(day, recipe.id, servings, cookedOn);
      if (input.mealPrepFriendly) cook(slot, day, recipe.id);
    }
  }

  // In the order of the day's meals, whatever order they were filled in.
  const position = (a: OptimizerAssignment) => input.days[a.dayIndex]!.mealSlots.indexOf(a.slot);
  assignments.sort((a, b) => a.dayIndex - b.dayIndex || position(a) - position(b));
  return { assignments, report, uses };
}

/** The limits a recipe would break if it were placed at this meal. */
function broken(
  recipe: Pick<OptimizerRecipe, 'id' | 'totalMinutes' | 'proteinKinds'>,
  at: {
    day: number;
    /** The meals of the plan so far that hold a recipe. */
    usesOf: (recipeId: string) => readonly Use[];
    useCount: ReadonlyMap<string, number>;
    /** The meals of the plan so far around this one that hold a kind of protein. */
    mealsOfKind: (kind: ProteinKind) => KindMeals;
    limits: {
      consecutive: number;
      perWeek: number;
      perPlan?: number;
      twiceADay: boolean;
      perKind?: ReadonlyMap<ProteinKind, { perDay?: number; perWeek?: number }>;
    };
    cookTimeBudget?: number;
  },
): readonly Relaxation[] {
  const { day, limits } = at;
  const mine = at.usesOf(recipe.id);
  let out = WITHIN_EVERY_LIMIT;
  if (limits.perPlan !== undefined && (at.useCount.get(recipe.id) ?? 0) >= limits.perPlan)
    out = outside(out, 'variety_floor');
  if (at.cookTimeBudget != null && recipe.totalMinutes > at.cookTimeBudget)
    out = outside(out, 'cook_time');
  // With this meal the recipe is on one day in a row and once in seven days, and on more where the plan holds it already.
  let streak = 1;
  let mostInSevenDays = 1;
  if (mine.length > 0) {
    const on = (d: number): boolean => mine.some((use) => use.day === d);
    if (!limits.twiceADay && on(day)) out = outside(out, 'same_day');
    // The days in a row around this one, before it and after, on each of which the recipe is eaten at some meal.
    for (let d = day - 1; on(d); d--) streak += 1;
    for (let d = day + 1; on(d); d++) streak += 1;
    // Every seven days that hold this one, over all meals.
    for (let first = day - 6; first <= day; first += 1) {
      let times = 1;
      for (const use of mine) if (use.day >= first && use.day <= first + 6) times += 1;
      mostInSevenDays = Math.max(mostInSevenDays, times);
    }
  }
  if (streak > limits.consecutive) out = outside(out, 'consecutive_days');
  if (mostInSevenDays > limits.perWeek) out = outside(out, 'weekly_cap');
  // For each kind of protein of the recipe: the meals of the day and of the seven days around it that hold the kind, and this meal on top.
  const { perKind } = limits;
  if (perKind !== undefined && recipe.proteinKinds) {
    let overInSevenDays = false;
    let overOnTheDay = false;
    for (const kind of recipe.proteinKinds) {
      const limit = perKind.get(kind);
      if (limit === undefined) continue;
      const meals = at.mealsOfKind(kind);
      // Over in some seven days is over in the seven days that hold the most.
      if (limit.perWeek !== undefined && meals.inSevenDays + 1 > limit.perWeek)
        overInSevenDays = true;
      if (limit.perDay !== undefined && meals.onTheDay + 1 > limit.perDay) overOnTheDay = true;
    }
    if (overInSevenDays) out = outside(out, 'ingredient_cap');
    if (overOnTheDay) out = outside(out, 'kind_same_day');
  }
  return out;
}

export { broken as limitsBroken };

/** What a recipe inside every limit breaks: the same list for all of them, which nobody adds to. */
const WITHIN_EVERY_LIMIT: readonly Relaxation[] = [];

/** `broken` with one more limit: a list of its own from the first on. */
function outside(broken: readonly Relaxation[], kind: Relaxation): readonly Relaxation[] {
  return broken === WITHIN_EVERY_LIMIT ? [kind] : [...broken, kind];
}

/**
 * The recipes that may fill a meal: those inside every limit, or, when there
 * are none, those that are outside the least. Limits are weighed in the fixed
 * order: a recipe outside a later limit is worse than one outside any number
 * of earlier ones, and of two that differ only in earlier limits the one
 * outside fewer is better. Limits that may give way do so before any that may
 * not. Of the recipes that are equally far outside, only the least used so
 * far. `outside` says which limits a recipe is outside.
 */
function withinLimits(
  candidates: OptimizerRecipe[],
  where: Omit<Parameters<typeof broken>[1], 'mealsOfKind'> & {
    kindDays: ReadonlyMap<ProteinKind, readonly number[]>;
    mayGiveWay: (kind: Relaxation) => boolean;
  },
): { recipes: OptimizerRecipe[]; outside: (recipe: OptimizerRecipe) => readonly Relaxation[] } {
  // The plan does not change while a meal is chosen: the meals around the day that hold a kind of protein are
  // counted once for all the recipes of the kind, and what a recipe breaks is the same asked twice.
  const counted = new Map<ProteinKind, KindMeals>();
  const mealsOfKind = (kind: ProteinKind): KindMeals => {
    let found = counted.get(kind);
    if (found === undefined) {
      found = kindMealsAround(where.kindDays.get(kind) ?? NO_DAYS, where.day);
      counted.set(kind, found);
    }
    return found;
  };
  const at = { ...where, mealsOfKind };
  // What each candidate breaks, in the order of the candidates.
  const breaks = candidates.map((recipe) => broken(recipe, at));
  const brokenBy = (recipe: OptimizerRecipe): readonly Relaxation[] => broken(recipe, at);
  const inside = candidates.filter((_, index) => breaks[index]!.length === 0);
  if (inside.length > 0) return { recipes: inside, outside: brokenBy };

  const some = candidates.map((recipe, index) => ({ recipe, breaks: breaks[index]! }));
  const permitted = some.filter((candidate) => candidate.breaks.every(at.mayGiveWay));
  const pool = permitted.length > 0 ? permitted : some;
  // One bit for each limit, the later the limit the higher the bit: the smaller number is the less far outside.
  const weight = (candidate: (typeof some)[number]): number =>
    candidate.breaks.reduce((bits, kind) => bits | (1 << RELAXATION_ORDER.indexOf(kind)), 0);
  const least = Math.min(...pool.map(weight));
  return {
    recipes: leastUsed(
      pool.filter((candidate) => weight(candidate) === least).map((candidate) => candidate.recipe),
      at.useCount,
    ),
    outside: brokenBy,
  };
}

function leastUsed(
  recipes: OptimizerRecipe[],
  useCount: ReadonlyMap<string, number>,
): OptimizerRecipe[] {
  const fewest = Math.min(...recipes.map((recipe) => useCount.get(recipe.id) ?? 0));
  return recipes.filter((recipe) => (useCount.get(recipe.id) ?? 0) === fewest);
}

interface PickContext {
  budget: number;
  day: number;
  planIngredients: Set<string>;
  /** The meals of the plan so far that hold a recipe: those that stay and those already placed. */
  usesOf: (recipeId: string) => readonly Use[];
  /** The pack of each ingredient whose opened pack does not keep, what is open of an ingredient when the meal is eaten, and the days still to be filled after this one. */
  packs?: ReadonlyMap<string, Pack>;
  opened?: (ingredientId: string) => Opened | undefined;
  daysToCome?: number;
  /** What the meals of the day hold so far, in grams. */
  dayMacros: Macros;
  /** The fibre of the day so far that its diet may take off its carbohydrate (`countedMacros`), in grams. */
  dayFiber: number;
  /** What the day holds so far of the nutrients the rows weigh, its energy so far, and what the rows keep it to. */
  dayNutrients: DayNutrients;
  dayKcal: number;
  nutrientRows: DayRows;
  /** The protein the day aims at, in grams (nothing where the plan aims at no split), and the energy of the day so far whose protein is known. */
  proteinAim: number;
  proteinKcal: number;
  macroSplit?: Macros;
  /** The plan's diet, by which a day is near its split or not (`dayDistance`). */
  dietType: DietType;
  /** Whether the diet's band of carbohydrate holds (`OptimizerInput.banded`). */
  banded: boolean;
  /** How the day's macros are judged (`OptimizerInput.kinds`); null for aims alone. */
  kinds: MacroKinds | null;
  /** What the day aims at of each macro, in grams (nothing where the plan aims at no split), its calories, and the energy its meals after this one are to hold. */
  dayAim?: Macros;
  dayTarget: number;
  laterKcal: number;
  weights: ScoreWeights;
  mealPrepFriendly: boolean;
  favoriteIngredientIds?: ReadonlySet<string>;
  preferredCuisines?: ReadonlySet<string>;
  inventoryCoverage?: ReadonlyMap<string, number>;
  /** How far a meal of a kind of protein limited in seven days keeps the kind to its pace (`kindPace`); absent where no kind is. */
  paceOf?: (kind: ProteinKind) => number | undefined;
  /** What the draw of the run adds to a recipe's score, so that another draw gives another plan. */
  jitterOf: (recipe: OptimizerRecipe) => number;
}

function pickBest(candidates: OptimizerRecipe[], ctx: PickContext): OptimizerRecipe {
  let best: OptimizerRecipe | null = null;
  let bestScore = -Infinity;
  for (const recipe of candidates) {
    // Seed jitter lets "regenerate" explore alternative near-optimal plans
    // without breaking determinism for a fixed seed.
    const score = scoreRecipe(recipe, ctx) + ctx.jitterOf(recipe);
    if (
      score > bestScore ||
      (score === bestScore && best !== null && nameOf(recipe) < nameOf(best))
    ) {
      best = recipe;
      bestScore = score;
    }
  }
  return best!;
}

/** What a recipe is known by on every instance: its slug, or its id where it has none. */
const nameOf = (recipe: OptimizerRecipe): string => recipe.slug ?? recipe.id;

/** Deterministic pseudo-random offset in [0, 0.12) from (name, seed), all in 32-bit integers. */
export function seededJitter(name: string, seed: number): number {
  let h = (seed | 0) ^ 0x9e3779b9;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 0x01000193);
  // The finishing steps of a 32-bit mix: every bit of the seed and of the name reaches every bit of the result.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return ((h >>> 0) / 0x1_0000_0000) * 0.12;
}

/**
 * How well a meal of `calories` fits its budget, from 1 (inside the window:
 * no cost at all) down to 0 (as far off as the budget is large).
 */
export function calorieFit(calories: number, budget: number): number {
  if (budget <= 0) return 0;
  const off = Math.abs(calories - budget) / budget;
  return 1 - Math.min(1, Math.max(0, off - CALORIE_WINDOW) / (1 - CALORIE_WINDOW));
}

/** Multi-factor score in [0, 1]. */
function scoreRecipe(recipe: OptimizerRecipe, ctx: PickContext): number {
  const servings = fitServings(recipe.caloriesPerServing, ctx.budget);
  const fit = calorieFit(recipe.caloriesPerServing * servings, ctx.budget);

  // A recipe that's already been picked contributes nothing new to the
  // shopping list, so its reuse score should not reward re-picking it. Without
  // this, the first pick at a slot dominates the whole plan because all its
  // ingredients are in `planIngredients` thanks to itself → reuse = 1.0.
  const mine = ctx.usesOf(recipe.id);
  let reuse = 0;
  if (recipe.ingredientIds.length > 0 && mine.length === 0) {
    let inThePlan = 0;
    for (const id of recipe.ingredientIds) if (ctx.planIngredients.has(id)) inThePlan += 1;
    reuse = inThePlan / recipe.ingredientIds.length;
  }

  // A recipe eaten on a day near this one is discouraged, the more the nearer,
  // whether that day is before or after; the limits above are what forbids.
  let variety = 1;
  if (mine.length > 0) {
    let nearest = Infinity;
    for (const use of mine) nearest = Math.min(nearest, Math.abs(ctx.day - use.day));
    variety = 1 - 1 / (nearest + 1);
  }

  const favorite = recipe.isFavorite ? 1 : 0;
  const often = recipe.eatenOften ? 1 : 0;

  const favIngs = ctx.favoriteIngredientIds;
  const favoriteIngredient =
    !favIngs || favIngs.size === 0 || recipe.ingredientIds.length === 0
      ? 0
      : recipe.ingredientIds.filter((id) => favIngs.has(id)).length / recipe.ingredientIds.length;

  const preferredCuisine = leansTo(ctx.preferredCuisines, recipe.cuisine) ? 1 : 0;

  const complexityPenalty =
    ctx.mealPrepFriendly && recipe.difficulty === 'hard'
      ? 1
      : recipe.difficulty === 'hard'
        ? 0.4
        : 0;

  // Pantry coverage. Pre-computed by the caller; omitted/empty map → 0.
  const inventoryCoverage = ctx.inventoryCoverage?.get(recipe.id) ?? 0;

  // What the meal would do to the packs of the plan as it stands: nothing,
  // when none of what it takes comes in a pack that does not keep.
  let packs = 0;
  if (ctx.packs && ctx.packs.size > 0 && ctx.opened && recipe.amounts) {
    let takesFromAPack = false;
    for (const ingredientId of recipe.amounts.keys()) {
      if (ctx.packs.has(ingredientId)) {
        takesFromAPack = true;
        break;
      }
    }
    if (takesFromAPack)
      packs = packPull(
        recipe.amounts,
        ctx.opened,
        ctx.packs,
        ctx.day,
        ctx.daysToCome ?? 0,
        servings,
      );
  }

  const { weights } = ctx;
  const calories = recipe.caloriesPerServing * servings;
  const nutrients = nutrientsFit(
    weights.nutrients,
    ctx.nutrientRows,
    ctx.dayNutrients,
    { figures: recipe.nutrients, calories, factor: servings },
    ctx.dayKcal + calories,
  );
  return (
    weights.calorieFit * fit +
    weights.macroFit * macroFit(recipe, servings, ctx) +
    nutrients +
    weights.proteinHold * proteinHold(recipe, servings, ctx) +
    weights.carbHold * carbHold(recipe, servings, ctx) +
    weights.kindsHold * kindsHold(recipe, servings, ctx) +
    weights.kindsPace * kindsPace(recipe, ctx) +
    weights.reuse * reuse +
    weights.variety * variety +
    weights.favorite * favorite +
    weights.often * often +
    weights.favoriteIngredient * favoriteIngredient +
    weights.cuisine * preferredCuisine +
    weights.inventoryCoverage * inventoryCoverage +
    weights.packs * packs -
    weights.complexity * complexityPenalty
  );
}

/**
 * How near the day would be to the split it aims at with this meal on it,
 * from 1 (on it) down to 0 (`MACRO_REACH` away or further), as its diet
 * measures it: on a diet whose carbohydrate is a ceiling, a day under it is
 * near by its protein alone. It looks at the day so far and the meal
 * together, so a meal can make up for the ones before it. Nothing where the
 * plan aims at no split.
 */
function macroFit(
  recipe: OptimizerRecipe,
  servings: number,
  ctx: Pick<PickContext, 'dayMacros' | 'dayFiber' | 'macroSplit' | 'dietType' | 'banded' | 'kinds'>,
): number {
  if (!ctx.macroSplit) return 0;
  const shares = countedShares(
    countedMacros(
      ctx.dietType,
      {
        protein: ctx.dayMacros.protein + recipe.proteinPerServing * servings,
        fat: ctx.dayMacros.fat + recipe.fatPerServing * servings,
        carbs: ctx.dayMacros.carbs + recipe.carbsPerServing * servings,
      },
      ctx.dayFiber + recipe.fiberPerServing * servings,
    ),
  );
  if (!shares) return 0;
  // Grams that stand are aimed at as they are; a diet's band lets carbohydrate under its ceiling be; a kind lets its
  // own direction be.
  const distance = dayDistance(
    shares,
    ctx.macroSplit,
    { diet: ctx.dietType, kinds: ctx.kinds, banded: ctx.banded },
    KINDS_PULL,
  );
  return 1 - Math.min(1, distance / MACRO_REACH);
}

/**
 * How near the day so far with this meal on it comes to the protein it aims at, as a row of `NUTRIENT_ROWS` comes to a
 * least: held to the share of the day's protein that the energy of its meals of known protein is of its target, 1
 * where it holds as much or more, else the share it holds. The nutrient rows lean from dishes rich in protein, which
 * tend to hold more salt and less fibre: with the rows alone, the days of a high-protein plan a fifth short of their
 * protein went from 8 to 13 % at 2000 kcal; with this at half a point, to 1 % (`scripts/tune-nutrient-weights.ts`).
 * Nothing where the plan aims at no split.
 */
function proteinHold(
  recipe: OptimizerRecipe,
  servings: number,
  ctx: Pick<PickContext, 'dayMacros' | 'proteinAim' | 'proteinKcal' | 'nutrientRows'>,
): number {
  const target = ctx.nutrientRows.target;
  if (ctx.proteinAim <= 0 || target <= 0) return 0;
  const wanted =
    (ctx.proteinAim * (ctx.proteinKcal + recipe.caloriesPerServing * servings)) / target;
  if (wanted <= 0) return 0;
  return Math.min(1, (ctx.dayMacros.protein + recipe.proteinPerServing * servings) / wanted);
}

/**
 * How well the meal keeps the kinds of protein limited in seven days to their pace: 1 for a recipe of none of them,
 * else the least of `kindPace` among its kinds that are. Nothing where no kind of protein is limited in seven days.
 */
function kindsPace(
  recipe: Pick<OptimizerRecipe, 'proteinKinds'>,
  ctx: Pick<PickContext, 'paceOf'>,
): number {
  const { paceOf } = ctx;
  if (!paceOf) return 0;
  let pace = 1;
  for (const kind of recipe.proteinKinds ?? []) pace = Math.min(pace, paceOf(kind) ?? 1);
  return pace;
}

/**
 * How well the day so far with this meal on it keeps under the ceiling of a diet whose carbohydrate is a ceiling
 * and nothing else (keto), as a row of `NUTRIENT_ROWS` keeps to a most: 1 where the day's carbohydrate less fibre is
 * at most the ceiling's share of its energy, else the ceiling's share of what it holds. The keto tag lets a dish hold
 * up to twice the day's ceiling, and the nutrient rows lean to such dishes for their fibre: without this, `macroFit`
 * barely tells a day at 7 % from one at 5 %. On the base of 238 recipes at 2000 kcal, beside the rows, keto days in
 * their band went from 73 % to 98 % with this at two points (64 to 99 % at 1400 kcal, 82 to 98 % at 2800), the
 * fibre of a day from 26.9 to 25.1 g and the different recipes of a week from 24.2 to 23.9
 * (`scripts/tune-nutrient-weights.ts`). Nothing on any other diet, where the plan aims at no split, or for a plan made for
 * grams that stand, which aims at them as they are.
 */
function carbHold(
  recipe: OptimizerRecipe,
  servings: number,
  ctx: Pick<PickContext, 'dayMacros' | 'dayFiber' | 'macroSplit' | 'dietType' | 'banded'>,
): number {
  if (!ctx.macroSplit || !ctx.banded || carbFloor(ctx.dietType) !== 0) return 0;
  const shares = countedShares(
    countedMacros(
      ctx.dietType,
      {
        protein: ctx.dayMacros.protein + recipe.proteinPerServing * servings,
        fat: ctx.dayMacros.fat + recipe.fatPerServing * servings,
        carbs: ctx.dayMacros.carbs + recipe.carbsPerServing * servings,
      },
      ctx.dayFiber + recipe.fiberPerServing * servings,
    ),
  );
  if (!shares || shares.carbs <= ctx.macroSplit.carbs) return 1;
  return ctx.macroSplit.carbs / shares.carbs;
}

/**
 * How well the day keeps to what its kinds set (`MacroKinds`) with this meal on it, as `carbHold` keeps keto's ceiling:
 * protein at least its aim, fat and carbohydrate at most theirs, in grams of the whole day as a judge counts them. The
 * day is what it holds so far with this meal, the meals still to come counted at the split for the energy they are to
 * hold, and a meal of one's own that says nothing of its macros counted at the split as well. So while the day is short
 * of its target this holds its shares, and on its last meal, or once it is over its calories, its grams: a share just
 * under a ceiling on a day a little over its target is over it in grams. 1 where every one of them holds, falling
 * steeply with the part of its aim the worst of them is past it (`KINDS_STEEPNESS`). A band rules carbohydrate on a
 * diet's targets, where `carbHold` holds it. Nothing without kinds, with aims alone, or where the plan aims at no split.
 */
function kindsHold(
  recipe: OptimizerRecipe,
  servings: number,
  ctx: Pick<
    PickContext,
    | 'dayMacros'
    | 'dayFiber'
    | 'dayKcal'
    | 'proteinKcal'
    | 'macroSplit'
    | 'dietType'
    | 'banded'
    | 'kinds'
    | 'dayAim'
    | 'dayTarget'
    | 'laterKcal'
  >,
): number {
  const { kinds, macroSplit, dayAim } = ctx;
  if (!macroSplit || !dayAim || !kinds) return 0;
  const bandRulesCarbs = ctx.banded && carbFloor(ctx.dietType) !== null;
  const least = kinds.protein === 'least';
  const mosts = (['fat', 'carbs'] as const).filter(
    (macro) => kinds[macro] === 'most' && !(macro === 'carbs' && bandRulesCarbs),
  );
  if (!least && mosts.length === 0) return 0;
  const counted = countedMacros(
    ctx.dietType,
    {
      protein: ctx.dayMacros.protein + recipe.proteinPerServing * servings,
      fat: ctx.dayMacros.fat + recipe.fatPerServing * servings,
      carbs: ctx.dayMacros.carbs + recipe.carbsPerServing * servings,
    },
    ctx.dayFiber + recipe.fiberPerServing * servings,
  );
  // The energy counted at the split: what is still to come, and the meals of one's own that say nothing of their macros.
  const atSplit = ctx.laterKcal + Math.max(0, ctx.dayKcal - ctx.proteinKcal);
  // The day's portions are sized to its target afterwards (`sizeDay`): what it holds comes to the target's energy.
  const sized =
    ctx.dayTarget / Math.max(1, ctx.dayKcal + recipe.caloriesPerServing * servings + ctx.laterKcal);
  const day = (macro: keyof Macros): number =>
    sized * (counted[macro] + (atSplit * macroSplit[macro]) / KCAL_PER_GRAM[macro]);
  const scores = mosts.map((macro) =>
    held(day(macro) - dayAim[macro] * (1 - KINDS_MARGIN), dayAim[macro]),
  );
  if (least)
    scores.push(held(dayAim.protein * (1 + KINDS_MARGIN) - day('protein'), dayAim.protein));
  return Math.min(...scores);
}

/**
 * How much of `kindsHold` a day keeps that is `past` what a kind allows, out of `of`: steep, as the days a judge marks
 * are mostly a few grams past it (measure-kinds, pass j3b): a tenth past halves it, a fifth takes it all.
 */
function held(past: number, of: number): number {
  return Math.max(0, 1 - (KINDS_STEEPNESS * Math.max(0, past)) / of);
}

/**
 * Whether a recipe of `cuisine` is of a cuisine a profile leans to: one it prefers, or one that a cuisine it prefers
 * takes in (`CUISINES_WITHIN`).
 */
function leansTo(
  preferred: ReadonlySet<string> | undefined,
  cuisine: string | null | undefined,
): boolean {
  if (cuisine == null || !preferred) return false;
  if (preferred.has(cuisine)) return true;
  return Object.entries(CUISINES_WITHIN).some(
    ([wide, within]) => preferred.has(wide) && within.includes(cuisine),
  );
}

/** The cuisines a preferred one takes in besides itself: Mediterranean, Greek dishes as well; Greek is Greek alone. */
const CUISINES_WITHIN: Readonly<Record<string, readonly string[]>> = { mediterranean: ['greek'] };

/** How fast `kindsHold` falls with a part of its aim past what its kind allows. */
const KINDS_STEEPNESS = 5;

/**
 * How far inside what a kind allows `kindsHold` holds a day, as a part of its aim: a most 4 % under it, a least 4 %
 * over it, as the rounding of its portions moves a day a few grams either way. On instance A (pass j3e, 2026-12-03),
 * fat at most alone missed on 4 % of the days planned for a diet's split and 19 % of those for grams that stand with
 * none, 1 and 5 % with 2 %, 0 and 1 % with 4 %.
 */
const KINDS_MARGIN = 0.04;

/**
 * What one serving of a recipe needs of each ingredient, in the ingredient's
 * canonical unit. A plan places about one serving of a recipe, so this, not
 * the whole recipe, is what the pantry is compared with: 150 g of chicken at
 * home cover a serving of a two-serving recipe that takes 300 g in all. A
 * line that cannot be converted is left out, and so counts as not covered.
 */
export function requirementsPerServing(recipe: {
  servings: number;
  ingredients: readonly {
    ingredientId: string;
    quantity: number;
    unit: Unit;
    ingredient: ConvertibleIngredient;
  }[];
}): { ingredientId: string; canonicalQuantity: number }[] {
  const servings = Math.max(1, recipe.servings);
  const needs: { ingredientId: string; canonicalQuantity: number }[] = [];
  for (const line of recipe.ingredients) {
    try {
      const canonical = toCanonical(line.quantity, line.unit, line.ingredient) / servings;
      if (canonical > 0)
        needs.push({ ingredientId: line.ingredientId, canonicalQuantity: canonical });
    } catch (err) {
      if (!(err instanceof UnitConversionError)) throw err;
    }
  }
  return needs;
}

/** The share of a recipe's protein a kind of protein has to give for the recipe to count as a meal of that kind. */
export const KIND_SHARE = 0.2;

/** A line of a recipe as far as its protein goes. */
export interface ProteinLine {
  quantity: number;
  unit: Unit;
  ingredient: ConvertibleIngredient & { proteinPer100: number; proteinKind: ProteinKind | null };
}

/**
 * The protein of a recipe's ingredients in grams, all of it and by its kind; what is of no kind (rice, a vegetable) is in
 * the whole alone. A line that cannot be converted counts for nothing.
 */
export function proteinByKind(recipe: { ingredients: readonly ProteinLine[] }): {
  protein: number;
  byKind: Map<ProteinKind, number>;
} {
  let protein = 0;
  const byKind = new Map<ProteinKind, number>();
  for (const line of recipe.ingredients) {
    let grams: number;
    try {
      grams =
        (toCanonical(line.quantity, line.unit, line.ingredient) * line.ingredient.proteinPer100) /
        100;
    } catch (err) {
      if (!(err instanceof UnitConversionError)) throw err;
      continue;
    }
    protein += grams;
    const kind = line.ingredient.proteinKind;
    if (kind !== null) byKind.set(kind, (byKind.get(kind) ?? 0) + grams);
  }
  return { protein, byKind };
}

/**
 * The kinds of protein a recipe counts as, for the limits on one kind: each
 * that gives at least a fifth (`KIND_SHARE`) of the protein of the recipe's
 * ingredients. Chicken in a yogurt sauce is a chicken meal, and the spoon of
 * yogurt does not make it a dairy one as well.
 */
export function proteinKindsOf(recipe: { ingredients: readonly ProteinLine[] }): ProteinKind[] {
  const { protein, byKind } = proteinByKind(recipe);
  return [...byKind]
    .filter(([, grams]) => grams > 0 && grams >= KIND_SHARE * protein)
    .map(([kind]) => kind);
}

/** What one serving of a recipe takes of each ingredient, in the ingredient's own unit: `requirementsPerServing`, with an ingredient that is on two lines added up. */
export function amountsPerServing(
  requirements: readonly { ingredientId: string; canonicalQuantity: number }[],
): Map<string, number> {
  const amounts = new Map<string, number>();
  for (const line of requirements)
    amounts.set(line.ingredientId, (amounts.get(line.ingredientId) ?? 0) + line.canonicalQuantity);
  return amounts;
}

/**
 * Per-recipe coverage. Given the recipe's required mass per ingredient
 * (in any unit the caller normalises to a single comparable scalar — usually
 * the ingredient's canonical unit) and the pantry's available mass for each
 * ingredient, returns the share of the recipe's required mass already on
 * hand, clamped to [0, 1]. Recipes with no requirements (defensive) → 0.
 */
export function recipeCoverage(
  requirements: ReadonlyArray<{ ingredientId: string; canonicalQuantity: number }>,
  pantryStock: ReadonlyMap<string, number>,
): number {
  if (requirements.length === 0) return 0;
  let required = 0;
  let covered = 0;
  for (const req of requirements) {
    if (req.canonicalQuantity <= 0) continue;
    required += req.canonicalQuantity;
    const available = pantryStock.get(req.ingredientId) ?? 0;
    covered += Math.min(req.canonicalQuantity, available);
  }
  if (required === 0) return 0;
  return Math.min(1, covered / required);
}

/**
 * The share of the plan's ingredients that more than one of its recipes uses.
 * A recipe that is eaten on several days is one recipe: eating it again buys
 * the same things again, which is no reuse.
 */
export function reuseScore(
  assignments: readonly { recipeId: string }[],
  recipes: OptimizerRecipe[],
): number {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const counts = new Map<string, number>();
  for (const recipeId of new Set(assignments.map((a) => a.recipeId))) {
    for (const ing of byId.get(recipeId)?.ingredientIds ?? []) {
      counts.set(ing, (counts.get(ing) ?? 0) + 1);
    }
  }
  if (counts.size === 0) return 0;
  const reused = [...counts.values()].filter((c) => c > 1).length;
  return reused / counts.size;
}
