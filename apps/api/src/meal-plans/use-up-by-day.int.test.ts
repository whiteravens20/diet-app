// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { MealPlan, Profile } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, aUser, type TestUser } from '../testing/factories.js';
import { restartSeeds } from '../testing/seeds.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

/** The last of the three days of the plans here, the one set to use up what goes off by it. */
const THE_DAY = '2026-01-07';
/** As many plans as tell a lean from chance; with the same seeds each time, so that a run repeats itself. */
const PLANS = 10;

describe('a day of a plan set to use up what goes off by it', () => {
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
  });

  const ingredient = async (slug: string): Promise<string> =>
    (await t.prisma.ingredient.findFirstOrThrow({ where: { slug } })).id;
  const atHome = async (slug: string, bestBefore: string) =>
    t.prisma.inventoryItem.create({
      data: {
        profileId: profile.id,
        ingredientId: await ingredient(slug),
        quantity: 400,
        unit: 'g',
        bestBefore: new Date(bestBefore),
      },
    });
  /** The plans the same seeds make, with the last day set so or not. */
  const plans = async (useUpBy: boolean): Promise<MealPlan[]> => {
    restartSeeds();
    const made: MealPlan[] = [];
    for (let n = 0; n < PLANS; n += 1) {
      made.push(
        await aPlan(t, user, profile, {
          durationDays: 3,
          dayOverrides: [{ date: THE_DAY, useUpBy }],
        }),
      );
      // Each plan alone: what another eats of the pantry is not there for this one.
      await t.prisma.mealPlan.deleteMany();
    }
    return made;
  };
  const menus = (made: MealPlan[]) =>
    made.map((plan) => plan.days.map((day) => day.meals.map((meal) => meal.recipe!.title)));
  /** In how many of the plans the last day eats the food. */
  const eatenThatDay = (made: MealPlan[], ingredientId: string): number =>
    made.filter((plan) =>
      plan.days
        .at(-1)!
        .meals.some((meal) => meal.ingredients.some((line) => line.ingredientId === ingredientId)),
    ).length;

  it('is given a dish of that food far more often than a day like any other, and says how it is set', async () => {
    await atHome('salmon', THE_DAY);
    await atHome('chicken-breast', '2026-01-20');
    const salmon = await ingredient('salmon');

    const usual = await plans(false);
    const set = await plans(true);

    expect(eatenThatDay(set, salmon)).toBeGreaterThanOrEqual(2 * eatenThatDay(usual, salmon));
    expect(eatenThatDay(set, salmon)).toBeGreaterThan(PLANS / 2);
    expect(set[0]!.days.map((day) => day.overrides?.useUpBy ?? false)).toEqual([
      false,
      false,
      true,
    ]);
  });

  it.each([
    ['goes off only after that day', '2026-01-08'],
    ['went off before the plan begins', '2026-01-04'],
  ])('is a day like any other when what is at home %s', async (_what, bestBefore) => {
    await atHome('salmon', bestBefore);

    expect(menus(await plans(true))).toEqual(menus(await plans(false)));
  });
});
