// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { ALLERGENS, CUISINES, type PublicConfig } from '@diet-app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../testing/test-app.js';

describe('what the public configuration says a profile may hold, for a client to offer', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('names keeping the diary alone, grams that stand, the kinds of each target, every cuisine and allergen, the week, the day of the target weight, the shares of the meals, the clear of the pantry and what the diary offers again', async () => {
    const config = (await t.http().get('/api/config').expect(200)).body as PublicConfig;

    expect(config.profiles).toEqual({
      diaryOnly: true,
      macroGrams: true,
      macroKinds: { protein: ['aim', 'least'], fat: ['aim', 'most'], carbs: ['aim', 'most'] },
      cuisines: [...CUISINES],
      allergens: [...ALLERGENS],
      weekKinds: true,
      diaryReminders: true,
      goalDate: true,
      mealShares: true,
    });
    expect(config.profiles.cuisines).toContain('greek');
    expect(config.profiles.allergens).toEqual(expect.arrayContaining(['celery', 'mustard']));
    expect(config.pantry).toEqual({ clear: true });
    expect(config.diary).toEqual({ recent: true });
  });
});
