// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetDatabase } from '../testing/database.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

/** An instance that has settings of its own already, as every one has that is in use. */
describe('ending every admin session of an instance that has its settings saved', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await t.prisma.instanceSettings.create({ data: { id: 'singleton' } });
  });

  afterAll(async () => {
    await t.close();
  });

  it('ends them, and does so again the next time', async () => {
    const headers = { Origin: 'http://localhost:3000' };
    const stats = (cookie: string) => t.http().get('/api/admin/stats').set('Cookie', cookie);

    for (const time of ['the first time', 'the next time']) {
      const signedIn = await t
        .http()
        .post('/api/admin/session')
        .set(headers)
        .send({ user: 'admin', password: 'integration-test-admin-password' })
        .expect(204);
      const cookie = /admin_session=[^;]*/.exec(String(signedIn.headers['set-cookie']))![0];
      expect((await stats(cookie)).status, time).toBe(200);

      await t
        .http()
        .post('/api/admin/session/end-all')
        .set({ ...headers, Cookie: cookie })
        .expect(204);

      expect((await stats(cookie)).status, time).toBe(401);
    }
  });
});
