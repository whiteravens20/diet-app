// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  AiDraftRecipeRequest,
  SwapIngredientRequest,
  type MealPlan,
  type Profile,
} from '@diet-app/shared';
import { HttpException } from '@nestjs/common';
import { recipeFacts } from '../engine/recipe-facts.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { IngredientSwapService } from '../meal-plans/ingredient-swap.service.js';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, aUser, as, asAdmin, race, type TestUser } from '../testing/factories.js';
import type { ModelRequest } from '../testing/fake-model.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { AiRecipeDraftService } from './ai-recipe-draft.service.js';
import {
  MAX_PERSONAL_RECIPES,
  MAX_WAITING_SUBMISSIONS,
  PersonalRecipesService,
} from './personal-recipes.service.js';

let t: TestApp;
let drafts: AiRecipeDraftService;
let personal: PersonalRecipesService;

beforeAll(async () => {
  t = await createTestApp();
  await resetDatabase(t.prisma);
  await seedCatalogue(t.prisma);
  drafts = t.app.get(AiRecipeDraftService);
  personal = t.app.get(PersonalRecipesService);
});

afterAll(async () => {
  await t.close();
});

interface Account {
  user: TestUser;
  profile: Profile;
  plan: MealPlan;
}

async function anAccount(): Promise<Account> {
  const user = await aUser(t);
  await t.prisma.user.update({ where: { id: user.id }, data: { aiMode: 'admin' } });
  const profile = await aProfile(t, user);
  return { user, profile, plan: await aPlan(t, user, profile) };
}

const ingredientId = async (slug: string): Promise<string> =>
  (await t.prisma.ingredient.findUniqueOrThrow({ where: { slug } })).id;

/** Put the tofu rice bowl into the first lunch of an account's plan and swap its tofu for chicken. */
async function tofuForChicken(account: Account): Promise<string> {
  const meal = account.plan.days[0]!.meals.find((m) => m.mealType === 'lunch')!;
  const bowl = await t.prisma.recipe.findUniqueOrThrow({ where: { slug: 'tofu-rice-bowl' } });
  await t.prisma.plannedMeal.update({ where: { id: meal.id }, data: { recipeId: bowl.id } });
  await t.app.get(IngredientSwapService).applyIngredientSwap(
    account.user.id,
    'en',
    SwapIngredientRequest.parse({
      planId: account.plan.id,
      plannedMealId: meal.id,
      fromIngredientId: await ingredientId('firm-tofu'),
      toIngredientId: await ingredientId('chicken-breast'),
      acceptChange: true,
    }),
  );
  return (await t.prisma.plannedMeal.findUniqueOrThrow({ where: { id: meal.id } })).recipeId!;
}

/**
 * A recipe of the account's own that a model wrote, as it is stored: no recipe of the library is
 * made the same way. Another amount of chicken makes another recipe.
 */
async function aRecipeOfTheirOwn(account: Account, chicken = 120): Promise<string> {
  const lines = await Promise.all(
    (
      [
        ['chicken-breast', chicken],
        ['tomato', 150],
        ['white-rice', 60],
      ] as const
    ).map(async ([slug, quantity]) => ({
      ingredient: await t.prisma.ingredient.findUniqueOrThrow({ where: { slug } }),
      quantity,
      unit: 'g' as const,
    })),
  );
  return personal.save({
    userId: account.user.id,
    origin: 'ai',
    text: new Map([
      [
        'en',
        {
          title: 'Chicken with tomato and rice',
          description: 'A dinner of my own.',
          steps: ['Cook the rice.', 'Fry the chicken with the tomato.'],
        },
      ],
    ]),
    modelWrote: new Set(['en']),
    servings: 1,
    mealTypes: ['dinner'],
    prepMinutes: 10,
    cookMinutes: 20,
    difficulty: 'easy',
    traits: { taste: 'savoury', form: 'plate', starchBase: 'none' },
    ingredients: lines.map((line) => ({
      ingredientId: line.ingredient.id,
      quantity: line.quantity,
      unit: line.unit,
      note: null,
    })),
    facts: recipeFacts(lines, 1),
  });
}

