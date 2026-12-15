// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Injectable } from '@nestjs/common';
import { countedAddress, countedNetwork, NETWORK_SHARE } from './client-address.js';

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
 * from. A sender is its address as every limit counts it (`countedAddress`),
 * and an IPv6 sender's /56 is given three times as many (`countedNetwork`):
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

  /**
   * Take a place for a reset mail `sender` has `userId` sent: false while it, or its network, has had as many sent in
   * the last day.
   */
  take(userId: string, sender: string | undefined): boolean {
    const now = this.now();
    const network = countedNetwork(sender);
    const counted = [
      { key: `${userId}\n${countedAddress(sender)}`, bound: RESETS_A_DAY_FROM_ONE_SENDER },
      ...(network
        ? [
            {
              key: `${userId}\nnet:${network}`,
              bound: RESETS_A_DAY_FROM_ONE_SENDER * NETWORK_SHARE,
            },
          ]
        : []),
    ];
    // Both are asked before either is taken.
    if (counted.some(({ key, bound }) => this.recentOf(key, now).length >= bound)) return false;
    for (const { key } of counted) {
      // Re-inserted, so that the map stays ordered by the latest ask.
      const recent = [...this.recentOf(key, now), now];
      this.sent.delete(key);
      this.sent.set(key, recent);
      if (this.sent.size > MAX_SENDERS) this.sent.delete(this.sent.keys().next().value!);
    }
    return true;
  }

  /** When `key` had its links sent in the last day before `now`. */
  private recentOf(key: string, now: number): number[] {
    return (this.sent.get(key) ?? []).filter((at) => at > now - DAY_MS);
  }
}
