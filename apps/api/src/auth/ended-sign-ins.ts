// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { Prisma } from '@prisma/client';

/**
 * What is left of sign-ins nobody can go on with, for the worker to remove. Functions of the database alone, and not
 * of the services that make these rows: the worker holds none of the secrets an account is signed in with.
 */

/**
 * Remove the tokens of sessions that have ended: signed out of, run out, or
 * not used for the refresh lifetime. The newest used tokens of a session
 * that is open stay, so that one presented a second time is still found out.
 * Returns how many were removed.
 */
export async function pruneSessions(
  db: Pick<Prisma.TransactionClient, '$executeRaw'>,
): Promise<number> {
  return db.$executeRaw`
    DELETE FROM "RefreshToken" token
    WHERE NOT EXISTS (
      SELECT 1 FROM "RefreshToken" usable
      WHERE usable."familyId" = token."familyId"
        AND usable."rotatedAt" IS NULL AND usable."revokedAt" IS NULL
        AND usable."expiresAt" > NOW() AND usable."familyExpiresAt" > NOW()
    )`;
}

/** Remove the challenges of the second step nobody can answer any more. Returns how many were removed. */
export async function pruneChallenges(
  db: Pick<Prisma.TransactionClient, 'signInChallenge'>,
): Promise<number> {
  const { count } = await db.signInChallenge.deleteMany({
    where: { OR: [{ usedAt: { not: null } }, { expiresAt: { lt: new Date() } }] },
  });
  return count;
}

/** Remove the codes for browsers of more than a day ago: an hour's count no longer takes them in. Returns how many were removed. */
export async function pruneBrowserCodes(
  db: Pick<Prisma.TransactionClient, 'browserSignInCode'>,
): Promise<number> {
  const { count } = await db.browserSignInCode.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - 86_400_000) } },
  });
  return count;
}
