// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { signUp, type Account } from './accounts';
import {
  barriers,
  expect,
  loose,
  settled,
  signInHere,
  test,
  theFormForAPlan,
  type Messages,
} from './fixtures';

const PASSWORD = 'Browser-Test-Passw0rd';

type Texts = Record<string, string>;
const plansOf = (messages: Messages): Texts => messages.mealPlans as Texts;
const rerollOf = (messages: Messages): Texts =>
  (messages.mealPlans as unknown as { reroll: Texts }).reroll;

/**
 * A plan of three days that begins on the page's own day, made for a test that reads its days: the account's plan was
 * made when the run began, and in a run that goes on past midnight it began the day before. The newest plan of the
 * latest day is the first listed. `headers` take it away again.
 */
async function aPlanBeginningToday(
  page: Page,
  request: APIRequestContext,
  account: Pick<Account, 'email' | 'password' | 'profileId'>,
): Promise<{ id: string; headers: Record<string, string> }> {
  const today = await page.evaluate(() => {
    const now = new Date();
    const two = (n: number): string => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  });
  const signedIn = await request.post('/api/auth/login', {
    data: { email: account.email, password: account.password },
  });
  expect(signedIn.ok()).toBe(true);
  const headers = {
    authorization: `Bearer ${((await signedIn.json()) as { tokens: { accessToken: string } }).tokens.accessToken}`,
    'x-client-date': today,
  };
  const made = await request.post('/api/meal-plans/generate', {
    headers,
    data: { profileId: account.profileId, startDate: today, durationDays: 3 },
  });
  expect(made.status()).toBe(201);
  return { id: ((await made.json()) as { id: string }).id, headers };
}

/** The plan page with the first plan of the list open. */
async function anOpenPlan(page: Page, messages: Messages): Promise<void> {
  const plans = plansOf(messages);
  await page.goto('/meal-plans');
  await settled(page);
  await page.getByRole('button', { name: plans.showPlan! }).first().click();
  await expect(page.getByRole('button', { name: plans.addCustomMeal! }).first()).toBeVisible();
}

/** The name of a control of a meal: what it does, then the meal it does it to. */
const ofAMeal = (action: string): RegExp => new RegExp(`^${loose(`${action}: `)}`);

/**
 * The folded ways to change the first meal that can be swapped. A meal of a day that is over folds what it still can,
 * its rest carried to the next day, without a swap: past midnight the plan the run began with starts with such a day.
 */
function aSwappableMeal(page: Page, messages: Messages): Locator {
  const plans = plansOf(messages);
  return page
    .getByRole('group', { includeHidden: true })
    .filter({ has: page.getByRole('button', { name: ofAMeal(plans.swap!), includeHidden: true }) })
    .first();
}

/** The button that unfolds the meal's `ways`, named as one of the meal's. */
async function foldOf(page: Page, messages: Messages, ways: Locator): Promise<Locator> {
  const fold = page.locator(`button[aria-controls="${await ways.getAttribute('id')}"]`);
  await expect(fold).toHaveAccessibleName(ofAMeal(plansOf(messages).changeMeal!));
  return fold;
}

/** The ways to change the first meal that can be swapped, unfolded. */
async function waysToChangeAMeal(page: Page, messages: Messages): Promise<Locator> {
  const ways = aSwappableMeal(page, messages);
  await (await foldOf(page, messages, ways)).click();
  await expect(ways).toBeVisible();
  return ways;
}

test.describe('a plan and what it is made for', () => {
  test('the form makes a plan for the meals a day and the target it names', async ({
    session,
    messages,
  }) => {
    const page = session.page;
    const plans = plansOf(messages);
    await page.goto('/meal-plans');
    await settled(page);
    await theFormForAPlan(page, messages);

    // A label that holds a list of choices reads with them: it is found by how it begins.
    await page.getByLabel(new RegExp(`^${loose(plans.mealsPerDay!)}`)).selectOption('2');
    await page.getByLabel(plans.calorieTarget!, { exact: true }).fill('1900');
    const answered = page.waitForResponse(
      (res) => new URL(res.url()).pathname === '/api/meal-plans/generate',
    );
    await page.getByRole('button', { name: plans.generateButton!, exact: true }).click();

    const answer = await answered;
    const asked = answer.request().postDataJSON() as Record<string, unknown>;
    const made = (await answer.json()) as {
      id: string;
      days: { calorieTarget: number; meals: unknown[] }[];
      options: Record<string, unknown>;
    };
    expect(asked).toMatchObject({ mealCount: 2, calorieTargetOverride: 1900 });
    // What the form left to the profile is not asked for, and not written on the plan: the plan follows the profile there when it is made again.
    expect(asked).not.toHaveProperty('dietType');
    expect(made.options).toMatchObject({
      mealCount: 2,
      calorieTargetOverride: 1900,
      dietType: null,
    });
    expect(made.days.map((day) => [day.meals.length, day.calorieTarget])).toEqual(
      made.days.map(() => [2, 1900]),
    );
    // The new plan opens by itself, its card with the focus the form took away, and each of its days says what it aims at.
    const head = page.getByRole('button', { name: plans.hidePlan! });
    await expect(head).toBeFocused();
    await expect(page.getByText(/\/\s1900\skcal/).first()).toBeVisible();

    // The plan was made for this test. It goes again, so that the tests after this one find what the account had: a plan with a shopping list.
    page.once('dialog', (confirm) => void confirm.accept());
    const gone = page.waitForResponse(
      (res) =>
        res.request().method() === 'DELETE' &&
        new URL(res.url()).pathname === `/api/meal-plans/${made.id}`,
    );
    await head
      .locator('xpath=..')
      .getByRole('button', { name: (messages.common as Texts).delete!, exact: true })
      .click();
    expect((await gone).status()).toBe(204);
    await expect(head).toHaveCount(0);
  });
});

