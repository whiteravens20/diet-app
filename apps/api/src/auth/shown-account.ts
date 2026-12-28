// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { UnauthorizedException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/** What an account is signed in to with, as it was when its password was looked at. */
export interface ShownAccount {
  id: string;
  passwordHash: string;
  emailIndex: string;
}

export const wrongCredentials = (): UnauthorizedException =>
  new UnauthorizedException({
    error: 'INVALID_CREDENTIALS',
    message: 'Email or password is incorrect.',
  });

/**
 * Hold an account somebody is signing in to until the transaction ends. Where it has another password or another
 * address by now, the sign-in is refused as one with a wrong password is: what began before the change opens nothing
 * after it. The change takes the account as well, so that one of the two waits for the other, and what the sign-in
 * opened first is there for the change to end.
 */
export async function holdShown(tx: Prisma.TransactionClient, shown: ShownAccount): Promise<void> {
  const [now] = await tx.$queryRaw<Omit<ShownAccount, 'id'>[]>`
    SELECT "passwordHash", "emailIndex" FROM "User" WHERE "id" = ${shown.id} FOR NO KEY UPDATE`;
  if (now?.passwordHash !== shown.passwordHash || now.emailIndex !== shown.emailIndex)
    throw wrongCredentials();
}
