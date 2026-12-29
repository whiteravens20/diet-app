// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { MealPlan } from '@diet-app/shared';
import { signUp } from './accounts';
import {
  barriers,
  expect,
  heldAnswer,
  legendOf,
  loose,
  narrowScreen,
  settled,
  signInHere,
  slowPress,
  splitRing,
  test,
} from './fixtures';

type Texts = Record<string, string>;

/** A day of the browser's clock, as the API takes days, and the noon of it. */
const today = (): string => {
  const now = new Date();
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};

test.describe('the dashboard', () => {
  test('gives the meal the plan has next at noon, marks it eaten and goes on to the one after, and opens another in the plan and comes back', async ({
    anonymous: page,
    request,
    messages,
    appLocale,
  }) => {
    const email = `next-${appLocale}-${Date.now().toString(36)}@example.test`;
    const password = 'Browser-Test-Passw0rd';
    const registered = await signUp(request, { email, password, displayName: 'Ala' }, appLocale);
    expect(registered.status(), await registered.text()).toBe(201);
    const { tokens } = (await registered.json()) as { tokens: { accessToken: string } };
    const made = async <T>(path: string, data: unknown): Promise<T> => {
      const answer = await request.post(`/api${path}`, {
        data,
        headers: { authorization: `Bearer ${tokens.accessToken}`, 'accept-language': appLocale },
      });
      expect(answer.ok(), `${path} answered ${answer.status()}`).toBe(true);
      return (await answer.json()) as T;
    };
    const profile = await made<{ id: string }>('/profiles', {
      name: 'Ala',
      age: 34,
      sex: 'female',
      heightCm: 168,
      weightKg: 64,
    });
    const plan = await made<MealPlan>('/meal-plans/generate', {
      profileId: profile.id,
      startDate: today(),
      durationDays: 2,
    });
    const titleAt = (slot: string): string =>
      plan.days[0]!.meals.find((meal) => meal.mealType === slot)!.recipe!.title;
    /** The dish of the day at a time of day, as a page may write its title. */
    const dishAt = (slot: string): RegExp => new RegExp(loose(titleAt(slot)));
    const next = (slot: string) => page.getByRole('region', { name: dishAt(slot) });

    await page.goto('/login');
    await settled(page);
    await page.clock.setFixedTime(new Date(`${today()}T12:20:00`));
    await signInHere(page, { email, password }, messages);
    await page.waitForURL('**/dashboard');
    await settled(page);

    // At noon it is lunch, though breakfast is not marked: the others stand beside it in the order of the day.
    const texts = messages.todaysMeals as Texts;
    const others = page.getByRole('list', { name: texts.others! });
    await expect(next('lunch')).toBeVisible();
    await expect(others.getByRole('link')).toHaveText([dishAt('breakfast'), dishAt('dinner')]);
    expect(await barriers(page)).toEqual([]);

    // Marked, it goes among the others with its tick, and dinner takes its place.
    const eaten = (messages.diary as Texts).eatenToggle!;
    await page
      .getByRole('button', { name: new RegExp(`^${loose(`${eaten}: ${titleAt('lunch')}`)}$`) })
      .click();
    await expect(next('dinner')).toBeVisible();
    await expect(
      others
        .getByRole('link')
        .filter({ hasText: dishAt('lunch') })
        .getByLabel(eaten)
        .filter({ visible: true }),
    ).toBeVisible();

    // A small card opens its meal in the plan; closed, the dashboard is back.
    await others
      .getByRole('link')
      .filter({ hasText: dishAt('breakfast') })
      .click();
    await page.waitForURL('**/meal-plans?*from=dashboard');
    const window = page.getByRole('dialog', { name: (messages.recipeModal as Texts).title! });
    await expect(window).toBeVisible();
    await page.keyboard.press('Escape');
    await page.waitForURL('**/dashboard');
    await expect(next('dinner')).toBeVisible();
  });

  test('says in its fold what the plan under way comes to while it runs, its days, and leads to the plan', async ({
    session,
    messages,
    account,
  }) => {
    const page = session.page;
    const texts = messages.planOverview as Texts;
    const titles = (messages.planOverview as unknown as { title: Texts }).title;
    await page.goto('/dashboard');
    await settled(page);
    await page
      .locator('summary')
      .filter({ hasText: (messages.profileSummary as Texts).more! })
      .click();

    // The account's plan began the day the account was made: it is under way.
    await expect(page.getByRole('heading', { name: titles.active!, exact: true })).toBeVisible();
    // The figures that change while the plan runs, and no other.
    // In the fold: the day's card has names of its own, and the navigation a link of the same name as one of the figures.
    const figures = page.locator('details[open] dt');
    for (const figure of [texts.energy!, texts.eaten!, texts.shopping!]) {
      await expect(figures.getByText(figure, { exact: true })).toBeVisible();
    }
    await expect(figures).toHaveCount(3);
    // The days stand as a table for whoever does not see a chart; the chart, where they differ, is fetched when shown.
    expect(
      await page.getByRole('table', { name: texts.days!, exact: true }).getByRole('row').count(),
    ).toBeGreaterThan(1);
    if ((await page.locator('[data-days-chart]').count()) > 0)
      await expect(page.locator('.recharts-wrapper').first()).toBeVisible();

    await page.getByRole('link', { name: texts.open!, exact: true }).click();
    await page.waitForURL(`**/meal-plans?profile=${account.profileId}`);
  });

  test('loses no press to a card that fills in the middle of it', async ({ session, messages }) => {
    const page = session.page;
    const day = await heldAnswer(page, '**/api/diary/day?*');
    await page.goto('/dashboard');
    await day.there;
    // Under the figures of the day, which are still on their way: they push it down as they come.
    const diary = page
      .getByRole('main')
      .getByRole('link', { name: (messages.diary as Texts).openDiary!, exact: true });

    await slowPress(page, diary, day.comes);

    await page.waitForURL('**/diary?*');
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
    const ring = (await splitRing(page).boundingBox())!;
    const parts = await legendOf(page);
    const said = JSON.stringify({ ring, parts });
    expect(parts, said).toHaveLength(3);
    if (narrowScreen(page)) {
      expect(new Set(parts.map((part) => part.left)).size, said).toBe(1);
      expect(parts[0]!.left, said).toBeGreaterThanOrEqual(Math.floor(ring.x + ring.width));
      const card = (await splitRing(page)
        .locator('xpath=ancestor::*[contains(@class,"border")][1]')
        .boundingBox())!;
      for (const part of parts) expect(part.right, said).toBeLessThan(card.x + card.width);
    } else {
      expect(new Set(parts.map((part) => part.top)).size, said).toBe(1);
      expect(parts[0]!.top, said).toBeGreaterThanOrEqual(Math.floor(ring.y + ring.height));
    }
  });
});
