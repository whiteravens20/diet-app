// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { MealType } from '@diet-app/shared';
import { EATING_ORDER } from './todays-meals';

/** The colours of a meal's card by its time of day, as classes over the tokens of `globals.css`. */
export interface DayTone {
  /**
   * The card's ground. What stands on it in the page's grey takes the ink instead, whoever writes it: grey falls under
   * the 4.5 to 1 that small words need on these colours.
   */
  ground: string;
  /** The ground of what the diary holds at that time of day beside the plan's meals: the same colour, paler than theirs. */
  pale: string;
  /** The card's edge: a line's width of the drawing's colour. */
  edge: string;
  ink: string;
  fill: string;
  line: string;
}

const MORNING: DayTone = {
  ground: 'bg-morning [--muted-foreground:var(--morning-ink)]',
  pale: 'bg-morning/45 [--muted-foreground:var(--morning-ink)]',
  edge: 'border-morning-line/25',
  ink: 'text-morning-ink',
  fill: 'bg-morning-fill',
  line: 'bg-morning-line',
};

/** Amber in the morning, green at noon, coral in the afternoon, violet in the evening: beside the meal's name, never instead of it. */
export const DAY_TONE: Record<MealType, DayTone> = {
  breakfast: MORNING,
  second_breakfast: MORNING,
  lunch: {
    ground: 'bg-noon [--muted-foreground:var(--noon-ink)]',
    pale: 'bg-noon/45 [--muted-foreground:var(--noon-ink)]',
    edge: 'border-noon-line/25',
    ink: 'text-noon-ink',
    fill: 'bg-noon-fill',
    line: 'bg-noon-line',
  },
  snack: {
    ground: 'bg-afternoon [--muted-foreground:var(--afternoon-ink)]',
    pale: 'bg-afternoon/45 [--muted-foreground:var(--afternoon-ink)]',
    edge: 'border-afternoon-line/25',
    ink: 'text-afternoon-ink',
    fill: 'bg-afternoon-fill',
    line: 'bg-afternoon-line',
  },
  dinner: {
    ground: 'bg-evening [--muted-foreground:var(--evening-ink)]',
    pale: 'bg-evening/45 [--muted-foreground:var(--evening-ink)]',
    edge: 'border-evening-line/25',
    ink: 'text-evening-ink',
    fill: 'bg-evening-fill',
    line: 'bg-evening-line',
  },
};

/** The meals a recipe is for, in the order of the day. */
export const mealsInOrder = (mealTypes: readonly MealType[]): MealType[] =>
  EATING_ORDER.filter((meal) => mealTypes.includes(meal));

/** The colours of a recipe: those of the first meal of the day it is for. */
export const toneOfRecipe = (mealTypes: readonly MealType[]): DayTone =>
  DAY_TONE[mealsInOrder(mealTypes)[0] ?? 'dinner'];
