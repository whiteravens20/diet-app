// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { Locator, Page, Response } from '@playwright/test';
import { expect, loose, settled, test, type Messages } from './fixtures';

type Texts = Record<string, string>;
const textsOf = (messages: Messages, group: string): Texts => messages[group] as Texts;

/** The answer to the next change of the profile: of some of its parts, or of its preferences. */
const changed = (page: Page): Promise<Response> =>
  page.waitForResponse(
    (res) =>
      res.request().method() === 'PATCH' &&
      /^\/api\/profiles\/[^/]+(\/preferences)?$/.test(new URL(res.url()).pathname),
  );

/** The profile page with the form of the account's profile open. */
async function editing(page: Page, messages: Messages): Promise<void> {
  await page.goto('/profile');
  await settled(page);
  await page
    .getByRole('button', { name: textsOf(messages, 'common').edit!, exact: true })
    .first()
    .click();
  // The field is named by its label and the line under it: it is found by how its name begins.
  await expect(
    page.getByLabel(new RegExp(`^${loose(textsOf(messages, 'profile').name!)}`)),
  ).toBeVisible();
}

test.describe('what a profile says of how it eats', () => {
  test('goes to the custom diet with a split of its own, which the plan form then offers, and back to the diet it had', async ({
    session,
    messages,
  }) => {
    const page = session.page;
    const profile = textsOf(messages, 'profile');
    const split = (messages.profile as unknown as { split: Texts }).split;
    // A label that holds a list of choices reads with them: it is found by how it begins.
    const diet = () => page.getByLabel(new RegExp(`^${loose(profile.dietType!)}`));

    await editing(page, messages);
    const before = await diet().inputValue();
    // The diet is kept the moment it is chosen, with the split the form begins with.
    const toCustom = changed(page);
    await diet().selectOption('custom');
    expect(await (await toCustom).json()).toMatchObject({
      dietType: 'custom',
      customMacroSplit: { protein: 25, fat: 30, carbs: 45 },
    });

    // The form says what the three shares add up to while they are typed: 30, 30 and 45 are 105.
    await page.getByLabel(split.protein!, { exact: true }).fill('30');
    await expect(
      page.getByText(profile.splitSumOff!.replace('{sum}', '105'), { exact: true }),
    ).toBeVisible();
    await page.getByLabel(split.fat!, { exact: true }).fill('40');
    await page.getByLabel(split.carbs!, { exact: true }).fill('30');
    // The split is kept once its last share is left, adding up to a hundred.
    const split30 = changed(page);
    await page.keyboard.press('Tab');
    expect(await (await split30).json()).toMatchObject({
      dietType: 'custom',
      customMacroSplit: { protein: 30, fat: 40, carbs: 30 },
    });

    // A plan can now be made for the custom diet, and the form names the split it would aim at.
    await page.goto('/meal-plans');
    await settled(page);
    const offered = page
      .getByLabel(new RegExp(`^${loose(textsOf(messages, 'mealPlans').diet!)}`))
      .locator('option[value="custom"]');
    await expect(offered).toHaveCount(1);
    await expect(offered).toHaveText(/30.*40.*30/);

    // Back to the diet it had, so that the tests after this one find the profile they expect. The split stays with it.
    await editing(page, messages);
    const back = changed(page);
    await diet().selectOption(before);
    expect(await (await back).json()).toMatchObject({
      dietType: before,
      customMacroSplit: { protein: 30, fat: 40, carbs: 30 },
    });
  });

  test('ticks a cuisine it likes, which stays ticked, and unticks it again', async ({
    session,
    messages,
  }) => {
    const page = session.page;
    const profile = textsOf(messages, 'profile');
    const asian = (messages.enums as unknown as { cuisine: Texts }).cuisine.asian!;
    const cuisine = () =>
      page
        .getByRole('group', { name: profile.cuisinesLabel!, exact: true })
        .getByRole('checkbox', { name: asian, exact: true });
    await page.goto('/profile');
    await settled(page);
    await expect(cuisine()).not.toBeChecked();

    const liked = changed(page);
    await cuisine().check();
    expect(
      ((await (await liked).json()) as { preferences: { preferredCuisines: string[] } }).preferences
        .preferredCuisines,
    ).toEqual(['asian']);
    await page.reload();
    await settled(page);
    await expect(cuisine()).toBeChecked();

    const cleared = changed(page);
    await cuisine().uncheck();
    expect(
      ((await (await cleared).json()) as { preferences: { preferredCuisines: string[] } })
        .preferences.preferredCuisines,
    ).toEqual([]);
  });

  test('picks a food it would rather not eat from the catalogue, and takes it off the list again', async ({
    session,
    messages,
    appLocale,
  }) => {
    const page = session.page;
    const profile = textsOf(messages, 'profile');
    const pickers = textsOf(messages, 'pickers');
    const remove = new RegExp(`^${loose(pickers.remove!.replace('{name}', ''))}`);
    // Three lists of ingredients stand on the page, each named by its heading, each with a search field of its own.
    const list = page.getByRole('group', { name: profile.dislikedLabel!, exact: true });
    await page.goto('/profile');
    await settled(page);

    await list.getByRole('textbox').fill(appLocale === 'pl' ? 'ryż' : 'rice');
    // A result is ticked, and the ticked ones go to the list together.
    await list.getByRole('checkbox').first().check();
    const picked = changed(page);
    await list.getByRole('button', { name: pickers.addTicked!.replace('{count}', '1') }).click();
    const ids = (
      (await (await picked).json()) as { preferences: { dislikedIngredientIds: string[] } }
    ).preferences.dislikedIngredientIds;
    expect(ids).toHaveLength(1);
    await expect(list.getByRole('button', { name: remove })).toHaveCount(1);

    const taken = changed(page);
    await list.getByRole('button', { name: remove }).click();
    expect(
      ((await (await taken).json()) as { preferences: { dislikedIngredientIds: string[] } })
        .preferences.dislikedIngredientIds,
    ).toEqual([]);
    await expect(list.getByRole('button', { name: remove })).toHaveCount(0);
  });
});

