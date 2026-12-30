// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { AiFallbackReason, type Profile } from '@diet-app/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiRouterService } from '../ai/ai-router.service.js';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aProfile, as, aUser, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

describe('a recipe asked of a model that comes to nothing', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    t.model.reset();
    user = await aUser(t);
    await t.prisma.user.update({ where: { id: user.id }, data: { aiMode: 'admin' } });
    profile = await aProfile(t, user);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const ask = async (of = profile) => {
    const { status, body } = await t
      .http()
      .post('/api/recipes/drafts/from-prompt')
      .set(as(user))
      .send({ profileId: of.id });
    return { status, error: (body as { error?: string }).error };
  };
  /** The router answers without a text, and gives this for its reason. */
  const routerSays = (reason: AiFallbackReason) =>
    vi.spyOn(t.app.get(AiRouterService), 'chat').mockResolvedValue({
      text: null,
      owner: null,
      meta: {
        provider: null,
        model: null,
        failoverChain: [],
        usedDeterministicFallback: true,
        fallbackReason: reason,
        reason: null,
      },
    });
  const recipes = () => t.prisma.recipe.count({ where: { createdByUserId: user.id } });

  it.each([
    [
      'the instance has used its requests up',
      'instance_quota_exhausted',
      403,
      'AI_INSTANCE_LIMIT_REACHED',
    ],
    [
      'new accounts have used their part up',
      'new_accounts_quota_exhausted',
      403,
      'AI_NEW_ACCOUNTS_LIMIT_REACHED',
    ],
    ['the instance’s model is not open to the account', 'not_permitted', 403, 'AI_NOT_PERMITTED'],
    ['the provider took too long', 'provider_timeout', 503, 'AI_PROVIDER_TIMEOUT'],
  ] as const)('says so when %s', async (_why, reason, status, error) => {
    const chat = routerSays(reason);

    expect(await ask()).toEqual({ status, error });
    expect(chat).toHaveBeenCalledOnce();
    expect(await recipes()).toBe(0);
  });

  it('has an answer of its own for every reason but that no provider answered at all', async () => {
    const answers = new Map<string, string | undefined>();
    const said = AiFallbackReason.options.filter((reason) => reason !== 'invalid_output');
    for (const reason of said) {
      // One account asks for three drafts a minute.
      await t.prisma.user.deleteMany();
      user = await aUser(t);
      await t.prisma.user.update({ where: { id: user.id }, data: { aiMode: 'admin' } });
      profile = await aProfile(t, user);
      routerSays(reason);
      answers.set(reason, (await ask()).error);
    }

    const general = [...answers].filter(([, error]) => error === 'AI_UNAVAILABLE');
    expect(general.map(([reason]) => reason)).toEqual(['all_providers_failed']);
    expect(new Set(answers.values()).size).toBe(said.length);
  });

  it('is not even asked for a profile no ingredient is left for', async () => {
    const all = await t.prisma.ingredient.findMany({ select: { id: true } });
    const nothing = await aProfile(t, user, {
      name: 'Nothing',
      preferences: { excludedIngredientIds: all.map(({ id }) => id) },
    } as never);

    expect(await ask(nothing)).toEqual({ status: 400, error: 'NO_ELIGIBLE_INGREDIENTS' });
    expect(t.model.requests).toEqual([]);
  });
});