test.describe('a plan made together with another profile', () => {
  test('is asked for in the form, holds one dish at the times of day both have, and is marked eaten for both at one press', async ({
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
    const plans = plansOf(messages);
    // An account of its own: the other tests count on an account with one profile.
    const email = `browser-joint-${Date.now().toString(36)}@example.test`;
    const registered = await signUp(
      request,
      { email, password: PASSWORD, displayName: 'Joint' },
      appLocale,
    );
    expect(registered.ok()).toBe(true);
    const token = ((await registered.json()) as { tokens: { accessToken: string } }).tokens
      .accessToken;
    const headers = { authorization: `Bearer ${token}` };
    const made = async (data: object): Promise<void> => {
      const answer = await request.post('/api/profiles', { data, headers });
      expect(answer.ok(), await answer.text()).toBe(true);
    };
    await made({ name: 'Adam', age: 35, sex: 'male', heightCm: 180, weightKg: 90, mealCount: 4 });
    await made({ name: 'Ewa', age: 33, sex: 'female', heightCm: 166, weightKg: 64, mealCount: 3 });

    const elsewhere = await browser.newContext({ ...testInfo.project.use, baseURL });
    await elsewhere.addCookies([{ name: 'NEXT_LOCALE', value: appLocale, url: baseURL! }]);
    const page = await elsewhere.newPage();
    await page.goto('/login');
    await signInHere(page, { email, password: PASSWORD }, messages);
    await page.waitForURL('**/dashboard');
    await page.goto('/meal-plans');
    await settled(page);
    await theFormForAPlan(page, messages);

    await page.getByRole('combobox', { name: plans.jointPlanWith! }).selectOption({ label: 'Ewa' });
    // The dishes both eat are cooked each portion apart unless the box is unticked.
    await expect(page.getByRole('checkbox', { name: plans.jointCookApart! })).toBeChecked();
    const answered = page.waitForResponse(
      (res) => new URL(res.url()).pathname === '/api/meal-plans/generate',
    );
    await page.getByRole('button', { name: plans.generateButton!, exact: true }).click();
    const answer = await answered;
    expect(answer.status()).toBe(201);
    const plan = (await answer.json()) as {
      joint: { planId: string; profileName: string } | null;
      days: {
        meals: {
          id: string;
          recipe: { title: string } | null;
          shared: { with: { mealId: string } } | null;
        }[];
      }[];
    };
    expect(plan.joint?.profileName).toBe('Ewa');

    // The plan says with whom it is made, and a meal of its first day that both have says the other person's portion.
    await expect(page.getByText(plans.jointWith!.replace('{name}', 'Ewa'))).toBeVisible();
    const shared = plan.days[0]!.meals.find((meal) => meal.shared !== null);
    expect(shared, 'a meal both have on the first day').toBeDefined();
    const row = page.locator(`[id="meal-${shared!.id}"]`);
    await expect(row.getByText(new RegExp(`^${loose(plans.sharedApartChip!)}$`))).toBeVisible();
    // The other person's portion is said in the meal's window, below.
    await expect(row.getByText(new RegExp(`^${loose('Ewa: ')}`))).toHaveCount(0);

    // One press among the meal's changes marks it eaten in both plans.
    await row.getByRole('button', { name: ofAMeal(plans.changeMeal!) }).click();
    const marked = page.waitForResponse(
      (res) =>
        res.request().method() === 'PATCH' &&
        new URL(res.url()).pathname.endsWith(`/meals/${shared!.id}/eaten`),
    );
    await row.getByRole('button', { name: ofAMeal(plans.eatenTogether!) }).click();
    expect((await marked).request().postDataJSON()).toMatchObject({ eaten: true, forAll: true });
    await expect(row.getByRole('checkbox', { name: ofAMeal(plans.markEaten!) })).toBeChecked();
    const theirs = (await (
      await request.get(`/api/meal-plans/${plan.joint!.planId}`, { headers })
    ).json()) as { days: { meals: { id: string; eatenAt: string | null }[] }[] };
    const their = theirs.days
      .flatMap((day) => day.meals)
      .find((meal) => meal.id === shared!.shared!.with.mealId);
    expect(their?.eatenAt).not.toBeNull();

    // Its recipe can be saved for either person, the two buttons together: on a narrow screen, under the words as one.
    await row.getByRole('button', { name: shared!.recipe!.title, exact: true }).click();
    const recipeWindow = page.getByRole('dialog', {
      name: (messages.recipeModal as Texts).title!,
    });
    await expect(recipeWindow.getByRole('heading', { level: 1 })).toBeVisible();
    // Ewa's portion: in the pot's line where both eat from one pot, in a line of its own where each cooks apart.
    await expect(
      recipeWindow.getByText(new RegExp(`${loose('Ewa')}(:\\s|\\s\\d)`)).first(),
    ).toBeVisible();
    const tops = await Promise.all(
      ['Adam', 'Ewa'].map(
        async (name) =>
          (await recipeWindow
            .getByRole('button', { name, exact: true, pressed: false })
            .boundingBox())!.y,
      ),
    );
    expect(tops[0]).toBe(tops[1]);
    await elsewhere.close();
  });
});

test.describe('what is left of a meal', () => {
  test('goes to a meal of the next day in a window that asks what was eaten and where it goes, and comes back by its undo', async ({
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
    const plans = plansOf(messages);
    const left = (messages.mealPlans as unknown as { leftover: Texts }).leftover;
    // An account of its own, whose plan begins today: the other tests count on theirs as it is.
    const email = `browser-leftover-${Date.now().toString(36)}@example.test`;
    const registered = await signUp(
      request,
      { email, password: PASSWORD, displayName: 'Leftover' },
      appLocale,
    );
    expect(registered.ok()).toBe(true);
    const token = ((await registered.json()) as { tokens: { accessToken: string } }).tokens
      .accessToken;
    const headers = { authorization: `Bearer ${token}` };
    const profile = await request.post('/api/profiles', {
      data: { name: 'Ola', age: 35, sex: 'female', heightCm: 168, weightKg: 62, mealCount: 3 },
      headers,
    });
    expect(profile.ok(), await profile.text()).toBe(true);
    const today = new Date().toLocaleDateString('sv');
    const made = await request.post('/api/meal-plans/generate', {
      data: {
        profileId: ((await profile.json()) as { id: string }).id,
        startDate: today,
        durationDays: 2,
      },
      // The titles in the language of the page, which the rows are found by.
      headers: { ...headers, 'x-client-date': today, 'accept-language': appLocale },
    });
    expect(made.ok(), await made.text()).toBe(true);
    const plan = (await made.json()) as {
      id: string;
      days: { meals: { id: string; mealType: string; recipe: { title: string } | null }[] }[];
    };
    const dinner = plan.days[0]!.meals.find((meal) => meal.mealType === 'dinner')!;
    const lunch = plan.days[1]!.meals.find((meal) => meal.mealType === 'lunch')!;

    const elsewhere = await browser.newContext({ ...testInfo.project.use, baseURL });
    await elsewhere.addCookies([{ name: 'NEXT_LOCALE', value: appLocale, url: baseURL! }]);
    const page = await elsewhere.newPage();
    await page.goto('/login');
    await signInHere(page, { email, password: PASSWORD }, messages);
    await page.waitForURL('**/dashboard');
    await anOpenPlan(page, messages);

    // Today's dinner: its rest goes in the place of tomorrow's lunch, nothing of it eaten.
    const row = page.locator(`[id="meal-${dinner.id}"]`);
    await row.getByRole('button', { name: ofAMeal(plans.changeMeal!) }).click();
    await row.getByRole('button', { name: ofAMeal(left.action!) }).click();
    const dialog = page.getByRole('dialog', { name: left.title! });
    await expect(dialog.getByRole('radio', { name: left.nothing!, exact: true })).toBeChecked();
    await expect(dialog.getByRole('button', { name: left.submit!, exact: true })).toBeDisabled();
    await dialog.getByRole('radio', { name: new RegExp(`${loose(lunch.recipe!.title)}`) }).check();
    await expect(dialog.getByText(left.summaryGone!, { exact: true })).toBeVisible();
    expect(await barriers(page)).toEqual([]);
    const carried = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        new URL(res.url()).pathname === `/api/meal-plans/${plan.id}/meals/${dinner.id}/leftover`,
    );
    await dialog.getByRole('button', { name: left.submit!, exact: true }).click();
    expect((await carried).status()).toBe(200);
    await expect(dialog).toBeHidden();

    // Today has no dinner now; tomorrow's lunch is the dinner, marked as a leftover of today.
    await expect(page.locator(`[id="meal-${dinner.id}"]`)).toHaveCount(0);
    const leftover = page.locator(`[id="meal-${lunch.id}"]`);
    await expect(
      leftover.getByRole('button', { name: dinner.recipe!.title, exact: true }),
    ).toBeVisible();
    await expect(
      leftover.getByText(new RegExp(`^${loose(left.fromHint!.split('{')[0]!)}`)),
    ).toBeVisible();

    // Undone, the two meals are as they were.
    await leftover.getByRole('button', { name: ofAMeal(plans.changeMeal!) }).click();
    await leftover.getByRole('button', { name: ofAMeal(left.undo!) }).click();
    const undo = page.getByRole('dialog', { name: left.undoTitle! });
    await undo.getByRole('button', { name: left.undo!, exact: true }).click();
    await expect(undo).toBeHidden();
    await expect(page.locator(`[id="meal-${dinner.id}"]`)).toHaveCount(1);
    await expect(
      leftover.getByRole('button', { name: lunch.recipe!.title, exact: true }),
    ).toBeVisible();
    await elsewhere.close();
  });
});

test.describe('a plan that is made again', () => {
  test('is asked for in one window that says what would be replaced before it asks, and one day of it gets other meals', async ({
    session,
    messages,
    account,
    request,
  }) => {
    const page = session.page;
    const plans = plansOf(messages);
    const reroll = rerollOf(messages);
    const plan = await aPlanBeginningToday(page, request, account);

    try {
      await anOpenPlan(page, messages);

      await page.getByRole('button', { name: plans.recalculate!, exact: true }).first().click();
      const dialog = page.getByRole('dialog', { name: reroll.title! });
      const confirm = dialog.getByRole('button', { name: reroll.confirm!, exact: true });
      await expect(confirm).toBeEnabled();
      // The plan begins today: nothing of it has passed, and what is left of it is the whole of it.
      await expect(
        dialog.getByText(new RegExp(`^${loose(reroll.replaced!.split(':')[0]!)}:`)),
      ).toBeVisible();
      await expect(dialog.getByLabel(reroll.fromToday!, { exact: true })).toBeDisabled();
      await expect(dialog.getByText(reroll.fromTodayNotBegun!)).toBeVisible();
      await expect(dialog.getByLabel(reroll.includePast!, { exact: true })).toHaveCount(0);

      await dialog.getByLabel(reroll.day!, { exact: true }).check();
      await expect(dialog.getByLabel(reroll.dayWhich!, { exact: true })).toBeVisible();
      const asked = page.waitForResponse((res) =>
        /^\/api\/meal-plans\/[^/]+\/days\/[^/]+\/regenerate$/.test(new URL(res.url()).pathname),
      );
      await confirm.click();

      expect((await asked).ok()).toBe(true);
      await expect(dialog).toBeHidden();
      await expect(page.getByRole('button', { name: plans.addCustomMeal! }).first()).toBeVisible();
    } finally {
      // The plan goes again, so that the tests after this one find what the account had.
      await request.delete(`/api/meal-plans/${plan.id}`, { headers: plan.headers });
    }
  });

  test('opens on the day whose own button was pressed', async ({
    session,
    messages,
    account,
    request,
  }) => {
    const page = session.page;
    const plans = plansOf(messages);
    const reroll = rerollOf(messages);
    // Its first day today: a day gone by has no button to change it.
    const plan = await aPlanBeginningToday(page, request, account);

    try {
      await anOpenPlan(page, messages);

      // The second day is unfolded beside the first, where a narrow screen shows it folded, and its changes: the second
      // button of their kind on the page.
      const folded = page.locator('[id^="plan-"] > button[aria-expanded="false"]');
      if ((await folded.count()) > 0) await folded.first().click();
      await page
        .getByRole('button', { name: new RegExp(`^${loose(`${plans.dayChanges!}: `)}`) })
        .nth(1)
        .click();
      await page.getByRole('button', { name: plans.changeDay!, exact: true }).click();
      const dialog = page.getByRole('dialog', { name: reroll.title! });

      await expect(dialog.getByLabel(reroll.day!, { exact: true })).toBeChecked();
      // The second day of the plan: the second of the days the window offers.
      const which = dialog.getByLabel(reroll.dayWhich!, { exact: true });
      expect(await which.evaluate((select: HTMLSelectElement) => select.selectedIndex)).toBe(1);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    } finally {
      await request.delete(`/api/meal-plans/${plan.id}`, { headers: plan.headers });
    }
  });
});

test.describe('a meal of a plan', () => {
  test('keeps the swap a model makes in its place on an account with AI off, disabled, under a line that says why', async ({
    session,
    messages,
  }) => {
    const page = session.page;
    const plans = plansOf(messages);
    await anOpenPlan(page, messages);

    // A line anybody can read, with the way to the setting: a disabled button says nothing to a finger.
    const toSettings = /<settings>(.*)<\/settings>/.exec((messages.aiOff as Texts).note!)![1]!;
    const note = page.locator('p', {
      has: page.getByRole('link', { name: toSettings, exact: true }),
    });
    await expect(note).toBeVisible();
    await expect(note.getByRole('link')).toHaveAttribute('href', '/settings?tab=ai');

    const ways = await waysToChangeAMeal(page, messages);
    const byModel = ways.getByRole('button', { name: ofAMeal(plans.aiSwap!) });
    await expect(byModel).toBeVisible();
    await expect(byModel).toBeDisabled();
    expect(await byModel.getAttribute('aria-describedby')).toBe(await note.getAttribute('id'));
    // The engine's own swap is there to use.
    await expect(ways.getByRole('button', { name: ofAMeal(plans.swap!) })).toBeEnabled();
  });

  test('marked eaten from the keyboard keeps the keyboard on its box, while the answer is on its way and after it', async ({
    session,
    messages,
    account,
    request,
  }) => {
    const page = session.page;
    const plans = plansOf(messages);
    const plan = await aPlanBeginningToday(page, request, account);
    try {
      await anOpenPlan(page, messages);
      const box = page.getByRole('checkbox', { name: ofAMeal(plans.markEaten!) }).first();
      // The answer waits until the box has been looked at.
      let answer = (): void => {};
      const looked = new Promise<void>((resolve) => {
        answer = resolve;
      });
      await page.route(`**/api/meal-plans/${plan.id}/meals/*/eaten`, async (route) => {
        await looked;
        await route.continue();
      });

      await box.focus();
      await page.keyboard.press('Space');
      await expect(box).toHaveAttribute('aria-disabled', 'true');
      await expect(box).toBeFocused();

      answer();
      await expect(box).toBeChecked();
      await expect(box).toBeEnabled();
      await expect(box).toBeFocused();

      // Taken back the same way: a meal still eaten when its plan goes stays in the diary, which other tests read.
      await page.keyboard.press('Space');
      await expect(box).not.toBeChecked();
      await expect(box).toBeEnabled();
    } finally {
      await request.delete(`/api/meal-plans/${plan.id}`, { headers: plan.headers });
    }
  });

  test('folds the ways to change it behind one button', async ({ session, messages }) => {
    const page = session.page;
    const plans = plansOf(messages);
    await anOpenPlan(page, messages);
    const ways = aSwappableMeal(page, messages);
    const swap = ways.getByRole('button', { name: ofAMeal(plans.swap!), includeHidden: true });
    const fold = await foldOf(page, messages, ways);

    await expect(swap).toBeHidden();
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await fold.click();
    await expect(fold).toHaveAttribute('aria-expanded', 'true');
    await expect(swap).toBeVisible();
    await fold.click();
    await expect(swap).toBeHidden();
  });

  test("of one's own is added in a window that says its numbers are those of one serving, and what the meal adds", async ({
    session,
    messages,
  }) => {
    const page = session.page;
    const plans = plansOf(messages);
    await anOpenPlan(page, messages);

    await page.getByRole('button', { name: plans.addCustomMeal! }).first().click();
    const dialog = page.getByRole('dialog', { name: plans.customModalTitle! });
    await expect(dialog.getByRole('group', { name: plans.customPerServing! })).toBeVisible();
    await expect(dialog.getByText(plans.customTotalPending!)).toBeVisible();

    await dialog.getByLabel(plans.customCalories!, { exact: true }).fill('900');
    await dialog.getByLabel(plans.customProtein!, { exact: true }).fill('30');
    await dialog.getByLabel(plans.customFat!, { exact: true }).fill('20');
    await dialog.getByLabel(plans.customCarbs!, { exact: true }).fill('110');
    await dialog
      .getByRole('spinbutton', { name: new RegExp(`^${loose(plans.customServings!)}`) })
      .fill('2');

    // Two servings of 900 kcal: the day gets 1800, and the window says so before anything is sent. A
    // figure keeps its unit with a no-break space, which a pattern meets as any space.
    await expect(dialog.getByText(/1800\skcal/)).toBeVisible();
    await expect(dialog.getByText(plans.customTotalPending!)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
});

test.describe('the plans of a profile, by when they are and by how their days stand', () => {
  test('are narrowed to those of a time: none that is over yet, and the one under way', async ({
    session,
    messages,
  }) => {
    const page = session.page;
    const plans = plansOf(messages);
    await page.goto('/meal-plans');
    await settled(page);
    await expect(page.getByRole('button', { name: plans.showPlan! }).first()).toBeVisible();

    const over = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/meal-plans' &&
        new URL(res.url()).searchParams.get('status') === 'past',
    );
    await page.getByRole('button', { name: plans.statusPast!, exact: true }).click();
    expect(((await (await over).json()) as { items: unknown[] }).items).toEqual([]);
    await expect(
      page.getByRole('heading', { name: plans.noPlansTitle!, exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: plans.showPlan! })).toHaveCount(0);

    const underWay = page.waitForResponse(
      (res) =>
        new URL(res.url()).pathname === '/api/meal-plans' &&
        new URL(res.url()).searchParams.get('status') === 'active',
    );
    await page.getByRole('button', { name: plans.statusActive!, exact: true }).click();
    expect(((await (await underWay).json()) as { items: unknown[] }).items.length).toBeGreaterThan(
      0,
    );
    await expect(page.getByRole('button', { name: plans.showPlan! }).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: plans.noPlansTitle!, exact: true })).toHaveCount(
      0,
    );

    await page.getByRole('button', { name: plans.statusAll!, exact: true }).click();
    await expect(page.getByRole('button', { name: plans.showPlan! }).first()).toBeVisible();
  });

  test('are made with a day filled from a favourite set, chosen for that day in the advanced view', async ({
    session,
    messages,
    account,
    request,
  }) => {
    const page = session.page;
    const plans = plansOf(messages);
    const advanced = (messages.mealPlans as unknown as { advanced: Texts }).advanced;
    const common = messages.common as Texts;

    // The set is the account's to have, made over the API as an app of the account would make it: the recipe the
    // account marked, for the meal the account's own plan has it at.
    const signedIn = await request.post('/api/auth/login', {
      data: { email: account.email, password: account.password },
    });
    expect(signedIn.ok()).toBe(true);
    const headers = {
      authorization: `Bearer ${((await signedIn.json()) as { tokens: { accessToken: string } }).tokens.accessToken}`,
    };
    const own = (await (
      await request.get(`/api/meal-plans/${account.planId}`, { headers })
    ).json()) as { days: { meals: { mealType: string }[] }[] };
    const marked = (await (
      await request.get(`/api/recipes/${account.recipeId}`, { headers })
    ).json()) as { mealTypes: string[] };
    // A meal the recipe is for, among the meals a day of this account's plans has.
    const meal = marked.mealTypes.find((one) =>
      own.days[0]!.meals.some((planned) => planned.mealType === one),
    );
    test.skip(meal === undefined, 'the marked recipe is for none of the meals of a day');
    const kept = await request.post('/api/favorite-sets', {
      headers,
      data: {
        profileId: account.profileId,
        label: 'A day I like',
        slots: { [meal!]: account.recipeId },
      },
    });
    expect(kept.status()).toBe(201);
    const set = (await kept.json()) as { id: string };

    try {
      await page.goto('/meal-plans');
      await settled(page);
      await theFormForAPlan(page, messages);
      await page.getByText(advanced.toggle!, { exact: true }).click();
      // One choice of a set for each day of the plan: the first day gets this one.
      await page
        .getByRole('combobox', { name: advanced.favoriteSet!, exact: true })
        .first()
        .selectOption(set.id);

      const asked = page.waitForRequest(
        (req) =>
          req.method() === 'POST' && new URL(req.url()).pathname === '/api/meal-plans/generate',
      );
      const made = page.waitForResponse(
        (res) => new URL(res.url()).pathname === '/api/meal-plans/generate',
      );
      await page.getByRole('button', { name: plans.generateButton!, exact: true }).click();
      const sent = (await asked).postDataJSON() as {
        dayOverrides?: { lockedSlots?: { mealType: string; recipeId: string }[] }[];
      };
      expect(sent.dayOverrides?.[0]?.lockedSlots).toEqual([
        { mealType: meal, recipeId: account.recipeId },
      ]);
      const answered = await made;
      expect(answered.status()).toBe(201);
      const plan = (await answered.json()) as {
        id: string;
        days: { meals: { mealType: string; recipe: { id: string } | null }[] }[];
      };
      // The first day holds the set's recipe at its meal; the planner filled the rest of the day around it.
      expect(plan.days[0]!.meals.find((one) => one.mealType === meal)?.recipe?.id).toBe(
        account.recipeId,
      );

      const head = page.getByRole('button', { name: plans.hidePlan! });
      await expect(head).toBeVisible();
      page.once('dialog', (confirmation) => void confirmation.accept());
      const gone = page.waitForResponse(
        (res) =>
          res.request().method() === 'DELETE' &&
          new URL(res.url()).pathname === `/api/meal-plans/${plan.id}`,
      );
      await head
        .locator('xpath=../..')
        .getByRole('button', { name: common.delete!, exact: true })
        .click();
      expect((await gone).ok()).toBe(true);
    } finally {
      await request.delete(`/api/favorite-sets/${set.id}`, { headers });
    }
  });

  test("say on a day that it stands over its target, once a meal of one's own took it there and no portion could make up for it", async ({
    session,
    messages,
  }) => {
    const page = session.page;
    const plans = plansOf(messages);
    const common = messages.common as Texts;
    await page.goto('/meal-plans');
    await settled(page);
    await theFormForAPlan(page, messages);

    // A plan made for this test and taken away after it: the account's own plan stays what the other tests find.
    const made = page.waitForResponse(
      (res) => new URL(res.url()).pathname === '/api/meal-plans/generate',
    );
    await page.getByRole('button', { name: plans.generateButton!, exact: true }).click();
    const plan = (await (await made).json()) as { id: string };
    const head = page.getByRole('button', { name: plans.hidePlan! });
    await expect(head).toBeVisible();
    const card = head.locator('xpath=../..');
    await expect(card.getByText(plans.dayOver!, { exact: true })).toHaveCount(0);

    await card.getByRole('button', { name: plans.addCustomMeal! }).first().click();
    const dialog = page.getByRole('dialog', { name: plans.customModalTitle! });
    await dialog.getByLabel(plans.customName!, { exact: true }).fill('A feast');
    await dialog.getByLabel(plans.customCalories!, { exact: true }).fill('2500');
    await dialog.getByLabel(plans.customProtein!, { exact: true }).fill('80');
    await dialog.getByLabel(plans.customFat!, { exact: true }).fill('90');
    await dialog.getByLabel(plans.customCarbs!, { exact: true }).fill('300');
    const added = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        new URL(res.url()).pathname.startsWith(`/api/meal-plans/${plan.id}/`),
    );
    await dialog.getByRole('button', { name: plans.customSubmit!, exact: true }).click();
    expect((await added).ok()).toBe(true);
    await expect(dialog).toBeHidden();

    // The other meals of the day are as small as they may be made, and the day still holds more than a tenth over:
    // its mark opens the question of what to do, which says why and offers the days after it.
    const mark = card.getByRole('button', { name: plans.dayOver!, exact: true }).first();
    await expect(mark).toBeVisible();
    await mark.click();
    const asked = page.getByRole('dialog');
    await expect(asked.getByText(plans.dayOverHint!, { exact: true })).toBeVisible();
    await expect(asked.getByRole('button', { name: plans.spread!, exact: true })).toBeVisible();
    expect(await barriers(page), 'a plan with a day over its target, asked what to do').toEqual([]);
    await asked.getByRole('button', { name: common.close!, exact: true }).click();
    await expect(asked).toBeHidden();

    page.once('dialog', (asked) => void asked.accept());
    const gone = page.waitForResponse(
      (res) =>
        res.request().method() === 'DELETE' &&
        new URL(res.url()).pathname === `/api/meal-plans/${plan.id}`,
    );
    await card.getByRole('button', { name: common.delete!, exact: true }).click();
    expect((await gone).ok()).toBe(true);
  });
});

