// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What somebody has who holds a copy of the database: nothing that signs in, opens an account, or asks a provider in
 * its place, and no address.
 *
 * An account does everything that leaves such a thing behind. Then every row of every table is read the way the
 * database holds it, so that a table or a column that is added later is looked at as well.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SecondFactorChallenge } from '@diet-app/shared';
import { AiKeyService } from '../ai/ai-key.service.js';
import { AuthService } from '../auth/auth.service.js';
import { BrowserSignIn } from '../auth/browser-sign-in.service.js';
import { InstanceSettingsService } from '../instance-settings/instance-settings.service.js';
import { anAuthenticator, aSecondFactor } from '../testing/authenticator.js';
import { resetDatabase } from '../testing/database.js';
import { aUser } from '../testing/factories.js';
import { aMailbox, MAIL_ON } from '../testing/mailbox.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { UsersService } from '../users/users.service.js';

/** The secret of an authenticator app as its bytes would stand in a column, from the text the app is given. */
const asHex = (base32: string): string =>
  [...base32]
    .map((char) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char).toString(2).padStart(5, '0'))
    .join('')
    .replace(/.{1,4}/g, (bits) => (bits.length === 4 ? Number.parseInt(bits, 2).toString(16) : ''));

describe('a copy of the database', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp(MAIL_ON);
    await resetDatabase(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  /** Every row there is, as text. */
  const everything = async (): Promise<string> => {
    const tables = await t.prisma.$queryRaw<{ name: string }[]>`
      SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'`;
    const rows: string[] = [];
    for (const { name } of tables) {
      const held = await t.prisma.$queryRawUnsafe<{ row: string }[]>(
        `SELECT to_jsonb(held)::text AS row FROM "${name}" held`,
      );
      rows.push(...held.map(({ row }) => row));
    }
    return rows.join('\n');
  };

  it('holds nothing that lets somebody in, and no address that can be read', async () => {
    const mailbox = aMailbox(t);
    const auth = t.app.get(AuthService);
    const user = await aUser(t);
    const newAddress = 'another-address@example.test';

    const confirmed = await mailbox.tokenFor(user.email);
    // A code that signs a browser in goes out with the next refresh token of the session.
    const { code, tokens } = await t.app.get(BrowserSignIn).codeFor(user.refreshToken);
    await auth.requestPasswordReset({ email: user.email }, '203.0.113.1');
    const reset = await mailbox.tokenFor(user.email);
    await t.app
      .get(UsersService)
      .requestEmailChange(user.id, { newEmail: newAddress, currentPassword: user.password });
    const moved = await mailbox.tokenFor(newAddress);
    const providerKey = 'sk-or-v1-a-key-of-the-account';
    await t.app.get(AiKeyService).upsert(user.id, {
      provider: 'openrouter',
      apiKey: providerKey,
      model: 'some/model',
      priority: 0,
      enabled: true,
    });
    const reviewers = 'The-Reviewers-Passw0rd';
    await t.app
      .get(InstanceSettingsService)
      .patch({ reviewerEnabled: true, reviewerPassword: reviewers });
    const { secret, recoveryCodes } = await aSecondFactor(
      t,
      { ...user, accessToken: tokens.accessToken },
      anAuthenticator(t),
    );
    const { secondFactor } = (await auth.login({
      email: user.email,
      password: user.password,
    })) as SecondFactorChallenge;

    const copy = (await everything()).toLowerCase();

    // The rows are there, each of the kind something below was put into.
    expect(copy).toContain('user 1');
    const { prisma } = t;
    expect(
      await Promise.all([
        prisma.refreshToken.count(),
        prisma.emailVerificationToken.count(),
        prisma.passwordResetToken.count(),
        prisma.emailChangeToken.count(),
        prisma.aiProviderConfig.count(),
        prisma.secondFactor.count(),
        prisma.recoveryCode.count(),
        prisma.signInChallenge.count(),
        prisma.browserSignInCode.count(),
      ]),
    ).toEqual([2, 1, 1, 1, 1, 1, 10, 1, 1]);
    for (const [what, value] of Object.entries({
      'the password': user.password,
      'the address': user.email,
      'the address it asked to move to': newAddress,
      'a refresh token that was used': user.refreshToken,
      'the refresh token of the session': tokens.refreshToken,
      'the code for a browser': code,
      'the link that confirms the address': confirmed,
      'the link to a new password': reset,
      'the link to the other address': moved,
      'the key of a provider': providerKey,
      "the reviewers' password": reviewers,
      'the secret of the authenticator app': secret,
      'the bytes of that secret': asHex(secret),
      'a sign-in that waits for its code': secondFactor.challenge,
      ...Object.fromEntries(
        recoveryCodes.flatMap((code, n) => [
          [`recovery code ${n + 1}`, code],
          [`recovery code ${n + 1}, as it is typed`, code.replace('-', '')],
        ]),
      ),
    })) {
      expect(copy.includes(value.toLowerCase()), what).toBe(false);
    }
  });
});
