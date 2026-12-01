// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { PLAN_RELAXATIONS, type MealPlan, type Profile, type PublicConfig } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, as, aUser, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

const DAY_MS = 86_400_000;
const day = (offset: number): string =>
  new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);

describe('breakfasts without meat or fish', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;
  /** Two dishes with chicken that the catalogue offers for breakfast too, for the test. */
  let meaty: string[];

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
    const chicken = await t.prisma.recipe.findMany({
      where: { slug: { in: ['chicken-rice-broccoli', 'chicken-tomato-skillet'] } },
    });
    for (const recipe of chicken)
      await t.prisma.recipe.update({
        where: { id: recipe.id },
        data: { mealTypes: [...recipe.mealTypes, 'breakfast'] },
      });
    meaty = chicken.map((recipe) => recipe.id);
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    user = await aUser(t);
    profile = await aProfile(t, user);
  });

  afterAll(async () => {
    await t.close();
  });

  const read = async (planId: string): Promise<MealPlan> =>
    (await t.http().get(`/api/meal-plans/${planId}`).set(as(user)).expect(200)).body as MealPlan;
  const breakfasts = (plan: MealPlan) =>
    plan.days.flatMap((d) =>
      d.meals.filter((meal) => meal.mealType === 'breakfast' && meal.recipe),
    );
  /** Whether every breakfast of `plan` carries the vegetarian tag, but those in `except`. */
  const meatless = async (plan: MealPlan, except: readonly string[] = []): Promise<boolean> => {
    const ids = breakfasts(plan)
      .filter((meal) => !except.includes(meal.id))
      .map((meal) => meal.recipe!.id);
    const tags = await t.prisma.recipe.findMany({
      where: { id: { in: ids } },
      select: { id: true, dietTags: true },
    });
    return ids.every((id) => tags.find((one) => one.id === id)!.dietTags.includes('vegetarian'));
  };
  const prefer = (of: Profile, value: Record<string, unknown>) =>
    t.http().patch(`/api/profiles/${of.id}/preferences`).set(as(user)).send(value).expect(200);

  it('holds every breakfast of a plan that asks to the vegetarian tag, and the plan keeps that it asked', async () => {
    const plan = await aPlan(t, user, profile, { durationDays: 28, meatlessBreakfasts: true });

    expect(plan.options.meatlessBreakfasts).toBe(true);
    expect(breakfasts(plan)).toHaveLength(28);
    expect(await meatless(plan)).toBe(true);
  });

  it('gives a plan that does not ask breakfasts with meat as well', async () => {
    const plan = await aPlan(t, user, profile, { durationDays: 28 });

    expect(plan.options.meatlessBreakfasts).toBe(false);
    expect(breakfasts(plan).some((meal) => meaty.includes(meal.recipe!.id))).toBe(true);
  });

  it("starts from the profile's preference where the request says nothing, and a plan made keeps it", async () => {
    const kept = (await prefer(profile, { meatlessBreakfasts: true })).body as Profile;
    expect(kept.preferences.meatlessBreakfasts).toBe(true);
    const plan = await aPlan(t, user, profile, { startDate: day(0), durationDays: 14 });
    expect(plan.options.meatlessBreakfasts).toBe(true);

    await prefer(profile, { meatlessBreakfasts: false });
    await t
      .http()
      .post(`/api/meal-plans/${plan.id}/regenerate`)
      .set(as(user))
      .set('X-Client-Date', day(0))
      .send({ revision: plan.revision })
      .expect(201);

    const again = await read(plan.id);
    expect(again.options.meatlessBreakfasts).toBe(true);
    expect(await meatless(again)).toBe(true);
    // The next plan's form starts from the preference as it is now.
    expect((await aPlan(t, user, profile)).options.meatlessBreakfasts).toBe(false);
  });

  it('offers no breakfast with meat in a swap, and keeps a favourite picked by hand, which says it has meat', async () => {
    const plan = await aPlan(t, user, profile, {
      startDate: day(0),
      durationDays: 7,
      meatlessBreakfasts: true,
    });
    const swapped = breakfasts(plan)[2]!;
    for (let ask = 0; ask < 4; ask += 1) {
      const offer = (
        await t
          .http()
          .post('/api/meal-plans/swap-meal/preview')
          .set(as(user))
          .set('X-Client-Date', day(0))
          .send({ planId: plan.id, plannedMealId: swapped.id, strategy: 'random' })
          .expect(201)
      ).body as { recipe: { id: string; dietTags: string[] } };
      expect(offer.recipe.dietTags).toContain('vegetarian');
    }

    await t
      .http()
      .post('/api/favorites')
      .set(as(user))
      .send({ profileId: profile.id, recipeId: meaty[0], sentiment: 'favorite' })
      .expect(201);
    const byHand = {
      planId: plan.id,
      plannedMealId: swapped.id,
      strategy: 'favorite',
      favoriteRecipeId: meaty[0],
    };
    const offer = (
      await t
        .http()
        .post('/api/meal-plans/swap-meal/preview')
        .set(as(user))
        .set('X-Client-Date', day(0))
        .send(byHand)
        .expect(201)
    ).body as { recipe: { id: string }; revision: number };
    expect(offer.recipe.id).toBe(meaty[0]);
    await t
      .http()
      .post('/api/meal-plans/swap-meal')
      .set(as(user))
      .set('X-Client-Date', day(0))
      .send({ ...byHand, recipeId: meaty[0], revision: offer.revision })
      .expect(201);

    const after = await read(plan.id);
    const meal = breakfasts(after).find((one) => one.recipe!.id === meaty[0])!;
    expect(meal.restrictionConflicts).toEqual(['meat_at_breakfast']);
    expect(await meatless(after, [meal.id])).toBe(true);
  });

  it('keeps a breakfast with meat pinned by hand, which says so, and holds the others', async () => {
    const plan = await aPlan(t, user, profile, {
      meatlessBreakfasts: true,
      dayOverrides: [
        { date: '2026-01-06', lockedSlots: [{ mealType: 'breakfast', recipeId: meaty[1]! }] },
      ],
    });

    const pinned = plan.days
      .find((d) => d.date.slice(0, 10) === '2026-01-06')!
      .meals.find((meal) => meal.mealType === 'breakfast')!;
    expect(pinned.recipe!.id).toBe(meaty[1]);
    expect(pinned.restrictionConflicts).toEqual(['meat_at_breakfast']);
    expect(await meatless(plan, [pinned.id])).toBe(true);
  });

  it('holds both plans made together to it where either profile prefers it', async () => {
    const other = await aProfile(t, user, { name: 'Two' });
    await prefer(other, { meatlessBreakfasts: true });

    const plan = await aPlan(t, user, profile, { withProfileId: other.id, durationDays: 14 });

    const theirs = await read(plan.joint!.planId);
    for (const one of [plan, theirs]) {
      expect(one.options.meatlessBreakfasts).toBe(true);
      expect(await meatless(one)).toBe(true);
    }
  });

  it('names a breakfast without meat or fish as what no recipe was left for', async () => {
    // Every breakfast without meat of the test catalogue holds gluten or soy.
    await prefer(profile, { allergens: ['gluten', 'soy'] });
    // Every limit may give way: only a meal no recipe is left for refuses the plan.
    const relaxed = { allowRelaxations: [...PLAN_RELAXATIONS] };
    await expect(aPlan(t, user, profile, relaxed)).resolves.toBeDefined();

    await expect(
      aPlan(t, user, profile, { ...relaxed, meatlessBreakfasts: true }),
    ).rejects.toMatchObject({
      response: {
        error: 'NO_ELIGIBLE_RECIPE',
        details: { slot: 'breakfast', dietType: 'balanced', meatless: true },
      },
    });
  });

  it('puts in a favourite set with a breakfast of meat, which says so', async () => {
    const plan = await aPlan(t, user, profile, { meatlessBreakfasts: true });
    const set = (
      await t
        .http()
        .post('/api/favorite-sets')
        .set(as(user))
        .send({ profileId: profile.id, label: 'Weekend', slots: { breakfast: meaty[0] } })
        .expect(201)
    ).body as { id: string };

    const after = (
      await t
        .http()
        .post(`/api/favorite-sets/${set.id}/apply`)
        .set(as(user))
        .send({ planId: plan.id, dayDates: ['2026-01-07'] })
        .expect(201)
    ).body as MealPlan;

    const meal = after.days
      .find((d) => d.date.slice(0, 10) === '2026-01-07')!
      .meals.find((one) => one.mealType === 'breakfast')!;
    expect(meal.recipe!.id).toBe(meaty[0]);
    expect(meal.restrictionConflicts).toEqual(['meat_at_breakfast']);
  });

  it('refuses a substitute that brings meat into a breakfast', async () => {
    const plan = await aPlan(t, user, profile, { meatlessBreakfasts: true });
    const chicken = await t.prisma.ingredient.findFirstOrThrow({
      where: { slug: 'chicken-breast' },
    });
    const meal = breakfasts(plan)[0]!;
    const from = meal.ingredients[0]!;

    const preview = (
      await t
        .http()
        .post('/api/meal-plans/swap-ingredient/preview')
        .set(as(user))
        .send({
          planId: plan.id,
          plannedMealId: meal.id,
          fromIngredientId: from.ingredientId,
          toIngredientId: chicken.id,
        })
        .expect(201)
    ).body as { valid: boolean; violations: string[] };

    expect(preview.violations).toContain('meat_at_breakfast');
    expect(preview.valid).toBe(false);
  });

  it('says how many breakfasts without meat or fish each diet has, and the fewest it needs', async () => {
    const config = (await t.http().get('/api/config').expect(200)).body as PublicConfig;
    const vegetarian = await t.prisma.recipe.count({
      where: {
        createdByUserId: null,
        mealTypes: { has: 'breakfast' },
        dietTags: { has: 'vegetarian' },
      },
    });

    expect(config.plans.meatlessBreakfasts.least).toBe(6);
    expect(config.plans.meatlessBreakfasts.byDiet.balanced).toBe(vegetarian);
    expect(config.plans.meatlessBreakfasts.byDiet.vegetarian).toBe(vegetarian);
  });

  it("keeps the preference with the profile's others, and its export holds it", async () => {
    await prefer(profile, { meatlessBreakfasts: true });

    const shown = (await t.http().get(`/api/profiles/${profile.id}`).set(as(user)).expect(200))
      .body as Profile;
    expect(shown.preferences.meatlessBreakfasts).toBe(true);
    const exported = JSON.parse(
      (
        await t
          .http()
          .get('/api/users/me/export')
          .set(as(user))
          .buffer(true)
          .parse((res, done) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (piece: string) => (body += piece));
            res.on('end', () => done(null, body));
          })
          .expect(200)
      ).body as string,
    ) as { profiles: { id: string; preferences: { meatlessBreakfasts: boolean } }[] };
    expect(
      exported.profiles.find((one) => one.id === profile.id)!.preferences.meatlessBreakfasts,
    ).toBe(true);
  });
});
