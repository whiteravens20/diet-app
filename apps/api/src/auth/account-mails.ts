// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { AccountMailKind, Prisma } from '@prisma/client';

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/**
 * The most mails of each kind one account is sent in a day. Each goes to an
 * address that may be anybody's: the one an account was opened with, a new
 * one it asks for, or the one a stranger types into the reset form.
 *
 * - `verification`: the sign-up's mail and four more, the waits between them
 *   growing (`verificationWait`);
 * - `address_change`: three asks, a refused one for an address that has an
 *   account among them, so that the form tells nobody of more than three
 *   addresses a day whether they have an account;
 * - `password_reset`: twenty from everybody together; one sender is given five
 *   of them (`ResetSenders`);
 * - `sign_in_held`: one, to the owner, when fifty wrong passwords in a quarter
 *   of an hour hold the account's sign-ins (`HeldSignIns`).
 */
export const MAILS_A_DAY: Record<AccountMailKind, number> = {
  verification: 5,
  address_change: 3,
  password_reset: 20,
  sign_in_held: 1,
  password_checks_held: 1,
};

/** When the account was sent each mail of `kind` in the day before `now`, the earliest first. */
export async function mailsOfTheDay(
  tx: Prisma.TransactionClient,
  userId: string,
  kind: AccountMailKind,
  now: number,
): Promise<Date[]> {
  const rows = await tx.accountMail.findMany({
    where: { userId, kind, at: { gt: new Date(now - DAY_MS) } },
    orderBy: { at: 'asc' },
    select: { at: true },
  });
  return rows.map((row) => row.at);
}

/** The seconds until the earliest of a day's mails is a day old, and a place is free again. */
export const secondsUntilAPlace = (sent: Date[], now: number): number =>
  Math.max(1, Math.ceil((sent[0]!.getTime() + DAY_MS - now) / 1000));

/**
 * How long an account waits for its verification mail again after the last
 * one: two minutes after the first of the day, then four, eight and sixteen.
 */
export const verificationWait = (sentToday: number): number =>
  2 * MINUTE_MS * 2 ** (Math.max(sentToday, 1) - 1);
