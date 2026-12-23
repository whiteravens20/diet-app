// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../testing/test-app.js';

describe('a write that takes long', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it('is not cut off after the five seconds Prisma gives a transaction by itself', async () => {
    const last = await t.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_sleep(5.2)::text`;
      return tx.$queryRaw`SELECT 'still written' AS said`;
    });
    expect(last).toEqual([{ said: 'still written' }]);
  }, 20_000);
});
