// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readRoutes, type Asks, type Route } from '../../scripts/contract/routes.js';
import { resetDatabase } from '../testing/database.js';
import { aReviewer, asAdmin } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

/**
 * An instance whose operator set no administrator's password, and whose reviewers' door was closed again. A session
 * from before opens nothing on any route of either panel.
 */
describe('the panels of an instance that has them closed', () => {
  let t: TestApp;
  let routes: Route[];

  beforeAll(async () => {
    t = await createTestApp({ ADMIN_PASSWORD: '' });
    await resetDatabase(t.prisma);
    routes = await readRoutes();
  });

  afterAll(async () => {
    await t.close();
  });

  const ofKind = (asks: Asks): Route[] => routes.filter((route) => route.asks === asks);
  /** How each of the routes answers a request with these headers, where it is another way than `expected`. */
  const otherThan = async (
    expected: string,
    of: readonly Route[],
    headers: Record<string, string>,
  ): Promise<string[]> => {
    const wrong: string[] = [];
    for (const route of of) {
      const path = route.path.replace(/:[A-Za-z]+/g, () => randomUUID());
      const method = route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
      const res = await t.http()[method](path).set(headers);
      const got = `${res.status} ${String((res.body as { error?: unknown }).error)}`;
      if (got !== expected) wrong.push(`${route.method} ${route.path}: ${got}`);
    }
    return wrong;
  };

  it('says so of the administrator’s, and how to open it', async () => {
    const { body } = await t.http().get('/api/admin/status').expect(200);

    expect(body).toEqual({ enabled: false, message: expect.any(String) as string });
    expect(body.message).toContain('ADMIN_PASSWORD');
    expect((await t.http().get('/api/admin/session').set(asAdmin).expect(200)).body).toMatchObject({
      enabled: false,
      signedIn: false,
    });
  });

  it('refuses every route of the administrator’s, also with a session of when there was a password', async () => {
    const all = ofKind('administrator');
    expect(all.length).toBeGreaterThan(40);

    expect(await otherThan('403 ADMIN_DISABLED', all, {})).toEqual([]);
    expect(await otherThan('403 ADMIN_DISABLED', all, asAdmin)).toEqual([]);
  });

  it('lets nobody sign in to it, with no password or with any', async () => {
    for (const password of ['', 'integration-test-admin-password']) {
      const { status, body } = await t
        .http()
        .post('/api/admin/session')
        .set({ Origin: asAdmin.Origin })
        .send({ user: 'admin', password });
      expect(status).toBeGreaterThanOrEqual(400);
      expect(['ADMIN_DISABLED', 'VALIDATION_FAILED']).toContain(body.error);
    }
  });

  it('refuses every route of the reviewers’ with a session of before the door was closed', async () => {
    const reviewer = await aReviewer(t);
    await t.http().get('/api/review/drafts/recipes?locale=pl').set(reviewer).expect(200);
    await t.prisma.instanceSettings.updateMany({ data: { reviewerEnabled: false } });

    const all = ofKind('reviewer');
    expect(all.length).toBeGreaterThan(8);
    const answers = new Set<string>();
    for (const route of all)
      for (const line of await otherThan('', [route], reviewer)) answers.add(line.split(': ')[1]!);

    expect([...answers]).toHaveLength(1);
    expect([...answers][0]).toMatch(/^40[13] REVIEWER_DISABLED$/);
  });
});
