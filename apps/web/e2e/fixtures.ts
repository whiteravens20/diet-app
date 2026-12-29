// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import {
  test as base,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test';
import { accountOf, STATE, type Account } from './accounts';
import { loose } from './patterns';

export type AppLocale = 'en' | 'pl';

/** What a project sets beyond Playwright's own options. */
export interface Options {
  /** The language the application is shown in. */
  appLocale: AppLocale;
}

/** The texts of the application in a language, as the pages show them: a test finds things by them. */
export type Messages = Record<string, Record<string, unknown>>;
/** A text as a test reads the page: a no-break space as a plain one, as Playwright reads the page's text. */
const plainSpaces = (value: unknown): unknown =>
  typeof value === 'string'
    ? value.replaceAll('\u00a0', ' ')
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, plainSpaces(inner)]))
      : value;

/** The texts of a language, their no-break spaces read as plain ones: a pattern made of them matches the page. */
const messagesOf = (locale: AppLocale): Messages =>
  plainSpaces(
    JSON.parse(readFileSync(join(__dirname, '..', 'messages', `${locale}.json`), 'utf8')),
  ) as Messages;

/** A browser that is signed in as the project's account, in its language and at its size. */
export interface Session {
  context: BrowserContext;
  page: Page;
}

/**
 * What the pages did against their content security policy since somebody
 * last asked: the directive, what was blocked, and on which page. A test that
 * leaves something here fails, whatever else it checked; one that breaks the
 * policy on purpose takes its violations away with `violationsSeen`.
 */
const violations: string[] = [];

/** The violations recorded since the last call, taken off the record. */
export function violationsSeen(): string[] {
  return violations.splice(0);
}

/** Record what every page of a browser does against its policy, from the first script of each page on. */
async function watchThePolicy(context: BrowserContext): Promise<void> {
  await context.exposeBinding('policyBroken', (_source, violation: string) => {
    violations.push(violation);
  });
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const where = event.sourceFile
        ? ` in ${new URL(event.sourceFile, location.href).pathname}:${event.lineNumber}`
        : '';
      const told = (window as unknown as { policyBroken: (violation: string) => void })
        .policyBroken;
      told(
        `${event.effectiveDirective} blocked ${event.blockedURI || 'something'} on ${location.pathname}${where}`,
      );
    });
  });
}

/** Fill in the sign-in form the page shows, and send it. Where that leads is the caller's to wait for. */
export async function signInHere(
  page: Page,
  account: Pick<Account, 'email' | 'password'>,
  messages: Messages,
): Promise<void> {
  const auth = messages.auth as Record<string, string>;
  await page.getByLabel(auth.email!).fill(account.email);
  await page.getByLabel(auth.password!, { exact: true }).fill(account.password);
  await page.getByRole('button', { name: auth.signInButton! }).click();
}

async function signIn(page: Page, account: Account, locale: AppLocale): Promise<void> {
  await page.goto('/login');
  await signInHere(page, account, messagesOf(locale));
  await page.waitForURL('**/dashboard');
}

export const test = base.extend<
  {
    appLocale: AppLocale;
    messages: Messages;
    anonymous: Page;
    sessionKept: void;
    policyKept: void;
  },
  { account: Account; session: Session }
