// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { MealPlan } from '@diet-app/shared';
import { signUp } from './accounts';
import { expect, loose, navigation, settled, signInHere, test } from './fixtures';

type Texts = Record<string, string>;
const PASSWORD = 'Browser-Test-Passw0rd';

test('a list opened a moment ago says that its plan changed since, once the plan is changed on its own page', async ({
  browser,
  request,
  baseURL,
  appLocale,
  messages,
}, testInfo) => {
  test.skip(
    !['desktop-en', 'phone-pl'].includes(testInfo.project.name),
    'a wide screen in one language and a narrow one in the other',
  );
  // Opening its account may wait a minute for the limit of sign-ups.
  test.setTimeout(120_000);
  const lists = messages.shoppingLists as Texts;
  const plans = messages.mealPlans as Texts;
  const nav = messages.nav as Texts;

  // An account with a plan from today on and its list.
  const email = `across-${testInfo.project.name}-${Date.now().toString(36)}@example.test`;
  const registered = await signUp(
    request,
    { email, password: PASSWORD, displayName: 'Anna' },
    appLocale,
  );
  const { tokens } = (await registered.json()) as { tokens: { accessToken: string } };
  const headers = { authorization: `Bearer ${tokens.accessToken}` };
  const made = async <T>(path: string, data: unknown): Promise<T> => {
    const res = await request.post(`/api${path}`, { headers, data });
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as T;
  };
  const profile = await made<{ id: string }>('/profiles', {
    name: 'Anna',
    age: 34,
    sex: 'female',
    heightCm: 168,
    weightKg: 64,
  });
  const today = new Date().toISOString().slice(0, 10);
  const plan = await made<MealPlan>('/meal-plans/generate', {
    profileId: profile.id,
    startDate: today,
    durationDays: 3,
  });
  await made('/shopping-lists/generate', { planId: plan.id });

  const { viewport, hasTouch, isMobile, reducedMotion } = testInfo.project.use;
  const context = await browser.newContext({
    baseURL,
    viewport,
    hasTouch,
    isMobile,
    reducedMotion,
  });
  await context.addCookies([{ name: 'NEXT_LOCALE', value: appLocale, url: baseURL! }]);
  const page = await context.newPage();
  await page.goto('/login');
  await signInHere(page, { email, password: PASSWORD }, messages);
  await page.waitForURL('**/dashboard');
  /** To another page by the menu, as a person goes: the browser keeps what the pages read. */
  const goTo = async (name: string, address: string): Promise<void> => {
    await (await navigation(page, messages)).getByRole('link', { name, exact: true }).click();
    await page.waitForURL(`**${address}*`);
    await settled(page);
  };

  await goTo(nav.shoppingLists!, '/shopping-lists');
  await expect(page.getByRole('main').getByRole('checkbox').first()).toBeVisible();
  await expect(page.getByText(lists.stale!)).toHaveCount(0);

  await goTo(nav.mealPlans!, '/meal-plans');
  await page.getByRole('button', { name: plans.showPlan! }).first().click();
  const row = page.locator(`[id="meal-${plan.days[0]!.meals[0]!.id}"]`);
  for (const action of [plans.changeMeal!, plans.remove!])
    await row.getByRole('button', { name: new RegExp(`^${loose(`${action}: `)}`) }).click();
  const removed = page.waitForResponse(
    (res) => res.request().method() === 'DELETE' && res.url().includes('/meals/'),
  );
  await row.getByRole('button', { name: plans.removeConfirm!, exact: true }).click();
  expect((await removed).ok()).toBe(true);

  // Back within the half minute for which a page shows what it read before.
  await goTo(nav.shoppingLists!, '/shopping-lists');
  await expect(page.getByText(lists.stale!)).toBeVisible();
  await context.close();
});
