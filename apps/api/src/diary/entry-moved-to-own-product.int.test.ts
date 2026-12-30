// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  DIARY_QUANTITY_LIMITS,
  type DiaryEntry,
  type OwnProduct,
  type OwnProductBody,
  type Profile,
} from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aProfile, as, aUser, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

const TODAY = new Date().toISOString().slice(0, 10);

const aJam = (over: Partial<OwnProductBody> = {}): OwnProductBody => ({
  code: null,
  name: 'Jam',
  brand: null,
  pack: null,
  unit: 'g',
  packAmount: null,
  servingAmount: null,
  per100: {
    calories: 240,
    protein: 0.5,
    fat: 0.2,
    carbs: 58,
    fiber: null,
    sugars: null,
    salt: null,
    saturatedFat: null,
  },
  alcoholByVolume: null,
  ...over,
});

describe('an entry of the diary moved to a product of one’s own', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;
  let jam: OwnProduct;
  let better: OwnProduct;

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
    user = await aUser(t);
    profile = await aProfile(t, user);
    jam = await product(aJam());
    better = await product(
      aJam({
        name: 'Jam of the label',
        brand: 'Grandma',
        per100: { ...aJam().per100, calories: 200 },
      }),
    );
  });

  const product = async (body: OwnProductBody, who: TestUser = user): Promise<OwnProduct> =>
    (await t.http().post('/api/products/own').set(as(who)).send(body).expect(201))
      .body as OwnProduct;
  const entry = async (what: Record<string, unknown>): Promise<DiaryEntry> =>
    (
      await t
        .http()
        .post('/api/diary/entries')
        .set(as(user))
        .send({ profileId: profile.id, date: TODAY, mealType: 'snack', ...what })
        .expect(201)
    ).body as DiaryEntry;
  const change = (id: string, patch: Record<string, unknown>) =>
    t.http().patch(`/api/diary/entries/${id}`).set(as(user)).send(patch);
  const stored = (id: string) => t.prisma.diaryEntry.findUniqueOrThrow({ where: { id } });
  const ofJam = (quantity: number) => entry({ kind: 'product', productId: jam.id, quantity });

  it('keeps its amount, and takes the name and the figures of the other', async () => {
    const { id } = await ofJam(50);
    expect((await stored(id)).calories).toBeCloseTo(120, 5);

    await change(id, { productId: better.id }).expect(200);

    expect(await stored(id)).toMatchObject({
      ownProductId: better.id,
      name: 'Jam of the label, Grandma',
      quantity: 50,
      unit: 'g',
      calories: 100,
      mealType: 'snack',
    });
  });

  it('takes another amount and another time of day with it', async () => {
    const { id } = await ofJam(50);

    await change(id, { productId: better.id, quantity: 25, mealType: 'breakfast' }).expect(200);

    expect(await stored(id)).toMatchObject({ quantity: 25, calories: 50, mealType: 'breakfast' });
  });

  it.each([
    [
      'an entry of an ingredient',
      'productId',
      async () =>
        entry({
          kind: 'ingredient',
          ingredientId: (await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'banana' } }))
            .id,
          amount: { quantity: 100, unit: 'g' },
        }),
      {},
    ],
    ['servings, which a product has none of', 'servings', () => ofJam(50), { servings: 2 }],
    [
      'more than a day holds of one food',
      'quantity',
      () => ofJam(50),
      { quantity: DIARY_QUANTITY_LIMITS.g + 1 },
    ],
  ])('is refused for %s, and the entry stays as it was', async (_what, field, written, patch) => {
    const { id } = await written();
    const before = await stored(id);

    const refused = await change(id, { productId: better.id, ...patch });

    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain(field);
    expect(await stored(id)).toEqual(before);
  });

  it("is refused for another account's product as for one that is not there", async () => {
    const stranger = await aUser(t);
    await aProfile(t, stranger);
    const theirs = await product(aJam({ name: 'Their jam' }), stranger);
    const { id } = await ofJam(50);

    const refused = await change(id, { productId: theirs.id });

    expect([refused.status, refused.body.error]).toEqual([404, 'PRODUCT_NOT_FOUND']);
    expect((await stored(id)).ownProductId).toBe(jam.id);
  });
});