test.describe("a plan's day and its history", () => {
  test("keeps a meal of one's own added to a day, and the day's history tells it in a window that bars nobody", async ({
    session,
    messages,
  }) => {
    const page = session.page;
    const plans = plansOf(messages);
    const history = messages.dayHistory as unknown as { title: string; cause: Texts };
    const common = messages.common as Texts;
    await page.goto('/meal-plans');
    await settled(page);
    await theFormForAPlan(page, messages);

    // A plan made for this test and taken away after it: the account's own plan stays what the other tests find.
    const made = page.waitForResponse(
      (res) => new URL(res.url()).pathname === '/api/meal-plans/generate',
    );
    await page.getByRole('button', { name: plans.generateButton!, exact: true }).click();
    const plan = (await (await made).json()) as { id: string };
    const head = page.getByRole('button', { name: plans.hidePlan! });
    await expect(head).toBeVisible();
    const card = head.locator('xpath=../..');

    await card.getByRole('button', { name: plans.addCustomMeal! }).first().click();
    const dialog = page.getByRole('dialog', { name: plans.customModalTitle! });
    await dialog.getByLabel(plans.customName!, { exact: true }).fill('A sandwich');
    await dialog.getByLabel(plans.customCalories!, { exact: true }).fill('400');
    const added = page.waitForResponse(
      (res) =>
        res.request().method() === 'POST' &&
        new URL(res.url()).pathname.startsWith(`/api/meal-plans/${plan.id}/`),
    );
    await dialog.getByRole('button', { name: plans.customSubmit!, exact: true }).click();
    expect((await added).ok()).toBe(true);
    await expect(dialog).toBeHidden();

    // The day's history, from its link beside its diary: the meal of one's own is its latest change.
    await card.getByRole('button', { name: plans.toastHistory!, exact: true }).first().click();
    const window = page.getByRole('dialog', { name: history.title! });
    await expect(window.getByText(history.cause['own-meal']!, { exact: true })).toBeVisible();
    await expect(window.getByText('A sandwich', { exact: false }).first()).toBeVisible();
    expect(await barriers(page), "a day's history").toEqual([]);
    await window.getByRole('button', { name: common.close!, exact: true }).click();
    await expect(window).toBeHidden();

    page.once('dialog', (asked) => void asked.accept());
    const gone = page.waitForResponse(
      (res) =>
        res.request().method() === 'DELETE' &&
        new URL(res.url()).pathname === `/api/meal-plans/${plan.id}`,
    );
    await card.getByRole('button', { name: common.delete!, exact: true }).click();
    expect((await gone).ok()).toBe(true);
  });
});

