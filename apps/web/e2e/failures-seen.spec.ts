// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { Locator, Page } from '@playwright/test';
import { expect, loose, settled, test } from './fixtures';

type Texts = Record<string, string>;

/** The last of the rows a page lists, in sight: the page is long, and its head is not. */
async function lastOf(rows: Locator): Promise<Locator> {
  await expect(rows.first()).toBeVisible();
  const last = rows.last();
  await last.scrollIntoViewIfNeeded();
  return last;
}

/** From now on the server takes no change, and answers every read as it does. */
const refuseChanges = (page: Page): Promise<unknown> =>
  page.route('**/api/**', (route) =>
    route.request().method() === 'GET'
      ? route.continue()
      : route.fulfill({
          status: 500,
          json: { statusCode: 500, error: 'INTERNAL_ERROR', message: 'Refused by the test.' },
        }),
  );

test.describe('a change that is refused', () => {
  test('is said on the screen it was asked for on, however far down the page', async ({
    session,
    account,
    messages,
  }) => {
    const { page } = session;
    // A low screen, so that the head of a short list is out of sight as that of a long one is.
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width, height: 420 });
    const eaten = new RegExp(loose((messages.mealPlans as Texts).markEaten!));
    // The account's plan holds today; a link to a day opens it. A meal of a day still to come cannot be marked.
    const today = await page.evaluate(() => new Date().toLocaleDateString('sv'));
    const main = page.locator('main');
    const asked: Record<string, () => Promise<void>> = {
      '/inventory': async () => {
        const amount = await lastOf(main.getByRole('spinbutton'));
        await amount.fill('150');
        await amount.blur();
      },
      '/favorites': async () => {
        await (await lastOf(main.locator('li select'))).selectOption({ index: 1 });
      },
      '/shopping-lists': async () => {
        await (await lastOf(main.getByRole('checkbox'))).click();
      },
      '/diary': async () => {
        await (await lastOf(main.getByRole('checkbox'))).click();
      },
      [`/meal-plans?profile=${account.profileId}&plan=${account.planId}&day=${today}`]:
        async () => {
          await (
            await lastOf(main.getByRole('checkbox', { name: eaten, disabled: false }))
          ).click();
        },
    };
    const said = (messages.errors as Texts).INTERNAL_ERROR!;
    for (const [path, ask] of Object.entries(asked)) {
      await page.goto(path);
      await settled(page);
      await refuseChanges(page);
      await ask();

      const failure = page.getByRole('alert').filter({ hasText: said });
      await expect(failure, path).toBeInViewport({ ratio: 1 });
      // Beside it the page may hold other things that are closed.
      await page
        .locator('#foot')
        .getByRole('button', { name: (messages.common as Texts).close!, exact: true })
        .click();
      await expect(failure, path).toBeHidden();
      await page.unrouteAll({ behavior: 'wait' });
    }
    await page.setViewportSize(size);
  });
});
