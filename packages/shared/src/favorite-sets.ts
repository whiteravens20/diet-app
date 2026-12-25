// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import * as z from './zod.js';
import { CalendarDay, MealType } from './enums.js';

/** The most favorite sets a profile may have at a time. */
export const MAX_FAVORITE_SETS_PER_PROFILE = 50;

/**
 * Slot map for a favorite set — one recipe id per meal slot. Sparse on purpose
 * (a "lunch + dinner" set is valid; the apply action only rewrites the slots
 * that are present, leaving other meal types on the target day untouched).
 */
export const FavoriteSetSlots = z.partialRecord(MealType, z.string().uuid());
export type FavoriteSetSlots = z.infer<typeof FavoriteSetSlots>;

export const FavoriteSet = z.object({
  id: z.string().uuid(),
  profileId: z.string().uuid(),
  label: z.string().min(1).max(80),
  slots: FavoriteSetSlots,
  /** The title of each slot's recipe in the reader's language, whatever its marks are now; null for one deleted since. */
  titles: z.partialRecord(MealType, z.string().nullable()),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type FavoriteSet = z.infer<typeof FavoriteSet>;

export const CreateFavoriteSetRequest = z.object({
  profileId: z.string().uuid(),
  label: z.string().min(1).max(80),
  slots: FavoriteSetSlots.refine((s) => Object.keys(s).length > 0, {
    message: 'at least one slot is required',
  }),
});
export type CreateFavoriteSetRequest = z.infer<typeof CreateFavoriteSetRequest>;

export const UpdateFavoriteSetRequest = z.object({
  label: z.string().min(1).max(80).optional(),
  slots: FavoriteSetSlots.refine((s) => Object.keys(s).length > 0, {
    message: 'at least one slot is required',
  }).optional(),
});
export type UpdateFavoriteSetRequest = z.infer<typeof UpdateFavoriteSetRequest>;

/**
 * Apply a favorite set to one or more days of a plan. For each `dayDate`, every
 * meal slot present in `set.slots` is replaced with the set's recipe id; slots
 * the set doesn't define are left as-is. Servings are rescaled per slot to the
 * day's calorie budget (same `fitServings` logic the generator and swap path
 * use) so an applied set respects the plan's targets rather than dumping a flat
 * serving; the caller can still edit servings via the meal-plan endpoints.
 */
export const ApplyFavoriteSetRequest = z.object({
  planId: z.string().uuid(),
  dayDates: z.array(CalendarDay).min(1).max(28),
  /** A recipe of the set goes on the meals cooked with the one it replaces, on days not named here. */
  together: z.boolean().default(false),
});
export type ApplyFavoriteSetRequest = z.infer<typeof ApplyFavoriteSetRequest>;
