// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What the row of a second factor is worth to somebody who has the database. Who may write into it and knows one
 * second factor, their own, puts its secret or a recovery code of it into the row of another account or of the
 * administrator: neither is worth anything there. Who has a copy of it tries recovery codes against what is kept of
 * them: without the instance's key none can be told right from wrong.
 */
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deriveKey } from '../common/crypto.js';
import { anAuthenticator, aSecondFactor, type Authenticator } from '../testing/authenticator.js';
import { resetDatabase } from '../testing/database.js';
import { aUser, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { SecondFactors } from './second-factors.js';

describe('a second factor, as the database holds it', () => {
  let t: TestApp;
  let factors: SecondFactors;
  let app: Authenticator;
  let own: TestUser;
  let other: TestUser;
  let secret: string;
  let recoveryCodes: string[];

  beforeAll(async () => {
    t = await createTestApp();
    factors = t.app.get(SecondFactors);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    app = anAuthenticator(t);
    [own, other] = [await aUser(t), await aUser(t)];
    ({ secret, recoveryCodes } = await aSecondFactor(t, own, app));
    await aSecondFactor(t, other, app);
  });

  const factorOf = (user: TestUser) =>
    t.prisma.secondFactor.findUniqueOrThrow({
      where: { userId: user.id },
      include: { recoveryCodes: true },
    });

  it('takes no code of its secret in another row, neither for another account nor for the administrator', async () => {
    const { secretEncrypted } = await factorOf(own);
    await t.prisma.secondFactor.update({
      where: { userId: other.id },
      data: { secretEncrypted, lastStep: 0 },
    });
    await t.prisma.secondFactor.create({
      data: { id: 'administrator', secretEncrypted, lastStep: 0 },
    });

    for (const owner of [{ userId: other.id }, 'administrator'] as const)
      await expect(factors.check(owner, app.code(secret))).rejects.toThrow('authenticate data');
    // Where it belongs the same code is right.
    expect(await factors.check({ userId: own.id }, app.code(secret))).toEqual({
      accepted: true,
      by: 'app',
    });
  });

  it('takes no recovery code of its own in the row of another account', async () => {
    const [{ codeHash }] = (await factorOf(own)).recoveryCodes;
    const [{ id }] = (await factorOf(other)).recoveryCodes;
    await t.prisma.recoveryCode.update({ where: { id }, data: { codeHash } });

    for (const code of recoveryCodes)
      expect(await factors.check({ userId: other.id }, code)).toMatchObject({ accepted: false });
    // Where they belong each of them is right.
    for (const code of recoveryCodes)
      expect(await factors.check({ userId: own.id }, code)).toMatchObject({ accepted: true });
  });

  it('has its recovery codes under a key that is not in the database', async () => {
    const { id, recoveryCodes: kept } = await factorOf(own);
    const hashesUnder = (key: Buffer) =>
      recoveryCodes.map((code) =>
        createHmac('sha256', key)
          .update(`${id}:${code.replace('-', '')}`)
          .digest('hex'),
      );

    // `DATA_ENCRYPTION_SECRET` of the application under test.
    const key = Buffer.from(deriveKey('b2'.repeat(32), 'recovery-codes'), 'hex');
    expect(kept.map(({ codeHash }) => codeHash).sort()).toEqual(hashesUnder(key).sort());
  });
});
