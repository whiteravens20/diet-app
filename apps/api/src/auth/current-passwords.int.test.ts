// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Logger } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Passwords } from '../common/passwords.js';
import { MailService } from '../mail/mail.service.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aUser, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { UsersService } from '../users/users.service.js';
import { AccountSecondFactor } from './account-second-factor.service.js';
import { CurrentPasswords } from './current-passwords.js';

/** What a refusal carries: its status and its body, as the API answers them. */
const refusal = async (asked: Promise<unknown>) => {
  try {
    await asked;
  } catch (err) {
    const error = err as { getStatus(): number; getResponse(): Record<string, unknown> };
    return { status: error.getStatus(), ...error.getResponse() };
  }
  throw new Error('The request was not refused.');
};

describe("the password an account's settings ask for again", () => {
  let t: TestApp;
  let users: UsersService;
  let factor: AccountSecondFactor;
  let checks: CurrentPasswords;
  let mail: MailService;
  let user: TestUser;
  const base = Date.now();

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    users = t.app.get(UsersService);
    factor = t.app.get(AccountSecondFactor);
    checks = t.app.get(CurrentPasswords);
    mail = t.app.get(MailService);
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    user = await aUser(t);
    checks.now = () => base;
  });

  afterEach(() => {
    checks.now = Date.now;
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await t.close();
  });

  const wrongPassword = () =>
    users.changePassword(user.id, {
      currentPassword: 'not-the-password',
      newPassword: 'New-Passw0rd-1234',
    });
  const rightPassword = () => factor.propose(user.id, { currentPassword: user.password });

  it('waits after the fifth wrong one in a row, wherever the settings ask, a right one too, and tells the owner once a day', async () => {
    const notice = vi.spyOn(mail, 'sendPasswordChecksHeldNotice');
    const lines: string[] = [];
    vi.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
      lines.push(String(message));
    });
    const held = () => lines.filter((line) => line.includes('wrong current passwords in a row'));

    for (let i = 0; i < 4; i += 1)
      expect(await refusal(wrongPassword())).toMatchObject({
        status: 401,
        error: 'INVALID_PASSWORD',
      });
    // The fifth comes from another place that asks: the count is the account's.
    expect(
      await refusal(factor.propose(user.id, { currentPassword: 'not-the-password' })),
    ).toMatchObject({
      status: 401,
      error: 'INVALID_PASSWORD',
    });

    expect(await refusal(rightPassword())).toMatchObject({
      status: 429,
      error: 'TOO_MANY_PASSWORD_CHECKS',
      retryAfterSeconds: 30,
    });
    await mail.idle();
    expect(notice).toHaveBeenCalledTimes(1);
    expect(notice).toHaveBeenCalledWith(user.email, 'en');
    expect(held()).toHaveLength(1);
    expect(held()[0]).not.toContain(user.email);
    expect(held()[0]).not.toContain(user.id);

    // The wait over, a wrong one makes the next wait twice as long.
    checks.now = () => base + 31_000;
    expect(await refusal(wrongPassword())).toMatchObject({
      status: 401,
      error: 'INVALID_PASSWORD',
    });
    expect(await refusal(rightPassword())).toMatchObject({ status: 429, retryAfterSeconds: 60 });

    // A right one, once it may be looked at, clears the count: four wrong ones more make nobody wait.
    checks.now = () => base + 31_000 + 61_000;
    await rightPassword();
    for (let i = 0; i < 4; i += 1)
      expect(await refusal(wrongPassword())).toMatchObject({
        status: 401,
        error: 'INVALID_PASSWORD',
      });
    await rightPassword();

    // The next wait the same day: the log says so again, and the owner is not mailed again.
    for (let i = 0; i < 5; i += 1) await refusal(wrongPassword());
    expect(await refusal(rightPassword())).toMatchObject({ status: 429 });
    await mail.idle();
    expect(notice).toHaveBeenCalledTimes(1);
    expect(held()).toHaveLength(2);
    expect(
      await t.prisma.accountMail.count({
        where: { userId: user.id, kind: 'password_checks_held' },
      }),
    ).toBe(1);
  });

  it('looks at tries sent together one after another: five wrong ones, and none after them, a right one either', async () => {
    const passwords = t.app.get(Passwords);
    const matches = passwords.matches.bind(passwords);
    let goOn!: () => void;
    const held = new Promise<void>((resolve) => (goOn = resolve));
    const looked = vi.spyOn(passwords, 'matches').mockImplementation(async (given, hash) => {
      await held;
      return matches(given, hash);
    });
    const asked = vi.spyOn(checks, 'prove');

    const wrong = Array.from({ length: 12 }, () => refusal(wrongPassword()));
    await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(12));
    const right = refusal(rightPassword());
    await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(13));
    goOn();

    expect((await Promise.all(wrong)).map((answer) => answer.status).sort()).toEqual([
      ...Array<number>(5).fill(401),
      ...Array<number>(7).fill(429),
    ]);
    expect(await right).toMatchObject({ status: 429, error: 'TOO_MANY_PASSWORD_CHECKS' });
    expect(looked).toHaveBeenCalledTimes(5);
  });

  it("forgets an account's wrong passwords after an hour without one, and keeps every account's count its own", async () => {
    const other = await aUser(t);
    for (let i = 0; i < 4; i += 1) await refusal(wrongPassword());
    checks.now = () => base + 61 * 60_000;
    for (let i = 0; i < 4; i += 1)
      expect(await refusal(wrongPassword())).toMatchObject({
        status: 401,
        error: 'INVALID_PASSWORD',
      });
    await rightPassword();

    for (let i = 0; i < 5; i += 1) await refusal(wrongPassword());
    expect(await refusal(rightPassword())).toMatchObject({ status: 429 });
    // Another account is not kept waiting by this one's count.
    await factor.propose(other.id, { currentPassword: other.password });
  });
});
