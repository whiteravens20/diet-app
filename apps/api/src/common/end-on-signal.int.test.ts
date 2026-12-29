// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { AddressInfo } from 'node:net';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectionTo } from '../prisma/prisma.service.js';
import { resetUserData, testDatabaseUrl } from '../testing/database.js';
import { aUser, type TestUser } from '../testing/factories.js';
import { aMailbox, MAIL_ON } from '../testing/mailbox.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { untilOneWaits } from '../testing/until-waits.js';
import { endOnSignal } from './end-on-signal.js';

describe('the API told to end', () => {
  let t: TestApp;
  /** Somebody else at the same database. */
  let other: PrismaClient;
  let user: TestUser;
  let mails: ReturnType<typeof aMailbox>;
  /** Tells the API to end, as `docker stop` does; answers with what the process ends with. */
  let end: () => Promise<number>;

  beforeEach(async () => {
    t = await createTestApp(MAIL_ON);
    await resetUserData(t.prisma);
    other = new PrismaClient({ adapter: new PrismaPg(connectionTo(testDatabaseUrl())) });
    mails = aMailbox(t);
    user = await aUser(t);
    await mails.settled();
    mails.sent.length = 0;
    await t.app.listen(0, '127.0.0.1');

    const listening = vi.spyOn(process, 'once').mockReturnThis();
    endOnSignal(t.app);
    const [, signal] = listening.mock.calls.find(([name]) => name === 'SIGTERM')!;
    listening.mockRestore();
    end = () =>
      new Promise((ended) => {
        vi.spyOn(process, 'exit').mockImplementation(((code: number) => ended(code)) as never);
        (signal as () => void)();
      });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await other.$disconnect();
    await t.close();
  });

  const post = (path: string, body: object) =>
    fetch(
      `http://127.0.0.1:${(t.app.getHttpServer().address() as AddressInfo).port}/api/auth/${path}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
    );

  /** Somebody else holds the account's row, until what is returned is called: what writes to it waits half way. */
  async function rowHeld(): Promise<() => Promise<void>> {
    let letGo: () => void = () => undefined;
    const free = new Promise<void>((resolve) => (letGo = resolve));
    let holding: Promise<void> = Promise.resolve();
    await new Promise<void>((held) => {
      holding = other.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${user.id} FOR UPDATE`;
          held();
          await free;
        },
        { timeout: 20_000 },
      );
    });
    return () => {
      letGo();
      return holding;
    };
  }

  /** Long enough to have closed the database too early. */
  const aMoment = () => new Promise((later) => setTimeout(later, 300));

  it('answers a sign-in that is half way, and ends', async () => {
    const letGo = await rowHeld();
    const signIn = post('login', { email: user.email, password: user.password });
    await untilOneWaits(other);

    const ended = end();
    await aMoment();
    await letGo();

    expect((await signIn).status).toBe(200);
    expect(await ended).toBe(0);
  });

  it('mails a link to set a new password that was asked for just before, and ends', async () => {
    const letGo = await rowHeld();
    expect((await post('password-reset/request', { email: user.email })).status).toBe(202);
    await untilOneWaits(other);

    const ended = end();
    await aMoment();
    await letGo();

    expect(await ended).toBe(0);
    expect(mails.sent).toEqual([
      expect.objectContaining({
        to: user.email,
        text: expect.stringContaining('/reset-password?'),
      }),
    ]);
  });
});