>({
  appLocale: ['en', { option: true }],

  messages: async ({ appLocale }, provide) => {
    await provide(messagesOf(appLocale));
  },

  /** A page of a visitor who is not signed in, with the language chosen: a first visit would load itself again to choose one. */
  anonymous: async ({ context, page, appLocale, baseURL }, provide) => {
    await context.addCookies([{ name: 'NEXT_LOCALE', value: appLocale, url: baseURL! }]);
    await watchThePolicy(context);
    await provide(page);
  },

  account: [
    async ({}, provide, workerInfo) => {
      await provide(accountOf(workerInfo.project.name));
    },
    { scope: 'worker' },
  ],

  /**
   * One session for all the tests of a project. Its cookies are written down
   * after every test, so that the worker that takes over after a failure goes
   * on with the session and signs in again only when it has ended.
   */
  session: [
    async ({ browser, account }, provide, workerInfo) => {
      const {
        baseURL,
        viewport,
        colorScheme,
        hasTouch,
        isMobile,
        reducedMotion,
        userAgent,
        deviceScaleFactor,
      } = workerInfo.project.use;
      const appLocale = (workerInfo.project.use as Options).appLocale ?? 'en';
      const kept = join(STATE, `${workerInfo.project.name}.json`);
      const context = await browser.newContext({
        baseURL,
        viewport,
        colorScheme,
        hasTouch,
        isMobile,
        reducedMotion,
        userAgent,
        deviceScaleFactor,
        storageState: existsSync(kept) ? kept : undefined,
      });
      await context.addCookies([{ name: 'NEXT_LOCALE', value: appLocale, url: baseURL! }]);
      await watchThePolicy(context);
      const page = await context.newPage();
      const answered = page
        .waitForResponse((res) => res.url().endsWith('/api/users/me') && res.ok(), {
          timeout: 8_000,
        })
        .then(
          () => true,
          () => false,
        );
      await page.goto('/dashboard');
      // A browser without a session is sent to the sign-in form before the page
      // is rendered; one whose session has ended, when the page asks for it.
      const signedIn = !new URL(page.url()).pathname.startsWith('/login') && (await answered);
      if (!signedIn) await signIn(page, account, appLocale);
      await context.storageState({ path: kept });
      await provide({ context, page });
      await context.close();
    },
    { scope: 'worker' },
  ],

  /**
   * After every test the session's page is given back as the project has it: the answers a test
   * changed on their way to it, its media and its size end with the test, whether it got to its own
   * end or not. Its cookies are then written down.
   */
  sessionKept: [
    async ({ session }, provide, testInfo) => {
      await provide();
      const { viewport, colorScheme, reducedMotion } = testInfo.project.use;
      await session.page.unrouteAll({ behavior: 'ignoreErrors' });
      await session.page.emulateMedia({
        media: null,
        colorScheme: colorScheme ?? null,
        reducedMotion: reducedMotion ?? null,
      });
      if (viewport) await session.page.setViewportSize(viewport);
      await session.context.storageState({ path: join(STATE, `${testInfo.project.name}.json`) });
    },
    { auto: true },
  ],

  /** No page a test opened did anything its content security policy forbids. */
  policyKept: [
    async ({}, provide) => {
      violationsSeen();
      await provide();
      expect(violationsSeen(), 'what the pages did against their content security policy').toEqual(
        [],
      );
    },
    { auto: true },
  ],
});

export { expect, loose };

/** True on a screen too narrow for the navigation to stand beside the page. */
export const narrowScreen = (page: Page): boolean => (page.viewportSize()?.width ?? 0) < 768;

/** The navigation as this screen has it: beside the page, or in the drawer, which is opened first. */
export async function navigation(page: Page, messages: Messages): Promise<Locator> {
  const menu = (messages.nav as Record<string, string>).menu!;
  if (!narrowScreen(page)) return page.getByRole('complementary');
  await page.getByRole('button', { name: menu }).click();
  const drawer = page.getByRole('dialog', { name: menu });
  await expect(drawer).toBeVisible();
  return drawer;
}

/** Wait until a page has what it loads after it is shown: no placeholder is left on it. */
export async function settled(page: Page): Promise<void> {
  await page.waitForLoadState('domcontentloaded');
  await expect(page.locator('.skeleton')).toHaveCount(0);
}

/**
 * The answer to `url`, which is there (`there`) and waits: what the page does with it can be met on purpose, for it comes
 * when `comes` is called.
 */
export async function heldAnswer(
  page: Page,
  url: string,
): Promise<{ there: Promise<void>; comes: () => Promise<void> }> {
  let come: () => void = () => undefined;
  let letGo: () => void = () => undefined;
  const there = new Promise<void>((resolve) => (come = resolve));
  const free = new Promise<void>((resolve) => (letGo = resolve));
  await page.route(url, async (route) => {
    const response = await route.fetch();
    come();
    await free;
    await route.fulfill({ response });
  });
  return {
    there,
    async comes() {
      const answered = page.waitForResponse(url);
      letGo();
      await answered;
    },
  };
}

/** A press of the mouse on `on` as long as a slow one of a hand, with `meanwhile` in the middle of it. */
export async function slowPress(
  page: Page,
  on: Locator,
  meanwhile: () => Promise<void> = async () => undefined,
): Promise<void> {
  await on.hover();
  await page.mouse.down();
  await meanwhile();
  await page.waitForTimeout(200);
  await page.mouse.up();
}

/** The ring of a profile's split. A page may draw other charts before it, fetched when they come into sight. */
export const splitRing = (page: Page): Locator =>
  page
    .locator('.recharts-wrapper')
    .filter({ has: page.locator('.recharts-sector') })
    .first();

