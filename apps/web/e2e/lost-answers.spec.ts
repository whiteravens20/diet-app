// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * An answer that is lost on its way: the application did what was asked, and the connection broke before it could say so.
 * Chromium then sends a request again by itself, a POST as well; WebKit says that it failed, and somebody presses again.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestInfo } from '@playwright/test';
import { expect, settled, test } from './fixtures';

/** What becomes of a request is the engine's: one project of each says it. */
const elsewhere = (testInfo: TestInfo): boolean =>
  !['desktop-en', 'iphone-pl'].includes(testInfo.project.name);

const PASSWORD = 'Browser-Test-Passw0rd';

/** A way to the application on which answers can be lost. */
interface Way {
  url: string;
  /** Lose the answers to the next requests like `what`, `times` of them. */
  lose(what: RegExp, times: number): void;
  /** How many requests like `what` reached the application. */
  reached(what: RegExp): number;
  close(): Promise<void>;
}

async function aWayTo(application: string): Promise<Way> {
  const to = new URL(application);
  const seen: string[] = [];
  let losing = { what: /^$/, times: 0 };
  const server = http.createServer(async (req, res) => {
    const body: Buffer[] = [];
    for await (const part of req) body.push(part as Buffer);
    const asked = `${req.method} ${req.url}`;
    seen.push(asked);
    const lost = losing.times > 0 && losing.what.test(asked);
    if (lost) losing.times -= 1;
    const here = `http://${req.headers.host}`;
    const headers = { ...req.headers, host: to.host };
    // The application takes some requests from its own pages alone.
    for (const name of ['origin', 'referer'] as const)
      if (headers[name]) headers[name] = headers[name].replace(here, to.origin);
    http
      .request(to, { method: req.method, path: req.url, headers }, (answer) => {
        const parts: Buffer[] = [];
        answer.on('data', (part: Buffer) => parts.push(part));
        answer.on('end', () => {
          if (lost) return req.socket.destroy();
          const { location } = answer.headers;
          if (location) answer.headers.location = location.replace(to.origin, here);
          res.writeHead(answer.statusCode!, answer.headers);
          res.end(Buffer.concat(parts));
        });
      })
      .on('error', () => req.socket.destroy())
      .end(Buffer.concat(body));
  });
  await new Promise<void>((listening) => server.listen(0, to.hostname, listening));
  return {
    url: `http://${to.hostname}:${(server.address() as AddressInfo).port}`,
    lose: (what, times) => (losing = { what, times }),
    reached: (what) => seen.filter((asked) => what.test(asked)).length,
    close: () =>
      new Promise((closed) => {
        server.close(() => closed());
        server.closeAllConnections();
      }),
  };
}

test.describe('an answer lost on its way', () => {
  let way: Way;

  test.beforeEach(async ({ baseURL }, testInfo) => {
    test.skip(elsewhere(testInfo), 'two projects say it');
    test.skip(baseURL!.startsWith('https://'), 'the way in between speaks plain http');
    way = await aWayTo(baseURL!);
  });

  test.afterEach(async () => {
    await way?.close();
  });

  test('leaves one glass of water one glass, whoever asks for it again', async ({
    session: { page },
    messages,
  }) => {
    const water = /^POST \/api\/water$/;
    const words = messages.water as Record<string, string>;
    const card = page.locator('[id^="water-"]').first();
    const glass = card.getByRole('button', { name: words.addMl!.replace(/\{ml[^}]*\}/, '250') });
    const day = card.getByRole('progressbar');
    const drunk = async (): Promise<number> => Number(await day.getAttribute('aria-valuenow'));
    await page.goto(`${way.url}/dashboard`);
    const before = await drunk();

    way.lose(water, 1);
    await glass.click();
    // Where the browser does not ask again by itself, the page says that nothing answered, and its reader presses again.
    const nothing = card.getByText((messages.errors as Record<string, string>).NETWORK!);
    await expect(async () => {
      if (await nothing.isVisible()) await glass.click();
      expect(await drunk()).toBe(before + 250);
    }).toPass({ timeout: 15_000 });
    expect(way.reached(water)).toBe(2);
    // The next glass is another one, and the page read anew counts what the application does.
    await glass.click();
    await expect.poll(drunk).toBe(before + 500);
    await page.goto(`${way.url}/dashboard`);
    expect(await drunk()).toBe(before + 500);

    // The account is the other tests' too: both are taken back.
    for (const left of [before + 250, before]) {
      await card.getByRole('button', { name: words.removeLast! }).click();
      await expect.poll(drunk).toBe(left);
    }
  });

  test('keeps the session of a page that is loaded again after its refresh was lost', async ({
    session: { page },
    messages,
  }) => {
    const refresh = /^POST \/api\/auth\/refresh$/;

    // More answers than a browser asks for by itself: the page is left without one.
    way.lose(refresh, 4);
    while (way.reached(refresh) < 5) {
      const before = way.reached(refresh);
      await page.goto(`${way.url}/dashboard`);
      await expect.poll(() => way.reached(refresh)).toBeGreaterThan(before);
      await settled(page);
    }
    await page.goto(`${way.url}/diary`);

    await expect(
      page.getByRole('button', { name: messages.diary!.addTitle as string, exact: true }).first(),
    ).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/diary');
  });

  test('signs up whoever presses again, and says of no address that it is taken', async ({
    anonymous: page,
    messages,
  }) => {
    const auth = messages.auth as Record<string, string>;
    await page.goto(`${way.url}/register`);
    await page.getByLabel(auth.name!, { exact: true }).fill('Lost');
    await page
      .getByLabel(auth.email!, { exact: true })
      .fill(`browser-lost-${Date.now().toString(36)}@example.test`);
    await page.getByLabel(auth.password!, { exact: true }).fill(PASSWORD);
    await page.getByLabel(auth.repeatPassword!, { exact: true }).fill(PASSWORD);

    way.lose(/^POST \/api\/auth\/register$/, 1);
    const join = page.getByRole('button', { name: auth.createAccountButton! });
    const said = page.locator('form').getByRole('alert');
    await join.click();
    // Pressed again where the page says that nothing answered, and only then: a browser that asks again by itself goes on.
    await expect(async () => {
      if (await said.isVisible()) {
        const nothing = (messages.errors as Record<string, string>).NETWORK!;
        await expect(said).toHaveText(nothing, { timeout: 1_000 });
        await join.click();
      }
      expect(new URL(page.url()).pathname).not.toBe('/register');
    }).toPass({ timeout: 15_000 });

    expect(new URL(page.url()).pathname).not.toBe('/login');
  });
});
