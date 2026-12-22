// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Shortcuts that put a test in its starting state: an account, a profile, a
 * plan. They call the services directly, so a file that needs many of them does
 * not run into the per-route request limits; the behaviour under test goes over
 * HTTP.
 */
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Prisma } from '@prisma/client';
import type { z } from 'zod';
import {
  AiSwapMealRequest,
  GeneratePlanRequest,
  ProfileInput,
  SwapMealRequest,
  type AiGenerationMeta,
  type Locale,
  type MealPlan,
  type Profile,
  type RebalanceResult,
} from '@diet-app/shared';
import { AuthService } from '../auth/auth.service.js';
import type { OpenedSession } from '../auth/sessions.service.js';
import type { Env } from '../config/env.js';
import { recipeFacts } from '../engine/recipe-facts.js';
import { InstanceSettingsService } from '../instance-settings/instance-settings.service.js';
import { MealPlansService } from '../meal-plans/meal-plans.service.js';
import { MealSwapService } from '../meal-plans/meal-swap.service.js';
import { PlanGenerationService } from '../meal-plans/plan-generation.service.js';
import { ProfilesService } from '../profiles/profiles.service.js';
import { ADMIN_COOKIE, signAdminSession } from '../admin/admin-session.js';
import {
  REVIEWER_COOKIE_NAME,
  resolveReviewerSecret,
  signReviewerCookie,
} from '../review/session.js';
import type { TestApp } from './test-app.js';

export interface TestUser {
  id: string;
  email: string;
  password: string;
  accessToken: string;
  refreshToken: string;
}

let sequence = 0;

/** The header that authenticates a request as `user`. */
export const as = (user: TestUser): { Authorization: string } => ({
  Authorization: `Bearer ${user.accessToken}`,
});

/** A registered account. */
export async function aUser(
  t: TestApp,
  overrides: Partial<Pick<TestUser, 'email' | 'password'>> = {},
): Promise<TestUser> {
  sequence += 1;
  const email = overrides.email ?? `user-${sequence}-${Date.now().toString(36)}@example.test`;
  const password = overrides.password ?? 'Integration-Passw0rd';
  const { user, tokens } = await t.app
    .get(AuthService)
    .register({ email, password, displayName: `User ${sequence}` });
  return {
    id: user.id,
    email,
    password,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
  };
}

/**
 * A session of `user` as signing in opens one. For an account without a
 * second step: one that has it is answered with a challenge, which is no
 * session.
 */
export async function aSession(
  t: TestApp,
  user: Pick<TestUser, 'email' | 'password'>,
): Promise<OpenedSession> {
  const answer = await t.app.get(AuthService).login({ email: user.email, password: user.password });
  if ('secondFactor' in answer)
    throw new Error('The account signs in with a second step: there is no session yet.');
  return answer;
}

/** A profile of `user`: a 30-year-old on a balanced diet with three meals unless overridden. */
export function aProfile(
  t: TestApp,
  user: TestUser,
  overrides: Partial<z.input<typeof ProfileInput>> = {},
): Promise<Profile> {
  const input = ProfileInput.parse({
    name: 'Me',
    age: 30,
    sex: 'male',
    heightCm: 180,
    weightKg: 80,
    ...overrides,
  });
  return t.app.get(ProfilesService).create(user.id, input);
}

/** A generated plan for `profile`: seven days from a fixed Monday unless overridden. */
export function aPlan(
  t: TestApp,
  user: TestUser,
  profile: Profile,
  overrides: Partial<GeneratePlanRequest> = {},
): Promise<MealPlan> {
  const request = GeneratePlanRequest.parse({
    profileId: profile.id,
    startDate: '2026-01-05',
    durationDays: 7,
    ...overrides,
  });
  return t.app.get(PlanGenerationService).generate(user.id, 'en', request);
}

/**
 * Have the days of a plan, or the one of `date`, aim at `part` of what they hold as they stand, for a test that gave
 * them meals of its own. A plan leaves each day on its target, and a rest of a pack stays only where its day, brought
 * back to its target with it, still leaves room for it: by default a day stands on its target with a small rest and
 * without it.
 */
