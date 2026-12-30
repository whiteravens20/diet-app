// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { MealPlan, Profile, ShoppingList } from '@diet-app/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { ShoppingListsService } from './shopping-lists.service.js';

/** Three eggs and two slices of bread. */
const EGGS_ON_TOAST = 'scrambled-eggs-on-toast';
const EGG = 'Large egg';
const BREAD = 'Wholegrain bread';

/**
 * An update of the catalogue can change how a food is counted. Here eggs, bought, stocked and listed in pieces, are from
 * then on a food by weight, and nothing says any more what one of them weighs: what was written in pieces before cannot
 * be worked out in grams.
 */
describe('a food the catalogue came to count otherwise', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;
  let plan: MealPlan;
  let eggs: { id: string; gramsPerPiece: number | null; displayUnit: 'piece' | null };

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
    const { id, gramsPerPiece } = await t.prisma.ingredient.findUniqueOrThrow({
      where: { slug: 'large-egg' },
    });
    eggs = { id, gramsPerPiece, displayUnit: 'piece' };
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    user = await aUser(t);
    profile = await aProfile(t, user);
    plan = await aPlan(t, user, profile, { durationDays: 3 });
    const recipe = await t.prisma.recipe.findUniqueOrThrow({ where: { slug: EGGS_ON_TOAST } });
    // Three breakfasts of three eggs: nine, of which six are at home.
    await t.prisma.plannedMeal.updateMany({
      where: { day: { planId: plan.id }, mealType: 'breakfast' },
      data: { recipeId: recipe.id, servings: 1, quantityScale: 1 },
    });
    await t.prisma.inventoryItem.create({
      data: { profileId: profile.id, ingredientId: eggs.id, quantity: 6, unit: 'piece' },
    });
  });

  afterEach(async () => {
    const { id, ...asBefore } = eggs;
    await t.prisma.ingredient.update({ where: { id }, data: asBefore });
  });

  const byWeightFromNow = () =>
    t.prisma.ingredient.update({
      where: { id: eggs.id },
      data: { gramsPerPiece: null, displayUnit: null },
    });
  const aList = async (): Promise<ShoppingList> =>
    (
      await t
        .http()
        .post('/api/shopping-lists/generate')
        .set(as(user))
        .send({ planId: plan.id })
        .expect(201)
    ).body as ShoppingList;
  const read = async (id: string): Promise<ShoppingList> =>
    (await t.http().get(`/api/shopping-lists/${id}`).set(as(user)).expect(200))
      .body as ShoppingList;
  const rowOf = (list: ShoppingList, name = EGG) =>
    list.groups.flatMap((group) => group.items).find((item) => item.name === name)!;
  const edit = async (list: ShoppingList, patch: Record<string, unknown>, name = EGG) =>
    rowOf(
      (
        await t
          .http()
          .patch(`/api/shopping-lists/${list.id}/items/${rowOf(list, name).id}`)
          .set(as(user))
          .send(patch)
          .expect(200)
      ).body as ShoppingList,
      name,
    );
  const atHome = async () =>
    (
      await t.prisma.inventoryItem.findMany({
        where: { profileId: profile.id, ingredientId: eggs.id },
      })
    ).map((row) => `${row.quantity} ${row.unit}`);

  it('stays on a list as it was written, and the list says the menu needs another', async () => {
    const list = await aList();
    expect(rowOf(list)).toMatchObject({ unit: 'piece', totalQuantity: 9, alreadyHaveQuantity: 6 });
    await byWeightFromNow();

    const now = await read(list.id);

    expect(rowOf(now)).toMatchObject({ unit: 'piece', totalQuantity: 9, alreadyHaveQuantity: 6 });
    expect(now.stale).toBe(true);
  });

  it('can still be ticked and unticked, and nothing is taken from the pantry for it or put there', async () => {
    const list = await aList();
    await byWeightFromNow();

    expect(await edit(list, { checked: true })).toMatchObject({ checked: true });
    expect(await atHome()).toEqual(['6 piece']);
    expect(await edit(list, { checked: false })).toMatchObject({ checked: false });
    expect(await atHome()).toEqual(['6 piece']);
  });

  it('gives nothing back when its list goes, and the other foods of the list all that they took', async () => {
    const bread = await t.prisma.inventoryItem.create({
      data: {
        profileId: profile.id,
        ingredientId: (
          await t.prisma.ingredient.findUniqueOrThrow({ where: { slug: 'wholegrain-bread' } })
        ).id,
        quantity: 2000,
        unit: 'g',
      },
    });
    const breadAtHome = async () =>
      (await t.prisma.inventoryItem.findUniqueOrThrow({ where: { id: bread.id } })).quantity;
    const list = await aList();
    // Ticked while the eggs were counted in pieces: the six at home were taken, and the bread for three breakfasts.
    await edit(list, { checked: true });
    await edit(list, { checked: true }, BREAD);
    expect(await atHome()).toEqual([]);
    expect(await breadAtHome()).toBeLessThanOrEqual(2000 - 3 * 70);
    await byWeightFromNow();

    // The list goes before the first of its days: nothing of it is eaten.
    await t.app.get(ShoppingListsService).remove(user.id, list.id, new Date('2026-01-04'));

    // What the list took of the eggs cannot be told in the new unit: the pantry is left without them, and nothing breaks.
    expect(await atHome()).toEqual([]);
    expect(await breadAtHome()).toBe(2000);
  });

  it('is asked for by weight in a list made from then on, and pieces at home cover none of it', async () => {
    await byWeightFromNow();

    const row = rowOf(await aList());

    expect(row).toMatchObject({ unit: 'g', alreadyHaveQuantity: 0, checked: false });
    expect(row.totalQuantity).toBeGreaterThanOrEqual(3 * 165);
    expect(await atHome()).toEqual(['6 piece']);
  });

  it('can be removed from the pantry, and a list that counted on it keeps its row, as a list that is out of date', async () => {
    const list = await aList();
    await byWeightFromNow();
    const row = await t.prisma.inventoryItem.findFirstOrThrow({ where: { ingredientId: eggs.id } });

    await t.http().delete(`/api/inventory/${row.id}`).set(as(user)).expect(204);

    expect(await atHome()).toEqual([]);
    const now = await read(list.id);
    expect(rowOf(now)).toMatchObject({ unit: 'piece', totalQuantity: 9 });
    expect(now.stale).toBe(true);
  });

  it('keeps the plan readable, and another plan can be made', async () => {
    await aList();
    await byWeightFromNow();

    await t.http().get(`/api/meal-plans/${plan.id}`).set(as(user)).expect(200);
    const another = await aPlan(t, user, profile, { durationDays: 2, respectInventory: true });

    expect(another.days).toHaveLength(2);
  });
});
