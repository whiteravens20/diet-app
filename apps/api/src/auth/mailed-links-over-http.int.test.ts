// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDatabase } from '../testing/database.js';
import { as, aUser, type TestUser } from '../testing/factories.js';
import { aMailbox, MAIL_ON } from '../testing/mailbox.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

const NEW_PASSWORD = 'Another-Passw0rd-1';

describe('the links of a mail, followed as a browser follows them', () => {
  let t: TestApp;
  let mailbox: ReturnType<typeof aMailbox>;
  let user: TestUser;

  beforeAll(async () => {
    t = await createTestApp(MAIL_ON);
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

  const post = (path: string, body: Record<string, unknown>) =>
    t.http().post(`/api/auth/${path}`).send(body);
  const signsIn = async (email: string, password: string): Promise<boolean> =>
    (await post('login', { email, password })).status < 300;

  describe('a forgotten password', () => {
    it('is asked about alike for an address with an account and one without, and only the first is mailed', async () => {
      const known = await post('password-reset/request', { email: user.email });
      const unknown = await post('password-reset/request', { email: 'nobody@example.test' });

      expect([known.status, unknown.status]).toEqual([202, 202]);
      expect(unknown.body).toEqual(known.body);
      expect((await mailbox.to(user.email)).at(-1)!.text).toContain('/reset-password?token=');
      expect(await mailbox.to('nobody@example.test')).toEqual([]);
    });

    it('is set anew from the link, once: the account then opens with the new one alone', async () => {
      await post('password-reset/request', { email: user.email }).expect(202);
      const token = await mailbox.tokenFor(user.email);

      await post('password-reset/confirm', { token, password: NEW_PASSWORD }).expect(204);

      expect(await signsIn(user.email, NEW_PASSWORD)).toBe(true);
      expect(await signsIn(user.email, user.password)).toBe(false);
      const again = await post('password-reset/confirm', { token, password: 'A-Third-Passw0rd' });
      expect(again.status).toBe(400);
      expect(await signsIn(user.email, NEW_PASSWORD)).toBe(true);
    });

    it('is not set to one the rules refuse, and the link still works', async () => {
      await post('password-reset/request', { email: user.email }).expect(202);
      const token = await mailbox.tokenFor(user.email);

      expect((await post('password-reset/confirm', { token, password: 'short' })).body.error).toBe(
        'VALIDATION_FAILED',
      );

      await post('password-reset/confirm', { token, password: NEW_PASSWORD }).expect(204);
    });
  });

  describe('an address to confirm', () => {
    it('is confirmed by one of two requests of the same link at the same moment, the other refused', async () => {
      const token = await mailbox.tokenFor(user.email);

      const answers = await Promise.all([
        post('verify-email', { token }),
        post('verify-email', { token }),
      ]);

      expect(answers.map(({ status }) => status).sort()).toEqual([204, 400]);
      expect(answers.find(({ status }) => status === 400)!.body.error).toBe(
        'INVALID_VERIFICATION_TOKEN',
      );
      expect(
        (await t.prisma.user.findUniqueOrThrow({ where: { id: user.id } })).emailVerified,
      ).toBe(true);
    });
  });

  describe('a new address of an account', () => {
    it('is refused when somebody signed up with it before the link was followed, and both keep theirs', async () => {
      const wanted = 'wanted@example.test';
      await t
        .http()
        .post('/api/users/me/email')
        .set(as(user))
        .send({ newEmail: wanted, currentPassword: user.password })
        .expect(202);
      const token = await mailbox.tokenFor(wanted);
      const other = await aUser(t, { email: wanted });

      const refused = await post('confirm-email-change', { token });

      expect([refused.status, refused.body.error]).toEqual([409, 'EMAIL_TAKEN']);
      expect(await signsIn(wanted, other.password)).toBe(true);
      expect(await signsIn(user.email, user.password)).toBe(true);
    });
  });
});
