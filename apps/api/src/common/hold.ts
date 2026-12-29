// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Prisma } from '@prisma/client';

/**
 * Hold an account, or a profile, until the transaction ends. Of the requests
 * that add to what it has, one goes at a time, and each counts what the one
 * before it added: a most is then the most, however many requests arrive
 * together.
 *
 * The row is held against other holders and against a change of the row
 * itself. Rows that refer to it are written by others as before.
 */
export const holdAccount = (tx: Prisma.TransactionClient, userId: string): Promise<unknown> =>
  tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`;

export const holdProfile = (tx: Prisma.TransactionClient, profileId: string): Promise<unknown> =>
  tx.$queryRaw`SELECT 1 FROM "Profile" WHERE "id" = ${profileId} FOR NO KEY UPDATE`;

/**
 * Hold the plans of a kitchen until the transaction ends: a plan, or both plans of a joint plan. One change of a
 * kitchen goes at a time, and the plans are taken in one order, so that two changes begun from the two plans wait for
 * each other and never both for good.
 */
export const holdKitchen = (
  tx: Prisma.TransactionClient,
  plan: { id: string; jointPlanId: string | null },
): Promise<unknown> =>
  tx.$queryRaw(
    plan.jointPlanId
      ? Prisma.sql`SELECT "id" FROM "MealPlan" WHERE "jointPlanId" = ${plan.jointPlanId} ORDER BY "id" FOR UPDATE`
      : Prisma.sql`SELECT "id" FROM "MealPlan" WHERE "id" = ${plan.id} FOR UPDATE`,
  );
