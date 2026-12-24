// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { PLAN_RELAXATIONS, ProfileInput, type MealPlan, type Profile } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, as, aSwap, aUser, race, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

describe('the limits of a plan', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;

  beforeAll(async () => {
    t = await createTestApp();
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

  const generate = (body: Record<string, unknown>) =>
    t
      .http()
      .post('/api/meal-plans/generate')
      .set(as(user))
      .send({ profileId: profile.id, startDate: '2026-01-05', ...body });
  const regenerate = (plan: MealPlan, body?: Record<string, unknown>) =>
    t.http().post(`/api/meal-plans/${plan.id}/regenerate`).set(as(user)).send(body);
  const fresh = async (plan: MealPlan): Promise<MealPlan> =>
    (await t.http().get(`/api/meal-plans/${plan.id}`).set(as(user)).expect(200)).body;

  // The catalogue has five breakfasts. Six days of breakfast and dinner with no recipe twice: the sixth
  // breakfast has none left, and nothing else is short.
  const sixBreakfasts = { durationDays: 6, mealCount: 2, maxRepeatsPerRecipe: 1 };
  const theSixth = { date: '2026-01-10', slot: 'breakfast', gaveWay: ['variety_floor'] };

  it('refuses a plan that could only be filled outside them, says which limits and which meals, and writes nothing', async () => {
    const refused = await generate(sixBreakfasts).expect(422);

    expect(refused.body).toMatchObject({
      error: 'PLAN_NEEDS_RELAXATION',
      details: { needs: ['variety_floor'], meals: [theSixth] },
    });
    expect(await t.prisma.mealPlan.count()).toBe(0);
  });

  it('makes the plan once the limits it named may give way, and says on the plan which meal is outside which', async () => {
    const made: MealPlan = (
      await generate({ ...sixBreakfasts, allowRelaxations: ['variety_floor'] }).expect(201)
    ).body;

    expect(made.options.allowRelaxations).toEqual(['variety_floor']);
    expect(made.report).toEqual({
      relaxations: [theSixth],
      singleCandidate: [],
      sameAgain: [],
      pantry: 'empty',
      apart: [],
      breakfastsApart: false,
    });
    // The limit gave way where it had to, and nowhere else.
    const breakfasts = made.days.map(
      (day) => day.meals.find((meal) => meal.mealType === 'breakfast')!.recipe!.id,
    );
    expect(new Set(breakfasts.slice(0, 5)).size).toBe(5);
    const dinners = made.days.map(
      (day) => day.meals.find((meal) => meal.mealType === 'dinner')!.recipe!.id,
    );
    expect(new Set(dinners).size).toBe(6);
  });

  it('does not let a limit give way that was not named', async () => {
    const refused = await generate({
      ...sixBreakfasts,
      allowRelaxations: ['weekly_cap', 'cook_time'],
    }).expect(422);

    expect(refused.body.details.needs).toEqual(['variety_floor']);
  });

  it('refuses a limit it does not know', async () => {
    await generate({ ...sixBreakfasts, allowRelaxations: ['calories'] }).expect(400);
  });

  it('is made again with what it may let give way, and is refused, unchanged, once that is taken back', async () => {
    const made: MealPlan = (
      await generate({ ...sixBreakfasts, allowRelaxations: ['variety_floor'] }).expect(201)
    ).body;

    const again: MealPlan = (await regenerate(made).expect(201)).body;
    expect(again.report!.relaxations).toEqual([theSixth]);

    const refused = await regenerate(again, { allowRelaxations: [] }).expect(422);
    expect(refused.body).toMatchObject({
      error: 'PLAN_NEEDS_RELAXATION',
      details: { needs: ['variety_floor'], meals: [theSixth] },
    });
    const after = await fresh(again);
    expect(after.revision).toBe(again.revision);
    expect(after.options.allowRelaxations).toEqual(['variety_floor']);
    expect(after.days.map((day) => day.meals.map((meal) => meal.id))).toEqual(
      again.days.map((day) => day.meals.map((meal) => meal.id)),
    );
  });

  it('keeps with the plan what a later regeneration let give way', async () => {
    // Made inside its limits; then the floor is as tight as before, by way of the profile's limit for a week.
    const strict: MealPlan = (await generate({ durationDays: 6, mealCount: 2 }).expect(201)).body;
    expect(strict.report).toEqual({
      relaxations: [],
      singleCandidate: [],
      sameAgain: [],
      pantry: 'empty',
      apart: [],
      breakfastsApart: false,
    });
    await t.prisma.profilePreference.update({
      where: { profileId: profile.id },
      data: { maxTimesPerWeekSameMeal: 1 },
    });

    expect((await regenerate(strict).expect(422)).body.details.needs).toEqual(['weekly_cap']);
    const allowed: MealPlan = (
      await regenerate(strict, { allowRelaxations: ['weekly_cap'] }).expect(201)
    ).body;

    expect(allowed.options.allowRelaxations).toEqual(['weekly_cap']);
    expect(allowed.report!.relaxations).toEqual([
      { date: '2026-01-10', slot: 'breakfast', gaveWay: ['weekly_cap'] },
    ]);
    // From here on the plan is made again without asking.
    await regenerate(allowed).expect(201);
  });

  describe('a day with less cooking time than any recipe takes', () => {
    // Every recipe of the catalogue takes twenty minutes.
    const aRushedDay = {
      durationDays: 2,
      dayOverrides: [{ date: '2026-01-06', cookTimeBudgetMinutes: 15 }],
    };
    const outsideOnTheSecondDay = ['breakfast', 'lunch', 'dinner'].map((slot) => ({
      date: '2026-01-06',
      slot,
      gaveWay: ['cook_time'],
    }));

    it('is refused with every meal of that day named, and made once the cooking time may give way', async () => {
      const refused = await generate(aRushedDay).expect(422);
      expect(refused.body.details).toEqual({ needs: ['cook_time'], meals: outsideOnTheSecondDay });

      const made: MealPlan = (
        await generate({ ...aRushedDay, allowRelaxations: ['cook_time'] }).expect(201)
      ).body;
      expect(made.report!.relaxations).toEqual(outsideOnTheSecondDay);
    });

    it('is changed on its own within what the plan may let give way, or within what the request says', async () => {
      const made: MealPlan = (
        await generate({ ...aRushedDay, allowRelaxations: ['cook_time'] }).expect(201)
      ).body;
      const changeDay = (body?: Record<string, unknown>) =>
        t
          .http()
          .post(`/api/meal-plans/${made.id}/days/${made.days[1]!.id}/regenerate`)
          .set(as(user))
          .send(body);

      const changed: MealPlan = (await changeDay().expect(201)).body;
      // What the report says of that day is what the new run found.
      expect(changed.report!.relaxations).toEqual(outsideOnTheSecondDay);

      expect((await changeDay({ allowRelaxations: [] }).expect(422)).body.details).toEqual({
        needs: ['cook_time'],
        meals: outsideOnTheSecondDay,
      });
      // What a request says for one day is not kept with the plan.
      expect((await fresh(made)).options.allowRelaxations).toEqual(['cook_time']);
    });
  });

  it('says nothing any more of a meal that was changed since', async () => {
    const made: MealPlan = (
      await generate({ ...sixBreakfasts, allowRelaxations: ['variety_floor'] }).expect(201)
    ).body;
    const sixth = made.days[5]!.meals.find((meal) => meal.mealType === 'breakfast')!;

    const changed: { plan: MealPlan } = (
      await t
        .http()
        .post(`/api/meal-plans/${made.id}/days/${made.days[5]!.date}/custom-meal`)
        .set(as(user))
        .send({
          name: 'Out',
          mealType: 'breakfast',
          servings: 1,
          nutrition: { calories: 500, protein: 20, fat: 20, carbs: 60 },
          replaces: sixth.id,
        })
        .expect(201)
    ).body;

    expect(changed.plan.report).toEqual({
      relaxations: [],
      singleCandidate: [],
      sameAgain: [],
      pantry: 'empty',
      apart: [],
      breakfastsApart: false,
    });
  });

  it('says of a recipe swapped in what it is outside of, where nothing else was left', async () => {
    const made: MealPlan = (
      await generate({ ...sixBreakfasts, allowRelaxations: ['variety_floor'] }).expect(201)
    ).body;
    const sixth = made.days[5]!.meals.find((meal) => meal.mealType === 'breakfast')!;

    const swapped = await aSwap(t, user, {
      planId: made.id,
      plannedMealId: sixth.id,
      strategy: 'random',
    });

    expect(swapped.plan.report!.relaxations).toEqual([
      { date: made.days[5]!.date, slot: 'breakfast', gaveWay: ['variety_floor'] },
    ]);
  });

  it('reports the meals for which there was one recipe to choose from', async () => {
    // Four of the five second breakfasts are marked to avoid.
    const avoided = await t.prisma.recipe.findMany({
      where: {
        slug: {
          in: ['oat-porridge-with-banana', 'banana-oat-shake', 'egg-sandwich', 'yogurt-oat-cup'],
        },
      },
    });
    await t.prisma.favorite.createMany({
      data: avoided.map((recipe) => ({
        profileId: profile.id,
        recipeId: recipe.id,
        sentiment: 'avoid' as const,
      })),
    });

    const made: MealPlan = (await generate({ durationDays: 2, mealCount: 5 }).expect(201)).body;

    expect(made.report).toEqual({
      relaxations: [],
      singleCandidate: [
        { date: '2026-01-05', slot: 'second_breakfast' },
        { date: '2026-01-06', slot: 'second_breakfast' },
      ],
      sameAgain: [],
      pantry: 'empty',
      apart: [],
      breakfastsApart: false,
    });
  });

  describe('the meals with one kind of protein', () => {
    /** The recipes of the catalogue that are chicken meals: chicken gives most of their protein. */
    const CHICKEN = ['chicken-rice-broccoli', 'chicken-sandwich', 'chicken-tomato-skillet'];
    const save = (preferences: Record<string, unknown>) =>
      t
        .http()
        .put(`/api/profiles/${profile.id}`)
        .set(as(user))
        .send({
          ...ProfileInput.parse(profile),
          preferences: { ...profile.preferences, ...preferences },
        });
    /** How many meals of each day of a plan are chicken meals. */
    const chickenMeals = async (plan: MealPlan): Promise<number[]> => {
      const chicken = new Set(
        (await t.prisma.recipe.findMany({ where: { slug: { in: CHICKEN } } })).map(
          (recipe) => recipe.id,
        ),
      );
      return plan.days.map(
        (day) => day.meals.filter((meal) => chicken.has(meal.recipe?.id ?? '')).length,
      );
    };
    /** The profile avoids every lunch and dinner that is no chicken meal. */
    const nothingButChicken = async () => {
      const others = await t.prisma.recipe.findMany({
        where: { slug: { notIn: CHICKEN }, mealTypes: { hasSome: ['lunch', 'dinner'] } },
      });
      await t.prisma.favorite.createMany({
        data: others.map((recipe) => ({
          profileId: profile.id,
          recipeId: recipe.id,
          sentiment: 'avoid' as const,
        })),
      });
    };

    it('are part of the profile, which starts without them, within what they may be set to', async () => {
      expect(profile.preferences).toMatchObject({
        maxMealsPerDaySameKind: null,
        maxMealsPerWeekSameKind: null,
        kindLimits: [],
      });
      const own = [
        { kind: 'eggs', perDay: null, perWeek: 2 },
        { kind: 'fish', perDay: 1, perWeek: null },
      ];

      expect(
        (
          await save({
            maxMealsPerDaySameKind: 1,
            maxMealsPerWeekSameKind: 4,
            kindLimits: own,
          }).expect(200)
        ).body.preferences,
      ).toMatchObject({ maxMealsPerDaySameKind: 1, maxMealsPerWeekSameKind: 4, kindLimits: own });
      expect(
        (await save({ maxMealsPerDaySameKind: null, maxMealsPerWeekSameKind: null }).expect(200))
          .body.preferences,
      ).toMatchObject({ maxMealsPerDaySameKind: null, maxMealsPerWeekSameKind: null });
      await save({ maxMealsPerDaySameKind: 0 }).expect(400);
      await save({ maxMealsPerDaySameKind: 6 }).expect(400);
      await save({ maxMealsPerWeekSameKind: 36 }).expect(400);
      await save({ kindLimits: [{ kind: 'eggs', perDay: null, perWeek: null }] }).expect(400);
      await save({ kindLimits: [own[0], { ...own[1], kind: 'eggs' }] }).expect(400);
      await save({ kindLimits: [{ kind: 'nuts', perDay: 1, perWeek: null }] }).expect(400);
    });

    it('keep the meals of a plan inside them, where the recipes allow', async () => {
      const aWeek = { durationDays: 7, mealCount: 3 };
      let mostOnADay = 0;
      let mostInTheWeek = 0;
      for (let i = 0; i < 6; i += 1) {
        const meals = await chickenMeals(await aPlan(t, user, profile, aWeek));
        mostOnADay = Math.max(mostOnADay, ...meals);
        mostInTheWeek = Math.max(
          mostInTheWeek,
          meals.reduce((sum, count) => sum + count, 0),
        );
      }
      // Without limits, which a new profile has none of, plans have more chicken than one meal a day and two a week.
      expect(mostOnADay).toBeGreaterThan(1);
      expect(mostInTheWeek).toBeGreaterThan(2);

      await save({ kindLimits: [{ kind: 'chicken', perDay: 1, perWeek: 2 }] }).expect(200);
      for (let i = 0; i < 6; i += 1) {
        const meals = await chickenMeals(await aPlan(t, user, profile, aWeek));
        expect(Math.max(...meals)).toBeLessThanOrEqual(1);
        expect(meals.reduce((sum, count) => sum + count, 0)).toBeLessThanOrEqual(2);
      }
    });

    it('stand in the way of a day that cannot keep inside them, and give way when the request says they may', async () => {
      await nothingButChicken();
      await save({ maxMealsPerDaySameKind: 1 }).expect(200);
      const aDay = { durationDays: 1, mealCount: 3 };

      const refused = await generate(aDay).expect(422);
      expect(refused.body.details.needs).toEqual(['kind_same_day']);

      const made: MealPlan = (
        await generate({ ...aDay, allowRelaxations: ['kind_same_day'] }).expect(201)
      ).body;
      expect(made.report!.relaxations).toEqual([
        { date: '2026-01-05', slot: 'dinner', gaveWay: ['kind_same_day'] },
      ]);
    });

    it('stand in the way of a week that cannot keep inside them, and give way when the request says they may', async () => {
      await nothingButChicken();
      await save({ maxMealsPerWeekSameKind: 4 }).expect(200);
      const threeDays = { durationDays: 3, mealCount: 3 };

      const refused = await generate(threeDays).expect(422);
      expect(refused.body.details.needs).toContain('ingredient_cap');

      const made: MealPlan = (
        await generate({ ...threeDays, allowRelaxations: [...PLAN_RELAXATIONS] }).expect(201)
      ).body;
      expect(
        made.report!.relaxations.filter((meal) => meal.gaveWay.includes('ingredient_cap')),
      ).toHaveLength(2);
    });
  });

  describe('with something in the pantry', () => {
    const streak = async (): Promise<number> =>
      (await t.prisma.profile.findUniqueOrThrow({ where: { id: profile.id } })).inventoryBiasStreak;

    beforeEach(async () => {
      const rice = await t.prisma.ingredient.findFirstOrThrow({ where: { slug: 'white-rice' } });
      await t.prisma.inventoryItem.create({
        data: { profileId: profile.id, ingredientId: rice.id, quantity: 1000, unit: 'g' },
      });
    });

    it('says that the pantry counted, and counts the plan as one made with it', async () => {
      const made: MealPlan = (await generate({ durationDays: 2 }).expect(201)).body;

      expect(made.report!.pantry).toBe('counted');
      expect(await streak()).toBe(1);
    });

    it('counts no fresh stock past its best-before day, until it is said to be still good', async () => {
      // The day before the client's: the generation's own day here.
      await t.prisma.inventoryItem.updateMany({
        where: { profileId: profile.id },
        data: { bestBefore: new Date('2025-12-31') },
      });
      expect(
        ((await generate({ durationDays: 2 }).expect(201)).body as MealPlan).report!.pantry,
      ).toBe('empty');

      await t.prisma.inventoryItem.updateMany({
        where: { profileId: profile.id },
        data: { keptPastDate: true },
      });
      expect(
        ((await generate({ durationDays: 2 }).expect(201)).body as MealPlan).report!.pantry,
      ).toBe('counted');
    });

    it('does not count a plan that was refused', async () => {
      await generate(sixBreakfasts).expect(422);
      expect(await streak()).toBe(0);

      await generate({ ...sixBreakfasts, allowRelaxations: ['variety_floor'] }).expect(201);
      expect(await streak()).toBe(1);
    });

    it('says when no recipe uses what is in it, and when the plan was asked to leave it aside', async () => {
      const pepper = await t.prisma.ingredient.create({
        data: {
          slug: 'pantry-only-pepper',
          name: 'Pantry-only pepper',
          category: 'spices',
          canonicalUnit: 'g',
          caloriesPer100: 250,
          proteinPer100: 10,
          fatPer100: 3,
          carbsPer100: 60,
        },
      });
      await t.prisma.inventoryItem.deleteMany({ where: { profileId: profile.id } });
      await t.prisma.inventoryItem.create({
        data: { profileId: profile.id, ingredientId: pepper.id, quantity: 50, unit: 'g' },
      });
      try {
        expect(
          ((await generate({ durationDays: 2 }).expect(201)).body as MealPlan).report!.pantry,
        ).toBe('unused');
        expect(
          (
            (
              await generate({
                durationDays: 2,
                startDate: '2026-02-02',
                respectInventory: false,
              }).expect(201)
            ).body as MealPlan
          ).report!.pantry,
        ).toBe('not_asked');
        expect(await streak()).toBe(0);
      } finally {
        await t.prisma.inventoryItem.deleteMany({ where: { profileId: profile.id } });
        await t.prisma.ingredient.delete({ where: { id: pepper.id } });
      }
    });

    it('counts a plan that is made again, and not a day or a few days of it filled again', async () => {
      const made: MealPlan = (await generate({ durationDays: 3 }).expect(201)).body;
      expect(await streak()).toBe(1);

      await t
        .http()
        .post(`/api/meal-plans/${made.id}/days/${made.days[1]!.id}/regenerate`)
        .set(as(user))
        .send({ includePast: true })
        .expect(201);
      await t
        .http()
        .post(`/api/meal-plans/${made.id}/regenerate`)
        .set(as(user))
        .send({ from: made.days[0]!.date, to: made.days[1]!.date, includePast: true })
        .expect(201);
      expect(await streak()).toBe(1);

      await t
        .http()
        .post(`/api/meal-plans/${made.id}/regenerate`)
        .set(as(user))
        .send({ includePast: true })
        .expect(201);
      expect(await streak()).toBe(2);
    });

    it('loses no step when plans are made at the same moment', async () => {
      const made = await race(4, (index) =>
        generate({ durationDays: 1, startDate: `2026-03-0${index + 1}` }).then((res) => res.status),
      );

      expect(made.map((result) => (result.status === 'fulfilled' ? result.value : 0))).toEqual([
        201, 201, 201, 201,
      ]);
      expect(await streak()).toBe(4);
    });

    it('says that the pantry did not count in the round that leaves it out', async () => {
      await t.prisma.profile.update({
        where: { id: profile.id },
        data: { inventoryBiasStreak: 5 },
      });

      const made: MealPlan = (await generate({ durationDays: 2 }).expect(201)).body;

      expect(made.report!.pantry).toBe('left_out');
      expect(await streak()).toBe(0);
    });
  });
});