test.describe('a press on a button of the form', () => {
  const addException = (page: Page, messages: Messages) =>
    page.getByRole('button', { name: textsOf(messages, 'profile').addKindLimit!, exact: true });
  const exceptions = (page: Page) => page.locator('input[name="kindLimitPerDay"]');
  /** The figures are in: each pace says what it comes to, and the form above the button is taller for it. */
  const figuresIn = (page: Page) =>
    expect(
      page.getByRole('radio', { name: /kcal/ }).and(page.locator('[name="weeklyLossTarget"]')),
    ).toHaveCount(5);
  const top = async (of: Locator): Promise<number> => (await of.boundingBox())!.y;
  /** The button of the mouse goes down in the middle of `on`, and stays down. */
  const down = async (page: Page, on: Locator): Promise<void> => {
    const box = (await on.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
  };

  test('is not lost to the figures that come in the middle of it, and the form keeps its place on the screen as they do', async ({
    session,
    messages,
  }) => {
    const page = session.page;
    // The answer with the figures is there, and waits until it is let go.
    let come: () => void = () => undefined;
    let letGo: () => void = () => undefined;
    const there = new Promise<void>((resolve) => (come = resolve));
    const free = new Promise<void>((resolve) => (letGo = resolve));
    await page.route('**/api/profiles/calories', async (route) => {
      const response = await route.fetch();
      come();
      await free;
      await route.fulfill({ response });
    });
    await editing(page, messages);
    await there;
    const add = addException(page, messages);
    await add.scrollIntoViewIfNeeded();
    const field = page.locator('input[name="maxMealsPerWeekSameKind"]');
    const stood = await top(field);
    const answered = page.waitForResponse('**/api/profiles/calories');

    await down(page, add);
    letGo();
    await answered;
    // For as long as a slow press lasts.
    await page.waitForTimeout(200);
    await page.mouse.up();

    await expect(exceptions(page)).toHaveCount(1);
    await figuresIn(page);
    await expect.poll(async () => Math.abs((await top(field)) - stood)).toBeLessThan(2);
  });

  test('is not lost to the line that says why the field it leaves is not taken', async ({
    session,
    messages,
  }) => {
    const page = session.page;
    await editing(page, messages);
    await figuresIn(page);
    const add = addException(page, messages);
    await add.scrollIntoViewIfNeeded();
    await page.locator('input[name="maxTimesPerWeekSameMeal"]').fill('99');

    await down(page, add);
    await page.waitForTimeout(100);
    await page.mouse.up();

    await expect(exceptions(page)).toHaveCount(1);
    // The field takes from 1 to 7, which is said once the press is over. Nothing of it is kept.
    await expect(page.locator('form').getByRole('alert')).toHaveText(/1\D+7/);
  });
});

test.describe('what a profile drinks', () => {
  test('keeps any whole number of millilitres a day within the bounds, as the phone may have saved it, and the target it had again', async ({
    session,
    messages,
  }) => {
    const page = session.page;
    const profile = textsOf(messages, 'profile');
    // The field is named by its label and the line under it: it is found by how its name begins.
    const water = () => page.getByLabel(new RegExp(`^${loose(profile.waterTarget!)}`));

    await editing(page, messages);
    const before = await water().inputValue();
    // Not a multiple of 50: the browser would hold it back where its field steps by 50. Kept once the field is left.
    await water().fill('2125');
    const kept = changed(page);
    await page.keyboard.press('Tab');
    expect(await (await kept).json()).toMatchObject({ waterTargetMl: 2125 });

    // Back to the target it had, so that the tests after this one find the profile they expect.
    await water().fill(before);
    const back = changed(page);
    await page.keyboard.press('Tab');
    expect(await (await back).json()).toMatchObject({
      waterTargetMl: before === '' ? null : Number(before),
    });
  });

  test('keeps the calorie target of its own on a row of its own under the water target, not beside it', async ({
    session,
    messages,
  }) => {
    const page = session.page;
    const profile = textsOf(messages, 'profile');
    await editing(page, messages);
    await expect(
      page.getByRole('checkbox', { name: new RegExp(`^${loose(profile.waterTracking!)}`) }),
    ).toBeChecked();
    const water = await page
      .getByLabel(new RegExp(`^${loose(profile.waterTarget!)}`))
      .boundingBox();
    const own = await page
      .getByLabel(new RegExp(`^${loose(profile.manualKcalOverride!)}`))
      .boundingBox();
    expect(water).not.toBeNull();
    expect(own).not.toBeNull();
    // Under it, in the same column: on a wide screen the form has two, and the water target leaves the second empty.
    expect(own!.y).toBeGreaterThanOrEqual(water!.y + water!.height);
    expect(Math.abs(own!.x - water!.x)).toBeLessThan(1);
  });

  test('a profile that stops tracking water has no water card on the dashboard, and has it again once it tracks it', async ({
    session,
    messages,
  }) => {
    const page = session.page;
    const profile = textsOf(messages, 'profile');
    const tracking = () =>
      page.getByRole('checkbox', { name: new RegExp(`^${loose(profile.waterTracking!)}`) });
    const water = () => page.getByLabel(new RegExp(`^${loose(profile.waterTarget!)}`));
    // The amounts are the water card's alone.
    const amount = () => page.getByRole('button', { name: /^\+200\s/ });
    const switched = async (on: boolean, first?: () => Promise<void>) => {
      await editing(page, messages);
      await first?.();
      // Kept the moment it is ticked.
      const kept = changed(page);
      await tracking().setChecked(on);
      // The profile as the API kept it.
      const saved = await (await kept).json();
      expect(saved).toMatchObject({ waterTracking: on });
      await page.goto('/dashboard');
      await settled(page);
      return saved;
    };

    // A number the field does not take, typed before water stops being tracked: it is not kept, and
    // the profile keeps the target it had.
    let had = '';
    const saved = await switched(false, async () => {
      had = await water().inputValue();
      await water().fill('40');
    });
    expect(saved).toMatchObject({ waterTargetMl: had === '' ? null : Number(had) });
    await expect(
      page.getByText(textsOf(messages, 'profileSummary').more!, { exact: true }),
    ).toBeVisible();
    await expect(amount()).toHaveCount(0);

    // Back to tracking it, so that the tests after this one find the profile they expect.
    await switched(true);
    await expect(amount().first()).toBeVisible();
  });
});

test.describe('the profiles of an account', () => {
  test('are as many as the instance gives an account: another is made in the page, and taken away again', async ({
    session,
    messages,
    account,
    request,
  }) => {
    const page = session.page;
    const profile = textsOf(messages, 'profile');
    const common = textsOf(messages, 'common');
    const most = (
      (await (await page.request.get('/api/config')).json()) as {
        accounts: { maxProfiles: number };
      }
    ).accounts.maxProfiles;
    test.skip(most < 2, 'this instance gives an account one profile');
    await page.goto('/profile');
    await settled(page);
    const add = page.getByRole('button', { name: profile.addProfile!, exact: true });

    await add.click();
    await page.getByLabel(new RegExp(`^${loose(profile.name!)}`)).fill('A second one');
    await page.getByLabel(profile.age!, { exact: true }).fill('41');
    await page.getByLabel(profile.heightCm!, { exact: true }).fill('168');
    const weight = page.getByRole('spinbutton', { name: /^(Weight|Waga) \((kg|lb)\)$/ });
    await weight.fill((await page.getByText(/^(Weight|Waga) \(lb\)$/).count()) > 0 ? '141' : '64');
    const made = page.waitForResponse(
      (res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/profiles',
    );
    await page.getByRole('button', { name: profile.createProfile!, exact: true }).click();
    const answered = await made;
    expect(answered.status()).toBe(201);
    const second = ((await answered.json()) as { id: string }).id;

    try {
      // The account has one more profile, with a row of its own; at the most it may have, the way to add one is gone.
      const remove = page.getByRole('button', { name: common.delete!, exact: true });
      const row = page
        .locator('div')
        .filter({ has: page.getByText('A second one', { exact: true }) })
        .filter({ has: remove })
        .last();
      await expect(row).toBeVisible();
      await expect(remove).toHaveCount(2);
      if (most === 2) await expect(add).toHaveCount(0);

      page.once('dialog', (asked) => void asked.accept());
      const gone = page.waitForResponse(
        (res) =>
          res.request().method() === 'DELETE' &&
          new URL(res.url()).pathname === `/api/profiles/${second}`,
      );
      await row.getByRole('button', { name: common.delete!, exact: true }).click();
      expect((await gone).ok()).toBe(true);
      await expect(remove).toHaveCount(1);
      await expect(add).toBeVisible();
    } finally {
      // Whatever became of the page, the account is left with the one profile the other tests count on.
      const signedIn = await request.post('/api/auth/login', {
        data: { email: account.email, password: account.password },
      });
      const token = ((await signedIn.json()) as { tokens?: { accessToken: string } }).tokens
        ?.accessToken;
      if (token)
        await request.delete(`/api/profiles/${second}`, {
          headers: { authorization: `Bearer ${token}` },
        });
    }
  });
});
