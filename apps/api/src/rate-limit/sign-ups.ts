// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { parseTrustProxy } from '../config/trust-proxy.js';
import { countedAddress, countedNetwork, NETWORK_SHARE } from './client-address.js';

/** The most sign-ups one client address may try in a day that open an account or name an address that has one. */
export const SIGN_UPS_PER_ADDRESS_A_DAY = 3;

const DAY_MS = 86_400_000;
/** The most addresses remembered at once; beyond it the one that opened an account longest ago is forgotten. */
const MAX_ADDRESSES = 10_000;

/**
 * How many accounts one client opens in a day. Every account is given what
 * the instance allows an account, the use of the operator's AI provider among
 * it: a client that could open accounts by the dozen would be given that many
 * times as much. The ten sign-ups a minute that every sender may try are no
 * bound on a day.
 *
 * A client is its address as every limit counts it (`countedAddress`), an
 * IPv6 client's /56 opens three times as many (`countedNetwork`), and it
 * is counted only where the address is the client's own, as `TRUST_PROXY` or
 * the bundled web server says: behind a proxy nobody vouches for every visitor
 * has the same address, and one visitor would keep everybody else from signing
 * up. A sign-up that opened an account counts, and so does one refused for
 * an address that has an account: that refusal tells whether the address has
 * one, and a client is told of three addresses a day at most. A sign-up
 * refused for anything else (a check that a person is there that failed)
 * gives its place back.
 *
 * Counts live in this process: an instance with several API processes allows
 * as many times the accounts, and a restart forgets them.
 */
@Injectable()
export class SignUps {
  /** When each address opened its accounts of the last day, the address that opened one last at the end. */
  private readonly opened = new Map<string, number[]>();
  private readonly addressKnown: boolean;

  /** The clock, replaceable in a test. */
  now: () => number = Date.now;

  constructor(config: ConfigService<Env, true>) {
    this.addressKnown = parseTrustProxy(config.get('TRUST_PROXY', { infer: true })) !== false;
  }

  /**
   * Take a place for an account that `address` is about to open: refused while
   * it, or its network, has taken as many in the last day. `given`: the bundled web server said
   * it is the client's own, a public address (`web-server.ts`). Returns what gives the place back,
   * for a sign-up that then fails.
   */
  take(address: string | undefined, given = false): () => void {
    if (!this.addressKnown && !given) return () => undefined;
    const now = this.now();
    const network = countedNetwork(address);
    const counted = [
      { key: countedAddress(address), bound: SIGN_UPS_PER_ADDRESS_A_DAY, what: 'address' },
      ...(network
        ? [
            {
              key: `net:${network}`,
              bound: SIGN_UPS_PER_ADDRESS_A_DAY * NETWORK_SHARE,
              what: 'network',
            },
          ]
        : []),
    ];
    // Both are asked before either is taken: a sign-up the network refuses takes no place of the address.
    for (const { key, bound, what } of counted) {
      const recent = this.recentOf(key, now);
      if (recent.length < bound) continue;
      const seconds = Math.ceil((recent[0]! + DAY_MS - now) / 1000);
      throw new HttpException(
        {
          error: 'TOO_MANY_SIGN_UPS',
          message: `This ${what} has tried ${bound} sign-ups in the last day. Try again in ${Math.ceil(seconds / 3600)} hours.`,
          retryAfterSeconds: seconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    for (const { key } of counted) {
      // Re-inserted, so that the map stays ordered by the latest sign-up.
      const recent = [...this.recentOf(key, now), now];
      this.opened.delete(key);
      this.opened.set(key, recent);
      if (this.opened.size > MAX_ADDRESSES) this.opened.delete(this.opened.keys().next().value!);
    }
    return () => {
      for (const { key } of counted) {
        const times = this.opened.get(key);
        const at = times?.lastIndexOf(now) ?? -1;
        if (at >= 0) times!.splice(at, 1);
      }
    };
  }

  /** When `key` opened its accounts of the last day before `now`. */
  private recentOf(key: string, now: number): number[] {
    return (this.opened.get(key) ?? []).filter((at) => at > now - DAY_MS);
  }
}
