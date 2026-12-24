// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  PLAN_RELAXATIONS,
  type MealPlan,
  type MealType,
  type Profile,
  type PublicConfig,
} from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, as, aUser, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

const DAY_MS = 86_400_000;
const day = (offset: number): string =>
  new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);

describe('sweet breakfasts', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;
  /** The id of a recipe of the catalogue by its slug, and the slug by its id. */
  let idOf: Map<string, string>;
  let slugOf: Map<string, string>;
  /** The sweet dishes offered for breakfast: two of the test catalogue's own, and three more for this test. */
  const SWEET = [
    'oat-porridge-with-banana',
    'peanut-butter-toast',
    'banana-oat-shake',
    'yogurt-with-banana',
    'banana-with-peanut-butter',
  ];
  const EGGS = 'scrambled-eggs-on-toast';
  const CHICKEN = 'chicken-tomato-skillet';

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
    // A dish with chicken is offered for breakfast as well.
    for (const slug of [...SWEET.slice(2), CHICKEN]) {
      const recipe = await t.prisma.recipe.findUniqueOrThrow({ where: { slug } });
      await t.prisma.recipe.update({
        where: { slug },
        data: { mealTypes: [...recipe.mealTypes, 'breakfast'] },
      });
    }
    const rows = await t.prisma.recipe.findMany({ select: { id: true, slug: true } });
    idOf = new Map(rows.map((row) => [row.slug!, row.id]));
    slugOf = new Map(rows.map((row) => [row.id, row.slug!]));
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
  const at = (plan: MealPlan, mealType: MealType) =>
    plan.days.flatMap((d) => d.meals.filter((meal) => meal.mealType === mealType && meal.recipe));
  const breakfasts = (plan: MealPlan) => at(plan, 'breakfast');
  /** The slugs of the breakfasts of `plan`, each once, but those in `except`. */
  const eaten = (plan: MealPlan, except: readonly string[] = []) =>
    [
      ...new Set(
        breakfasts(plan)
          .filter((meal) => !except.includes(meal.id))
          .map((meal) => slugOf.get(meal.recipe!.id) ?? meal.recipe!.title),
      ),
    ].sort();
  const allSweet = (plan: MealPlan, except: readonly string[] = []) =>
    eaten(plan, except).every((slug) => SWEET.includes(slug));
  const prefer = (of: Profile, value: Record<string, unknown>) =>
    t.http().patch(`/api/profiles/${of.id}/preferences`).set(as(user)).send(value).expect(200);
  const post = (path: string, body: Record<string, unknown>) =>
    t.http().post(path).set(as(user)).set('X-Client-Date', day(0)).send(body);

  it('holds every breakfast of a plan that asks to sweet dishes, and the plan keeps that it asked', async () => {
    const plan = await aPlan(t, user, profile, {
      durationDays: 28,
      mealCount: 5,
      sweetBreakfasts: true,
    });

    expect(plan.options).toMatchObject({ sweetBreakfasts: true, meatlessBreakfasts: false });
    expect(breakfasts(plan)).toHaveLength(28);
    expect(allSweet(plan)).toBe(true);
    // Not one dish day after day: the plan's limits hold as ever.
    expect(eaten(plan).length).toBeGreaterThan(2);
    expect(breakfasts(plan).flatMap((meal) => meal.restrictionConflicts)).toEqual([]);
    // The second breakfast is as it was: the egg sandwich is still one.
    expect(at(plan, 'second_breakfast').map((meal) => slugOf.get(meal.recipe!.id))).toContain(
      'egg-sandwich',
    );
  });

  it('holds them to sweet dishes where breakfasts without meat or fish are asked for as well', async () => {
    const plan = await aPlan(t, user, profile, {
      durationDays: 14,
      meatlessBreakfasts: true,
      sweetBreakfasts: true,
    });

    expect(plan.options).toMatchObject({ sweetBreakfasts: true, meatlessBreakfasts: true });
    expect(allSweet(plan)).toBe(true);
  });

  it('gives a plan that does not ask savoury breakfasts as well', async () => {
    const plan = await aPlan(t, user, profile, { durationDays: 28 });

    expect(plan.options.sweetBreakfasts).toBe(false);
    expect(allSweet(plan)).toBe(false);
  });

  it("starts from the profile's preference where the request says nothing, and a plan made keeps it", async () => {
    const kept = (await prefer(profile, { sweetBreakfasts: true })).body as Profile;
    expect(kept.preferences).toMatchObject({ sweetBreakfasts: true, meatlessBreakfasts: false });
    const plan = await aPlan(t, user, profile, { startDate: day(0), durationDays: 14 });
    expect(plan.options.sweetBreakfasts).toBe(true);

    await prefer(profile, { sweetBreakfasts: false });
    await post(`/api/meal-plans/${plan.id}/regenerate`, { revision: plan.revision }).expect(201);

    const again = await read(plan.id);
    expect(again.options.sweetBreakfasts).toBe(true);
    expect(allSweet(again)).toBe(true);
    // The next plan's form starts from the preference as it is now.
    expect((await aPlan(t, user, profile)).options.sweetBreakfasts).toBe(false);
  });

  it('offers sweet dishes alone in a swap, and keeps a favourite picked by hand, which says it is savoury', async () => {
    const plan = await aPlan(t, user, profile, {
      startDate: day(0),
      durationDays: 7,
      sweetBreakfasts: true,
    });
    const swapped = breakfasts(plan)[2]!;
    const offered = new Set<string>();
    const skip: string[] = [];
    for (let ask = 0; ask < 3; ask += 1) {
      const offer = (
        await post('/api/meal-plans/swap-meal/preview', {
          planId: plan.id,
          plannedMealId: swapped.id,
          strategy: 'random',
          skip,
        }).expect(201)
      ).body as { recipe: { id: string } };
      skip.push(offer.recipe.id);
      offered.add(slugOf.get(offer.recipe.id)!);
    }
    expect([...offered].every((slug) => SWEET.includes(slug))).toBe(true);

    await t
      .http()
      .post('/api/favorites')
      .set(as(user))
      .send({ profileId: profile.id, recipeId: idOf.get(EGGS), sentiment: 'favorite' })
      .expect(201);
    const byHand = {
      planId: plan.id,
      plannedMealId: swapped.id,
      strategy: 'favorite',
      favoriteRecipeId: idOf.get(EGGS),
    };
    const offer = (await post('/api/meal-plans/swap-meal/preview', byHand).expect(201)).body as {
      revision: number;
    };
    await post('/api/meal-plans/swap-meal', {
      ...byHand,
      recipeId: idOf.get(EGGS),
      revision: offer.revision,
    }).expect(201);

    const after = await read(plan.id);
    const meal = breakfasts(after).find((one) => one.recipe!.id === idOf.get(EGGS))!;
    expect(meal.restrictionConflicts).toEqual(['savoury_breakfast']);
    expect(allSweet(after, [meal.id])).toBe(true);
  });

  it('refuses a savoury breakfast nobody picked by hand', async () => {
    const plan = await aPlan(t, user, profile, {
      startDate: day(0),
      durationDays: 7,
      sweetBreakfasts: true,
    });

    const refused = await post('/api/meal-plans/swap-meal', {
      planId: plan.id,
      plannedMealId: breakfasts(plan)[2]!.id,
      strategy: 'random',
      recipeId: idOf.get(EGGS),
      revision: plan.revision,
    }).expect(400);

    expect(refused.body).toMatchObject({
      error: 'RECIPE_NOT_ELIGIBLE',
      details: { violations: ['savoury_breakfast'] },
    });
  });

  it('keeps a savoury breakfast pinned by hand, and one with meat, each said for what it is', async () => {
    const plan = await aPlan(t, user, profile, {
      sweetBreakfasts: true,
      dayOverrides: [
        { date: '2026-01-06', lockedSlots: [{ mealType: 'breakfast', recipeId: idOf.get(EGGS)! }] },
        {
          date: '2026-01-07',
          lockedSlots: [{ mealType: 'breakfast', recipeId: idOf.get(CHICKEN)! }],
        },
      ],
    });

    const on = (date: string) =>
      breakfasts({ ...plan, days: plan.days.filter((d) => d.date.slice(0, 10) === date) })[0]!;
    expect(on('2026-01-06').recipe!.id).toBe(idOf.get(EGGS));
    expect(on('2026-01-06').restrictionConflicts).toEqual(['savoury_breakfast']);
    expect(on('2026-01-07').recipe!.id).toBe(idOf.get(CHICKEN));
    expect(on('2026-01-07').restrictionConflicts).toEqual(['meat_at_breakfast']);
    expect(allSweet(plan, [on('2026-01-06').id, on('2026-01-07').id])).toBe(true);
  });

  it('puts in a favourite set with a savoury breakfast, which says so', async () => {
    const plan = await aPlan(t, user, profile, { sweetBreakfasts: true });
    const set = (
      await t
        .http()
        .post('/api/favorite-sets')
        .set(as(user))
        .send({ profileId: profile.id, label: 'Weekend', slots: { breakfast: idOf.get(EGGS) } })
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
    expect(meal.recipe!.id).toBe(idOf.get(EGGS));
    expect(meal.restrictionConflicts).toEqual(['savoury_breakfast']);
  });

  it('names a sweet breakfast as what no recipe was left for', async () => {
    // Every sweet breakfast of the test catalogue holds a banana, and other breakfasts do not.
    const banana = await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'banana' } });
    await prefer(profile, { excludedIngredientIds: [banana.id] });
    // Every limit may give way: only a meal no recipe is left for refuses the plan.
    const relaxed = { allowRelaxations: [...PLAN_RELAXATIONS] };
    await expect(aPlan(t, user, profile, relaxed)).resolves.toBeDefined();

    await expect(
      aPlan(t, user, profile, { ...relaxed, sweetBreakfasts: true }),
    ).rejects.toMatchObject({
      response: {
        error: 'NO_ELIGIBLE_RECIPE',
        details: {
          slot: 'breakfast',
          dietType: 'balanced',
          ruledOut: SWEET.length,
          sweet: true,
        },
      },
    });
  });

  describe('of a plan made together', () => {
    const slugsBy = (plan: MealPlan) =>
      breakfasts(plan).map((meal) => [meal.shared !== null, slugOf.get(meal.recipe!.id)] as const);

    it('are the one of the two who prefers them, each plan with a breakfast of its own', async () => {
      const other = await aProfile(t, user, { name: 'Two' });
      await prefer(profile, { sweetBreakfasts: true });

      const mine = await aPlan(t, user, profile, { withProfileId: other.id, durationDays: 14 });
      const theirs = await read(mine.joint!.planId);

      expect(mine.options.sweetBreakfasts).toBe(true);
      expect(theirs.options.sweetBreakfasts).toBe(false);
      expect(allSweet(mine)).toBe(true);
      expect(allSweet(theirs)).toBe(false);
      for (const plan of [mine, theirs]) {
        // Not one breakfast is shared, a dish both happen to have either, and every lunch and dinner is.
        expect(slugsBy(plan).some(([shared]) => shared)).toBe(false);
        for (const meal of [...at(plan, 'lunch'), ...at(plan, 'dinner')])
          expect(meal.shared).not.toBeNull();
        // Their choice, and not a dish that was missing.
        expect(plan.report).toMatchObject({ breakfastsApart: true, apart: [] });
      }
    });

    it('stay apart when both plans are made again together', async () => {
      const other = await aProfile(t, user, { name: 'Two' });
      await prefer(other, { sweetBreakfasts: true });
      const mine = await aPlan(t, user, profile, {
        withProfileId: other.id,
        startDate: day(0),
        durationDays: 7,
      });
      expect(mine.options.sweetBreakfasts).toBe(false);

      await post(`/api/meal-plans/${mine.id}/regenerate`, {
        revision: mine.revision,
        forAll: true,
      }).expect(201);

      const [again, theirs] = [await read(mine.id), await read(mine.joint!.planId)];
      expect(allSweet(again)).toBe(false);
      expect(allSweet(theirs)).toBe(true);
      for (const plan of [again, theirs]) {
        expect(slugsBy(plan).some(([shared]) => shared)).toBe(false);
        expect(plan.report).toMatchObject({ breakfastsApart: true, apart: [] });
        for (const meal of at(plan, 'lunch')) expect(meal.shared).not.toBeNull();
      }
    });

    it('are shared where both prefer them', async () => {
      const other = await aProfile(t, user, { name: 'Two' });
      await prefer(profile, { sweetBreakfasts: true });
      await prefer(other, { sweetBreakfasts: true });

      const mine = await aPlan(t, user, profile, { withProfileId: other.id, durationDays: 14 });

      expect(allSweet(mine)).toBe(true);
      expect(slugsBy(mine).every(([shared]) => shared)).toBe(true);
      expect(mine.report).toMatchObject({ breakfastsApart: false, apart: [] });
    });

    it('are the first plan’s where the form says so, the other following its own preference', async () => {
      const other = await aProfile(t, user, { name: 'Two' });
      await prefer(other, { sweetBreakfasts: true });

      const mine = await aPlan(t, user, profile, {
        withProfileId: other.id,
        sweetBreakfasts: true,
      });
      expect(mine.report).toMatchObject({ breakfastsApart: false });
      expect((await read(mine.joint!.planId)).options.sweetBreakfasts).toBe(true);

      await prefer(profile, { sweetBreakfasts: true });
      const without = await aPlan(t, user, profile, {
        withProfileId: other.id,
        startDate: '2026-03-02',
        sweetBreakfasts: false,
      });
      expect(without.options.sweetBreakfasts).toBe(false);
      expect((await read(without.joint!.planId)).options.sweetBreakfasts).toBe(true);
    });
  });

  describe('and a substitute in one of them', () => {
    const ingredientId = async (slug: string) =>
      (await t.prisma.ingredient.findUniqueOrThrow({ where: { slug } })).id;
    /** A plan of sweet breakfasts whose first is the porridge of oats, oat drink and a banana. */
    const withPorridge = async () => {
      const plan = await aPlan(t, user, profile, { startDate: day(0), sweetBreakfasts: true });
      const meal = breakfasts(plan)[0]!;
      await t.prisma.plannedMeal.update({
        where: { id: meal.id },
        data: { recipeId: idOf.get('oat-porridge-with-banana')! },
      });
      return { planId: plan.id, plannedMealId: meal.id };
    };

    it('that brings meat is refused', async () => {
      const preview = (
        await post('/api/meal-plans/swap-ingredient/preview', {
          ...(await withPorridge()),
          fromIngredientId: await ingredientId('oat-drink'),
          toIngredientId: await ingredientId('chicken-breast'),
        }).expect(201)
      ).body as { valid: boolean; violations: string[] };

      expect(preview).toMatchObject({ valid: false, violations: ['meat_at_breakfast'] });
    });

    it.each([
      // Milk is neither: the porridge stays the sweet dish it was.
      ['oat-drink', 'whole-milk', 'sweet', []],
      // A tomato in the banana's place is chosen by hand, and the breakfast says it is savoury now.
      ['banana', 'tomato', 'savoury', ['savoury_breakfast']],
    ] as const)(
      'that puts %s in the place of %s leaves a %s dish',
      async (from, to, taste, says) => {
        const where = await withPorridge();
        const ask = {
          ...where,
          fromIngredientId: await ingredientId(from),
          toIngredientId: await ingredientId(to),
          acceptChange: true,
        };
        await post('/api/meal-plans/swap-ingredient/preview', ask).expect(201);
        await post('/api/meal-plans/swap-ingredient/apply', ask).expect(201);

        const meal = breakfasts(await read(where.planId))[0]!;
        const stored = await t.prisma.recipe.findUniqueOrThrow({ where: { id: meal.recipe!.id } });
        expect(stored).toMatchObject({ origin: 'swap', taste, form: 'porridge_dessert' });
        expect(meal.restrictionConflicts).toEqual(says);
      },
    );
  });

  it('says how many sweet breakfasts each diet has, and the fewest it needs', async () => {
    const config = (await t.http().get('/api/config').expect(200)).body as PublicConfig;

    expect(config.plans.sweetBreakfasts).toMatchObject({
      least: 6,
      byDiet: { balanced: SWEET.length, vegetarian: SWEET.length, keto: 0 },
    });
  });

  it("keeps the preference with the profile's others, and its export holds it", async () => {
    await prefer(profile, { sweetBreakfasts: true });

    const shown = (await t.http().get(`/api/profiles/${profile.id}`).set(as(user)).expect(200))
      .body as Profile;
    expect(shown.preferences.sweetBreakfasts).toBe(true);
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
    ) as { profiles: { id: string; preferences: { sweetBreakfasts: boolean } }[] };
    expect(
      exported.profiles.find((one) => one.id === profile.id)!.preferences.sweetBreakfasts,
    ).toBe(true);
  });
});
