// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { ProfileInput, type MealPlan, type Profile } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ProfilesService } from '../profiles/profiles.service.js';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, aUser, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

/** As many plans in a row leaned on the pantry as the profile starts with before one is made without it. */
const ENOUGH = 5;

describe('the pantry of a profile, after many plans that leaned on it', () => {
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
    user = await aUser(t);
    profile = await aProfile(t, user);
    const rice = await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'white-rice' } });
    await t.prisma.inventoryItem.create({
      data: { profileId: profile.id, ingredientId: rice.id, quantity: 1000, unit: 'g' },
    });
  });

  const leanedOn = (plans: number) =>
    t.prisma.profile.update({
      where: { id: profile.id },
      data: { inventoryBiasStreak: plans },
    });
  const counted = async (): Promise<number> =>
    (await t.prisma.profile.findUniqueOrThrow({ where: { id: profile.id } })).inventoryBiasStreak;
  const leaveOutAfter = (plans: number) =>
    t.app.get(ProfilesService).update(
      user.id,
      profile.id,
      ProfileInput.parse({
        ...ProfileInput.parse(profile),
        preferences: { ...profile.preferences, inventoryBiasResetEvery: plans },
      }),
    );
  const pantryOf = (plan: MealPlan) => plan.report!.pantry;

  it.each([1, ENOUGH, 20])(
    'is left out of the plan after %i of them, where the profile says so, and of none before',
    async (plans) => {
      await leaveOutAfter(plans);

      await leanedOn(plans - 1);
      expect(pantryOf(await aPlan(t, user, profile, { durationDays: 1 }))).toBe('counted');
      expect(await counted()).toBe(plans);

      expect(pantryOf(await aPlan(t, user, profile, { durationDays: 1 }))).toBe('left_out');
      expect(await counted()).toBe(0);
    },
  );

  it('is never left out where the profile says 0, and nothing is counted for it', async () => {
    await leaveOutAfter(0);
    await leanedOn(ENOUGH);

    for (let plan = 0; plan < 2; plan += 1)
      expect(pantryOf(await aPlan(t, user, profile, { durationDays: 1 }))).toBe('counted');

    expect(await counted()).toBe(ENOUGH);
  });
});
