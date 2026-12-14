// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * @diet-app/shared — the Diet App API contract.
 *
 * Every request/response shape crossing the network is a Zod schema here, with
 * its TypeScript type inferred from it. The web app imports these directly; the
 * Android app mirrors them. Changing a
 * schema is a contract change — bump it deliberately.
 */
export * from './options.js';
export * from './units.js';
export * from './constants.js';
export * from './enums.js';
export * from './nutrition.js';
export * from './config.js';
export * from './auth.js';
export * from './settings.js';
export * from './profile.js';
export * from './ingredient.js';
export * from './recipe.js';
export * from './meal-plan.js';
export * from './favorite-sets.js';
export * from './shopping-list.js';
export * from './inventory.js';
export * from './ai.js';
export * from './drafts.js';
export * from './admin.js';
export * from './recipe-import.js';
export * from './weight.js';
export * from './water.js';
export * from './summary.js';
export * from './product.js';
export * from './diary.js';
export * from './diary-plan.js';
export * from './day-history.js';
export * from './notification.js';
export * from './thaw.js';
export * from './policy-report.js';

/** Standard API error envelope returned for any non-2xx response. */
export { ApiError, ApiErrorIssue } from './error.js';
