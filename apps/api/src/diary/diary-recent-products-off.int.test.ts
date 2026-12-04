// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { DiaryRecent, Profile } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

const day = (offset: number): string =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe("what the diary's add window offers again, on an instance that offers no products", () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;

  beforeAll(async () => {
    // Neither codes looked up nor a country's products imported.
    t = await createTestApp({ OPEN_FOOD_FACTS_LOOKUPS: 'false' });
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    user = await aUser(t);
    profile = await aProfile(t, user);
  });

  afterAll(async () => {
    await t.close();
  });

  it('offers no product it once had, and the rest as anywhere', async () => {
    const product = await t.prisma.product.create({
      data: {
        code: '5900000000055',
        name: 'Bar',
        searchText: 'bar',
        unit: 'g',
        calories: 400,
        origin: 'imported',
      },
    });
    // Written while the instance still offered products.
    await t.prisma.diaryEntry.createMany({
      data: [
        {
          profileId: profile.id,
          date: new Date(day(-1)),
          mealType: 'snack',
          kind: 'product',
          productId: product.id,
          name: 'Bar',
          quantity: 30,
          unit: 'g',
          calories: 120,
          protein: 0,
          fat: 0,
          carbs: 0,
        },
        {
          profileId: profile.id,
          date: new Date(day(-1)),
          mealType: 'snack',
          kind: 'meal',
          name: 'Apple',
          servings: 1,
          calories: 80,
          protein: 0,
          fat: 0,
          carbs: 20,
        },
      ],
    });

    const offered: DiaryRecent = (
      await t
        .http()
        .get(`/api/diary/recent?profileId=${profile.id}&mealType=snack`)
        .set(as(user))
        .set('X-Client-Date', day(0))
        .expect(200)
    ).body;

    expect(offered).toEqual({
      frequent: [],
      recent: [
        {
          kind: 'meal',
          name: 'Apple',
          servings: 1,
          nutrition: { calories: 80, protein: 0, fat: 0, carbs: 20 },
          calories: 80,
        },
      ],
    });
  });
});
