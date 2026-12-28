// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { MealPlan, Profile } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sealKey } from '../ai/key-cipher.js';
import { AccountEmail } from '../auth/account-email.js';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aPrivateRecipe, aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { ACCOUNT_EXPORT_FORMAT } from './account-export.service.js';

/** What the file holds, as far as these tests read it. */
interface Exported {
  format: string;
  exportedAt: string;
  account: Record<string, unknown>;
  sessions: unknown[];
  aiProviders: Record<string, unknown>[];
  profiles: (Record<string, unknown> & { id: string; preferences: Record<string, unknown> })[];
  weights: { profileId: string; kg: number }[];
  targets: { profileId: string; from: string }[];
  dayTargets: { profileId: string; date: string }[];
  daySettings: {
    profileId: string;
    date: string;
    dayType: string | null;
    calorieTarget: number | null;
  }[];
  water: { profileId: string; day: string; ml: number }[];
  diary: Record<string, unknown>[];
  pantry: Record<string, unknown>[];
  markedRecipes: Record<string, unknown>[];
  favoriteSets: Record<string, unknown>[];
  ownRecipes: (Record<string, unknown> & { title: string; ingredients: unknown[] })[];
  ownProducts: Record<string, unknown>[];
  plans: {
    id: string;
    profileId: string;
    days: {
      date: string;
      meals: Record<string, unknown>[];
      keptChoice: string | null;
      keptAt: string | null;
      history: { cause: string; own: boolean; changes: { meals: unknown[] } }[];
    }[];
    shoppingLists: { householdId: string | null; items: unknown[] }[];
  }[];
  householdLists: {
    id: string;
    fromDate: string;
    toDate: string;
    createdAt: string;
    parts: { planId: string; fromDate: string; toDate: string }[];
  }[];
  notifications: Record<string, unknown>[];
  thawAnswers: Record<string, unknown>[];
  aiCalls: Record<string, unknown>[];
  productChanges: Record<string, unknown>[];
  productLookups: Record<string, unknown>[];
  mails: Record<string, unknown>[];
  complete: boolean;
}