export async function aimAtMeals(
  t: TestApp,
  user: TestUser,
  planId: string,
  part = 1.015,
  date?: string,
): Promise<void> {
  const plan = await t.app.get(MealPlansService).get(user.id, 'en', planId);
  for (const day of plan.days)
    if (date === undefined || day.date === date)
      await t.prisma.mealPlanDay.update({
        where: { id: day.id },
        data: { calorieTarget: Math.round(day.dayNutrition.calories * part) },
      });
}

/** Ask for a recipe in the place of a meal and take what is offered: a swap as a user makes one. */
export async function aSwap(
  t: TestApp,
  user: TestUser,
  request: z.input<typeof SwapMealRequest>,
): Promise<RebalanceResult> {
  const swaps = t.app.get(MealSwapService);
  const asked = SwapMealRequest.parse(request);
  const offer = await swaps.preview(user.id, 'en', asked);
  return swaps.apply(user.id, 'en', {
    planId: asked.planId,
    plannedMealId: asked.plannedMealId,
    recipeId: offer.recipe.id,
    revision: offer.revision,
    strategy: asked.strategy,
    allowOffDiet: asked.allowOffDiet,
  });
}

/** The same with a model asked which recipe to take; `aiMeta` is what the offer said of the pick. */
export async function anAiSwap(
  t: TestApp,
  user: TestUser,
  request: z.input<typeof AiSwapMealRequest>,
  locale: Locale = 'en',
): Promise<RebalanceResult & { aiMeta: AiGenerationMeta }> {
  const swaps = t.app.get(MealSwapService);
  const asked = AiSwapMealRequest.parse(request);
  const offer = await swaps.previewWithAi(user.id, locale, asked);
  const made = await swaps.apply(user.id, locale, {
    planId: asked.planId,
    plannedMealId: asked.plannedMealId,
    recipeId: offer.recipe.id,
    revision: offer.revision,
    strategy: 'random',
    allowOffDiet: false,
  });
  return { ...made, aiMeta: offer.aiMeta };
}

/** Run `n` calls of `fn` at the same time and report how each ended. */
export function race<T>(
  n: number,
  fn: (index: number) => Promise<T>,
): Promise<PromiseSettledResult<T>[]> {
  return Promise.allSettled(Array.from({ length: n }, (_, index) => fn(index)));
}

/** A recipe that belongs to `user` alone, as an AI draft or an ingredient swap leaves one. */
export async function aPrivateRecipe(
  t: TestApp,
  user: TestUser,
  overrides: { title?: string; allergens?: string[]; mealTypes?: string[] } = {},
): Promise<{ id: string; title: string }> {
  const ingredient = await t.prisma.ingredient.findFirstOrThrow({ where: { slug: 'white-rice' } });
  return t.prisma.recipe.create({
    data: {
      title: overrides.title ?? 'A private recipe',
      description: 'Only its owner may see this.',
      servings: 1,
      mealTypes: overrides.mealTypes ?? ['lunch'],
      dietTags: ['vegetarian', 'vegan'],
      steps: ['Cook the rice.', 'Serve.'],
      prepMinutes: 5,
      cookMinutes: 15,
      allergens: overrides.allergens ?? [],
      origin: 'ai',
      caloriesPerServing: 360,
      proteinPerServing: 7,
      fatPerServing: 1,
      carbsPerServing: 79,
      createdByUserId: user.id,
      ingredients: { create: [{ ingredientId: ingredient.id, quantity: 100, unit: 'g' }] },
    },
    select: { id: true, title: true },
  });
}

/**
 * The headers of the administrator the test application is set up with: a
 * session as a sign-in leaves one, and where the request comes from. The
 * session is signed here, not asked for over HTTP, so that a file with many
 * tests does not meet the limit on admin sign-ins.
 */
export const asAdmin = {
  Cookie: `${ADMIN_COOKIE}=${signAdminSession(
    {
      get: (key: string) =>
        ({
          DATA_ENCRYPTION_SECRET: 'b2'.repeat(32),
          ADMIN_USER: 'admin',
          ADMIN_PASSWORD: 'integration-test-admin-password',
        })[key],
    } as never,
    0,
  )}`,
  Origin: 'http://localhost:3000',
};

