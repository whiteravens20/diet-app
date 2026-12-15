// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetDatabase } from '../testing/database.js';
import { aSession, asAdmin, aUser, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

const APP = 'https://diet.example.test';
const OVER_HTTPS = { 'X-Session-Transport': 'cookie', Origin: APP };
const CREDENTIALS = { user: 'admin', password: 'integration-test-admin-password' };
const PASSWORD = 'Reviewers-Passw0rd';

/** The cookies an answer sets, by name: the value and the attributes of each. */
function cookiesOf(res: {
  headers: Record<string, unknown>;
}): Record<string, { value: string; attributes: string[] }> {
  const lines = ([] as string[]).concat(
    (res.headers['set-cookie'] as string[] | string | undefined) ?? [],
  );
  return Object.fromEntries(
    lines.map((line) => {
      const [pair, ...attributes] = line.split('; ');
      const at = pair!.indexOf('=');
      return [pair!.slice(0, at), { value: decodeURIComponent(pair!.slice(at + 1)), attributes }];
    }),
  );
}

/**
 * The cookies of the sessions of an instance served over https go by `__Host-` names: a browser keeps them only as
 * this origin set them, for every path and over TLS alone. One of the name of before is never read, and is taken away.
 */
describe('the sessions of an instance served over https', () => {
  let t: TestApp;
  let user: TestUser;

  beforeAll(async () => {
    t = await createTestApp({ APP_URL: APP });
    await resetDatabase(t.prisma);
    user = await aUser(t);
    // The administrator's cookie goes by its name over https.
    await t
      .http()
      .patch('/api/admin/instance-settings')
      .set({ Origin: APP, Cookie: `__Host-${asAdmin.Cookie}` })
      .send({ reviewerEnabled: true, reviewerPassword: PASSWORD })
      .expect(200);
  });

  afterAll(async () => {
    await t.close();
  });

  it('goes on with its `__Host-` cookie, and is not given one from a cookie of the earlier name, which is taken away', async () => {
    const signedIn = await t
      .http()
      .post('/api/auth/login')
      .set(OVER_HTTPS)
      .set('Cookie', 'diet_refresh=left-from-before')
      .send({ email: user.email, password: user.password })
      .expect(200);
    const set = cookiesOf(signedIn);
    expect(set['__Host-diet_refresh']!.attributes).toEqual(
      expect.arrayContaining(['Path=/', 'HttpOnly', 'SameSite=Strict', 'Secure']),
    );
    expect(set.diet_refresh).toEqual({
      value: '',
      attributes: ['Path=/api/auth', 'HttpOnly', 'SameSite=Strict', 'Secure', 'Max-Age=0'],
    });

    const refreshed = await t
      .http()
      .post('/api/auth/refresh')
      .set({ Origin: APP, Cookie: `__Host-diet_refresh=${set['__Host-diet_refresh']!.value}` })
      .send()
      .expect(200);
    expect(cookiesOf(refreshed)['__Host-diet_refresh']!.value).toMatch(/^[0-9a-f]{96}$/);

    // A browser that still holds a refresh cookie of the earlier name alone signs in once more.
    const before = (await aSession(t, user)).tokens.refreshToken;
    const old = await t
      .http()
      .post('/api/auth/refresh')
      .set({ Origin: APP, Cookie: `diet_session=1; diet_refresh=${before}` })
      .send()
      .expect(401);
    expect(old.body.error).toBe('INVALID_REFRESH');
    expect(cookiesOf(old).diet_refresh!.attributes).toContain('Max-Age=0');
    expect(cookiesOf(old).diet_session!.attributes).toContain('Max-Age=0');
  });

  it('keeps its session in a `__Host-` cookie for every path, and reads none of the earlier name, which it takes away', async () => {
    const res = await t
      .http()
      .post('/api/admin/session')
      .set({ Origin: APP, Cookie: 'admin_session=left-from-before' })
      .send(CREDENTIALS)
      .expect(204);
    const lines = ([] as string[]).concat(res.headers['set-cookie'] as unknown as string[]);

    expect(lines.find((line) => line.startsWith('__Host-admin_session='))).toMatch(
      /; Path=\/; HttpOnly; SameSite=Strict; Secure; Max-Age=28800$/,
    );
    expect(lines).toContain(
      'admin_session=; Path=/api/admin; HttpOnly; SameSite=Strict; Secure; Max-Age=0',
    );
    const session = /__Host-admin_session=[^;]+/.exec(lines.join('\n'))![0];
    await t.http().get('/api/admin/stats').set('Cookie', session).expect(200);
    // The same session under the earlier name is not read.
    await t
      .http()
      .get('/api/admin/stats')
      .set('Cookie', session.replace('__Host-', ''))
      .expect(401);
  });

  it('keeps a session in a `__Host-` cookie, and reads none of the earlier name, which it takes away', async () => {
    const res = await t
      .http()
      .post('/api/review/auth')
      .set({ Origin: APP, Cookie: 'reviewer_session=left-from-before' })
      .send({ password: PASSWORD, label: 'pl reviewer' })
      .expect(204);
    const lines = ([] as string[]).concat(res.headers['set-cookie'] as unknown as string[]);

    expect(lines.find((line) => line.startsWith('__Host-reviewer_session='))).toMatch(
      /; Path=\/; HttpOnly; SameSite=Strict; Secure; Max-Age=\d+$/,
    );
    expect(lines).toContain(
      'reviewer_session=; Path=/; HttpOnly; SameSite=Strict; Secure; Max-Age=0',
    );
    const session = /__Host-reviewer_session=[^;]+/.exec(lines.join('\n'))![0];
    const drafts = (cookie: string) =>
      t.http().get('/api/review/drafts/recipes?locale=pl').set('Cookie', cookie);
    await drafts(session).expect(200);
    await drafts(session.replace('__Host-', '')).expect(401);
  });
});