describe('everything an account holds, as one file', () => {
  let t: TestApp;
  let user: TestUser;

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
  });

  const asked = (by: TestUser = user) =>
    t
      .http()
      .get('/api/users/me/export')
      .set(as(by))
      .buffer(true)
      .parse((res, done) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (piece: string) => (text += piece));
        res.on('end', () => done(null, text));
      });
  /** The file as text, and as what it says. */
  const fileOf = async (by: TestUser = user): Promise<{ text: string; file: Exported }> => {
    const text = (await asked(by).expect(200)).body as string;
    return { text, file: JSON.parse(text) as Exported };
  };

  /** Give the account something of everything it can hold. */
  async function filled(of: TestUser = user): Promise<{ profile: Profile; plan: MealPlan }> {
    const profile = await aProfile(t, of, {
      name: 'Anna',
      targetWeightKg: 74,
      targetWeightBy: '2027-06-30',
      preferences: { allergens: ['peanuts'], preferredCuisines: ['asian'] } as never,
    });
    const plan = await aPlan(t, of, profile, { durationDays: 2 });
    const breakfast = plan.days[0]!.meals[0]!;
    await t
      .http()
      .patch(`/api/meal-plans/${plan.id}/meals/${breakfast.id}/eaten`)
      .set(as(of))
      .send({ eaten: true })
      .expect(200);
    await t
      .http()
      .post(`/api/meal-plans/${plan.id}/days/${plan.days[0]!.date}/custom-meal`)
      .set(as(of))
      .send({
        name: 'Soup from the canteen',
        mealType: 'snack',
        nutrition: { calories: 200, protein: 10, fat: 5, carbs: 25 },
      })
      .expect(201);
    await t
      .http()
      .post('/api/shopping-lists/generate')
      .set(as(of))
      .send({ planId: plan.id })
      .expect(201);
    const rice = await t.prisma.ingredient.findFirstOrThrow({ where: { slug: 'white-rice' } });
    const shared = await t.prisma.recipe.findFirstOrThrow({ where: { slug: 'tofu-rice-bowl' } });
    await aPrivateRecipe(t, of, { title: 'My variant' });
    await t.prisma.weightEntry.create({ data: { profileId: profile.id, kg: 79.5 } });
    await t.prisma.waterEntry.create({
      data: { profileId: profile.id, day: new Date('2026-03-01'), ml: 330 },
    });
    // A day of the diary no plan held, given a target of its own.
    await t.prisma.diaryDaySetting.create({
      data: { profileId: profile.id, date: new Date('2026-03-02'), calorieTarget: 2400 },
    });
    await t
      .http()
      .post('/api/diary/entries')
      .set(as(of))
      .send({
        profileId: profile.id,
        date: plan.days[0]!.date,
        mealType: 'snack',
        kind: 'ingredient',
        ingredientId: rice.id,
        amount: { quantity: 50, unit: 'g' },
      })
      .expect(201);
    await t.prisma.notification.create({
      data: { profileId: profile.id, type: 'weight_reminder', payload: { profileId: profile.id } },
    });
    await t.prisma.thawAnswer.create({
      data: {
        profileId: profile.id,
        date: new Date(`${plan.days[1]!.date}T00:00:00Z`),
        taken: [
          {
            planId: plan.id,
            ingredientId: rice.id,
            parcel: 2,
            profileId: profile.id,
            amount: 165,
          },
        ],
      },
    });
    await t.prisma.favorite.create({
      data: { profileId: profile.id, recipeId: shared.id, sentiment: 'often', tags: ['quick'] },
    });
    await t.prisma.favoriteSet.create({
      data: { profileId: profile.id, label: 'Workday', slots: { lunch: shared.id } },
    });
    // Fresh rice that a package taken out went into, and a package still in the freezer.
    await t.prisma.inventoryItem.create({
      data: {
        profileId: profile.id,
        ingredientId: rice.id,
        quantity: 500,
        unit: 'g',
        thawedOn: new Date(`${plan.days[0]!.date}T00:00:00Z`),
      },
    });
    await t.prisma.inventoryItem.create({
      data: {
        profileId: profile.id,
        ingredientId: rice.id,
        quantity: 165,
        unit: 'g',
        frozen: true,
        parcel: 3,
      },
    });
    await t.prisma.aiProviderConfig.create({
      data: {
        userId: of.id,
        provider: 'openai',
        model: 'gpt',
        encryptedKey: sealKey('sk-of-the-account', 'a1'.repeat(32), of.id),
      },
    });
    await t.prisma.aiUsageLog.create({
      data: {
        userId: of.id,
        provider: 'openai',
        model: 'gpt',
        operation: 'meal-swap',
        mode: 'byok',
        outcome: 'COMPLETED',
        promptTokens: 120,
      },
    });
    await t.prisma.ownProductChange.create({ data: { userId: of.id, kind: 'written' } });
    await t.prisma.productLookup.create({ data: { userId: of.id } });
    await t.prisma.accountMail.create({ data: { userId: of.id, kind: 'password_reset' } });
    return { profile, plan };
  }

  it('is a whole document for an account that holds nothing yet: who it is, and every list empty', async () => {
    const answered = await asked().expect(200);
    const file = JSON.parse(answered.body as string) as Exported;

    expect(answered.headers['content-type']).toMatch(/^application\/json/);
    expect(answered.headers['content-disposition']).toMatch(
      /^attachment; filename="diet-app-account-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect(answered.headers['cache-control']).toBe('no-store');
    expect(file.format).toBe(ACCOUNT_EXPORT_FORMAT);
    expect(Date.parse(file.exportedAt)).not.toBeNaN();
    // The address in clear: it is the account's own. An instance that sends no mail takes an address as it is given.
    expect(file.account).toEqual({
      email: user.email,
      emailChange: null,
      displayName: expect.any(String),
      emailVerified: true,
      locale: 'en',
      theme: 'system',
      palette: 'default',
      aiMode: 'none',
      weightUnit: null,
      timeZone: null,
      createdAt: expect.any(String),
      secondFactorSince: null,
      operatorAiApprovedAt: null,
    });
    expect(file.sessions).toHaveLength(1);
    for (const list of [
      'aiProviders',
      'profiles',
      'weights',
      'targets',
      'dayTargets',
      'daySettings',
      'water',
      'diary',
      'pantry',
      'markedRecipes',
      'favoriteSets',
      'ownRecipes',
      'ownProducts',
      'plans',
      'notifications',
      'thawAnswers',
      'aiCalls',
      'productChanges',
      'productLookups',
      'mails',
    ] as const)
      expect(file[list], list).toEqual([]);
    // The last thing in the file: a file that was cut short does not have it.
    expect(file.complete).toBe(true);
    expect((answered.body as string).endsWith('"complete":true}')).toBe(true);
  });

  it('holds what the account holds: its profiles and what was logged, eaten, kept, marked, planned and listed for them', async () => {
    const { profile, plan } = await filled();

    const { file } = await fileOf();

    expect(file.profiles).toHaveLength(1);
    expect(file.profiles[0]).toMatchObject({
      id: profile.id,
      name: 'Anna',
      age: 30,
      heightCm: 180,
      weightKg: 80,
      targetWeightKg: 74,
      // A day of the calendar, as the profile names it.
      targetWeightBy: '2027-06-30',
      dietType: 'balanced',
    });
    expect(file.profiles[0]!.preferences).toMatchObject({
      allergens: ['peanuts'],
      preferredCuisines: ['asian'],
      maxTimesPerWeekSameMeal: 3,
    });
    expect(file.weights).toEqual([expect.objectContaining({ profileId: profile.id, kg: 79.5 })]);
    // What it aimed at from its first day: one row, the changes of that day its last.
    expect(file.targets).toEqual([expect.objectContaining({ profileId: profile.id })]);
    expect(file.water).toEqual([
      { profileId: profile.id, day: '2026-03-01', ml: 330, createdAt: expect.any(String) },
    ]);
    expect(file.daySettings).toEqual([
      { profileId: profile.id, date: '2026-03-02', dayType: null, calorieTarget: 2400 },
    ]);
    expect(file.diary).toEqual([
      {
        profileId: profile.id,
        date: plan.days[0]!.date,
        mealType: 'snack',
        kind: 'ingredient',
        name: expect.any(String),
        recipeId: null,
        ingredientId: expect.any(String),
        productId: null,
        productSource: null,
        servings: null,
        quantity: 50,
        unit: 'g',
        nutrition: { calories: 180, protein: 3.5, fat: 0.3, carbs: 39.5 },
        label: null,
        labelAtLeast: [],
        alcohol: null,
        estimated: false,
        estimatedMacros: [],
        takenFromPantry: [],
        createdAt: expect.any(String),
      },
    ]);
    // Each row with its package's number and the day a package taken out went into it.
    expect([...file.pantry].sort((a, b) => Number(a.frozen) - Number(b.frozen))).toEqual([
      expect.objectContaining({
        ingredientSlug: 'white-rice',
        quantity: 500,
        unit: 'g',
        frozen: false,
        parcel: 0,
        thawedOn: plan.days[0]!.date,
      }),
      expect.objectContaining({
        ingredientSlug: 'white-rice',
        quantity: 165,
        unit: 'g',
        frozen: true,
        parcel: 3,
        thawedOn: null,
      }),
    ]);
    expect(file.markedRecipes).toEqual([
      expect.objectContaining({
        recipeSlug: 'tofu-rice-bowl',
        sentiment: 'often',
        tags: ['quick'],
      }),
    ]);
    expect(file.favoriteSets).toEqual([expect.objectContaining({ label: 'Workday' })]);
    expect(file.ownRecipes).toEqual([expect.objectContaining({ title: 'My variant' })]);
    expect(file.ownRecipes[0]!.ingredients.length).toBeGreaterThan(0);
    expect(file.notifications).toEqual([expect.objectContaining({ type: 'weight_reminder' })]);
    const rice = await t.prisma.ingredient.findFirstOrThrow({ where: { slug: 'white-rice' } });
    expect(file.thawAnswers).toEqual([
      {
        profileId: profile.id,
        date: plan.days[1]!.date,
        none: false,
        taken: [
          { planId: plan.id, ingredientId: rice.id, parcel: 2, profileId: profile.id, amount: 165 },
        ],
        createdAt: expect.any(String),
      },
    ]);
    expect(file.aiCalls).toEqual([
      expect.objectContaining({
        provider: 'openai',
        operation: 'meal-swap',
        outcome: 'COMPLETED',
        promptTokens: 120,
      }),
    ]);
    // When a product was written, and nothing of which product it was.
    expect(file.productChanges).toEqual([{ kind: 'written', at: expect.any(String) }]);
    // When a code was asked about, and nothing of which code it was.
    expect(file.productLookups).toEqual([{ at: expect.any(String) }]);
    // When a link was mailed, and nothing of the link or the address.
    expect(file.mails).toEqual([{ kind: 'password_reset', at: expect.any(String) }]);

    expect(file.plans).toHaveLength(1);
    const [exported] = file.plans;
    expect(exported).toMatchObject({
      id: plan.id,
      profileId: profile.id,
      startDate: plan.startDate,
      durationDays: 2,
      dietType: 'balanced',
      // The week of its profile it took: every day usual.
      weekKinds: null,
      // What the plan gave the pantry of its frozen rests and of what its packs leave: nothing yet.
      frozenKept: [],
      packsKept: [],
    });
    expect(exported!.days.map((day) => day.date)).toEqual(plan.days.map((day) => day.date));
    const firstDay = exported!.days[0]!.meals;
    // The meals of the plan, the one of the account's own among them, and the one that was marked as eaten.
    expect(firstDay).toHaveLength(plan.days[0]!.meals.length + 1);
    expect(firstDay.filter((meal) => meal.eatenAt !== null)).toHaveLength(1);
    expect(firstDay.find((meal) => meal.recipeId === null)).toMatchObject({
      mealType: 'snack',
      ownName: 'Soup from the canteen',
      ownNutrition: { calories: 200, protein: 10, fat: 5, carbs: 25 },
    });
    expect(firstDay.find((meal) => meal.recipeId !== null)).toMatchObject({
      recipe: expect.any(String),
      servings: expect.any(Number),
    });
    expect(exported!.shoppingLists).toHaveLength(1);
    expect(exported!.shoppingLists[0]!.items.length).toBeGreaterThan(0);
    // The changes of the first day, the oldest first: the meal marked eaten, then the meal of the account's own.
    expect(exported!.days[0]!.history.map((change) => [change.cause, change.own])).toEqual([
      ['eaten', true],
      ['own-meal', true],
    ]);
    // The meal of the account's own came with it, as did the portions the day was given for it.
    expect(exported!.days[0]!.history[1]!.changes.meals).toContainEqual(
      expect.objectContaining({ mealType: 'snack', before: null }),
    );
    expect(exported!.days[0]).toMatchObject({ keptChoice: null, keptAt: null });
  });

  it("lists a day's meals in the order they are eaten and a list's rows by aisle and name, wherever the database keeps them", async () => {
    const { plan } = await filled();
    // A row that is written again moves within its table, and a table that was restored is laid out anew.
    for (const { id } of [...plan.days[0]!.meals].reverse())
      await t.prisma.plannedMeal.update({ where: { id }, data: { servings: 1 } });
    const listed = await t.prisma.shoppingListItem.findMany({ orderBy: { name: 'desc' } });
    for (const { id } of listed)
      await t.prisma.shoppingListItem.update({ where: { id }, data: { alreadyHaveQuantity: 0 } });

    const { file } = await fileOf();

    const exported = file.plans.find((one) => one.id === plan.id)!;
    const eaten = ['breakfast', 'second_breakfast', 'lunch', 'snack', 'dinner'];
    const meals = exported.days[0]!.meals.map((meal) => meal.mealType as string);
    expect(meals).toEqual([...meals].sort((a, b) => eaten.indexOf(a) - eaten.indexOf(b)));
    expect(new Set(meals).size).toBeGreaterThan(2);
    const rows = exported.shoppingLists.flatMap((list) =>
      (list.items as { category: string; name: string }[]).map((item) => [
        item.category,
        item.name,
      ]),
    );
    expect(rows.length).toBeGreaterThan(3);
    const byAisle = new Map<string, string[]>();
    for (const [category, name] of rows)
      byAisle.set(category!, [...(byAisle.get(category!) ?? []), name!]);
    // Each aisle once, its rows by name.
    expect(rows.map(([category]) => category)).toEqual(
      [...byAisle].flatMap(([category, names]) => names.map(() => category)),
    );
    for (const names of byAisle.values()) expect(names).toEqual([...names].sort());
  });

  it('holds the fibre, sugars, salt and saturated fat of what was logged, and which of them are only a part', async () => {
    const profile = await aProfile(t, user);
    const today = new Date().toISOString().slice(0, 10);
    const log = (entry: Record<string, unknown>) =>
      t
        .http()
        .post('/api/diary/entries')
        .set(as(user))
        .set('X-Client-Date', today)
        .send({ profileId: profile.id, date: today, mealType: 'breakfast', ...entry })
        .expect(201);
    const oats = await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'rolled-oats' } });
    const porridge = await t.prisma.recipe.findUniqueOrThrow({
      where: { slug: 'oat-porridge-with-banana' },
    });
    await log({
      kind: 'ingredient',
      ingredientId: oats.id,
      amount: { quantity: 50, unit: 'g' },
    });
    // The oat drink and the banana of this porridge give none of the four.
    await log({ kind: 'recipe', recipeId: porridge.id, servings: 1 });

    const { file } = await fileOf();

    expect(file.diary.find((entry) => entry.ingredientId === oats.id)).toMatchObject({
      label: {
        fiber: expect.closeTo(5, 5),
        sugars: expect.closeTo(0.5, 5),
        salt: expect.closeTo(0.01, 5),
        saturatedFat: expect.closeTo(0.6, 5),
      },
      labelAtLeast: [],
    });
    expect(file.diary.find((entry) => entry.recipeId === porridge.id)).toMatchObject({
      label: {
        fiber: expect.any(Number),
        sugars: expect.any(Number),
        salt: expect.any(Number),
        saturatedFat: expect.any(Number),
      },
      labelAtLeast: ['fiber', 'sugars', 'salt', 'saturatedFat'],
    });
  });

  it("holds the products the account wrote, with what became of them, and no one else's", async () => {
    const other = await aUser(t);
    const sentAt = new Date('2026-11-02T10:00:00.000Z');
    await t.prisma.ownProduct.create({
      data: {
        userId: user.id,
        code: '5900512320359',
        name: 'Chleb babci',
        searchText: 'chleb babci',
        unit: 'g',
        calories: 245,
        protein: 8,
        state: 'rejected',
        reason: 'Na etykiecie jest inaczej.',
        sentAt,
      },
    });
    await t.prisma.ownProduct.create({
      data: { userId: other.id, name: 'Cudzy', searchText: 'cudzy', unit: 'g', calories: 100 },
    });

    const { text, file } = await fileOf();

    expect(file.ownProducts).toEqual([
      expect.objectContaining({
        code: '5900512320359',
        name: 'Chleb babci',
        unit: 'g',
        per100: expect.objectContaining({ calories: 245, protein: 8, fat: null }),
        state: 'rejected',
        reason: 'Na etykiecie jest inaczej.',
        sentAt: sentAt.toISOString(),
      }),
    ]);
    expect(text.includes('Cudzy')).toBe(false);
  });

  it('holds the alcohol its products say', async () => {
    await t.prisma.ownProduct.create({
      data: {
        userId: user.id,
        name: 'Nalewka babci',
        searchText: 'nalewka babci',
        unit: 'ml',
        calories: 250,
        alcoholByVolume: 30,
      },
    });

    const { file } = await fileOf();

    expect(file.ownProducts).toEqual([
      expect.objectContaining({ name: 'Nalewka babci', alcoholByVolume: 30 }),
    ]);
  });

  it('holds nothing that proves who the account is: no password, no token, no key, no secret', async () => {
    await filled();
    // A second factor, which the session the account holds has passed.
    await t.prisma.secondFactor.create({
      data: {
        userId: user.id,
        secretEncrypted: 'the-sealed-secret',
        lastStep: 0,
        recoveryCodes: { create: [{ codeHash: 'a-recovery-hash' }] },
      },
    });
    await t.prisma.refreshToken.updateMany({
      where: { userId: user.id },
      data: { secondFactorAt: new Date() },
    });
    const stored = await t.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const tokens = await t.prisma.refreshToken.findMany({ where: { userId: user.id } });
    const config = await t.prisma.aiProviderConfig.findFirstOrThrow({ where: { userId: user.id } });

    const { text, file } = await fileOf();

    for (const secret of [
      user.password,
      stored.passwordHash,
      stored.emailIndex,
      stored.emailEncrypted,
      user.accessToken,
      user.refreshToken,
      'sk-of-the-account',
      config.encryptedKey!,
      'the-sealed-secret',
      'a-recovery-hash',
      ...tokens.map((token) => token.tokenHash),
    ]) {
      expect(text.includes(secret), `the file holds "${secret.slice(0, 12)}…"`).toBe(false);
    }
    for (const name of [
      'passwordHash',
      'encryptedKey',
      'secretEncrypted',
      'tokenHash',
      'codeHash',
      'emailIndex',
    ])
      expect(text.includes(name), name).toBe(false);
    // That there is a key, and that sign-in takes a second step, it does say.
    expect(file.aiProviders).toEqual([
      expect.objectContaining({ provider: 'openai', model: 'gpt', hasKey: true }),
    ]);
    expect(file.account.secondFactorSince).toEqual(expect.any(String));
  });

  it('says since when the operator has let the account use its AI provider', async () => {
    const approvedAt = new Date('2026-10-20T08:00:00.000Z');
    await t.prisma.user.update({
      where: { id: user.id },
      data: { operatorAiApprovedAt: approvedAt },
    });

    const { file } = await fileOf();

    expect(file.account.operatorAiApprovedAt).toBe(approvedAt.toISOString());
  });

  it("says which of OpenRouter's endpoints may serve the account's own key, and that another provider has no such choice", async () => {
    for (const config of [
      {
        provider: 'openrouter',
        apiKey: 'sk-or-test',
        model: 'some/model',
        dataPolicy: 'no_retention',
      },
      { provider: 'openai', apiKey: 'sk-test', model: 'gpt' },
    ])
      await t.http().put('/api/ai/providers').set(as(user)).send(config).expect(200);

    const { file } = await fileOf();

    expect(file.aiProviders).toEqual([
      expect.objectContaining({ provider: 'openai', dataPolicy: null }),
      expect.objectContaining({ provider: 'openrouter', dataPolicy: 'no_retention' }),
    ]);
  });

  it('holds nothing of another account', async () => {
    const other = await aUser(t);
    const { profile: theirs, plan: theirPlan } = await filled(other);
    await filled();

    const { text, file } = await fileOf();

    expect(text.includes(other.email)).toBe(false);
    expect(text.includes(theirs.id)).toBe(false);
    expect(text.includes(theirPlan.id)).toBe(false);
    expect(file.profiles).toHaveLength(1);
    expect(file.plans).toHaveLength(1);
    expect(file.aiCalls).toHaveLength(1);
  });

  it("holds a household list with its parts, and says of each plan's list whose part it is", async () => {
    const plans = [
      await aPlan(t, user, await aProfile(t, user, { name: 'Adam' }), { durationDays: 3 }),
      await aPlan(t, user, await aProfile(t, user, { name: 'Ewa' }), { durationDays: 3 }),
    ];
    const made = (
      await t
        .http()
        .post('/api/household-lists')
        .set(as(user))
        .send({
          planIds: plans.map((plan) => plan.id),
          fromDate: plans[0]!.days[1]!.date,
          toDate: plans[0]!.days[2]!.date,
        })
        .expect(201)
    ).body as { id: string; createdAt: string };

    const { file } = await fileOf();

    expect(file.householdLists).toEqual([
      {
        id: made.id,
        fromDate: plans[0]!.days[1]!.date,
        toDate: plans[0]!.days[2]!.date,
        createdAt: made.createdAt,
        parts: expect.arrayContaining(
          plans.map((plan) => ({
            planId: plan.id,
            fromDate: plan.days[1]!.date,
            toDate: plan.days[2]!.date,
          })),
        ),
      },
    ]);
    expect(file.plans.map((plan) => plan.shoppingLists.map((list) => list.householdId))).toEqual([
      [made.id],
      [made.id],
    ]);
  });

  it('writes every row of a long table once, however many pages it is read in', async () => {
    const profile = await aProfile(t, user);
    const second = await aProfile(t, user, { name: 'Second' });
    // More weights than two pages hold, and more plans than two pages of plans.
    await t.prisma.weightEntry.createMany({
      data: Array.from({ length: 450 }, (_, index) => ({
        profileId: index % 2 ? profile.id : second.id,
        kg: 60 + index / 10,
      })),
    });
    await t.prisma.mealPlan.createMany({
      data: Array.from({ length: 45 }, (_, index) => ({
        profileId: profile.id,
        startDate: new Date(Date.UTC(2026, 0, 1 + index)),
        durationDays: 1,
        dietType: 'balanced' as const,
        calorieTarget: 2000,
        options: {},
        seed: index,
      })),
    });

    const { file } = await fileOf();

    expect(file.weights).toHaveLength(450);
    expect(new Set(file.weights.map((entry) => entry.kg)).size).toBe(450);
    expect(file.plans).toHaveLength(45);
    expect(new Set(file.plans.map((plan) => plan.id)).size).toBe(45);
    expect(file.complete).toBe(true);
  });

  it("has a recipe of the account's own in every language it has a text in, the words written in the account's among them", async () => {
    const recipe = await aPrivateRecipe(t, user, { title: 'Bowl (with chicken)' });
    // As a swap of an ingredient leaves a recipe: a text in each language, its own row being the English.
    await t.prisma.recipe.update({ where: { id: recipe.id }, data: { origin: 'swap' } });
    const english = { locale: 'en', title: 'Bowl (with chicken)', description: 'A bowl.' };
    await t.prisma.recipeTranslation.createMany({
      data: [
        { recipeId: recipe.id, ...english, steps: ['Cook the chicken.'] },
        {
          recipeId: recipe.id,
          locale: 'pl',
          title: 'Miska (z kurczakiem)',
          description: 'Miska.',
          steps: ['Ugotuj kurczaka.'],
        },
      ],
    });
    const words = {
      title: 'Miska babci',
      description: 'Na niedzielny obiad.',
      steps: ['Usmaż kurczaka na maśle.'],
    };
    await t
      .http()
      .put(`/api/recipes/${recipe.id}/text`)
      .set(as(user))
      .set('accept-language', 'pl')
      .send(words)
      .expect(200);

    const { file } = await fileOf();

    expect(file.ownRecipes[0]).toMatchObject({
      title: 'Bowl (with chicken)',
      texts: [
        { ...english, steps: ['Cook the chicken.'] },
        { locale: 'pl', ...words },
      ],
    });
  });

  it('holds a recipe the account deleted too, while the instance keeps it, and says since when it is', async () => {
    const kept = await aPrivateRecipe(t, user, { title: 'Kept' });
    const gone = await aPrivateRecipe(t, user, { title: 'Gone' });
    const deletedAt = new Date('2026-12-20T08:00:00.000Z');
    await t.prisma.recipe.update({ where: { id: gone.id }, data: { deletedAt } });

    const { file } = await fileOf();

    expect(
      Object.fromEntries(file.ownRecipes.map((recipe) => [recipe.id, recipe.deletedAt])),
    ).toEqual({ [kept.id]: null, [gone.id]: deletedAt.toISOString() });
  });

  it('says the address the account asked to move to, while the link that confirms it is good, and never the link', async () => {
    const asked = async (address: string, of: { usedAt?: Date; expiresAt?: Date } = {}) =>
      t.prisma.emailChangeToken.create({
        data: {
          userId: user.id,
          newEmailEncrypted: t.app.get(AccountEmail).sealPending(address, user.id),
          newEmailIndex: `index-of-${address}`,
          tokenHash: `hash-of-${address}`,
          expiresAt: new Date(Date.now() + 3_600_000),
          ...of,
        },
      });
    await asked('followed@example.test', { usedAt: new Date() });
    await asked('too-late@example.test', { expiresAt: new Date(Date.now() - 1000) });
    expect((await fileOf()).file.account.emailChange).toBeNull();
    const open = await asked('new@example.test');

    const { text, file } = await fileOf();

    expect(file.account.emailChange).toEqual({
      email: 'new@example.test',
      askedAt: open.createdAt.toISOString(),
      until: open.expiresAt.toISOString(),
    });
    for (const secret of [open.tokenHash, open.newEmailIndex, open.newEmailEncrypted])
      expect(text.includes(secret)).toBe(false);
  });

  it('is for the account that is signed in, a few times an hour', async () => {
    await t.http().get('/api/users/me/export').expect(401);

    for (let time = 0; time < 6; time += 1) await asked().expect(200);
    const held = await t.http().get('/api/users/me/export').set(as(user));
    // Another account has its own count.
    const other = await aUser(t);

    expect(held.status).toBe(429);
    await asked(other).expect(200);
  });
});
