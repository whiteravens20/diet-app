// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RESETS_A_DAY_FROM_ONE_SENDER } from '../rate-limit/reset-senders.js';
import { resetDatabase } from '../testing/database.js';
import { aUser, as, type TestUser } from '../testing/factories.js';
import { aMailbox, MAIL_ON } from '../testing/mailbox.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { MAILS_A_DAY } from './account-mails.js';
import { AuthService } from './auth.service.js';
import { hashOfLink } from './one-time-links.js';

const DAY = 86_400_000;

/**
 * What one account, or one stranger, can have the instance mail in a day: every such mail goes to
 * an address that may be anybody's.
 */
describe('the mails of a day', () => {
  let t: TestApp;
  let auth: AuthService;
  let mailbox: ReturnType<typeof aMailbox>;
  let user: TestUser;

  beforeAll(async () => {
    t = await createTestApp(MAIL_ON);
    auth = t.app.get(AuthService);
    mailbox = aMailbox(t);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await mailbox.settled();
    await resetDatabase(t.prisma);
    mailbox.sent.length = 0;
    user = await aUser(t);
    await mailbox.settled();
  });

  /** Make the account's mails of `kind` a day old, and their places free. */
  const aDayLater = (kind: 'address_change' | 'password_reset') =>
    t.prisma.accountMail.updateMany({
      where: { userId: user.id, kind },
      data: { at: new Date(Date.now() - DAY - 1000) },
    });

  describe('an address change', () => {
    const ask = (newEmail: string) =>
      t
        .http()
        .post('/api/users/me/email')
        .set(as(user))
        .send({ newEmail, currentPassword: user.password });

    it(`is asked for ${MAILS_A_DAY.address_change} times a day, and the next waits until the first is a day old`, async () => {
      for (let i = 1; i <= MAILS_A_DAY.address_change; i += 1)
        await ask(`new-${i}@example.test`).expect(202);

      const refused = await ask('one-more@example.test');
      expect(refused.status).toBe(429);
      expect(refused.body.error).toBe('EMAIL_CHANGE_DAILY_LIMIT');
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(DAY / 1000 - 60);
      expect(await mailbox.to('one-more@example.test')).toEqual([]);

      // The refused ask changed nothing: the last link sent is the one that works.
      const working = await t.prisma.emailChangeToken.findMany({
        where: { userId: user.id, usedAt: null },
      });
      expect(working.map((token) => token.tokenHash)).toEqual([
        hashOfLink(await mailbox.tokenFor(`new-${MAILS_A_DAY.address_change}@example.test`)),
      ]);

      await aDayLater('address_change');
      await ask('one-more@example.test').expect(202);
    });

    it('uses up a place when the new address has an account: the form tells of three such a day', async () => {
      const others = [await aUser(t), await aUser(t), await aUser(t)];
      for (const other of others) expect((await ask(other.email)).body.error).toBe('EMAIL_TAKEN');

      expect((await ask('free@example.test')).body.error).toBe('EMAIL_CHANGE_DAILY_LIMIT');
      expect((await ask(others[0]!.email)).body.error).toBe('EMAIL_CHANGE_DAILY_LIMIT');
    });
  });

  describe('a reset of the password', () => {
    const ask = async (sender: string) => {
      await auth.requestPasswordReset({ email: user.email }, sender);
      await mailbox.settled();
    };
    const resetMails = async () =>
      (await mailbox.to(user.email)).filter((mail) => mail.text.includes('/reset-password?token='))
        .length;

    it(`mails ${RESETS_A_DAY_FROM_ONE_SENDER} links a day for one sender, then nothing, and the last of them keeps working`, async () => {
      for (let i = 0; i < RESETS_A_DAY_FROM_ONE_SENDER; i += 1) await ask('203.0.113.51');
      const last = await mailbox.tokenFor(user.email);

      await ask('203.0.113.51');
      expect(await resetMails()).toBe(RESETS_A_DAY_FROM_ONE_SENDER);
      // The ask that mailed nothing changed nothing: the last link is the one that works.
      expect(await mailbox.tokenFor(user.email)).toBe(last);
      expect(
        await t.prisma.passwordResetToken.count({ where: { userId: user.id, usedAt: null } }),
      ).toBe(1);
      // An IPv6 sender is its network: every address of it is the same sender.
      for (let i = 1; i <= RESETS_A_DAY_FROM_ONE_SENDER + 1; i += 1)
        await ask(`2001:db8:5:5::${i}`);
      expect(await resetMails()).toBe(2 * RESETS_A_DAY_FROM_ONE_SENDER);

      // The owner, at another address, still gets a link.
      await ask('198.51.100.7');
      expect(await resetMails()).toBe(2 * RESETS_A_DAY_FROM_ONE_SENDER + 1);
      expect(await mailbox.tokenFor(user.email)).not.toBe(last);
    });

    it(`mails ${MAILS_A_DAY.password_reset} links a day from everybody together, and the last keeps working`, async () => {
      const senders = MAILS_A_DAY.password_reset / RESETS_A_DAY_FROM_ONE_SENDER;
      for (let sender = 1; sender <= senders; sender += 1)
        for (let i = 0; i < RESETS_A_DAY_FROM_ONE_SENDER; i += 1) await ask(`203.0.113.${sender}`);
      expect(await resetMails()).toBe(MAILS_A_DAY.password_reset);
      const last = await mailbox.tokenFor(user.email);

      await ask('198.51.100.7');
      expect(await resetMails()).toBe(MAILS_A_DAY.password_reset);
      await auth.confirmPasswordReset({ token: last, password: 'Another-Passw0rd-1' });

      await aDayLater('password_reset');
      await ask('198.51.100.8');
      expect(await resetMails()).toBe(MAILS_A_DAY.password_reset + 1);
    });
  });
});
