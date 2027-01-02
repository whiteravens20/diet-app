// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What an account loses when an answer is lost, tried on the API as it ships: the same request comes once more, under
 * the same key, as a browser sends it by itself.
 */
import { JwtService } from '@nestjs/jwt';
import type { AuthResponse } from '@diet-app/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SessionsService } from '../auth/sessions.service.js';
import { ACCOUNT_AUDIENCE } from '../auth/token-kinds.js';
import { resetDatabase } from '../testing/database.js';
import { aSession, aUser, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

const WEB = 'http://localhost:3000';
const KEY = { 'Idempotency-Key': 'a-key-of-this-page' };

describe('a request whose answer was lost, sent again', () => {
  let t: TestApp;
  let user: TestUser;
  let session: Awaited<ReturnType<typeof aSession>>;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    user = await aUser(t);
    session = await aSession(t, user);
  });

  it('signs up one account, and signs it in', async () => {
    const signUp = () =>
      t
        .http()
        .post('/api/auth/register')
        .set({ ...KEY, 'X-Session-Transport': 'cookie', Origin: WEB })
        .send({ email: 'new@example.test', password: 'A-Passw0rd-of-its-own', displayName: 'New' });

    const first = await signUp().expect(201);
    const second = await signUp().expect(201);

    expect(second.body).toEqual(first.body);
    expect(second.headers['set-cookie']).toEqual(first.headers['set-cookie']);
    expect(await t.prisma.user.count()).toBe(2);
  });

  it('goes on with the session, which a refresh under another key does not', async () => {
    const refresh = (key: string) =>
      t
        .http()
        .post('/api/auth/refresh')
        .set({
          'Idempotency-Key': key,
          Origin: WEB,
          Cookie: `diet_refresh=${session.tokens.refreshToken}`,
        })
        .send();

    const first = await refresh('first').expect(200);
    const second = await refresh('first').expect(200);

    // The same cookie of the same session: whichever of the two answers the browser takes last, it goes on with that.
    const cookie = (res: typeof first) => (res.headers['set-cookie'] as unknown as string[])[0]!;
    expect(cookie(second).split(';')[0]).toBe(cookie(first).split(';')[0]);
    expect((second.body as AuthResponse).sessionId).toBe((first.body as AuthResponse).sessionId);
    // A copy of the cookie is worth no more than before.
    const copied = await refresh('of-somebody-else').expect(409);
    expect(copied.body).toMatchObject({ error: 'SESSION_JUST_REFRESHED' });
  });

  it('makes one profile, and counts as one request', async () => {
    const create = () =>
      t
        .http()
        .post('/api/profiles')
        .set({ ...KEY, Authorization: `Bearer ${session.tokens.accessToken}` })
        .send({ name: 'One', age: 34, sex: 'female', heightCm: 168, weightKg: 71 });

    const first = await create().expect(201);
    const second = await create().expect(201);

    expect(second.body).toEqual(first.body);
    expect(second.headers['cache-control']).toBe('no-store');
    expect(await t.prisma.profile.count()).toBe(1);
  });

  /** As a browser over https asks: the session's cookie goes with every request, and is the next one after a refresh. */
  const createWith = (accessToken: string, refreshToken = session.tokens.refreshToken) =>
    t
      .http()
      .post('/api/profiles')
      .set({
        ...KEY,
        Authorization: `Bearer ${accessToken}`,
        Cookie: `__Host-diet_refresh=${refreshToken}`,
      })
      .send({ name: 'One', age: 34, sex: 'female', heightCm: 168, weightKg: 71 });

  it('makes one profile though its session was refreshed before it was asked for again', async () => {
    const first = await createWith(session.tokens.accessToken).expect(201);
    // A token says the second it was made in, so the next one is another from the next second on.
    await new Promise((later) => setTimeout(later, 1100));
    const renewed = await t.app.get(SessionsService).refresh(session.tokens.refreshToken);
    expect(renewed.tokens.accessToken).not.toBe(session.tokens.accessToken);

    const second = await createWith(renewed.tokens.accessToken, renewed.tokens.refreshToken).expect(
      201,
    );

    expect(second.body).toEqual(first.body);
    expect(await t.prisma.profile.count()).toBe(1);
  });

  it('gives the answer to nobody who only names the session', async () => {
    await createWith(session.tokens.accessToken).expect(201);
    const { sub, sid } = new JwtService().decode<Record<string, string>>(
      session.tokens.accessToken,
    );
    const made = new JwtService({ secret: 'somebody-else-s-secret-of-forty-characters' }).sign(
      { sub, sid },
      { audience: ACCOUNT_AUDIENCE, expiresIn: 900 },
    );

    await createWith(made).expect(401);
    await createWith(made).set('Authorization', sid!).expect(401);
  });
});
