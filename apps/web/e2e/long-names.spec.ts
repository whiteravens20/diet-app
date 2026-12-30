// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { Page } from '@playwright/test';
import { signUp } from './accounts';
import { barriers, expect, settled, signInHere, test } from './fixtures';

const PASSWORD = 'Browser-Test-Passw0rd';

/** A word of `length` signs, as nobody stops a person from writing one. */
const aWord = (first: string, length: number): string => first.padEnd(length, 'x');

/** What text, or list of choices, stands beyond the box it is in, or beyond the screen. */
const stickingOut = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const screen = document.documentElement.clientWidth;
    const edgeFor = (element: Element): number => {
      const box = element.closest('dialog, [class*="rounded-"]:not(select)');
      return Math.min(box ? box.getBoundingClientRect().right : screen, screen);
    };
    // Text kept for a screen reader alone is clipped to nothing: it is not seen, so nothing of it sticks out.
    const unseen = (element: Element): boolean => {
      for (let at: Element | null = element; at; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (style.clipPath === 'inset(50%)' || style.clip === 'rect(0px, 0px, 0px, 0px)')
          return true;
      }
      return false;
    };
    const out: string[] = [];
    // Each piece of text by itself: a line may hold one of its words for a screen reader alone.
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const element = texts.currentNode.parentElement;
      if (!texts.currentNode.textContent?.trim() || !element) continue;
      if (element.closest('select') || unseen(element)) continue;
      const range = document.createRange();
      range.selectNodeContents(texts.currentNode);
      const { right, width } = range.getBoundingClientRect();
      if (!width) continue;
      if (right > edgeFor(element) + 1)
        out.push(`${element.tagName} ${element.textContent?.slice(0, 30)}`);
    }
    // By itself a browser makes a list of choices as wide as the longest of them.
    for (const list of document.querySelectorAll('select')) {
      const { right, width } = list.getBoundingClientRect();
      if (width && right > edgeFor(list) + 1) out.push(`SELECT ${list.name || list.ariaLabel}`);
    }
    return out;
  });

