// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The cost of hashing passwords is a setting of the operator's, and an instance may raise or lower it. A password kept
 * at the cost of before is no other password for it: whoever knows it signs in. It is known only at that moment, so that
 * is when it is hashed at the cost of now. How long a check takes meanwhile is in `passwords.test.ts`.
 */
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SecondFactorChallenge } from '@diet-app/shared';
import { Passwords } from '../common/passwords.js';
import { anAuthenticator, aSecondFactor } from '../testing/authenticator.js';
import { resetDatabase } from '../testing/database.js';
import { aReviewerSession, aUser, as, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

describe('a password hashed at a cost the instance no longer has', () => {
  let t: TestApp;
  let costOfNow: number;
  let user: TestUser;

  beforeAll(async () => {
    t = await createTestApp();
    costOfNow = t.app.get(ConfigService).get<number>('PASSWORD_HASH_ROUNDS')!;
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    user = await aUser(t);
  });

  /** What the instance kept of `password` while its cost was `rounds`. */
  const hashedAt = (rounds: number, password: string): Promise<string> => {
    const settings = t.app.get(ConfigService);
    const before = {
      get: (key: string) => (key === 'PASSWORD_HASH_ROUNDS' ? rounds : settings.get<unknown>(key)),
    };
    return new Passwords(before as never).hash(password);
  };
  const keep = async (rounds: number): Promise<string> => {
    const passwordHash = await hashedAt(rounds, user.password);
    await t.prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
    return passwordHash;
  };
  const kept = async (): Promise<string> =>
    (await t.prisma.user.findUniqueOrThrow({ where: { id: user.id } })).passwordHash;
  const signIn = (password = user.password) =>
    t.http().post('/api/auth/login').send({ email: user.email, password });

  it.each([
    ['lower', -2],
    ['higher', 1],
  ])(
    'is hashed at the cost of now once its holder signs in, and goes on being the password, from a %s one',
    async (_which, step) => {
      await keep(costOfNow + step);

      await signIn().expect(200);

      const passwordHash = await kept();
      expect(bcrypt.getRounds(passwordHash)).toBe(costOfNow);
      await signIn().expect(200);
      await signIn('Another-Passw0rd-1').expect(401);
      // Hashed once: the next sign-ins found nothing to do.
      expect(await kept()).toBe(passwordHash);
    },
  );

  it('stays as it is while nobody shows it', async () => {
    const before = await keep(costOfNow - 1);

    expect((await signIn('Another-Passw0rd-1').expect(401)).body.error).toBe('INVALID_CREDENTIALS');

    expect(await kept()).toBe(before);
  });

  it('lets in everybody who shows it at the same moment, each with a session that is open', async () => {
    await keep(costOfNow - 1);

    const answers = await Promise.all([signIn(), signIn(), signIn(), signIn()]);

    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
    for (const { body } of answers)
      await t
        .http()
        .get('/api/users/me')
        .set({ Authorization: `Bearer ${body.tokens.accessToken}` })
        .expect(200);
    expect(bcrypt.getRounds(await kept())).toBe(costOfNow);
  });

  it('leads to the second step of an account that has one, and through it', async () => {
    const app = anAuthenticator(t);
    const { secret } = await aSecondFactor(t, user, app);
    await keep(costOfNow - 1);

    const { secondFactor }: SecondFactorChallenge = (await signIn().expect(200)).body;
    const { body } = await t
      .http()
      .post('/api/auth/login/second-factor')
      .send({ challenge: secondFactor.challenge, code: app.code(secret) })
      .expect(200);

    await t
      .http()
      .get('/api/users/me')
      .set(as({ ...user, accessToken: body.tokens.accessToken }))
      .expect(200);
    expect(bcrypt.getRounds(await kept())).toBe(costOfNow);
  });

  it('is hashed again where it is the one reviewers share, too, and ends no session of theirs', async () => {
    const password = 'The-Reviewers-Passw0rd';
    await t.prisma.instanceSettings.upsert({
      where: { id: 'singleton' },
      create: {
        id: 'singleton',
        reviewerEnabled: true,
        reviewerPasswordHash: await hashedAt(costOfNow + 1, password),
      },
      update: {},
    });
    const { Cookie } = await aReviewerSession(t);
    const enter = () =>
      t
        .http()
        .post('/api/review/auth')
        .set('Origin', 'http://localhost:3000')
        .send({ password, label: 'pl reviewer' });

    await enter().expect(204);

    const { reviewerPasswordHash } = await t.prisma.instanceSettings.findFirstOrThrow();
    expect(bcrypt.getRounds(reviewerPasswordHash!)).toBe(costOfNow);
    await enter().expect(204);
    await t.http().get('/api/review/drafts/recipes?locale=pl').set({ Cookie }).expect(200);
  });
});
