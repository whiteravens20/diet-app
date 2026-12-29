// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { PrismaClient } from '@prisma/client';
import { expect, vi } from 'vitest';

/** Until a statement of another connection waits for a row that somebody holds: what it is part of is half way then. */
export const untilOneWaits = (prisma: PrismaClient): Promise<void> =>
  vi.waitFor(async () => {
    const [found] = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS "waiting" FROM pg_stat_activity
      WHERE "datname" = current_database() AND "wait_event_type" = 'Lock'`;
    expect(found!.waiting).toBe(1);
  }, 5_000);