test.describe('a long plan', () => {
  test('reads a week at a time, its days folded on a narrow screen, and stays at what was changed, whichever way it is changed', async ({
    session,
    messages,
  }) => {
    const page = session.page;
    const plans = plansOf(messages);
    await page.goto('/meal-plans');
    await settled(page);
    await theFormForAPlan(page, messages);

    // A plan made for this test and taken away after it: the account's own plan stays what the other tests find.
    await page.getByLabel(plans.durationDays!, { exact: true }).fill('14');
    const made = page.waitForResponse(
      (res) => new URL(res.url()).pathname === '/api/meal-plans/generate',
    );
    await page.getByRole('button', { name: plans.generateButton!, exact: true }).click();
    const plan = (await (await made).json()) as { id: string; days: { date: string }[] };

    // The form has folded, and the plan opened on its first week with its first day unfolded: every day of it where the
    // screen lays the days side by side, from 1280 px (Tailwind's `xl`).
    const wide = page.viewportSize()!.width >= 1280;
    await expect(
      page.getByRole('button', { name: plans.generateButton!, exact: true }),
    ).toBeHidden();
    const weekNamed = (week: number): string => plans.planWeek!.replace('{week}', String(week));
    await expect(page.getByRole('tab', { selected: true })).toHaveText(weekNamed(1));
    await expect(page.getByRole('tab')).toHaveCount(2);
    const dayAt = (index: number): Locator =>
      page.locator(`[id="plan-${plan.id}-${plan.days[index]!.date}"]`);
    await expect(dayAt(0).getByRole('list')).toBeVisible();
    if (wide) await expect(dayAt(1).getByRole('list')).toBeVisible();
    else await expect(dayAt(1).getByRole('list')).toBeHidden();
    await expect(dayAt(7)).toHaveCount(0);

    await page.getByRole('tab', { name: weekNamed(2) }).click();
    const day = dayAt(7);
    // Its head unfolds it where it is folded.
    const head = day.locator(':scope > button[aria-expanded]');
    if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
    const rows = day.locator('li[id^="meal-"]');
    await expect(rows.first()).toBeVisible();
    expect(await barriers(page), 'a long plan, a day of it unfolded').toEqual([]);

    const readAgain = () =>
      page.waitForResponse(
        (res) =>
          res.request().method() === 'GET' &&
          new URL(res.url()).pathname === `/api/meal-plans/${plan.id}`,
      );
    // With what is pressed in the middle of the screen, as a person has what they press: the presses that lead to
    // the change (`open`) may move the page, as a person scrolls to a button; the press of `button`, in the middle
    // of the screen, makes the change (`change`), which is to leave `part` on the screen, and the page where it was.
    // The middle is clear of what stands over the bottom of the screen, such as the bar of an address not confirmed.
    // What a change takes away, a row (`gone`) or the offer a press has taken, may take the page with it by its own
    // height: the browser keeps what is under it where it was on the screen, and the page above it comes down into its
    // place. What a change adds may move the page by what the page grew, for the same reason: where the browser holds
    // the screen by something under what was added, the page above it goes up by that much.
    const stays = async (
      part: Locator,
      open: () => Promise<unknown>,
      button: Locator,
      change: () => Promise<unknown>,
      gone?: Locator,
    ): Promise<void> => {
      const dismiss = page.getByRole('button', { name: plans.rebalanceDismiss!, exact: true });
      if (await dismiss.isVisible()) await dismiss.click();
      await part.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      await open();
      await button.evaluate((element) => element.scrollIntoView({ block: 'center' }));
      const scrolled = await page.evaluate(() => window.scrollY);
      const tall = await page.evaluate(() => document.documentElement.scrollHeight);
      const taken = gone ? (await gone.boundingBox())!.height : 0;
      await change();
      await settled(page);
      await page.waitForTimeout(200);
      const after = await part.evaluate((element) => {
        const { top, bottom } = element.getBoundingClientRect();
        return {
          top,
          bottom,
          screen: window.innerHeight,
          scrolled: window.scrollY,
          tall: document.documentElement.scrollHeight,
        };
      });
      expect(after.bottom).toBeGreaterThan(0);
      expect(after.top).toBeLessThan(after.screen);
      const room = Math.max(taken, Math.abs(after.tall - tall));
      expect(Math.abs(after.scrolled - scrolled)).toBeLessThan(200 + room);
    };
    const row = rows.first();
    const ways = async (): Promise<void> => {
      await row.getByRole('button', { name: ofAMeal(plans.changeMeal!) }).click();
    };
    const nothing = async (): Promise<void> => {};

    // A meal is marked as eaten from its day on: not on this day of next week.
    await expect(row.getByRole('checkbox', { name: ofAMeal(plans.markEaten!) })).toBeDisabled();

    // Marked as eaten today, and the mark taken back: a meal that is marked offers no other change.
    await page.getByRole('tab', { name: weekNamed(1) }).click();
    const todays = dayAt(0).locator('li[id^="meal-"]').first();
    const eaten = todays.getByRole('checkbox', { name: ofAMeal(plans.markEaten!) });
    for (let press = 0; press < 2; press += 1)
      await stays(todays, nothing, eaten, async () => {
        const read = readAgain();
        await eaten.click();
        await read;
      });
    await page.getByRole('tab', { name: weekNamed(2) }).click();
    await expect(row).toBeVisible();

    // The offer of a swap opens under the meal: a long name can take the button that swaps it in below the fold.
    const take = row.getByRole('button', { name: plans.offerTake!, exact: true });
    await stays(
      row,
      async () => {
        await ways();
        await row.getByRole('button', { name: ofAMeal(plans.swap!) }).click();
      },
      take,
      async () => {
        const read = readAgain();
        await take.click();
        await read;
      },
    );

    const substitute = row.getByRole('button', { name: ofAMeal(plans.substituteIngr!) });
    await stays(row, ways, substitute, async () => {
      await substitute.click();
      const window = page.locator('dialog[open]');
      await expect(window).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(window).toBeHidden();
      await ways();
    });

    const add = day.getByRole('button', { name: plans.addCustomMeal! });
    await stays(add, nothing, add, async () => {
      await add.click();
      const dialog = page.getByRole('dialog', { name: plans.customModalTitle! });
      await dialog.getByLabel(plans.customName!, { exact: true }).fill('A snack');
      await dialog.getByLabel(plans.customCalories!, { exact: true }).fill('100');
      await dialog.getByLabel(plans.customProtein!, { exact: true }).fill('5');
      await dialog.getByLabel(plans.customFat!, { exact: true }).fill('5');
      await dialog.getByLabel(plans.customCarbs!, { exact: true }).fill('10');
      const read = readAgain();
      await dialog.getByRole('button', { name: plans.customSubmit!, exact: true }).click();
      await read;
      await expect(dialog).toBeHidden();
    });

    const removed = row.getByRole('button', { name: plans.removeConfirm!, exact: true });
    await stays(
      day,
      async () => {
        await ways();
        await row.getByRole('button', { name: ofAMeal(plans.remove!) }).click();
      },
      removed,
      async () => {
        const read = readAgain();
        await removed.click();
        await read;
      },
      row,
    );

    // One press leads back to the week that holds today, and to the day.
    await page.getByRole('button', { name: plans.goToToday!, exact: true }).click();
    await expect(page.getByRole('tab', { selected: true })).toHaveText(weekNamed(1));
    await expect(dayAt(0)).toBeFocused();
    await expect(dayAt(0)).toBeInViewport();

    page.once('dialog', (confirm) => void confirm.accept());
    const gone = page.waitForResponse(
      (res) =>
        res.request().method() === 'DELETE' &&
        new URL(res.url()).pathname === `/api/meal-plans/${plan.id}`,
    );
    await page
      .getByRole('button', { name: plans.hidePlan! })
      .locator('xpath=..')
      .getByRole('button', { name: (messages.common as Texts).delete!, exact: true })
      .click();
    expect((await gone).status()).toBe(204);
  });
});

test.describe('a box to tick on a touch screen', () => {
  test('takes a finger with its words, however short they are', async ({
    session,
    messages,
  }, testInfo) => {
    test.skip(
      !testInfo.project.use.hasTouch,
      'A row is held to a finger only where there is no mouse.',
    );
    const page = session.page;
    await page.goto('/meal-plans');
    await settled(page);
    await theFormForAPlan(page, messages);

    const rows = page.locator('label:has(input[type="checkbox"])');
    await expect(rows.first()).toBeVisible();
    const short: string[] = [];
    for (const row of await rows.all()) {
      const box = (await row.isVisible()) ? await row.boundingBox() : null;
      if (box && box.height < 44) short.push(`${(await row.innerText()).trim()}: ${box.height} px`);
    }
    expect(short).toEqual([]);
  });
});
