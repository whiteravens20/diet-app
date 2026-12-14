// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Injectable } from '@nestjs/common';
import { countedAddress } from './client-address.js';

/** The most reset mails one sender has an account sent in a day. */
export const RESETS_A_DAY_FROM_ONE_SENDER = 5;

const DAY_MS = 86_400_000;
/** The most senders remembered at once; beyond it the one that asked longest ago is forgotten. */
const MAX_SENDERS = 10_000;

/**
 * How many mails with a reset link one sender has had an account sent in a
 * day. The account is sent at most twenty a day from everybody together
 * (`MAILS_A_DAY`); one sender is given five of them, so a stranger at one
 * address cannot take the owner's resets of a day, wherever the owner asks
 * from. A sender is its address as every limit counts it (`countedAddress`):
 * behind a proxy nobody vouches for every sender has the proxy's address, and
 * the five are everybody's.
 *
 * Counts live in this process, as the counts of sign-ups do: a restart forgets
 * them, and the twenty of the day still hold, kept in the database.
 */
@Injectable()
export class ResetSenders {
  /** When each sender had each account sent a link in the last day, the latest asker at the end. */
  private readonly sent = new Map<string, number[]>();

  /** The clock, replaceable in a test. */
  now: () => number = Date.now;

  /** Take a place for a reset mail `sender` has `userId` sent: false while it has had five sent in the last day. */
  take(userId: string, sender: string | undefined): boolean {
    const key = `${userId}\n${countedAddress(sender)}`;
    const now = this.now();
    const recent = (this.sent.get(key) ?? []).filter((at) => at > now - DAY_MS);
    if (recent.length >= RESETS_A_DAY_FROM_ONE_SENDER) return false;
    recent.push(now);
    // Re-inserted, so that the map stays ordered by the latest ask.
    this.sent.delete(key);
    this.sent.set(key, recent);
    if (this.sent.size > MAX_SENDERS) this.sent.delete(this.sent.keys().next().value!);
    return true;
  }
}