/**
 * A reviewer who is signed in: the reviewer interface is switched on and the
 * header carries a session under `label`. The session is signed here, not
 * asked for over HTTP, so that a file with many tests does not meet the limit
 * on reviewer sign-ins.
 */
export async function aReviewer(
  t: TestApp,
  label = 'pl reviewer',
): Promise<{ Cookie: string; Origin: string }> {
  const settings = t.app.get(InstanceSettingsService);
  await settings.patch({ reviewerEnabled: true, reviewerPassword: 'Reviewers-Passw0rd' });
  return aReviewerSession(t, label);
}

/** The headers of a reviewer's session under the settings as they are now: the cookie, and where the request comes from. */
export async function aReviewerSession(
  t: TestApp,
  label = 'pl reviewer',
): Promise<{ Cookie: string; Origin: string }> {
  const { reviewerSessionEpoch } = await t.app
    .get(InstanceSettingsService)
    .readReviewerCredentials();
  const { token } = signReviewerCookie(
    t.app.get(JwtService, { strict: false }),
    resolveReviewerSecret(t.app.get(ConfigService)),
    { label, epoch: reviewerSessionEpoch },
  );
  return {
    Cookie: `${REVIEWER_COOKIE_NAME}=${token}`,
    Origin: t.app.get<ConfigService<Env, true>>(ConfigService).get('APP_URL', { infer: true }),
  };
}

/**
 * A recipe draft as a batch run leaves one in the queue: English and Polish,
 * three ingredients of the test catalogue unless `lines` names others, the
 * engine's own figures for them, pending.
 */
export async function aRecipeDraft(
  t: TestApp,
  overrides: Partial<Prisma.RecipeDraftUncheckedCreateInput> = {},
  lines: { slug: string; quantity: number; unit: 'g' | 'ml' | 'piece'; note: string | null }[] = [
    { slug: 'rolled-oats', quantity: 60, unit: 'g', note: null },
    { slug: 'oat-drink', quantity: 200, unit: 'ml', note: null },
    { slug: 'banana', quantity: 120, unit: 'g', note: null },
  ],
) {
  sequence += 1;
  const rows = await t.prisma.ingredient.findMany({
    where: { slug: { in: lines.map((line) => line.slug) } },
  });
  const facts = recipeFacts(
    lines.map((line) => ({ ...line, ingredient: rows.find((row) => row.slug === line.slug)! })),
    1,
  );
  return t.prisma.recipeDraft.create({
    data: {
      slug: `draft-dish-${sequence}`,
      titles: { en: 'Oat bowl', pl: 'Owsianka' },
      descriptions: { en: 'Oats with a banana.', pl: 'Płatki z bananem.' },
      steps: {
        en: ['Warm the drink.', 'Stir in the oats and the banana.'],
        pl: ['Podgrzej napój.', 'Wmieszaj płatki i banana.'],
      },
      locales: ['en', 'pl'],
      servings: 1,
      mealTypes: ['breakfast'],
      dietTags: facts.dietTags,
      prepMinutes: 5,
      cookMinutes: 5,
      difficulty: 'easy',
      complexity: 'simple',
      caloriesPerServing: facts.perServing.calories,
      proteinPerServing: facts.perServing.protein,
      fatPerServing: facts.perServing.fat,
      carbsPerServing: facts.perServing.carbs,
      allergens: facts.allergens,
      ingredientsJson: lines,
      batchId: 'test-batch',
      ...overrides,
    },
    include: { localeReviews: true },
  });
}

/** A draft of a Polish name for an ingredient of the test catalogue, pending. */
export function anIngredientNameDraft(
  t: TestApp,
  overrides: Partial<Prisma.IngredientNameDraftUncheckedCreateInput> = {},
) {
  return t.prisma.ingredientNameDraft.create({
    data: {
      ingredientSlug: 'chicken-breast',
      rawDescription: 'Chicken, broilers or fryers, breast, meat only, raw',
      suggestions: { name: { pl: 'Pierś z kurczaka' } },
      locales: ['pl'],
      batchId: 'test-batch',
      ...overrides,
    },
    include: { localeReviews: true },
  });
}
