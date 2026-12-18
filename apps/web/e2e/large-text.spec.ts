// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { Page } from '@playwright/test';
import { expect, settled, test } from './fixtures';

/**
 * The two ways a phone shows a page larger: its text twice as large, every rem of the page doubled while the screen
 * stays as wide, and the whole page zoomed to twice its size, a screen half as wide.
 */
const LARGER: Record<string, (page: Page) => Promise<() => Promise<void>>> = {
  text: async (page) => {
    await page.evaluate(() =>
      document.documentElement.style.setProperty('font-size', '200%', 'important'),
    );
    return async () => {
      await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
    };
  },
  // The session's page serves the tests after this one: its screen is given back.
  zoom: async (page) => {
    const size = page.viewportSize()!;
    await page.setViewportSize({
      width: Math.round(size.width / 2),
      height: Math.round(size.height / 2),
    });
    return () => page.setViewportSize(size);
  },
};

/** What `trouble` finds on `path` shown larger the given `way`: the page is given back as it was after. */
async function larger(
  page: Page,
  path: string,
  way: (page: Page) => Promise<() => Promise<void>>,
): Promise<string[]> {
  await page.goto(path);
  await settled(page);
  const back = await way(page);
  try {
    await settled(page);
    // Laid out anew at the new size: two frames drawn after it, what a resize makes the page do done by then.
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
    return await trouble(page);
  } finally {
    await back();
  }
}

/**
 * What the page shows wrong when larger: how much wider it, or its column, is than the screen, and each word a line ends
 * inside of.
 * An address in a link has no words to break between, and a name that may break anywhere does so by its own rule.
 */
async function trouble(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    const wider = document.documentElement.scrollWidth - window.innerWidth;
    if (wider > 1) found.push(`${wider} px wider than the screen`);
    // The page's own column scrolls up and down: what it would scroll sideways is wider than the screen too.
    const main = document.querySelector('main');
    const sideways = main ? main.scrollWidth - main.clientWidth : 0;
    if (main && sideways > 1) {
      // Named by what sticks out the furthest in: an element past the column's edge none of whose own are.
      const edge = main.getBoundingClientRect().left + main.clientWidth;
      const past = (element: Element) => element.getBoundingClientRect().right > edge + 1;
      const out = [...main.querySelectorAll('*')].filter(
        (element) =>
          past(element) && ![...element.children].some(past) && !element.closest('.sr-only'),
      );
      const names = out
        .slice(0, 2)
        .map(
          (element) =>
            `${element.tagName.toLowerCase()}.${[...element.classList].slice(0, 4).join('.')} "${(element.textContent ?? '').trim().slice(0, 30)}"`,
        );
      found.push(`${sideways} px wider than the page's column: ${names.join(', ')}`);
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.parentElement;
      if (!element || element.closest('script, style, svg, [aria-hidden="true"], .sr-only'))
        continue;
      const style = getComputedStyle(element);
      if (
        style.visibility === 'hidden' ||
        style.overflowWrap === 'anywhere' ||
        style.wordBreak === 'break-all'
      )
        continue;
      const text = node.textContent ?? '';
      if (element.closest('a') && /\w[./]\w/.test(text)) continue;
      const words = /[\p{L}\p{N}%]{2,}/gu;
      for (let word = words.exec(text); word; word = words.exec(text)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        const lines = new Set(
          [...range.getClientRects()]
            .filter((rect) => rect.width > 0)
            .map((rect) => Math.round(rect.top)),
        );
        if (lines.size > 1) found.push(`"${word[0]}" cut across lines`);
      }
    }
    return found;
  });
}

test.describe('a page shown larger on a phone keeps within the screen and its words whole', () => {
  test.skip(({ isMobile }) => !isMobile, 'a phone');

  for (const [name, way] of Object.entries(LARGER)) {
    for (const path of [
      '/',
      '/login',
      '/register',
      '/forgot-password',
      '/from-the-app',
      '/terms',
      '/privacy',
    ]) {
      test(`${path}, ${name}`, async ({ anonymous }) => {
        expect(await larger(anonymous, path, way)).toEqual([]);
      });
    }

    for (const path of [
      '/dashboard',
      '/diary',
      '/profile',
      '/calculator',
      '/split',
      '/recipes',
      '/favorites',
      '/meal-plans',
      '/shopping-lists',
      '/inventory',
      '/products',
      '/settings',
    ]) {
      test(`${path}, ${name}`, async ({ session }) => {
        expect(await larger(session.page, path, way)).toEqual([]);
      });
    }

    test(`a recipe on a page of its own, ${name}`, async ({ session, account }) => {
      expect(await larger(session.page, `/recipes/${account.recipeId}`, way)).toEqual([]);
    });
  }
});
