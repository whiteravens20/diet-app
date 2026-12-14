// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import * as z from './zod.js';
import { CalendarDay, MealType } from './enums.js';

/**
 * What is taken out of the freezer for a day, food by food: the evening before, the reminder of cooking says it
 * (`CookingReminderPayload.foods`), and the plan's day note says the same (`PlanPacks.thaw`). The server groups it
 * once, and every client words it from these.
 */

/**
 * One package taken out whole: of the pantry's freezer (`parcel` and its owner `profileId`), or a portion of a rest the
 * plan froze itself (both null).
 */
export const ThawParcel = z.object({
  /** The package's number in its owner's freezer (`InventoryItem.parcel`); null for a portion of a rest of the plan. */
  parcel: z.number().int().nonnegative().nullable(),
  /** Whose freezer holds it: the plan's profile, or the other profile of a joint plan's kitchen; null with `parcel`. */
  profileId: z.string().uuid().nullable(),
  /** What it holds, to the gram or millilitre. */
  amount: z.number().int().min(1),
  /**
   * The meal it is for: in the order of the day, a meal takes first the packages it eats whole, then the smallest that
   * gives it the rest; what a package holds past its meal goes to the next. Null for a meal of the other plan.
   */
  mealType: MealType.nullable(),
  /** The day of that meal: the day it is taken out for, or the next one. */
  date: CalendarDay,
  /** Taken out already ("Wyjęte", `ThawAnswerRequest`). */
  out: z.boolean().default(false),
});
export type ThawParcel = z.infer<typeof ThawParcel>;

/** A food taken out of the freezer for a day: its packages, what they hold, the meals that eat it, and the rest. */
export const ThawFood = z.object({
  /** The plan whose menu takes it out. */
  planId: z.string().uuid(),
  ingredientId: z.string().uuid(),
  /** In the account's language when it was said. */
  name: z.string(),
  /** Grams or millilitres. */
  unit: z.enum(['g', 'ml']),
  parcels: z.array(ThawParcel).min(1),
  /** What the packages hold together. */
  amount: z.number().int().min(1),
  /** The meals of the day that eat it, in the order of the day; none where only meals of the other plan do. */
  mealTypes: z.array(MealType),
  /** What the next day eats of it, and its first meal that does; null where the day eats it all. */
  later: z
    .object({
      amount: z.number().int().min(1),
      date: CalendarDay,
      mealType: MealType.nullable(),
    })
    .nullable(),
  /** What the plan eats of it on neither day: thawed for a package dated soon, which keeps no longer. */
  left: z.number().int().min(0),
});
export type ThawFood = z.infer<typeof ThawFood>;

/**
 * `food` said with the packages `parcels` alone: what they hold, what its day eats of them, what the next day eats and
 * what neither does. What is taken out already is eaten first, so the rest of the day, and what is kept for the next,
 * is said with what is still to take out; the part taken out and the part still to take out add up to the food.
 */
export function thawPartOf(food: ThawFood, parcels: readonly ThawParcel[]): ThawFood {
  if (parcels.length === food.parcels.length) return food;
  const amount = parcels.reduce((all, one) => all + one.amount, 0);
  // What the days eat of the food before these packages: the packages taken out already, where these are not.
  const before = food.parcels
    .filter((one) => one.out && !parcels.includes(one))
    .reduce((all, one) => all + one.amount, 0);
  const kept = food.later?.amount ?? 0;
  const eaten = food.amount - kept - food.left;
  // What of these packages falls between `from` and `to` of the food, counted in the order it is eaten.
  const within = (from: number, to: number): number =>
    Math.max(0, Math.min(before + amount, to) - Math.max(before, from));
  const today = within(0, eaten);
  const next = within(eaten, eaten + kept);
  const day = food.parcels.reduce(
    (first, one) => (one.date < first ? one.date : first),
    '9999-12-31',
  );
  const forDay = food.mealTypes.filter((type) =>
    parcels.some((one) => one.date === day && one.mealType === type),
  );
  return {
    ...food,
    parcels: [...parcels],
    amount,
    // The meals of the day these packages are for, in the order of the day: the day's meals that eat the food where the
    // day eats of them and none is for one of its meals, and none where the day eats nothing of them.
    mealTypes: today < 1 ? [] : forDay.length > 0 ? forDay : food.mealTypes,
    later: food.later && next >= 1 ? { ...food.later, amount: next } : null,
    left: amount - today - next,
  };
}

/** What a day of a plan takes out of the freezer, said the day before (`PlanPacks.thaw`). */
export const PlanThawDay = z.object({
  /** The day it is eaten: it comes out of the freezer the day before. */
  date: CalendarDay,
  foods: z.array(ThawFood),
  /** "Nic nie wyjmuję" was said for the day: its note says nothing more of the freezer. */
  quiet: z.boolean(),
});
export type PlanThawDay = z.infer<typeof PlanThawDay>;

/** The most packages one answer names. */
export const MAX_THAW_TAKEN = 60;

/** The largest package number an answer may name: what the database's column holds. */
const MAX_PARCEL = 2_147_483_647;

/** The most one package may hold, in grams or millilitres. */
const MAX_THAW_AMOUNT = 100_000;

/** A package said to be taken out ("Wyjęte"), as the person read it. */
export const ThawTaken = z.object({
  planId: z.string().uuid(),
  ingredientId: z.string().uuid(),
  parcel: z.number().int().nonnegative().max(MAX_PARCEL).nullable(),
  profileId: z.string().uuid().nullable(),
  amount: z.number().int().min(1).max(MAX_THAW_AMOUNT),
});
export type ThawTaken = z.infer<typeof ThawTaken>;

/**
 * The answer to what a day takes out of the freezer (`POST /profiles/:id/thaw`): `taken`, the packages the person
 * read and took out ("Wyjęte" names all of them, "Wybierz paczki" those ticked), or `none` ("Nic nie wyjmuję"). A
 * package of the pantry's freezer goes into the fresh stock of its food, thawed, to be eaten by the last day it keeps
 * (`THAWED_KEEPS_DAYS`); one a shopping list took, and a portion of a rest the plan froze itself, are noted. A package
 * taken out is eaten by the plan on its day and the next only. Said again, it adds what was not taken out yet.
 */
export const ThawAnswerRequest = z.discriminatedUnion('answer', [
  z.object({
    answer: z.literal('taken'),
    date: CalendarDay,
    taken: z.array(ThawTaken).min(1).max(MAX_THAW_TAKEN),
  }),
  z.object({ answer: z.literal('none'), date: CalendarDay }),
]);
export type ThawAnswerRequest = z.infer<typeof ThawAnswerRequest>;

/** What was answered for a day (`ThawAnswerRequest`): taken back by `DELETE /profiles/:id/thaw/:date` before the day. */
export const ThawAnswer = z.object({
  date: CalendarDay,
  none: z.boolean(),
  taken: z.array(ThawTaken),
});
export type ThawAnswer = z.infer<typeof ThawAnswer>;