test('a word as long as a name can be sticks out of nothing', async ({
  browser,
  request,
  baseURL,
  appLocale,
  messages,
}, testInfo) => {
  test.skip(
    !['desktop-en', 'phone-pl'].includes(testInfo.project.name),
    'a wide screen and a narrow one say it',
  );
  // An account of its own: its names would stand in the way of the other tests.
  const email = `browser-long-${Date.now().toString(36)}@example.test`;
  const registered = await signUp(
    request,
    { email, password: PASSWORD, displayName: aWord('Name', 80) },
    appLocale,
  );
  expect(registered.ok()).toBe(true);
  const token = ((await registered.json()) as { tokens: { accessToken: string } }).tokens
    .accessToken;
  const headers = { authorization: `Bearer ${token}` };
  const made = async <T>(path: string, data: object): Promise<T> => {
    const answer = await request.post(`/api${path}`, { data, headers });
    expect(answer.ok(), `${path}: ${await answer.text()}`).toBe(true);
    return (await answer.json()) as T;
  };

  const profile = await made<{ id: string }>('/profiles', {
    name: aWord('Profile', 80),
    age: 34,
    sex: 'non_binary',
    heightCm: 170,
    weightKg: 65,
  });
  // A second one, so that the pages of one profile's things offer both by their names.
  const second = await made<{ id: string }>('/profiles', {
    name: aWord('Second', 80),
    age: 30,
    sex: 'female',
    heightCm: 165,
    weightKg: 60,
  });
  const [rice] = (await (
    await request.get('/api/ingredients?search=rice', { headers })
  ).json()) as { id: string }[];
  const recipe = await made<{ id: string }>('/recipes', {
    title: aWord('Recipe', 120),
    description: aWord('About', 600),
    steps: [aWord('Step', 300)],
    servings: 2,
    ingredients: [{ ingredientId: rice!.id, quantity: 150, unit: 'g', note: aWord('Note', 120) }],
    mealTypes: ['breakfast', 'second_breakfast', 'lunch', 'snack', 'dinner'],
    prepMinutes: 5,
    cookMinutes: 10,
    difficulty: 'easy',
  });
  await made('/favorites', { profileId: profile.id, recipeId: recipe.id });
  await made('/favorite-sets', {
    profileId: profile.id,
    label: aWord('Set', 80),
    slots: { lunch: recipe.id },
  });
  const date = new Date().toISOString().slice(0, 10);
  await made('/diary/entries', {
    profileId: profile.id,
    date,
    mealType: 'dinner',
    kind: 'meal',
    name: aWord('Entry', 120),
    servings: 1,
    nutrition: { calories: 200 },
  });
  const plan = await made<{ id: string }>('/meal-plans/generate', {
    profileId: profile.id,
    startDate: date,
    durationDays: 1,
  });
  await made(`/meal-plans/${plan.id}/days/${date}/custom-meal`, {
    name: aWord('Meal', 120),
    mealType: 'snack',
    nutrition: { calories: 300 },
    servings: 1,
  });
  await made('/products/own', {
    name: aWord('Product', 160),
    brand: aWord('Brand', 80),
    pack: aWord('Pack', 40),
    unit: 'g',
    per100: { calories: 100 },
  });

  const elsewhere = await browser.newContext({ ...testInfo.project.use, baseURL });
  await elsewhere.addCookies([{ name: 'NEXT_LOCALE', value: appLocale, url: baseURL! }]);
  const page = await elsewhere.newPage();
  await page.goto('/login');
  await signInHere(page, { email, password: PASSWORD }, messages);
  await page.waitForURL('**/dashboard');
  for (const path of [
    '/dashboard',
    '/diary',
    '/profile',
    `/recipes/${recipe.id}`,
    '/favorites',
    '/meal-plans',
    '/shopping-lists',
    '/inventory',
    '/products',
    '/settings?tab=account',
  ]) {
    await page.goto(path);
    await settled(page);
    await expect.poll(() => stickingOut(page), path).toEqual([]);
  }

  // A day of the plan with a meal of one's own and an entry of the diary under its meals, on the colours of their times.
  await page.goto(`/meal-plans?profile=${profile.id}&plan=${plan.id}&day=${date}`);
  await settled(page);
  await expect(page.getByText(aWord('Meal', 120))).toBeVisible();
  await expect(page.getByText(aWord('Entry', 120))).toBeVisible();
  await expect.poll(() => stickingOut(page), 'a day of the plan').toEqual([]);
  expect(await barriers(page), 'a day of the plan').toEqual([]);

  // The forms that offer things by their names, each opened where it stands folded.
  await page.goto('/dashboard');
  await settled(page);
  await page
    .locator('summary')
    .filter({ hasText: (messages.profileSummary as Record<string, string>).more! })
    .first()
    .click();
  const sets = messages.favoriteSets as Record<string, string>;
  await page.getByRole('button', { name: sets.newSet!, exact: true }).first().click();
  await expect(page.getByRole('combobox').first()).toBeVisible();
  await expect.poll(() => stickingOut(page), sets.newSet).toEqual([]);

  await page.goto('/shopping-lists');
  await settled(page);
  const household = messages.householdLists as Record<string, string>;
  const card = page.getByRole('button', { name: household.title!, exact: true });
  if ((await card.getAttribute('aria-expanded')) !== 'true') await card.click();
  await page.getByRole('button', { name: household.open!, exact: true }).click();
  await expect(page.getByRole('button', { name: household.make!, exact: true })).toBeVisible();
  await expect.poll(() => stickingOut(page), household.open).toEqual([]);

  // A plan made for two names each of them on the other's, and in the window that makes it again.
  const joint = await made<{ id: string }>('/meal-plans/generate', {
    profileId: profile.id,
    withProfileId: second.id,
    startDate: date,
    durationDays: 1,
  });
  await page.goto(`/meal-plans?profile=${profile.id}&plan=${joint.id}`);
  await settled(page);
  const plans = messages.mealPlans as Record<string, string>;
  await expect(
    page.getByText(plans.jointWith!.replace('{name}', aWord('Second', 80))),
  ).toBeVisible();
  await expect.poll(() => stickingOut(page), plans.jointWith).toEqual([]);
  await page.getByRole('button', { name: plans.recalculate!, exact: true }).first().click();
  const again = page.getByRole('dialog', {
    name: (messages.mealPlans as unknown as { reroll: { title: string } }).reroll.title,
  });
  await expect(again.getByRole('radio').first()).toBeVisible();
  await expect.poll(() => stickingOut(page), 'the window that makes a plan again').toEqual([]);
  await elsewhere.close();
});
