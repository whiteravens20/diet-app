// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { randomUUID } from 'node:crypto';
import {
  dayAfter,
  MAX_THAW_TAKEN,
  type MealPlan,
  type Profile,
  type ThawFood,
} from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

describe('what a day takes out of the freezer, answered', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;
  // The client's day may be the server's or the one next to it: the plan starts on the server's day.
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = dayAfter(today, 1);
  const PARCEL = 7;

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

  /**
   * A plan of three days from today (or of `days`) with chicken (150 g) at the lunch of every day but the first, and a
   * package of 286 g of it in the freezer, number 7, which the plan takes out for tomorrow and eats whole over two days.
   */
  const chickenTomorrow = async (days = 3) => {
    const chicken = await t.prisma.ingredient.findFirstOrThrow({
      where: { slug: 'chicken-breast' },
    });
    const frozen = await t.prisma.inventoryItem.create({
      data: {
        profileId: profile.id,
        ingredientId: chicken.id,
        quantity: 286,
        unit: 'g',
        bestBefore: new Date(dayAfter(today, 20)),
        frozen: true,
        parcel: PARCEL,
      },
    });
    const plan = await aPlan(t, user, profile, { startDate: today, durationDays: days });
    const kept = await t.prisma.mealPlan.findUniqueOrThrow({ where: { id: plan.id } });
    await t.prisma.mealPlan.update({
      where: { id: plan.id },
      data: {
        report: {
          ...(kept.report as object),
          freezer: {
            from: today,
            stock: [
              {
                ingredientId: chicken.id,
                amount: 286,
                parcel: PARCEL,
                bestBefore: dayAfter(today, 20),
              },
            ],
          },
        },
      },
    });
    const [tofu, chickenRice] = await Promise.all(
      ['tofu-rice-bowl', 'chicken-rice-broccoli'].map((slug) =>
        t.prisma.recipe.findUniqueOrThrow({ where: { slug } }),
      ),
    );
    for (const [index, day] of plan.days.entries())
      for (const meal of day.meals)
        await t.prisma.plannedMeal.update({
          where: { id: meal.id },
          data: {
            recipeId: (index > 0 && meal.mealType === 'lunch' ? chickenRice! : tofu!).id,
            servings: 1,
            quantityScale: 1,
            source: 'CATALOGUE',
            leftoverFromDate: null,
            leftoverFromMealType: null,
            toppingKey: null,
            toppingAmount: null,
            rests: [],
          },
        });
    const lunch = plan.days[1]!.meals.find((meal) => meal.mealType === 'lunch')!;
    return { plan, chicken, frozen, tofu: tofu!, lunch };
  };

  const taken = (planId: string, ingredientId: string) => ({
    planId,
    ingredientId,
    parcel: PARCEL,
    profileId: profile.id,
    amount: 286,
  });
  const post = (body: object, day = today, who: TestUser = user, of = profile.id) =>
    t.http().post(`/api/profiles/${of}/thaw`).set(as(who)).set('X-Client-Date', day).send(body);
  const read = async (planId: string): Promise<MealPlan> =>
    (
      await t
        .http()
        .get(`/api/meal-plans/${planId}`)
        .set(as(user))
        .set('X-Client-Date', today)
        .expect(200)
    ).body as MealPlan;
  const pantry = (ingredientId: string) =>
    t.prisma.inventoryItem.findMany({
      where: { profileId: profile.id, ingredientId },
      orderBy: [{ frozen: 'asc' }, { parcel: 'asc' }],
    });
  const day = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);
  const undo = (date: string, clientDay = today) =>
    t
      .http()
      .delete(`/api/profiles/${profile.id}/thaw/${date}`)
      .set(as(user))
      .set('X-Client-Date', clientDay);
  const stored = async (date: string) =>
    (
      await t.prisma.thawAnswer.findUniqueOrThrow({
        where: { profileId_date: { profileId: profile.id, date: new Date(date) } },
      })
    ).taken;
  /** What "Wyjęte" says of a food: every package and portion the day takes out of it, as both clients write it. */
  const asTheClientsSay = (food: ThawFood) =>
    food.parcels.map((one) => ({
      planId: food.planId,
      ingredientId: food.ingredientId,
      parcel: one.parcel,
      profileId: one.profileId,
      amount: one.amount,
    }));

  /**
   * A plan of three days from today that wastes less, with chicken (150 g) at the lunch of today and of the day after
   * tomorrow: what today leaves of its pack goes into the freezer, and the day after tomorrow takes a portion of it out.
   */
  const restOnTheThirdDay = async () => {
    const chicken = await t.prisma.ingredient.findFirstOrThrow({
      where: { slug: 'chicken-breast' },
    });
    const plan = await aPlan(t, user, profile, {
      startDate: today,
      durationDays: 3,
      lessWaste: true,
    });
    const [tofu, chickenRice] = await Promise.all(
      ['tofu-rice-bowl', 'chicken-rice-broccoli'].map((slug) =>
        t.prisma.recipe.findUniqueOrThrow({ where: { slug } }),
      ),
    );
    for (const [index, day] of plan.days.entries())
      for (const meal of day.meals)
        await t.prisma.plannedMeal.update({
          where: { id: meal.id },
          data: {
            recipeId: (index !== 1 && meal.mealType === 'lunch' ? chickenRice! : tofu!).id,
            servings: 1,
            quantityScale: 1,
            source: 'CATALOGUE',
            leftoverFromDate: null,
            leftoverFromMealType: null,
            toppingKey: null,
            toppingAmount: null,
            rests: [],
          },
        });
    const third = dayAfter(today, 2);
    const foodOf = async () =>
      (await read(plan.id)).packs.thaw
        .find((one) => one.date === third)!
        .foods.find((one) => one.ingredientId === chicken.id)!;
    return { plan, chicken, third, food: await foodOf(), foodOf };
  };

  it('"Wyjęte" moves the package into the fresh stock, thawed, to be eaten by the day after; the plan eats it on its day and the next alone', async () => {
    const { plan, chicken, lunch, tofu } = await chickenTomorrow();
    const before = (await read(plan.id)).packs.thaw.find((one) => one.date === tomorrow)!;
    expect(before.foods).toEqual([
      expect.objectContaining({
        ingredientId: chicken.id,
        amount: 286,
        mealTypes: ['lunch'],
        later: { amount: 136, date: dayAfter(today, 2), mealType: 'lunch' },
        left: 0,
        parcels: [expect.objectContaining({ parcel: PARCEL, mealType: 'lunch', out: false })],
      }),
    ]);

    const answered = await post({
      answer: 'taken',
      date: tomorrow,
      taken: [taken(plan.id, chicken.id)],
    }).expect(200);
    expect(answered.body).toEqual({
      date: tomorrow,
      none: false,
      taken: [taken(plan.id, chicken.id)],
    });

    const rows = await pantry(chicken.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ frozen: false, parcel: 0, quantity: 286, unit: 'g' });
    expect(day(rows[0]!.bestBefore)).toBe(dayAfter(tomorrow, 1));
    expect(day(rows[0]!.thawedOn)).toBe(today);
    const after = (await read(plan.id)).packs.thaw.find((one) => one.date === tomorrow)!;
    expect(after.foods[0]!.parcels[0]!.out).toBe(true);

    // Tomorrow's lunch changed: the package, thawed, is not moved to a later day that eats the food.
    await t.prisma.plannedMeal.update({ where: { id: lunch.id }, data: { recipeId: tofu.id } });
    const changed = await read(plan.id);
    expect(changed.packs.fromFreezer).toEqual([
      expect.objectContaining({
        ingredientId: chicken.id,
        date: tomorrow,
        amount: 286,
        eaten: 150,
      }),
    ]);
  });

  it('joins fresh stock of the food on the earlier of the two days; "Cofnij" before the day puts both back as they were', async () => {
    const { plan, chicken, frozen } = await chickenTomorrow();
    await t.prisma.inventoryItem.create({
      data: {
        profileId: profile.id,
        ingredientId: chicken.id,
        quantity: 100,
        unit: 'g',
        bestBefore: new Date(tomorrow),
      },
    });
    await post({ answer: 'taken', date: tomorrow, taken: [taken(plan.id, chicken.id)] }).expect(
      200,
    );
    const joined = await pantry(chicken.id);
    expect(joined).toHaveLength(1);
    expect(joined[0]).toMatchObject({ frozen: false, quantity: 386 });
    // Fresh stock going off tomorrow, before the thawed food's last day: the joined row keeps tomorrow.
    expect(day(joined[0]!.bestBefore)).toBe(tomorrow);

    await undo(tomorrow).expect(204);
    const back = await pantry(chicken.id);
    expect(back).toHaveLength(2);
    expect(back[0]).toMatchObject({ frozen: false, quantity: 100, thawedOn: null });
    expect(day(back[0]!.bestBefore)).toBe(tomorrow);
    expect(back[1]).toMatchObject({ frozen: true, parcel: PARCEL, quantity: 286 });
    expect(day(back[1]!.bestBefore)).toBe(day(frozen.bestBefore));
    expect(await t.prisma.thawAnswer.count()).toBe(0);
  });

  it('"Cofnij" leaves food added since with the day it was added with, no longer thawed', async () => {
    const { plan, chicken } = await chickenTomorrow();
    await post({ answer: 'taken', date: tomorrow, taken: [taken(plan.id, chicken.id)] }).expect(
      200,
    );
    const goodUntil = dayAfter(today, 6);
    await t
      .http()
      .post('/api/inventory')
      .set(as(user))
      .send({
        profileId: profile.id,
        ingredientId: chicken.id,
        quantity: 400,
        unit: 'g',
        bestBefore: goodUntil,
      })
      .expect(201);

    await undo(tomorrow).expect(204);

    const [fresh, frozen] = await pantry(chicken.id);
    expect(fresh).toMatchObject({ frozen: false, quantity: 400, thawedOn: null });
    expect(day(fresh!.bestBefore)).toBe(goodUntil);
    expect(frozen).toMatchObject({ frozen: true, parcel: PARCEL, quantity: 286 });
  });

  it('"Cofnij" gives fresh stock past its day back as it was said of it: still good', async () => {
    const { plan, chicken } = await chickenTomorrow();
    const yesterday = dayAfter(today, -1);
    await t.prisma.inventoryItem.create({
      data: {
        profileId: profile.id,
        ingredientId: chicken.id,
        quantity: 100,
        unit: 'g',
        bestBefore: new Date(yesterday),
        keptPastDate: true,
      },
    });
    await post({ answer: 'taken', date: tomorrow, taken: [taken(plan.id, chicken.id)] }).expect(
      200,
    );
    expect((await pantry(chicken.id))[0]).toMatchObject({ quantity: 386, keptPastDate: false });

    await undo(tomorrow).expect(204);

    const [fresh] = await pantry(chicken.id);
    expect(fresh).toMatchObject({ quantity: 100, keptPastDate: true, thawedOn: null });
    expect(day(fresh!.bestBefore)).toBe(yesterday);
  });

  it.each([
    ['the earlier day first', [1, 2]],
    ['the later day first', [2, 1]],
  ])(
    'of two packages taken out for two days, "Cofnij" leaves the other one thawed and by its own day, and the fresh stock as it was after both: %s',
    async (_order, [first, second]) => {
      const { plan, chicken } = await chickenTomorrow();
      const goodUntil = dayAfter(today, 9);
      const row = { profileId: profile.id, ingredientId: chicken.id, unit: 'g' } as const;
      await t.prisma.inventoryItem.createMany({
        data: [
          { ...row, quantity: 300, frozen: true, parcel: PARCEL + 1, bestBefore: null },
          { ...row, quantity: 100, bestBefore: new Date(goodUntil) },
        ],
      });
      /** The package taken out for a day so many days on: what it holds, and the last day it keeps. */
      const packages = new Map([
        [1, { parcel: PARCEL, amount: 286, until: dayAfter(today, 2) }],
        [2, { parcel: PARCEL + 1, amount: 300, until: dayAfter(today, 3) }],
      ]);
      for (const [on, { parcel, amount }] of packages)
        await post({
          answer: 'taken',
          date: dayAfter(today, on),
          taken: [{ ...taken(plan.id, chicken.id), parcel, amount }],
        }).expect(200);
      expect(day((await pantry(chicken.id))[0]!.bestBefore)).toBe(dayAfter(today, 2));

      await undo(dayAfter(today, first!)).expect(204);

      const left = packages.get(second!)!;
      const [joined] = await pantry(chicken.id);
      expect(joined).toMatchObject({ frozen: false, quantity: 100 + left.amount });
      expect(day(joined!.bestBefore)).toBe(left.until);
      expect(day(joined!.thawedOn)).toBe(today);

      await undo(dayAfter(today, second!)).expect(204);

      const [fresh, ...frozen] = await pantry(chicken.id);
      expect(fresh).toMatchObject({ frozen: false, quantity: 100, thawedOn: null });
      expect(day(fresh!.bestBefore)).toBe(goodUntil);
      expect(frozen.map(({ parcel, quantity }) => [parcel, quantity])).toEqual([
        [PARCEL, 286],
        [PARCEL + 1, 300],
      ]);
    },
  );

  it.each([
    [1, 2, 3],
    [1, 3, 2],
    [2, 1, 3],
    [2, 3, 1],
    [3, 1, 2],
    [3, 2, 1],
  ])(
    'of three packages taken out for three days, "Cofnij" of days %i, %i and %i leaves the row by the first of the last days of what is in it',
    async (...order) => {
      const { plan, chicken } = await chickenTomorrow(5);
      const goodUntil = dayAfter(today, 9);
      const row = { profileId: profile.id, ingredientId: chicken.id, unit: 'g' } as const;
      await t.prisma.inventoryItem.createMany({
        data: [
          ...[1, 2].map((more) => ({
            ...row,
            quantity: 286,
            frozen: true,
            parcel: PARCEL + more,
            bestBefore: null,
          })),
          { ...row, quantity: 100, bestBefore: new Date(goodUntil) },
        ],
      });
      for (const on of [1, 2, 3])
        await post({
          answer: 'taken',
          date: dayAfter(today, on),
          taken: [{ ...taken(plan.id, chicken.id), parcel: PARCEL + on - 1 }],
        }).expect(200);

      const out = new Set([1, 2, 3]);
      for (const on of order) {
        await undo(dayAfter(today, on)).expect(204);
        out.delete(on);

        const fresh = (await pantry(chicken.id)).find((item) => !item.frozen)!;
        const first = out.size > 0 ? dayAfter(today, Math.min(...out) + 1) : goodUntil;
        expect([fresh.quantity, day(fresh.bestBefore), fresh.thawedOn !== null]).toEqual([
          100 + 286 * out.size,
          first,
          out.size > 0,
        ]);
      }
    },
  );

  it('notes a package a shopping list took for the plan once, whichever day names it, and changes nothing in the pantry', async () => {
    const { plan, chicken, frozen } = await chickenTomorrow(5);
    // The list took the package when its row was ticked: gone from the pantry, the plan's.
    await t.prisma.inventoryItem.delete({ where: { id: frozen.id } });
    await t.prisma.shoppingList.create({
      data: {
        planId: plan.id,
        fromDate: new Date(today),
        toDate: new Date(dayAfter(today, 2)),
        items: {
          create: [
            {
              ingredientId: chicken.id,
              name: 'Chicken breast',
              category: chicken.category,
              totalQuantity: 300,
              unit: 'g',
              pantryMoves: [{ unit: 'g', quantity: -286, frozen: true, parcel: PARCEL }],
            },
          ],
        },
      },
    });

    const answered = await post({
      answer: 'taken',
      date: tomorrow,
      taken: [taken(plan.id, chicken.id)],
    }).expect(200);
    expect(answered.body.taken).toEqual([taken(plan.id, chicken.id)]);
    expect(await pantry(chicken.id)).toEqual([]);
    // Said again, it is noted once: a package comes out once.
    const again = await post({
      answer: 'taken',
      date: tomorrow,
      taken: [taken(plan.id, chicken.id)],
    }).expect(200);
    expect(again.body.taken).toEqual([taken(plan.id, chicken.id)]);
    // Nor for another day of the plan, days later.
    const later = await post({
      answer: 'taken',
      date: dayAfter(today, 4),
      taken: [taken(plan.id, chicken.id)],
    }).expect(200);
    expect(later.body.taken).toEqual([]);
    const after = (await read(plan.id)).packs.thaw.find((one) => one.date === tomorrow)!;
    expect(after.foods[0]!.parcels[0]!.out).toBe(true);
  });

  it('"Nic nie wyjmuję" quiets the day, and "Wyjęte" said after it speaks again', async () => {
    const { plan, chicken } = await chickenTomorrow();
    await post({ answer: 'none', date: tomorrow }).expect(200);
    expect((await read(plan.id)).packs.thaw.find((one) => one.date === tomorrow)!.quiet).toBe(true);
    expect((await pantry(chicken.id))[0]).toMatchObject({ frozen: true, parcel: PARCEL });

    await post({ answer: 'taken', date: tomorrow, taken: [taken(plan.id, chicken.id)] }).expect(
      200,
    );
    expect((await read(plan.id)).packs.thaw.find((one) => one.date === tomorrow)!.quiet).toBe(
      false,
    );
  });

  it('takes a package out of the other profile\'s freezer in a joint kitchen once, and "Cofnij" puts it back there', async () => {
    const ewa = await aProfile(t, user, {
      name: 'Ewa',
      sex: 'female',
      heightCm: 165,
      weightKg: 60,
    });
    const chicken = await t.prisma.ingredient.findFirstOrThrow({
      where: { slug: 'chicken-breast' },
    });
    // The package is in Ewa's freezer; the plan made together eats chicken at my lunches from tomorrow.
    await t.prisma.inventoryItem.create({
      data: {
        profileId: ewa.id,
        ingredientId: chicken.id,
        quantity: 286,
        unit: 'g',
        bestBefore: new Date(dayAfter(today, 20)),
        frozen: true,
        parcel: PARCEL,
      },
    });
    const mine = await aPlan(t, user, profile, {
      startDate: today,
      durationDays: 3,
      withProfileId: ewa.id,
    });
    const theirs = await read(mine.joint!.planId);
    const freezerOf = async (planId: string, stock: object[]) => {
      const kept = await t.prisma.mealPlan.findUniqueOrThrow({ where: { id: planId } });
      await t.prisma.mealPlan.update({
        where: { id: planId },
        data: { report: { ...(kept.report as object), freezer: { from: today, stock } } },
      });
    };
    await freezerOf(mine.id, []);
    await freezerOf(theirs.id, [
      { ingredientId: chicken.id, amount: 286, parcel: PARCEL, bestBefore: dayAfter(today, 20) },
    ]);
    const [tofu, chickenRice] = await Promise.all(
      ['tofu-rice-bowl', 'chicken-rice-broccoli'].map((slug) =>
        t.prisma.recipe.findUniqueOrThrow({ where: { slug } }),
      ),
    );
    for (const plan of [mine, theirs])
      for (const [index, day] of plan.days.entries())
        for (const meal of day.meals)
          await t.prisma.plannedMeal.update({
            where: { id: meal.id },
            data: {
              recipeId: (plan === mine && index > 0 && meal.mealType === 'lunch'
                ? chickenRice!
                : tofu!
              ).id,
              servings: 1,
              quantityScale: 1,
              source: 'CATALOGUE',
              sharedMealId: null,
              leftoverFromDate: null,
              leftoverFromMealType: null,
              toppingKey: null,
              toppingAmount: null,
              rests: [],
            },
          });
    const hers = {
      planId: mine.id,
      ingredientId: chicken.id,
      parcel: PARCEL,
      profileId: ewa.id,
      amount: 286,
    };
    const before = (await read(mine.id)).packs.thaw.find((one) => one.date === tomorrow)!;
    expect(before.foods[0]!.parcels).toEqual([
      expect.objectContaining({ parcel: PARCEL, profileId: ewa.id, out: false }),
    ]);
    const ewasPantry = () =>
      t.prisma.inventoryItem.findMany({
        where: { profileId: ewa.id, ingredientId: chicken.id },
        orderBy: [{ frozen: 'asc' }, { parcel: 'asc' }],
      });

    // Taken out from my note: the package goes into Ewa's fresh stock, thawed.
    const answered = await post({ answer: 'taken', date: tomorrow, taken: [hers] }).expect(200);
    expect(answered.body.taken).toEqual([hers]);
    expect(await ewasPantry()).toEqual([
      expect.objectContaining({ frozen: false, parcel: 0, quantity: 286 }),
    ]);
    expect(await pantry(chicken.id)).toEqual([]);

    // Ewa says the same package is out: it comes out once, and both notes say it is out.
    const again = await post(
      { answer: 'taken', date: tomorrow, taken: [{ ...hers, planId: theirs.id }] },
      today,
      user,
      ewa.id,
    ).expect(200);
    expect(again.body.taken).toEqual([]);
    expect(await ewasPantry()).toHaveLength(1);
    const after = (await read(mine.id)).packs.thaw.find((one) => one.date === tomorrow)!;
    expect(after.foods[0]!.parcels[0]!.out).toBe(true);

    // "Cofnij" before the day: the package is back in Ewa's freezer with its number and its day.
    await t
      .http()
      .delete(`/api/profiles/${profile.id}/thaw/${tomorrow}`)
      .set(as(user))
      .set('X-Client-Date', today)
      .expect(204);
    const back = await ewasPantry();
    expect(back).toEqual([
      expect.objectContaining({ frozen: true, parcel: PARCEL, quantity: 286, thawedOn: null }),
    ]);
    expect(day(back[0]!.bestBefore)).toBe(dayAfter(today, 20));
  });

  it("leaves alone another account's plan and package that an answer names", async () => {
    const { plan, chicken } = await chickenTomorrow();
    const stranger = await aUser(t);
    const theirs = await aProfile(t, stranger);
    await aPlan(t, stranger, theirs, { startDate: today, durationDays: 3 });

    // The stranger answers a day of its own plan, naming this account's plan, profile and package as taken out.
    const answered = await post(
      { answer: 'taken', date: tomorrow, taken: [taken(plan.id, chicken.id)] },
      today,
      stranger,
      theirs.id,
    ).expect(200);

    expect(answered.body.taken).toEqual([]);
    expect(await pantry(chicken.id)).toEqual([
      expect.objectContaining({ frozen: true, parcel: PARCEL, quantity: 286, thawedOn: null }),
    ]);
    const food = (await read(plan.id)).packs.thaw.find((one) => one.date === tomorrow)!.foods[0]!;
    expect(food.parcels.map((one) => one.out)).toEqual([false]);
  });

  it('takes a package out once, refuses a day gone, a day no plan holds and another account, and never freezes thawed stock', async () => {
    const { plan, chicken } = await chickenTomorrow();
    await post({ answer: 'taken', date: tomorrow, taken: [taken(plan.id, chicken.id)] }).expect(
      200,
    );
    const again = await post({
      answer: 'taken',
      date: tomorrow,
      taken: [taken(plan.id, chicken.id)],
    }).expect(200);
    expect(again.body.taken).toHaveLength(1);
    expect((await pantry(chicken.id))[0]).toMatchObject({ quantity: 286 });

    const gone = await post({ answer: 'none', date: dayAfter(today, -1) }, today).expect(409);
    expect(gone.body.error).toBe('THAW_DAY_GONE');
    // A month on, where the plan of three days holds no day: nothing is kept for it.
    const unplanned = await post({ answer: 'none', date: dayAfter(today, 30) }).expect(404);
    expect(unplanned.body.error).toBe('DAY_NOT_FOUND');
    expect(await t.prisma.thawAnswer.count({ where: { profileId: profile.id } })).toBe(1);

    const stranger = await aUser(t);
    await post({ answer: 'none', date: tomorrow }, today, stranger).expect(404);

    const fresh = (await pantry(chicken.id))[0]!;
    const refused = await t
      .http()
      .post(`/api/inventory/${fresh.id}/freeze`)
      .set(as(user))
      .set('X-Client-Date', today)
      .send({})
      .expect(409);
    expect(refused.body.error).toBe('THAWED_NOT_FROZEN_AGAIN');
  });
  it('keeps a portion of a rest the plan froze itself as often as its packs take one out for the day, and says it taken out', async () => {
    const { chicken, third, food, foodOf } = await restOnTheThirdDay();
    expect(food.parcels).toEqual([
      expect.objectContaining({ parcel: null, profileId: null, out: false }),
    ]);
    const asked = asTheClientsSay(food);

    // The same portion five times in one answer, and twice more in answers of their own: kept once.
    const first = await post({ answer: 'taken', date: third, taken: Array(5).fill(asked).flat() });
    expect(first.status).toBe(200);
    expect(first.body.taken).toEqual(asked);
    await post({ answer: 'taken', date: third, taken: asked }).expect(200);
    expect((await post({ answer: 'taken', date: third, taken: asked })).body.taken).toEqual(asked);
    expect(await stored(third)).toEqual(asked);
    // A note: nothing of the pantry moved for it.
    expect(await pantry(chicken.id)).toEqual([]);
    expect((await foodOf()).parcels.map((one) => one.out)).toEqual([true]);
  });

  it("leaves out a portion of a rest of a food, or for a day, the plan's packs do not name", async () => {
    const { third, food } = await restOnTheThirdDay();
    const tofu = await t.prisma.ingredient.findFirstOrThrow({ where: { slug: 'firm-tofu' } });
    const asked = asTheClientsSay(food);

    // Tofu is eaten every day but is no rest of the freezer, and tomorrow takes no chicken out.
    const notNamed = await post({
      answer: 'taken',
      date: third,
      taken: [{ ...asked[0]!, ingredientId: tofu.id }],
    }).expect(200);
    expect(notNamed.body.taken).toEqual([]);
    const notThatDay = await post({ answer: 'taken', date: tomorrow, taken: asked }).expect(200);
    expect(notThatDay.body.taken).toEqual([]);
    expect(await stored(third)).toEqual([]);
    expect(await stored(tomorrow)).toEqual([]);
    // Nor of a plan the account does not have.
    const other = await post({
      answer: 'taken',
      date: third,
      taken: [{ ...asked[0]!, planId: randomUUID() }],
    }).expect(200);
    expect(other.body.taken).toEqual([]);
  });

  it("holds a day's answer to what one answer may name, and cuts a longer row to what the plan names when it is next written", async () => {
    const { third, food } = await restOnTheThirdDay();
    const asked = asTheClientsSay(food);
    const madeUp = () => ({ ...asked[0]!, ingredientId: randomUUID() });

    for (let round = 0; round < 2; round += 1)
      await post({
        answer: 'taken',
        date: third,
        taken: Array.from({ length: MAX_THAW_TAKEN }, madeUp),
      }).expect(200);
    expect(await stored(third)).toEqual([]);

    // A row as an answer could make it before it was held to the plan: a thousand portions nobody froze beside its own.
    await t.prisma.thawAnswer.update({
      where: { profileId_date: { profileId: profile.id, date: new Date(third) } },
      data: { taken: [...Array.from({ length: 1000 }, madeUp), ...asked] },
    });
    await post({ answer: 'taken', date: third, taken: asked }).expect(200);
    expect(await stored(third)).toEqual(asked);
  });

  it("leaves a package in its freezer when the day's answer names as many as one answer may", async () => {
    const { plan, chicken } = await chickenTomorrow();
    // A day's answer full of what lists took: one more package has no room, and is not taken out without it.
    await t.prisma.thawAnswer.create({
      data: {
        profileId: profile.id,
        date: new Date(tomorrow),
        taken: Array.from({ length: MAX_THAW_TAKEN }, (_, index) => ({
          ...taken(plan.id, chicken.id),
          parcel: 100 + index,
        })),
      },
    });

    const full = await post({
      answer: 'taken',
      date: tomorrow,
      taken: [taken(plan.id, chicken.id)],
    }).expect(200);
    expect(full.body.taken).toHaveLength(MAX_THAW_TAKEN);
    expect((await pantry(chicken.id))[0]).toMatchObject({ frozen: true, parcel: PARCEL });
  });

  it('counts an answer once for each plan it names with a portion of a rest', async () => {
    await chickenTomorrow();
    const rests = (plans: number) =>
      Array.from({ length: plans }, () => ({
        planId: randomUUID(),
        ingredientId: randomUUID(),
        parcel: null,
        profileId: null,
        amount: 100,
      }));

    await post({ answer: 'taken', date: tomorrow, taken: rests(2) }).expect(200);
    // Thirty-one plans are more than a minute of answers allows.
    const refused = await post({ answer: 'taken', date: tomorrow, taken: rests(31) }).expect(429);
    expect(refused.body.error).toBe('RATE_LIMITED');
  });

  it("goes by the day of the account's time zone, whatever day the client names", async () => {
    // A zone where it is another day than in UTC now: twelve hours behind before eleven, fourteen ahead from then on.
    // Each is another day from ten to noon, so the request has an hour either side of the switch.
    const behind = new Date().getUTCHours() < 11;
    await t.prisma.user.update({
      where: { id: user.id },
      data: { timeZone: behind ? 'Etc/GMT+12' : 'Pacific/Kiritimati' },
    });
    await chickenTomorrow();

    if (behind) {
      // Yesterday still where the account is: today's answer is taken back, though the client names today.
      await post({ answer: 'none', date: today }, today).expect(200);
      await undo(today, today).expect(204);
    } else {
      // Tomorrow already where the account is: today is gone, and tomorrow's answer is kept, though the client names today.
      expect((await post({ answer: 'none', date: today }, today).expect(409)).body.error).toBe(
        'THAW_DAY_GONE',
      );
      await post({ answer: 'none', date: tomorrow }, today).expect(200);
      expect((await undo(tomorrow, today).expect(409)).body.error).toBe('THAW_ANSWER_KEPT');
    }
  });

  it('goes by the day in UTC for an account without a time zone, whatever day the client names', async () => {
    await chickenTomorrow();
    await post({ answer: 'none', date: today }, today).expect(200);

    // The client names yesterday: today's answer is kept on the day itself.
    expect((await undo(today, dayAfter(today, -1)).expect(409)).body.error).toBe(
      'THAW_ANSWER_KEPT',
    );
    await undo(tomorrow, dayAfter(today, -1)).expect(204);
  });
});
