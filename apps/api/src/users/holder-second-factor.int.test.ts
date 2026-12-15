// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { aSecondFactor, anAuthenticator, type Authenticator } from '../testing/authenticator.js';
import { resetDatabase } from '../testing/database.js';
import { as, aUser, type TestUser } from '../testing/factories.js';
import { aMailbox, MAIL_ON } from '../testing/mailbox.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

/**
 * A new password, a new address and the removal of an account ask its password, and with two-step sign-in on a code
 * as well: one of the authenticator app, or a recovery code, checked as the sign-in's second step checks one.
 */
describe('what changes or ends an account with two-step sign-in on', () => {
  let t: TestApp;
  let user: TestUser;
  let app: Authenticator;
  let secret: string;
  let recoveryCodes: string[];

  beforeAll(async () => {
    t = await createTestApp(MAIL_ON);
    await resetDatabase(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    aMailbox(t);
    user = await aUser(t);
    app = anAuthenticator(t);
    ({ secret, recoveryCodes } = await aSecondFactor(t, user, app));
  });

  const asks = {
    'a new password': (code?: string) =>
      t
        .http()
        .post('/api/users/me/password')
        .set(as(user))
        .send({ currentPassword: user.password, newPassword: 'Another-Passw0rd-1234', code }),
    'a new address': (code?: string) =>
      t
        .http()
        .post('/api/users/me/email')
        .set(as(user))
        .send({ currentPassword: user.password, newEmail: `new-${Date.now()}@example.test`, code }),
    'the removal of the account': (code?: string) =>
      t.http().delete('/api/users/me').set(as(user)).send({ currentPassword: user.password, code }),
  };

  it.each(Object.entries(asks))(
    '%s: without a code, or with a wrong one, nothing is done; with the code of the app, it is',
    async (_what, ask) => {
      const none = await ask();
      expect(none.status).toBe(401);
      expect(none.body.error).toBe('SECOND_FACTOR_CODE_REQUIRED');
      const wrong = await ask(app.wrongCode(secret));
      expect(wrong.status).toBe(401);
      expect(wrong.body.error).toBe('INVALID_SECOND_FACTOR_CODE');
      expect(await t.prisma.user.count({ where: { id: user.id } })).toBe(1);

      const right = await ask(app.code(secret));
      expect(right.status).toBeLessThan(300);
    },
  );

  it('takes a recovery code in place of one of the app, once', async () => {
    await asks['a new address'](recoveryCodes[0]).expect(202);

    const again = await asks['a new address'](recoveryCodes[0]);
    expect(again.status).toBe(401);
    expect(again.body.error).toBe('INVALID_SECOND_FACTOR_CODE');
  });

  it('takes a code of the app once: the same code a second time is refused', async () => {
    const code = app.code(secret);
    await asks['a new address'](code).expect(202);

    const replayed = await asks['a new address'](code);
    expect(replayed.status).toBe(401);
    expect(replayed.body.error).toBe('INVALID_SECOND_FACTOR_CODE');
  });

  it('asks nothing more of an account without two-step sign-in, whatever code it sends', async () => {
    const [changing, leaving] = [await aUser(t), await aUser(t)];

    await t
      .http()
      .post('/api/users/me/password')
      .set(as(changing))
      .send({ currentPassword: changing.password, newPassword: 'Another-Passw0rd-1234' })
      .expect(204);
    await t
      .http()
      .delete('/api/users/me')
      .set(as(leaving))
      .send({ currentPassword: leaving.password, code: '123456' })
      .expect(204);
  });
});