/** A draft a model writes the same way every time it is asked: three offered ingredients, each used in a step. */
const sameDraft = (request: ModelRequest): string => {
  const offered = [...request.prompt.matchAll(/^- ([a-z0-9-]+): (.+?)(?: \/ .+?)? \(/gm)]
    .map((match) => ({ slug: match[1]!, name: match[2]! }))
    .slice(0, 3);
  return JSON.stringify({
    title: 'The usual bowl',
    description: 'What this model always writes.',
    servings: 1,
    mealTypes: ['lunch'],
    prepMinutes: 5,
    cookMinutes: 10,
    difficulty: 'easy',
    ingredients: offered.map(({ slug }) => ({ slug, quantity: 100, unit: 'g', note: null })),
    steps: [
      `Prepare the ${offered.map(({ name }) => name.toLowerCase()).join(', ')}.`,
      'Cook and serve.',
    ],
  });
};

const draftFor = (account: Account) =>
  drafts.draftFromPrompt(
    account.user.id,
    'en',
    AiDraftRecipeRequest.parse({ profileId: account.profile.id }),
  );

beforeEach(async () => {
  await resetUserData(t.prisma);
  t.model.reset();
});

describe('two users who make the same recipe', () => {
  it('each get a recipe of their own from the same ingredient swap', async () => {
    const [first, second] = [await anAccount(), await anAccount()];

    const firstVariant = await tofuForChicken(first);
    const secondVariant = await tofuForChicken(second);

    expect(secondVariant).not.toBe(firstVariant);
    const rows = await t.prisma.recipe.findMany({
      where: { id: { in: [firstVariant, secondVariant] } },
    });
    expect(rows.map((row) => row.createdByUserId).sort()).toEqual(
      [first.user.id, second.user.id].sort(),
    );
    expect(rows[0]!.fingerprint).toBe(rows[1]!.fingerprint);
    expect(rows[0]!.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('each get a recipe of their own when a model writes them the same draft', async () => {
    t.model.reply({ text: sameDraft, times: 10 });
    const [first, second] = [await anAccount(), await anAccount()];

    const one = await draftFor(first);
    const two = await draftFor(second);

    expect(two.recipe.id).not.toBe(one.recipe.id);
    expect(two.recipe.title).toBe('The usual bowl');
    // Neither can open the other's.
    await t.http().get(`/api/recipes/${one.recipe.id}`).set(as(second.user)).expect(404);
    await t.http().get(`/api/recipes/${two.recipe.id}`).set(as(first.user)).expect(404);
    // The instance's model wrote both: the curators are given the recipe once, for both.
    const queue = await t.prisma.recipeDraft.findMany();
    expect(queue.map((row) => row.sourceRecipeIds.sort())).toEqual([
      [one.recipe.id, two.recipe.id].sort(),
    ]);
  });

  it('keep a recipe made by swapping an ingredient from the curators, however many make it', async () => {
    const [first, second] = [await anAccount(), await anAccount()];

    await tofuForChicken(first);
    await tofuForChicken(second);

    expect(await t.prisma.recipeDraft.count()).toBe(0);
  });
});

describe('one user who makes the same recipe again', () => {
  it('is given the recipe they already have', async () => {
    const account = await anAccount();
    const variant = await tofuForChicken(account);

    expect(await tofuForChicken(account)).toBe(variant);
    expect(await t.prisma.recipe.count({ where: { createdByUserId: account.user.id } })).toBe(1);
  });

  it('gets it back after having deleted it', async () => {
    const account = await anAccount();
    const variant = await tofuForChicken(account);
    await t.http().delete(`/api/recipes/${variant}`).set(as(account.user)).expect(204);
    await t.http().get(`/api/recipes/${variant}`).set(as(account.user)).expect(404);

    expect(await tofuForChicken(account)).toBe(variant);

    await t.http().get(`/api/recipes/${variant}`).set(as(account.user)).expect(200);
    expect(await t.prisma.recipe.count({ where: { createdByUserId: account.user.id } })).toBe(1);
  });

  it('is given the same recipe when a model writes the same draft twice', async () => {
    t.model.reply({ text: sameDraft, times: 10 });
    const account = await anAccount();

    const one = await draftFor(account);
    const two = await draftFor(account);

    expect(two.recipe.id).toBe(one.recipe.id);
    expect(await t.prisma.recipe.count({ where: { createdByUserId: account.user.id } })).toBe(1);
  });

  it('gets one recipe from the same swap made twice at the same moment', async () => {
    const account = await anAccount();
    const second = account.plan.days[1]!.meals.find((m) => m.mealType === 'lunch')!;
    const bowl = await t.prisma.recipe.findUniqueOrThrow({ where: { slug: 'tofu-rice-bowl' } });
    const first = account.plan.days[0]!.meals.find((m) => m.mealType === 'lunch')!;
    await t.prisma.plannedMeal.updateMany({
      where: { id: { in: [first.id, second.id] } },
      data: { recipeId: bowl.id },
    });
    const swap = async (plannedMealId: string) =>
      t.app.get(IngredientSwapService).applyIngredientSwap(
        account.user.id,
        'en',
        SwapIngredientRequest.parse({
          planId: account.plan.id,
          plannedMealId,
          fromIngredientId: await ingredientId('firm-tofu'),
          toIngredientId: await ingredientId('chicken-breast'),
          acceptChange: true,
        }),
      );

    const results = await race(2, (index) => swap(index === 0 ? first.id : second.id));

    // One of the two may lose the plan to the other and be asked to retry; neither fails otherwise.
    for (const result of results) {
      if (result.status === 'rejected') {
        expect(result.reason).toBeInstanceOf(HttpException);
        expect((result.reason as HttpException).getStatus()).toBe(409);
      }
    }
    expect(await t.prisma.recipe.count({ where: { createdByUserId: account.user.id } })).toBe(1);
  });
});

describe('a recipe the shared library already has', () => {
  let shared: string | null = null;

  // The recipe this test makes shared is no user's any more, so clearing the
  // users' data leaves it behind for every later test to trip over.
  afterEach(async () => {
    await resetUserData(t.prisma);
    if (shared) await t.prisma.recipe.delete({ where: { id: shared } });
    shared = null;
  });

  it('is used as it is: nothing is written for the user', async () => {
    const account = await anAccount();
    shared = await tofuForChicken(account);
    await t.prisma.recipe.update({
      where: { id: shared },
      data: { createdByUserId: null, origin: 'curated' },
    });
    const other = await anAccount();

    expect(await tofuForChicken(other)).toBe(shared);

    expect(await t.prisma.recipe.count({ where: { createdByUserId: other.user.id } })).toBe(0);
    expect(await t.prisma.recipeDraft.count()).toBe(0);
  });

  it('is not handed to a profile that marked it to be avoided: the user gets a recipe of their own', async () => {
    const account = await anAccount();
    shared = await tofuForChicken(account);
    await t.prisma.recipe.update({
      where: { id: shared },
      data: { createdByUserId: null, origin: 'curated' },
    });
    const other = await anAccount();
    await t.prisma.favorite.create({
      data: { profileId: other.profile.id, recipeId: shared, sentiment: 'avoid' },
    });

    const own = await tofuForChicken(other);

    expect(own).not.toBe(shared);
    expect((await t.prisma.recipe.findUniqueOrThrow({ where: { id: own } })).createdByUserId).toBe(
      other.user.id,
    );
  });

  it('is a recipe of the catalogue just as well: one made by hand that equals it is not written', async () => {
    const account = await anAccount();
    const porridge = await t.prisma.recipe.findUniqueOrThrow({
      where: { slug: 'milk-porridge' },
      include: { ingredients: { include: { ingredient: true } } },
    });

    const id = await personal.save({
      userId: account.user.id,
      origin: 'swap',
      text: new Map([
        ['en', { title: 'My porridge', description: 'The same thing.', steps: ['Cook.', 'Eat.'] }],
      ]),
      servings: porridge.servings,
      mealTypes: porridge.mealTypes,
      prepMinutes: 5,
      cookMinutes: 5,
      difficulty: 'easy',
      traits: { taste: 'savoury', form: 'plate', starchBase: 'none' },
      // The same lines, in another order.
      ingredients: [...porridge.ingredients].reverse().map((line) => ({
        ingredientId: line.ingredientId,
        quantity: line.quantity,
        unit: line.unit,
        note: null,
      })),
      facts: recipeFacts(porridge.ingredients, porridge.servings),
    });

    expect(id).toBe(porridge.id);
    expect(await t.prisma.recipe.count({ where: { createdByUserId: account.user.id } })).toBe(0);
  });
});

describe('the number of recipes an account may hold', () => {
  it('is capped, and the cap counts only recipes that are not deleted', async () => {
    const account = await anAccount();
    const filler = (index: number, deleted: boolean) => ({
      title: `Filler ${index}`,
      description: '',
      servings: 1,
      prepMinutes: 1,
      cookMinutes: 1,
      origin: 'swap' as const,
      createdByUserId: account.user.id,
      deletedAt: deleted ? new Date() : null,
    });
    await t.prisma.recipe.createMany({
      data: [
        ...Array.from({ length: MAX_PERSONAL_RECIPES - 1 }, (_, index) => filler(index, false)),
        ...Array.from({ length: 5 }, (_, index) => filler(1000 + index, true)),
      ],
    });

    // One place is left.
    await tofuForChicken(account);

    // Another swap, of another ingredient, finds the account full.
    const meal = account.plan.days[1]!.meals.find((m) => m.mealType === 'lunch')!;
    const bowl = await t.prisma.recipe.findUniqueOrThrow({ where: { slug: 'tofu-rice-bowl' } });
    await t.prisma.plannedMeal.update({ where: { id: meal.id }, data: { recipeId: bowl.id } });
    const full = t.app.get(IngredientSwapService).applyIngredientSwap(
      account.user.id,
      'en',
      SwapIngredientRequest.parse({
        planId: account.plan.id,
        plannedMealId: meal.id,
        fromIngredientId: await ingredientId('firm-tofu'),
        toIngredientId: await ingredientId('chickpeas'),
        acceptChange: true,
      }),
    );
    await expect(full).rejects.toMatchObject({
      status: 403,
      response: { error: 'PERSONAL_RECIPE_LIMIT' },
    });
    expect(
      (await t.prisma.plannedMeal.findUniqueOrThrow({ where: { id: meal.id } })).recipeId,
    ).toBe(bowl.id);
  });
});

describe("submitting a recipe of one's own", () => {
  it('puts it before the curators, once', async () => {
    const account = await anAccount();
    const variant = await aRecipeOfTheirOwn(account);

    await personal.submit(account.user.id, variant);
    await personal.submit(account.user.id, variant);

    const queue = await t.prisma.recipeDraft.findMany();
    expect(queue).toHaveLength(1);
    expect(queue[0]!.sourceRecipeIds).toEqual([variant]);
    expect((queue[0]!.titles as Record<string, string>).en).toBeTruthy();
  });

  it('can be done again after the curators deleted the draft', async () => {
    const account = await anAccount();
    const variant = await aRecipeOfTheirOwn(account);
    await personal.submit(account.user.id, variant);
    const [first] = await t.prisma.recipeDraft.findMany();

    await t.http().delete(`/api/admin/drafts/recipes/${first!.id}`).set(asAdmin).expect(204);
    await personal.submit(account.user.id, variant);

    const queue = await t.prisma.recipeDraft.findMany();
    expect(queue).toHaveLength(1);
    expect(queue[0]!.id).not.toBe(first!.id);
    expect(queue[0]!.sourceRecipeIds).toEqual([variant]);
  });

  it('is refused from an account whose e-mail address is not confirmed, and nothing reaches the curators', async () => {
    const account = await anAccount();
    const variant = await aRecipeOfTheirOwn(account);
    await t.prisma.user.update({ where: { id: account.user.id }, data: { emailVerified: false } });

    await expect(personal.submit(account.user.id, variant)).rejects.toMatchObject({
      status: 403,
      response: { error: 'RECIPE_SUBMIT_EMAIL_UNCONFIRMED' },
    });
    expect(await t.prisma.recipeDraft.count()).toBe(0);
  });

  describe('lets the drafts of one account wait for the curators five at a time', () => {
    /** As many recipes of the account submitted and waiting as may wait, and one more not yet submitted. */
    async function fiveWaiting(account: Account): Promise<{ five: string[]; sixth: string }> {
      expect(MAX_WAITING_SUBMISSIONS).toBe(5);
      const five: string[] = [];
      for (let n = 0; n < MAX_WAITING_SUBMISSIONS; n += 1) {
        // Another amount of chicken for each, none of the others' here: another recipe each time.
        const variant = await aRecipeOfTheirOwn(account, 101 + n * 7);
        await personal.submit(account.user.id, variant);
        five.push(variant);
      }
      return { five, sixth: await aRecipeOfTheirOwn(account, 130) };
    }
    const waitingRefusal = {
      status: 403,
      response: { error: 'RECIPE_SUBMISSIONS_WAITING' },
    };

    it('refuses a sixth while they wait, and takes it once the curators decided one', async () => {
      const account = await anAccount();
      const { five, sixth } = await fiveWaiting(account);

      await expect(personal.submit(account.user.id, sixth)).rejects.toMatchObject(waitingRefusal);
      expect(await t.prisma.recipeDraft.count()).toBe(5);

      const decided = await t.prisma.recipeDraft.findFirstOrThrow({
        where: { sourceRecipeIds: { has: five[0]! } },
      });
      await t.prisma.recipeDraft.update({
        where: { id: decided.id },
        data: { status: 'REJECTED' },
      });
      await personal.submit(account.user.id, sixth);
      expect(await t.prisma.recipeDraft.count({ where: { status: 'PENDING' } })).toBe(5);
    });

    it('lets one of the five be sent again, which adds nothing to wait for', async () => {
      const account = await anAccount();
      const { five } = await fiveWaiting(account);

      await personal.submit(account.user.id, five[2]!);

      expect(await t.prisma.recipeDraft.count()).toBe(5);
    });

    it('still counts a draft whose recipe was deleted since: the draft waits all the same', async () => {
      const account = await anAccount();
      const { five, sixth } = await fiveWaiting(account);

      await t.http().delete(`/api/recipes/${five[0]}`).set(as(account.user)).expect(204);

      await expect(personal.submit(account.user.id, sixth)).rejects.toMatchObject(waitingRefusal);
    });

    it("counts each account's on their own", async () => {
      const [one, other] = [await anAccount(), await anAccount()];
      await fiveWaiting(one);

      await personal.submit(other.user.id, await aRecipeOfTheirOwn(other, 140));

      expect(await t.prisma.recipeDraft.count()).toBe(6);
    });

    it('hold when submissions arrive together', async () => {
      const account = await anAccount();
      for (const chicken of [100, 105, 110, 115]) {
        await personal.submit(account.user.id, await aRecipeOfTheirOwn(account, chicken));
      }
      const more = [
        await aRecipeOfTheirOwn(account, 150),
        await aRecipeOfTheirOwn(account, 155),
        await aRecipeOfTheirOwn(account, 160),
      ];

      const answers = await race(3, (n) =>
        t.http().post(`/api/recipes/${more[n]}/submit`).set(as(account.user)),
      );

      expect(
        answers.map((answer) => (answer.status === 'fulfilled' ? answer.value.status : 0)).sort(),
      ).toEqual([204, 403, 403]);
      expect(await t.prisma.recipeDraft.count()).toBe(5);
    });
  });

  it("is refused for another user's recipe as if it did not exist", async () => {
    const [owner, other] = [await anAccount(), await anAccount()];
    const variant = await aRecipeOfTheirOwn(owner);

    await expect(personal.submit(other.user.id, variant)).rejects.toMatchObject({ status: 404 });
    expect(await t.prisma.recipeDraft.count()).toBe(0);
  });

  it('is a request of its own, which may be repeated', async () => {
    const [owner, other] = [await anAccount(), await anAccount()];
    const variant = await aRecipeOfTheirOwn(owner);
    const path = `/api/recipes/${variant}/submit`;

    await t.http().post(path).set(as(owner.user)).expect(204);
    await t.http().post(path).set(as(owner.user)).expect(204);
    expect(await t.prisma.recipeDraft.count()).toBe(1);

    const refused = await t.http().post(path).set(as(other.user)).expect(404);
    expect(refused.body.error).toBe('RECIPE_NOT_FOUND');
    await t.http().post('/api/recipes/not-an-id/submit').set(as(owner.user)).expect(400);
    await t.http().post(path).expect(401);
  });

  it('is refused for a deleted recipe, and for a recipe of the library', async () => {
    const owner = await anAccount();
    const variant = await aRecipeOfTheirOwn(owner);
    await t.http().delete(`/api/recipes/${variant}`).set(as(owner.user)).expect(204);
    const library = await t.prisma.recipe.findUniqueOrThrow({ where: { slug: 'milk-porridge' } });

    await t.http().post(`/api/recipes/${variant}/submit`).set(as(owner.user)).expect(404);
    await t.http().post(`/api/recipes/${library.id}/submit`).set(as(owner.user)).expect(404);
    expect(await t.prisma.recipeDraft.count()).toBe(0);
  });

  it('is refused for a recipe with an ingredient the catalogue does not name', async () => {
    const owner = await anAccount();
    const unnamed = await t.prisma.recipe.create({
      data: {
        title: 'Mine',
        description: '',
        servings: 1,
        prepMinutes: 1,
        cookMinutes: 1,
        origin: 'ai',
        createdByUserId: owner.user.id,
      },
    });

    const refused = await t
      .http()
      .post(`/api/recipes/${unnamed.id}/submit`)
      .set(as(owner.user))
      .expect(409);

    expect(refused.body.error).toBe('RECIPE_NOT_SUBMITTABLE');
  });

  it("is refused for a recipe made by swapping an ingredient, which stays its owner's", async () => {
    const owner = await anAccount();
    const variant = await tofuForChicken(owner);

    const refused = await t
      .http()
      .post(`/api/recipes/${variant}/submit`)
      .set(as(owner.user))
      .expect(409);

    expect(refused.body.error).toBe('RECIPE_SWAP_NOT_SUBMITTABLE');
    expect(await t.prisma.recipeDraft.count()).toBe(0);
  });
});

describe('deleted recipes nobody uses any more', () => {
  it('are removed for good after a while, and only those', async () => {
    const account = await anAccount();
    const longAgo = new Date(Date.now() - 30 * 86_400_000);
    const make = (title: string, deletedAt: Date | null) =>
      t.prisma.recipe.create({
        data: {
          title,
          description: '',
          servings: 1,
          prepMinutes: 1,
          cookMinutes: 1,
          origin: 'swap',
          createdByUserId: account.user.id,
          deletedAt,
        },
      });
    const gone = await make('Deleted long ago, unused', longAgo);
    const recent = await make('Deleted yesterday', new Date(Date.now() - 86_400_000));
    const live = await make('Not deleted', null);
    const planned = await make('Deleted, still in a plan', longAgo);
    await t.prisma.plannedMeal.update({
      where: { id: account.plan.days[0]!.meals[0]!.id },
      data: { recipeId: planned.id },
    });

    expect(await personal.collectDeleted()).toBe(1);

    const left = (
      await t.prisma.recipe.findMany({ where: { createdByUserId: account.user.id } })
    ).map((row) => row.id);
    expect(left).not.toContain(gone.id);
    expect(left).toEqual(expect.arrayContaining([recent.id, live.id, planned.id]));
  });

  it('are held by no favourite and no favourite set, where their owner sees them no more', async () => {
    const account = await anAccount();
    const other = await anAccount();
    const kept = await aRecipeOfTheirOwn(other);
    const [marked, avoided, inSet] = await Promise.all(
      ['Marked', 'Avoided', 'In sets'].map((title) =>
        t.prisma.recipe.create({
          data: {
            title,
            description: '',
            servings: 1,
            prepMinutes: 1,
            cookMinutes: 1,
            origin: 'swap',
            createdByUserId: account.user.id,
          },
        }),
      ),
    );
    const curated = await t.prisma.recipe.findFirstOrThrow({ where: { createdByUserId: null } });
    await t.prisma.favorite.createMany({
      data: [
        { profileId: account.profile.id, recipeId: marked!.id },
        { profileId: account.profile.id, recipeId: avoided!.id, sentiment: 'avoid' },
        { profileId: account.profile.id, recipeId: curated.id },
      ],
    });
    const setOf = (profileId: string, label: string, slots: Record<string, string>) =>
      t.prisma.favoriteSet.create({ data: { profileId, label, slots } });
    await setOf(account.profile.id, 'Two', { lunch: inSet!.id, dinner: curated.id });
    await setOf(account.profile.id, 'Alone', { lunch: inSet!.id });
    await setOf(account.profile.id, 'Without it', { lunch: curated.id });
    await setOf(other.profile.id, "Another account's", { lunch: kept });
    for (const recipe of [marked!, avoided!, inSet!])
      await t.http().delete(`/api/recipes/${recipe.id}`).set(as(account.user)).expect(204);
    const setsOf = async (owner: Account) =>
      Object.fromEntries(
        (
          await t.prisma.favoriteSet.findMany({ where: { profile: { userId: owner.user.id } } })
        ).map((set) => [set.label, set.slots]),
      );

    // Within the week nothing of them goes: made again, one is the recipe it was, with its marks.
    expect(await personal.collectDeleted()).toBe(0);
    expect(Object.keys(await setsOf(account)).sort()).toEqual(['Alone', 'Two', 'Without it']);

    await t.prisma.recipe.updateMany({
      where: { deletedAt: { not: null } },
      data: { deletedAt: new Date(Date.now() - 8 * 86_400_000) },
    });
    expect(await personal.collectDeleted()).toBe(3);

    expect(await t.prisma.recipe.count({ where: { createdByUserId: account.user.id } })).toBe(0);
    expect(
      await t.prisma.favorite.findMany({
        where: { profileId: account.profile.id },
        select: { recipeId: true },
      }),
    ).toEqual([{ recipeId: curated.id }]);
    expect(await setsOf(account)).toEqual({
      Two: { dinner: curated.id },
      'Without it': { lunch: curated.id },
    });
    expect(await setsOf(other)).toEqual({ "Another account's": { lunch: kept } });
  });

  it('wait for the curators while a draft that stands for them is undecided, and leave no pointer behind after', async () => {
    const account = await anAccount();
    const variant = await aRecipeOfTheirOwn(account);
    await personal.submit(account.user.id, variant);
    // In no plan, and deleted long ago.
    await t.prisma.recipe.update({
      where: { id: variant },
      data: { deletedAt: new Date(Date.now() - 30 * 86_400_000) },
    });

    expect(await personal.collectDeleted()).toBe(0);

    await t.prisma.recipeDraft.updateMany({ data: { status: 'REJECTED' } });
    expect(await personal.collectDeleted()).toBe(1);
    expect((await t.prisma.recipeDraft.findFirstOrThrow()).sourceRecipeIds).toEqual([]);
  });
});
