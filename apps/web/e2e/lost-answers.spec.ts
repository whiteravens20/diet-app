// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * An answer that is lost on its way: the application did what was asked, and the connection broke before it could say so.
 * Chromium then sends a request again by itself, a POST as well; WebKit says that it failed, and somebody presses again.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { TestInfo } from '@playwright/test';
import { expect, loose, settled, test } from './fixtures';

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

  test('makes one profile of a press repeated after a look in another tab, which has renewed the session', async ({
    session: { context, page },
    account,
    request,
    messages,
  }) => {
    const words = messages.profile as Record<string, string>;
    const create = /^POST \/api\/profiles$/;
    const name = 'Pressed twice';
    const { accounts } = (await (await request.get('/api/config')).json()) as {
      accounts: { maxProfiles: number };
    };
    test.skip(accounts.maxProfiles < 2, 'this instance gives an account one profile');
    await page.goto(`${way.url}/profile`);
    await settled(page);
    await page.getByRole('button', { name: words.addProfile!, exact: true }).click();
    await page.getByLabel(new RegExp(`^${loose(words.name!)}`)).fill(name);
    await page.getByLabel(words.age!, { exact: true }).fill('41');
    await page.getByLabel(words.heightCm!, { exact: true }).fill('168');
    const figures = () => page.waitForResponse('**/api/profiles/calories');
    const worked = figures();
    await page.getByRole('spinbutton', { name: /^(Weight|Waga) \((kg|lb)\)$/ }).fill('140');
    await worked;
    const make = page.getByRole('button', { name: words.createProfile!, exact: true });

    try {
      // More answers than a browser asks for by itself: the page says that nothing answered.
      way.lose(create, 9);
      await make.click();
      await expect(
        page.getByText((messages.errors as Record<string, string>).NETWORK!),
      ).toBeVisible();
      way.lose(create, 0);

      // The other tab renews the session for both. Back on the first, what it shows is read anew, the figures of its
      // form among it, which are asked for by POST.
      const other = await context.newPage();
      await other.goto(`${way.url}/dashboard`);
      await settled(other);
      await other.close();
      const anew = figures();
      await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
      await anew;
      await make.click();

      await expect(make).toHaveCount(0);
      await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
    } finally {
      // The other tests count on an account with one profile.
      const signedIn = await request.post('/api/auth/login', {
        data: { email: account.email, password: account.password },
      });
      const { tokens } = (await signedIn.json()) as { tokens: { accessToken: string } };
      const headers = { authorization: `Bearer ${tokens.accessToken}` };
      const all = (await (await request.get('/api/profiles', { headers })).json()) as {
        id: string;
        name: string;
      }[];
      const made = all.filter((profile) => profile.name === name);
      for (const { id } of made) await request.delete(`/api/profiles/${id}`, { headers });
      expect(made).toHaveLength(1);
    }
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
