// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * A link that was mailed is good for an hour. After that it changes nothing, whoever finds it in a mailbox, and says
 * the same as one that never was. And what following one in time does to the sessions of the account.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDatabase } from '../testing/database.js';
import { aSession, aUser, type TestUser } from '../testing/factories.js';
import { aMailbox, MAIL_ON } from '../testing/mailbox.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { UsersService } from '../users/users.service.js';
import { AuthService } from './auth.service.js';
import { SessionsService } from './sessions.service.js';

const HOUR = 3_600_000;
const NEW_PASSWORD = 'Another-Passw0rd-1';
const NEW_ADDRESS = 'moved-to@example.test';

describe('a link that was mailed', () => {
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
  });

  const aResetLink = async (): Promise<string> => {
    await auth.requestPasswordReset({ email: user.email }, '203.0.113.1');
    return mailbox.tokenFor(user.email);
  };
  const aChangeLink = async (): Promise<string> => {
    await t.app
      .get(UsersService)
      .requestEmailChange(user.id, { newEmail: NEW_ADDRESS, currentPassword: user.password });
    return mailbox.tokenFor(NEW_ADDRESS);
  };
  /** The three kinds: how one is asked for, what following it says once it has run out, and where it is kept. */
  const kinds = [
    {
      kind: 'to confirm the address of a new account',
      ask: () => mailbox.tokenFor(user.email),
      follow: (token: string) => auth.verifyEmail(token),
      refused: 'INVALID_VERIFICATION_TOKEN',
      links: () => t.prisma.emailVerificationToken,
    },
    {
      kind: 'to a new password',
      ask: aResetLink,
      follow: (token: string) => auth.confirmPasswordReset({ token, password: NEW_PASSWORD }),
      refused: 'INVALID_RESET_TOKEN',
      links: () => t.prisma.passwordResetToken,
    },
    {
      kind: 'to another address',
      ask: aChangeLink,
      follow: (token: string) => auth.confirmEmailChange(token),
      refused: 'INVALID_EMAIL_CHANGE_TOKEN',
      links: () => t.prisma.emailChangeToken,
    },
  ];
  type Links = {
    findFirstOrThrow(): Promise<{ createdAt: Date; expiresAt: Date; usedAt: Date | null }>;
    updateMany(args: { data: { expiresAt: Date } }): Promise<unknown>;
  };

  describe.each(kinds)('$kind', ({ ask, follow, refused, links }) => {
    it('runs out an hour after it was made', async () => {
      const asked = Date.now();
      await ask();

      const { expiresAt } = await (links() as unknown as Links).findFirstOrThrow();
      expect(expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + HOUR);
      expect(expiresAt.getTime()).toBeGreaterThan(asked + HOUR - 60_000);
    });

    it('changes nothing once it has run out, and says what one that never was says', async () => {
      const token = await ask();
      const kept = links() as unknown as Links;
      const before = await t.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      await kept.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });

      await expect(follow(token)).rejects.toMatchObject({ response: { error: refused } });
      await expect(follow('0'.repeat(64))).rejects.toMatchObject({ response: { error: refused } });

      expect(await t.prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toEqual(before);
      expect((await kept.findFirstOrThrow()).usedAt).toBeNull();
      // The same link was good until then.
      await kept.updateMany({ data: { expiresAt: new Date(Date.now() + 1000 * 60) } });
      await follow(token);
    });
  });

  it('to another address, once followed, ends every session of the account', async () => {
    const elsewhere = await aSession(t, user);

    await auth.confirmEmailChange(await aChangeLink());

    const sessions = t.app.get(SessionsService);
    for (const token of [user.refreshToken, elsewhere.tokens.refreshToken])
      await expect(sessions.refresh(token)).rejects.toMatchObject({
        response: { error: 'INVALID_REFRESH' },
      });
    expect(await sessions.list(user.id)).toEqual([]);
  });
});
