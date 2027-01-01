// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { expect, navigation, settled, test } from './fixtures';

type Texts = Record<string, string>;

/** The pages of an account by the links that open them, the one it begins on last. */
const LINKS = [
  ['diary', '/diary'],
  ['profiles', '/profile'],
  ['calculator', '/calculator'],
  ['mealPlans', '/meal-plans'],
  ['recipes', '/recipes'],
  ['favorites', '/favorites'],
  ['shoppingLists', '/shopping-lists'],
  ['inventory', '/inventory'],
  ['products', '/products'],
  ['settings', '/settings'],
  ['dashboard', '/dashboard'],
] as const;

test.describe("a page is called by its own heading in the browser's tab", () => {
  test('and said by it to somebody who does not see the page change', async ({
    session,
    messages,
  }) => {
    const page = session.page;
    const nav = messages.nav as Texts;
    const app = (messages.common as Texts).appName!;
    const said = page.locator('next-route-announcer').getByRole('alert');
    await page.goto('/dashboard');
    await settled(page);

    for (const [link, address] of LINKS) {
      await (
        await navigation(page, messages)
      )
        .getByRole('link', { name: nav[link]!, exact: true })
        .click();
      await page.waitForURL(`**${address}*`);
      await settled(page);
      const heading = await page.getByRole('main').getByRole('heading', { level: 1 }).innerText();
      await expect(page).toHaveTitle(`${heading} · ${app}`);
      await expect(said).toHaveText(`${heading} · ${app}`);
    }
  });

  test('where no link of the navigation leads to it as well', async ({
    session,
    account,
    messages,
  }) => {
    const page = session.page;
    const app = (messages.common as Texts).appName!;

    for (const address of ['/split', '/recipes/new', `/recipes/${account.recipeId}`]) {
      await page.goto(address);
      await settled(page);
      const heading = await page.getByRole('main').getByRole('heading', { level: 1 }).innerText();
      await expect(page).toHaveTitle(`${heading} · ${app}`);
    }

    // The name of a recipe goes with its page.
    const { back } = messages.recipeDetail as Texts;
    await page.getByRole('main').getByRole('link', { name: back! }).click();
    await expect(page).toHaveTitle(`${(messages.recipes as Texts).title} · ${app}`);
    await page.goto(`/recipes/${account.recipeId}/edit`);
    await expect(page).toHaveTitle(`${(messages.ownRecipe as Texts).editTitle} · ${app}`);
  });

  test('a recipe by its name, and it is said that one was opened', async ({
    session,
    messages,
  }) => {
    const page = session.page;
    const app = (messages.common as Texts).appName!;
    const said = page.locator('next-route-announcer').getByRole('alert');
    await page.goto('/recipes');
    await settled(page);

    const recipe = page
      .getByRole('main')
      .locator('a[href^="/recipes/"]:not([href="/recipes/new"])')
      .first();
    await recipe.click();
    await page.waitForURL(/\/recipes\/[0-9a-f-]{36}/);
    await settled(page);

    const heading = await page.getByRole('main').getByRole('heading', { level: 1 }).innerText();
    await expect(page).toHaveTitle(`${heading} · ${app}`);
    await expect(said).toHaveText(`${(messages.recipeModal as Texts).title} · ${app}`);
  });

  test('or by what it is for, where nobody is signed in', async ({ anonymous, messages }) => {
    const app = (messages.common as Texts).appName!;
    const { nav, auth, fromTheApp, footer, privacy, review, notFound, landing } =
      messages as Record<string, Texts>;
    const bare = (heading: string): string => heading.replace(/[.…]$/u, '');

    for (const [address, title] of [
      ['/login', `${nav!.signIn} · ${app}`],
      ['/register', `${auth!.createAccount} · ${app}`],
      ['/forgot-password', `${auth!.resetTitle} · ${app}`],
      ['/reset-password', `${auth!.newPasswordTitle} · ${app}`],
      ['/verify-email', `${bare(auth!.verifyTitle!)} · ${app}`],
      ['/confirm-email-change', `${bare(auth!.changeEmailTitle!)} · ${app}`],
      ['/from-the-app', `${fromTheApp!.title} · ${app}`],
      ['/terms', `${footer!.terms} · ${app}`],
      ['/privacy', `${privacy!.title} · ${app}`],
      ['/review', `${review!.title} · ${app}`],
      ['/admin', `${nav!.admin} · ${app}`],
      ['/no-such-page', `${notFound!.title} · ${app}`],
      ['/', `${app} · ${bare(landing!.headline!)}`],
    ] as const) {
      await anonymous.goto(address);
      await expect(anonymous).toHaveTitle(title);
      // And each is headed by one heading of its own, a page that is a card and nothing more included.
      await expect(anonymous.getByRole('heading', { level: 1 })).toHaveCount(1);
    }
  });
});
