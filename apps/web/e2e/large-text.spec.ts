// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { Page } from '@playwright/test';
import {
  expect,
  firstMealName,
  legendOf,
  settled,
  splitRing,
  test,
  type Messages,
} from './fixtures';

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

/** What `trouble` finds on `path`, with what `open` opens there, shown larger the given `way`: the page is given back as it was after. */
async function larger(
  page: Page,
  path: string,
  way: (page: Page) => Promise<() => Promise<void>>,
  open: () => Promise<void> = async () => {},
): Promise<string[]> {
  await page.goto(path);
  await settled(page);
  await open();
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
 * What the page shows wrong when larger: how much wider it, or its column, is than the screen, each word a line ends
 * inside of, words that stand out of their button, over it and under it, and words cut off at the edge of a card.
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
      if (!element || element.closest('script, style, svg, [aria-hidden="true"]')) continue;
      // For a screen reader alone, unless there is room to show it.
      const aside = element.closest('.sr-only');
      if (aside && getComputedStyle(aside).position === 'absolute') continue;
      const style = getComputedStyle(element);
      if (
        style.visibility === 'hidden' ||
        style.overflowWrap === 'anywhere' ||
        style.wordBreak === 'break-all'
      )
        continue;
      const text = node.textContent ?? '';
      if (text.trim()) {
        const all = document.createRange();
        all.selectNodeContents(node);
        const drawn = all.getBoundingClientRect();
        const said = `"${text.trim().slice(0, 30)}"`;
        const button = element.closest('button')?.getBoundingClientRect();
        if (
          button &&
          drawn.height > 0 &&
          (drawn.top < button.top - 2 || drawn.bottom > button.bottom + 2)
        )
          found.push(`${said} taller than its button`);
        // What holds it lets nothing out, and does not say that there is more: the end of the words is nowhere.
        for (let holds: Element | null = element; holds; holds = holds.parentElement) {
          const { overflowX, textOverflow } = getComputedStyle(holds);
          if (!/hidden|clip/.test(overflowX) || textOverflow === 'ellipsis') continue;
          if (drawn.width > 0 && drawn.right > holds.getBoundingClientRect().right + 1)
            found.push(`${said} cut off at an edge`);
          break;
        }
      }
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

    test(`a plan with its days open, ${name}`, async ({ session, messages }) => {
      const plans = textsOf(messages, 'mealPlans');
      const open = async () => {
        await session.page.getByRole('button', { name: plans.showPlan! }).first().click();
        await firstMealName(session.page).waitFor();
      };
      expect(await larger(session.page, '/meal-plans', way, open)).toEqual([]);
    });

    test(`a day of the diary that holds an entry, ${name}`, async ({
      session,
      account,
      request,
    }) => {
      const { email, password, profileId } = account;
      const signedIn = await request.post('/api/auth/login', { data: { email, password } });
      const { tokens } = (await signedIn.json()) as { tokens: { accessToken: string } };
      const headers = { authorization: `Bearer ${tokens.accessToken}` };
      const date = await session.page.evaluate(() => new Date().toLocaleDateString('sv'));
      const entry = { kind: 'meal', name: 'Toast', servings: 1, nutrition: { calories: 90 } };
      const written = await request.post('/api/diary/entries', {
        headers,
        data: { profileId, date, mealType: 'snack', ...entry },
      });
      expect(written.status()).toBe(201);
      try {
        expect(await larger(session.page, '/diary', way)).toEqual([]);
      } finally {
        const { id } = (await written.json()) as { id: string };
        await request.delete(`/api/diary/entries/${id}`, { headers });
      }
    });

    test(`a recipe on a page of its own, ${name}`, async ({ session, account }) => {
      expect(await larger(session.page, `/recipes/${account.recipeId}`, way)).toEqual([]);
    });
  }
});

/** The words of a group of the messages. */
const textsOf = (messages: Messages, group: string): Record<string, string> =>
  messages[group] as Record<string, string>;

/** Waits until the parts of the ring stand still: they grow into place when it is drawn, and when it grows. */
async function standStill(page: Page): Promise<void> {
  let before = '';
  await expect
    .poll(
      async () => {
        const now = await page
          .locator('path.recharts-sector')
          .evaluateAll((parts) => parts.map((part) => part.getAttribute('d')).join('|'));
        const still = now !== '' && now === before;
        before = now;
        return still;
      },
      { intervals: [250] },
    )
    .toBe(true);
}

test.describe("the ring of a profile's split shown larger on a phone", () => {
  test.skip(({ isMobile }) => !isMobile, 'a phone');

  test("keeps the day's calories and their unit clear of its band, its text twice as large", async ({
    session,
    messages,
  }) => {
    const page = session.page;
    const summary = textsOf(messages, 'profileSummary');
    await page.goto('/dashboard');
    await settled(page);
    await page.getByText(summary.more!, { exact: true }).first().click();
    const unit = page.getByText(summary.kcal!, { exact: true }).first();
    await unit.waitFor();
    const back = await LARGER.text!(page);
    try {
      await unit.scrollIntoViewIfNeeded();
      await settled(page);
      await standStill(page);
      // A corner of either line on a part of the ring: the part, not the hole, is under it.
      const over = await unit.evaluate((label) =>
        [label.previousElementSibling, label]
          .filter((line): line is Element => line !== null)
          .flatMap((line) => {
            const box = line.getBoundingClientRect();
            const corners: [number, number][] = [
              [box.left + 1, box.top + 1],
              [box.right - 1, box.top + 1],
              [box.left + 1, box.bottom - 1],
              [box.right - 1, box.bottom - 1],
            ];
            return corners
              .filter(([x, y]) =>
                document
                  .elementsFromPoint(x, y)
                  .some(
                    (under) =>
                      under.tagName.toLowerCase() === 'path' && under.closest('svg') !== null,
                  ),
              )
              .map(([x, y]) => `"${line.textContent}" at ${Math.round(x)},${Math.round(y)}`);
          }),
      );
      expect(over).toEqual([]);
      // The ring's box ends where the ring does, and is not one grown with the text around a ring that grew less.
      const room = await page.locator('path.recharts-sector').evaluateAll((parts) => {
        const box = parts[0]!.closest('.recharts-responsive-container')!.parentElement!;
        const frame = box.getBoundingClientRect();
        const rects = parts.map((part) => part.getBoundingClientRect());
        return {
          above: Math.round(Math.min(...rects.map((rect) => rect.top)) - frame.top),
          below: Math.round(frame.bottom - Math.max(...rects.map((rect) => rect.bottom))),
        };
      });
      expect(room.above).toBeLessThanOrEqual(2);
      expect(room.below).toBeLessThanOrEqual(2);
      // The legend, whose words have no room beside the ring now, stands under it, a part under a part.
      const ring = (await splitRing(page).boundingBox())!;
      const parts = await legendOf(page);
      expect(parts).toHaveLength(3);
      expect(parts[0]!.top).toBeGreaterThanOrEqual(ring.y + ring.height);
      expect(new Set(parts.map((part) => part.left)).size, JSON.stringify(parts)).toBe(1);
      for (const part of parts) expect(part.right).toBeLessThanOrEqual(page.viewportSize()!.width);
    } finally {
      await back();
    }
  });
});
