// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KEPT_BY_ID } from './move-uses.js';

/**
 * A column of JSON can name an ingredient by its id, and no foreign key says so: the database lets the ingredient go,
 * and the column names one that is not there. Every such column is moved with the ingredient (`KEPT_BY_ID`), or is
 * here with what it holds instead. A new one fails this test until somebody decides which it is.
 */
const NO_INGREDIENT_BY_ID: Record<string, string> = {
  'Profile.customMacroSplit': 'shares of the macronutrients',
  'Profile.macroGrams': 'grams of the macronutrients',
  'Profile.macroKinds': 'shares and grams by the kind of a day',
  'Profile.weekKinds': 'the kinds of the days of a week',
  'ProfileTarget.target': 'calories and macronutrients',
  'DayTarget.target': 'calories and macronutrients',
  'ProfilePreference.kindLimits': 'limits by the kind of protein',
  'Recipe.labelPerServing': 'fibre, sugars, salt and saturated fat',
  'MealPlan.macroSplit': 'shares of the macronutrients',
  'MealPlan.weekKinds': 'the kinds of the days of a week',
  'MealPlan.options': 'how the plan was asked for',
  'MealPlanDay.overrides': 'the settings of a day, and the recipes pinned to it',
  'MealPlanDay.aim': 'the diet, split and target a day aimed at',
  'PlanDayEvent.detail': 'dates of days',
  'PlanDayEvent.changes': 'meals by their recipes, portions and calories, and targets',
  'PlanDayEvent.effects': 'lists and dates',
  'PlannedMeal.customMacros': 'calories and macronutrients',
  'PlannedMeal.plate': 'shares of the parts of a dish, and what they change of a serving',
  'FavoriteSet.slots': 'recipes by the time of day',
  'ShoppingListItem.pantryMoves': 'amounts of the ingredient of its row',
  'ShoppingListItem.borrowed': 'amounts of the ingredient of its row, in other pantries',
  'RecipeDraft.titles': 'texts',
  'RecipeDraft.descriptions': 'texts',
  'RecipeDraft.steps': 'texts',
  'RecipeDraft.ingredientsJson': 'lines that name ingredients by their slugs, moved as lines are',
  'RecipeDraft.generationSpec': 'what a batch of drafts was asked for',
  'IngredientNameDraft.suggestions': 'names by the language',
  'JobState.state': 'how far a job is',
};

const schema = readFileSync(join(__dirname, '../../../prisma/schema.prisma'), 'utf8');

/** The columns of JSON of a schema, as `Model.column`. */
const jsonColumns = (text: string): string[] =>
  [...text.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].flatMap(([, model, body]) =>
    [...body!.matchAll(/^\s+(\w+)\s+Json\b/gm)].map(([, column]) => `${model}.${column}`),
  );

describe('what keeps an ingredient by its id alone', () => {
  const moved = KEPT_BY_ID.map(([model, column]) => `${model}.${column}`);

  it('is moved with the ingredient, or is known to name none', () => {
    expect(
      jsonColumns(schema).filter(
        (column) => !moved.includes(column) && !(column in NO_INGREDIENT_BY_ID),
      ),
    ).toEqual([]);
  });

  it('is told of columns there are, and once each', () => {
    const named = [...moved, ...Object.keys(NO_INGREDIENT_BY_ID)];

    expect(named.filter((column) => !jsonColumns(schema).includes(column))).toEqual([]);
    expect(new Set(named).size).toBe(named.length);
  });

  it('finds a column nobody decided about', () => {
    expect(jsonColumns(`${schema}\nmodel Basket {\n  id String @id\n  food Json?\n}\n`)).toContain(
      'Basket.food',
    );
  });
});
