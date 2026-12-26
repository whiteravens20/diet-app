// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { barriers, expect, firstMealName, loose, settled, test } from './fixtures';

test.describe('a page anybody can open has nothing that keeps somebody from using it', () => {
  for (const path of [
    '/',
    '/login',
    '/register',
    '/forgot-password',
    '/from-the-app',
    '/terms',
    '/privacy',
    '/review',
    '/admin',
  ]) {
    test(path, async ({ anonymous }) => {
      await anonymous.goto(path);
      await settled(anonymous);

      expect(await barriers(anonymous)).toEqual([]);
    });
  }
});

test.describe('a page of a signed-in account has nothing that keeps somebody from using it', () => {
  for (const path of [
    '/dashboard',
    '/diary',
    '/profile',
    '/calculator',
    '/split',
    '/recipes',
    '/recipes/new',
    '/favorites',
    '/meal-plans',
    '/shopping-lists',
    '/inventory',
    '/products',
    '/settings',
    '/settings?tab=ai',
    '/settings?tab=security',
    '/settings?tab=account',
  ]) {
    test(path, async ({ session }) => {
      await session.page.goto(path);
      await settled(session.page);

      expect(await barriers(session.page)).toEqual([]);
    });
  }

  test('a recipe on a page of its own', async ({ session, account }) => {
    await session.page.goto(`/recipes/${account.recipeId}`);
    await settled(session.page);

    expect(await barriers(session.page)).toEqual([]);
  });

  test('a plan with its days open, and what opens from a meal', async ({ session, messages }) => {
    const page = session.page;
    const plans = messages.mealPlans as Record<string, string>;
    await page.goto('/meal-plans');
    await settled(page);
    await page.getByRole('button', { name: plans.showPlan! }).first().click();
    await expect(page.getByRole('button', { name: plans.addCustomMeal! }).first()).toBeVisible();

    expect(await barriers(page), 'the open plan').toEqual([]);

    // What a meal's card says of the ways to change it, and of the dish it is offered, on the colour of its time of day.
    const ofAMeal = (action: string) => new RegExp(`^${loose(`${action}: `)}`);
    const lunch = page.locator('li[id^="meal-"]').nth(1);
    await lunch.getByRole('button', { name: ofAMeal(plans.changeMeal!) }).click();
    await lunch.getByRole('button', { name: ofAMeal(plans.swap!) }).click();
    await expect(lunch.getByRole('group', { name: plans.offerTitle!, exact: true })).toBeVisible();
    expect(await barriers(page), 'a dish offered for a meal').toEqual([]);
    await lunch.getByRole('button', { name: ofAMeal(plans.changeMeal!) }).click();

    await page.getByRole('button', { name: plans.addCustomMeal! }).first().click();
    await expect(page.getByRole('dialog', { name: plans.customModalTitle! })).toBeVisible();
    expect(await barriers(page), "the window for a meal of one's own").toEqual([]);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: plans.recalculate!, exact: true }).first().click();
    const again = page.getByRole('dialog', {
      name: (messages.mealPlans as unknown as { reroll: Record<string, string> }).reroll.title!,
    });
    await expect(again.getByRole('radio').first()).toBeVisible();
    expect(await barriers(page), 'the window a plan is made again in').toEqual([]);
    await page.keyboard.press('Escape');

    await firstMealName(page).click();
    const recipe = page.getByRole('dialog', {
      name: (messages.recipeModal as Record<string, string>).title!,
    });
    await expect(recipe.getByRole('heading').first()).toBeVisible();
    expect(await barriers(page), 'the recipe window').toEqual([]);
    await page.keyboard.press('Escape');
  });

  test('a shopping list with everything that opens in it', async ({ session, messages }) => {
    const page = session.page;
    const lists = messages.shoppingLists as Record<string, string>;
    const main = page.getByRole('main');
    await page.goto('/shopping-lists');
    await settled(page);
    const entry = await main.getByRole('checkbox').first().getAttribute('aria-label');

    await main.getByRole('button', { name: lists.findEntry!, exact: true }).click();
    await expect(main.getByRole('searchbox')).toBeFocused();
    await main.getByRole('button', { name: lists.listOptions!, exact: true }).click();
    await main
      .getByRole('button', { name: lists.amountsOf!.replace('{name}', entry!), exact: true })
      .click();
    await expect(main.getByRole('spinbutton').first()).toBeVisible();
    await main.getByRole('button', { name: lists.generate!, exact: true }).click();
    await expect(
      main.getByRole('button', { name: lists.generateButton!, exact: true }),
    ).toBeVisible();

    expect(await barriers(page)).toEqual([]);
  });

  test('the window things are put into the pantry in', async ({ session, messages }) => {
    const page = session.page;
    const inventory = messages.inventory as Record<string, string>;
    await page.goto('/inventory');
    await settled(page);

    await page.getByRole('button', { name: inventory.addButton!, exact: true }).click();
    const window = page.getByRole('dialog', { name: inventory.addTitle! });
    await expect(window.getByLabel(inventory.ingredientLabel!, { exact: true })).toBeFocused();
    await window.getByRole('checkbox', { name: inventory.frozenLabel!, exact: true }).check();
    await expect(window.getByLabel(inventory.portionsLabel!, { exact: true })).toBeVisible();

    expect(await barriers(page)).toEqual([]);
  });

  test('the form of a profile', async ({ session, messages }) => {
    const page = session.page;
    await page.goto('/profile');
    await settled(page);
    await page
      .getByRole('button', { name: (messages.common as Record<string, string>).edit!, exact: true })
      .first()
      .click();
    // The field is named by its label and the line under it: it is found by how its name begins.
    await expect(
      page.getByLabel(new RegExp(`^${loose((messages.profile as Record<string, string>).name!)}`)),
    ).toBeVisible();
    // Its button waits for the first figures: the form is judged once they are in, as it stands then.
    await expect(
      page.getByRole('button', {
        name: (messages.profile as unknown as { autosave: Record<string, string> }).autosave.done!,
        exact: true,
      }),
    ).toBeEnabled();

    expect(await barriers(page)).toEqual([]);
  });
});

test.describe("the administrator's panel has nothing that keeps somebody from using it", () => {
  const user = process.env.E2E_ADMIN_USER;
  const password = process.env.E2E_ADMIN_PASSWORD;
  test.skip(!user || !password, 'needs E2E_ADMIN_USER and E2E_ADMIN_PASSWORD');

  test('once signed in', async ({ anonymous }) => {
    test.setTimeout(180_000);
    await anonymous.goto('/admin');
    await anonymous.locator('input[name="user"]').fill(user!);
    await anonymous.locator('input[name="password"]').fill(password!);
    await anonymous.locator('form button[type="submit"]').click();
    await expect(anonymous.locator('input[name="password"]')).toHaveCount(0);
    await settled(anonymous);

    const found: Record<string, unknown> = {};
    const tabs = anonymous.getByRole('tab');
    for (let tab = 0; tab < (await tabs.count()); tab += 1) {
      await tabs.nth(tab).click();
      await settled(anonymous);
      // Every explanation and tool open: a closed one is out of axe's sight.
      const closed = anonymous.locator('[role="tabpanel"]:visible details:not([open]) > summary');
      while ((await closed.count()) > 0) await closed.first().click();
      const panel = await barriers(anonymous);
      if (panel.length > 0) found[`tab ${tab}`] = panel;
    }

    expect(found).toEqual({});
  });
});
