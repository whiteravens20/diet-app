// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { AbstractIntlMessages } from 'next-intl';

/**
 * The namespaces of the message catalogue each part of the site reads in the
 * browser: those of the components of its pages that run there, lazy windows
 * included. Every page's HTML carries the texts its part hands to the browser,
 * so a part is handed these and no others, and the catalogue (some 70 to 80 kB
 * gzipped) stays on the server. A component on the server reads the whole
 * catalogue there, whatever these say.
 *
 * `root` is what the root layout holds (the footer, the language and the
 * theme) and the pages outside the groups: the home page, the terms and the
 * privacy page. A part's own provider takes the place of the root's for what
 * the part holds, so its list names everything its pages read, the shared
 * namespaces too. `client-namespaces.test.ts` holds each list to what the part's
 * components ask for.
 */
export const CLIENT_NAMESPACES = {
  root: ['footer', 'landing', 'languageSwitcher', 'locales', 'privacy', 'themeToggle'],
  auth: [
    'auth',
    'common',
    'errors',
    'fromTheApp',
    'languageSwitcher',
    'locales',
    'secondFactor',
    'themeToggle',
  ],
  app: [
    'aiChip',
    'aiFallback',
    'aiMark',
    'aiOff',
    'aiRecipeDraft',
    'auth',
    'calculator',
    'caloriePreview',
    'catalogue',
    'common',
    'confirmEmail',
    'dashboard',
    'dayHistory',
    'diary',
    'disclaimers',
    'eatenPantry',
    'enums',
    'errors',
    'expenditure',
    'farBeyond',
    'favoriteSets',
    'favorites',
    'freezing',
    'householdLists',
    'inventory',
    'keepWeight',
    'labelFigures',
    'languageSwitcher',
    'locales',
    'macrosLine',
    'mealPlans',
    'meatlessBreakfasts',
    'nav',
    'notifications',
    'ownRecipe',
    'pickers',
    'planOverview',
    'todaysMeals',
    'products',
    'profile',
    'profileSummary',
    'recipeDetail',
    'recipeModal',
    'recipeShare',
    'recipes',
    'secondFactor',
    'settings',
    'shoppingLists',
    'split',
    'swap',
    'sweetBreakfasts',
    'themeToggle',
    'units',
    'water',
    'weekSummary',
    'weigh',
    'weightCard',
  ],
  admin: [
    'admin',
    'auth',
    'common',
    'draftProblems',
    'enums',
    'errors',
    'ownRecipe',
    'productReview',
    'products',
    'review',
    'secondFactor',
    'units',
  ],
  review: [
    'admin',
    'common',
    'draftProblems',
    'enums',
    'errors',
    'ownRecipe',
    'productReview',
    'products',
    'review',
    'units',
  ],
} as const satisfies Record<string, readonly string[]>;

export type Part = keyof typeof CLIENT_NAMESPACES;

/** The namespaces of `part`, out of the whole catalogue. */
export function messagesOf(messages: AbstractIntlMessages, part: Part): AbstractIntlMessages {
  const names: readonly string[] = CLIENT_NAMESPACES[part];
  return Object.fromEntries(Object.entries(messages).filter(([name]) => names.includes(name)));
}