/** Where each part of the legend of a profile's split stands on the screen, and where its words end. */
export function legendOf(page: Page): Promise<{ left: number; top: number; right: number }[]> {
  return splitRing(page).evaluate((ring) =>
    [...ring.closest('[aria-hidden="true"]')!.nextElementSibling!.children].map((part) => {
      const words = document.createRange();
      words.selectNodeContents(part);
      const { left, top } = part.getBoundingClientRect();
      const { right } = words.getBoundingClientRect();
      return { left: Math.round(left), top: Math.round(top), right: Math.round(right) };
    }),
  );
}

/** The name of the first meal of a plan's open days, which opens its recipe: the first button of the meal's card. */
export const firstMealName = (page: Page): Locator =>
  page.locator('li[id^="meal-"]').getByRole('button').first();

/** The form for a new plan, unfolded: a profile that has a plan has it folded. */
export async function theFormForAPlan(page: Page, messages: Messages): Promise<void> {
  const title = (messages.mealPlans as Record<string, string>).generateFor!.split('{')[0]!;
  const head = page
    .locator('button[aria-expanded]')
    .filter({ hasText: new RegExp(`^${loose(title)}`) });
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
}

/**
 * An entry of today sizes the day of the account's plan again where that moves a portion (the answer's `planChange`),
 * and says so as the plan's page does: the note is seen, then closed, so that it stands over nothing a test presses
 * next. Where the answer moved nothing, no note is there.
 */
export async function planNoteClosed(
  page: Page,
  messages: Messages,
  answer: Response,
): Promise<void> {
  const written = (await answer.json()) as {
    planChange?: { rebalance?: { changes?: unknown[] } | null } | null;
  };
  const plans = messages.mealPlans as Record<string, string>;
  const note = page.getByText(plans.rebalanceTitle!, { exact: true });
  if ((written.planChange?.rebalance?.changes?.length ?? 0) === 0) {
    await expect(note).toHaveCount(0);
    return;
  }
  await expect(note).toBeVisible();
  // The note's own button: another of the page may bear the same word ("Zamknij").
  await page
    .locator('div', { has: note })
    .last()
    .getByRole('button', { name: plans.rebalanceDismiss!, exact: true })
    .click();
  await expect(note).toHaveCount(0);
}

/** The rules a page is held to: WCAG 2.1 and 2.2, levels A and AA. */
const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** How often a page is looked at again where something of it began to change while it was judged. */
const LOOKS = 3;

/**
 * What stands in the way of somebody using the page as it is now: the two graver of the four degrees. An answer that
 * comes while the page is judged begins a change of its own, and a button half-way between two colours is no barrier:
 * the page is looked at again once that is over, and what does stand in the way is found again.
 */
export async function barriers(page: Page): Promise<string[]> {
  for (let look = 1; ; look += 1) {
    await changesOver(page);
    const begun = await page.evaluateHandle(() => {
      const count = { changes: 0 };
      addEventListener('transitionrun', () => (count.changes += 1), true);
      return count;
    });
    const { violations } = await new AxeBuilder({ page }).withTags(RULES).analyze();
    const found = violations
      .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
      .flatMap((violation) =>
        violation.nodes.map(
          (node) =>
            `${violation.id}: ${node.target.join(' ')} — ${node.failureSummary?.split('\n').slice(1).join(' ').trim().slice(0, 200)}`,
        ),
      );
    if (found.length === 0 || look === LOOKS) return found;
    if ((await begun.evaluate((count) => count.changes)) === 0) return found;
  }
}

/**
 * Waits until what is changing on the page has come to its end: WebKit ends even a transition cut short for less motion
 * only at its next frame, and until then a button that has just been enabled is drawn as a disabled one. What is not
 * drawn is not waited for, and nothing is without end: the whole of a test went on this once, on four projects of a run,
 * and the page is judged as it stands then.
 */
async function changesOver(page: Page): Promise<void> {
  const running = await page.evaluate(async () => {
    const drawn = document
      .getAnimations()
      .filter(
        (animation) =>
          Number.isFinite(animation.effect?.getComputedTiming().endTime ?? Infinity) &&
          (animation.effect as KeyframeEffect | null)?.target?.checkVisibility() !== false,
      );
    await Promise.race([
      Promise.all(drawn.map((animation) => animation.finished.catch(() => undefined))),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
    return drawn
      .filter((animation) => animation.playState === 'running')
      .map((animation) =>
        (animation.effect as KeyframeEffect | null)?.target?.outerHTML.slice(0, 160),
      );
  });
  if (running.length > 0) console.log('Still changing after 3 s:', running);
}
