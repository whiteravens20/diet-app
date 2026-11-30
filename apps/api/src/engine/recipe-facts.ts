// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What follows from a recipe's ingredients: its nutrition per serving, the
 * allergens it contains and the diets it qualifies for. This is the only place
 * those three are worked out. Nobody types them: not the data files, not a
 * model, not an admin.
 */
import type { LabelTotals, RecipeDietTag, Unit } from '@diet-app/shared';
import {
  labelOfAmount,
  roundLabel,
  scaleLabel,
  sumLabels,
  type LabelPer100,
} from './label-totals.js';
import { countedMacros } from './nutrition.js';
import { nutritionFor, toCanonical, type ConvertibleIngredient } from './units.js';

/** The part of an ingredient the facts of a recipe depend on. */
export interface FactsIngredient extends ConvertibleIngredient, LabelPer100 {
  caloriesPer100: number;
  proteinPer100: number;
  fatPer100: number;
  carbsPer100: number;
  allergens: readonly string[];
  dietCompatibility: readonly string[];
}

export interface FactsLine {
  quantity: number;
  unit: Unit;
  ingredient: FactsIngredient;
}

export interface RecipeFacts {
  /** Per serving, rounded to whole kilocalories and grams. */
  perServing: { calories: number; protein: number; fat: number; carbs: number };
  /** Fibre, sugars, salt and saturated fat of a serving, to hundredths of a gram. */
  labelPerServing: LabelTotals;
  allergens: string[];
  dietTags: RecipeDietTag[];
}

/**
 * The share of a recipe's energy that carbohydrate has to stay under for the
 * recipe to count as ketogenic or as low-carbohydrate: under about 50 g and
 * 130 g a day at 2,000 kcal, the definitions used in the nutrition literature.
 * A share of energy stays the same when a serving is scaled to a calorie
 * budget, which a number of grams would not. Carbohydrate counts less the
 * fibre that is known (`countedMacros`), over the recipe's energy as ever.
 */
export const KETO_BELOW_CARB_ENERGY = 0.1;
export const LOW_CARB_BELOW_CARB_ENERGY = 0.26;

/**
 * The version of the rule by which a recipe is tagged keto and low-carb, which stored tags were worked out by: 1
 * counted all carbohydrate, 2 carbohydrate less the fibre that is known. A start of the application that finds tags
 * of an older one works them out again (`CarbTagsFollow`).
 */
export const CARB_TAGS_RULE = 2;

const KCAL_PER_GRAM_OF_CARBOHYDRATE = 4;

/** The diets a recipe qualifies for only when every one of its ingredients does. */
const BY_INGREDIENT: readonly RecipeDietTag[] = ['vegetarian', 'vegan', 'mediterranean'];

/** The allergens of every ingredient, each once, in a fixed order. */
export function allergensOf(lines: readonly Pick<FactsLine, 'ingredient'>[]): string[] {
  return [...new Set(lines.flatMap((line) => line.ingredient.allergens))].sort();
}

/**
 * The facts of a recipe. Throws `UnitConversionError` when a line is written
 * in a unit its ingredient cannot be converted from.
 */
export function recipeFacts(lines: readonly FactsLine[], servings: number): RecipeFacts {
  const total = { calories: 0, protein: 0, fat: 0, carbs: 0 };
  const labels: LabelTotals[] = [];
  for (const { quantity, unit, ingredient } of lines) {
    const canonical = toCanonical(quantity, unit, ingredient);
    labels.push(labelOfAmount(ingredient, canonical));
    const n = nutritionFor(canonical, {
      calories: ingredient.caloriesPer100,
      protein: ingredient.proteinPer100,
      fat: ingredient.fatPer100,
      carbs: ingredient.carbsPer100,
    });
    total.calories += n.calories;
    total.protein += n.protein;
    total.fat += n.fat;
    total.carbs += n.carbs;
  }

  const dietTags: RecipeDietTag[] = [];
  // A recipe without ingredients, or without energy, qualifies for nothing.
  if (lines.length > 0 && total.calories > 0) {
    for (const diet of BY_INGREDIENT) {
      if (lines.every((line) => line.ingredient.dietCompatibility.includes(diet)))
        dietTags.push(diet);
    }
    const fibre = sumLabels(labels).fiber?.grams ?? 0;
    const carbEnergy = (diet: RecipeDietTag) =>
      (countedMacros(diet, total, fibre).carbs * KCAL_PER_GRAM_OF_CARBOHYDRATE) / total.calories;
    if (carbEnergy('low_carb') < LOW_CARB_BELOW_CARB_ENERGY) dietTags.push('low_carb');
    if (carbEnergy('keto') < KETO_BELOW_CARB_ENERGY) dietTags.push('keto');
  }

  const perServing = (value: number): number => Math.round(value / servings);
  return {
    perServing: {
      calories: perServing(total.calories),
      protein: perServing(total.protein),
      fat: perServing(total.fat),
      carbs: perServing(total.carbs),
    },
    labelPerServing: roundLabel(scaleLabel(sumLabels(labels), 1 / servings), 2),
    allergens: allergensOf(lines),
    dietTags,
  };
}

/** What a recipe row keeps of its facts: the figures of a serving. */
export function servingColumns(facts: RecipeFacts) {
  return {
    caloriesPerServing: facts.perServing.calories,
    proteinPerServing: facts.perServing.protein,
    fatPerServing: facts.perServing.fat,
    carbsPerServing: facts.perServing.carbs,
    labelPerServing: facts.labelPerServing,
  };
}
