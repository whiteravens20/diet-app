// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { AiDraftRecipeRequest, type Profile } from '@diet-app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase } from '../testing/database.js';
import { aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

/** A model's draft for one, of the size of a meal for five: each amount is one a kitchen has, and no person eats it. */
describe('a draft of a model that is far more than a serving', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
    user = await aUser(t);
    await t.prisma.user.update({ where: { id: user.id }, data: { aiMode: 'admin' } });
    profile = await aProfile(t, user);
  });

  afterAll(async () => {
    await t.close();
  });

  /** A bowl for one of this much dry rice, at 360 kcal in 100 g, with as much tomato. */
  const drawn = (grams: number) => ({
    title: 'Rice with tomato',
    description: 'Rice with fresh tomato.',
    servings: 1,
    mealTypes: ['lunch'],
    prepMinutes: 5,
    cookMinutes: 20,
    difficulty: 'easy',
    ingredients: ['white-rice', 'tomato'].map((slug) => ({
      slug,
      quantity: grams,
      unit: 'g',
      note: null,
    })),
    steps: ['Boil the white rice.', 'Serve it with the tomato.'],
  });
  const ask = (grams: number) => {
    t.model.reset();
    t.model.reply({ text: JSON.stringify(drawn(grams)) });
    return t
      .http()
      .post('/api/recipes/drafts/from-prompt')
      .set(as(user))
      .send(AiDraftRecipeRequest.parse({ profileId: profile.id }));
  };

  it('is refused by what it holds, and nothing is stored', async () => {
    const refused = await ask(900);

    expect(refused.body).toMatchObject({ statusCode: 400, error: 'AI_DRAFT_OFF_TARGET' });
    expect(await t.prisma.recipe.count({ where: { createdByUserId: user.id } })).toBe(0);

    // The same dish of a size somebody eats is taken.
    expect((await ask(150)).status).toBe(201);
  });
});
