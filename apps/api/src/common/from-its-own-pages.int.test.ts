// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What changes something with the session of the administrator or of a reviewer, and what signs either of them in or
 * out, is taken from the application's own pages alone. A browser sends their cookies with a request of the same site,
 * and a page under another name of the operator's domain is of the same site: the `Origin` of a request tells them
 * apart. Every route is asked, so that one added later is held to it as well.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readRoutes, type Route } from '../../scripts/contract/routes.js';
import { resetDatabase } from '../testing/database.js';
import { aReviewer, asAdmin } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

/** What the two sign-ins are sent, whose body is read before anything else is looked at. */
const SIGN_IN: Record<string, object> = {
  '/api/admin/session': { user: 'admin', password: 'not-the-password' },
  '/api/review/auth': { password: 'not-the-password', label: 'pl reviewer' },
};

describe('a request that changes something for the administrator or for a reviewer', () => {
  let t: TestApp;
  let routes: Route[];
  /** The cookies of both, as a browser would send them. */
  let cookies: string;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    routes = (await readRoutes()).filter(
      ({ method, path }) => method !== 'GET' && /^\/api\/(admin|review)\//.test(path),
    );
    cookies = [asAdmin.Cookie, (await aReviewer(t)).Cookie].join('; ');
  });

  afterAll(async () => {
    await t.close();
  });

  it.each<[string, Record<string, string>]>([
    ['of another name', { Origin: 'http://elsewhere.localhost:3000' }],
    ['that does not say where it is', {}],
  ])('is refused from a page %s', async (_what, from) => {
    const taken: string[] = [];
    for (const { method, path } of routes) {
      const asked = method.toLowerCase() as 'post' | 'put' | 'patch' | 'delete';
      const http = t.http();
      const res = await http[asked](path.replace(/:[A-Za-z]+/g, () => randomUUID()))
        .set({ Cookie: cookies, ...from })
        .send(SIGN_IN[path] ?? {});
      if (res.body.error !== 'ORIGIN_NOT_ALLOWED') taken.push(`${method} ${path}: ${res.status}`);
    }

    expect(taken).toEqual([]);
    expect(routes.length).toBeGreaterThan(40);
  });
});
