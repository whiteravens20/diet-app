// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { expect, legendOf, narrowScreen, settled, test } from './fixtures';

type Texts = Record<string, string>;

test.describe('the dashboard', () => {
  test('says what the plan under way comes to while it runs, its days, and leads to the plan', async ({
    session,
    messages,
    account,
  }) => {
    const page = session.page;
    const texts = messages.planOverview as Texts;
    const titles = (messages.planOverview as unknown as { title: Texts }).title;
    await page.goto('/dashboard');
    await settled(page);

    // The account's plan began the day the account was made: it is under way.
    await expect(page.getByRole('heading', { name: titles.active!, exact: true })).toBeVisible();
    // The figures that change while the plan runs, and no other.
    for (const figure of [texts.energy!, texts.eaten!, texts.shopping!]) {
      // In the page itself: the navigation has a link of the same name as one of the figures.
      await expect(page.getByRole('main').getByText(figure, { exact: true })).toBeVisible();
    }
    await expect(page.getByRole('main').locator('dt')).toHaveCount(3);
    // The days stand as a table for whoever does not see a chart; the chart, where they differ, is fetched when shown.
    expect(
      await page.getByRole('table', { name: texts.days!, exact: true }).getByRole('row').count(),
    ).toBeGreaterThan(1);
    if ((await page.locator('[data-days-chart]').count()) > 0)
      await expect(page.locator('.recharts-wrapper').first()).toBeVisible();

    await page.getByRole('link', { name: texts.open!, exact: true }).click();
    await page.waitForURL(`**/meal-plans?profile=${account.profileId}`);
  });

  test('goes along with its fold as a press opens it, and lines up the legend of the split in it', async ({
    session,
    messages,
  }) => {
    const page = session.page;
    await page.goto('/dashboard');
    await settled(page);
    const line = page
      .locator('summary')
      .filter({ hasText: (messages.profileSummary as Texts).more! });
    const fold = line.locator('..');

    // What the fold holds is read as it opens for the first time. Closed then, it opens with all of it from the first.
    await line.click();
    await expect(page.locator('.recharts-sector').first()).toBeVisible();
    await settled(page);
    await line.click();
    await expect(fold).not.toHaveAttribute('open');
    await line.click();

    // The page has moved on until all the fold holds is seen, or its line stands at the top.
    await expect
      .poll(() =>
        fold.evaluate((element) => {
          const { top, bottom } = element.getBoundingClientRect();
          return bottom <= window.innerHeight || Math.abs(top) <= 1;
        }),
      )
      .toBe(true);

    // On a phone the parts stand beside the ring, one under another; on a wide screen in one line under it.
    const ring = (await page.locator('.recharts-wrapper').first().boundingBox())!;
    const parts = await legendOf(page);
    const said = JSON.stringify({ ring, parts });
    expect(parts, said).toHaveLength(3);
    if (narrowScreen(page)) {
      expect(new Set(parts.map((part) => part.left)).size, said).toBe(1);
      expect(parts[0]!.left, said).toBeGreaterThanOrEqual(Math.floor(ring.x + ring.width));
      const card = (await page
        .locator('.recharts-wrapper')
        .first()
        .locator('xpath=ancestor::*[contains(@class,"border")][1]')
        .boundingBox())!;
      for (const part of parts) expect(part.right, said).toBeLessThan(card.x + card.width);
    } else {
      expect(new Set(parts.map((part) => part.top)).size, said).toBe(1);
      expect(parts[0]!.top, said).toBeGreaterThanOrEqual(Math.floor(ring.y + ring.height));
    }
  });
});
