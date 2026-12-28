// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { OneAtATime } from '../common/one-at-a-time.js';
import { countedAddress, countedNetwork, NETWORK_SHARE } from './client-address.js';

/** The wrong sign-in in a row after which a client has to wait. */
const ATTEMPTS_BEFORE_WAIT = 5;
/** The first wait. Every further failure doubles it, up to the longest. */
const FIRST_WAIT_MS = 30_000;
const LONGEST_WAIT_MS = 15 * 60_000;
/** A client that has not failed for this long starts from nothing again. */
const FORGET_AFTER_MS = 60 * 60_000;
/** The most clients remembered at once; beyond it the oldest are forgotten. */
const MAX_CLIENTS = 10_000;

interface Attempts {
  failures: number;
  lastFailure: number;
  blockedUntil: number;
}

/**
 * Slows down guessing at a password that has no account behind it to count
 * attempts against: the administrator's and the reviewers'.
 *
 * After its fifth wrong sign-in in a row a client has to wait before the next
 * attempt is even looked at: 30 seconds, then twice as long after each further
 * failure, up to a quarter of an hour. A correct sign-in clears the count.
 * Every failure is logged with the client's address, so that an operator sees
 * an attack in the log.
 *
 * A client is its address as every limit counts it (`countedAddress`): an
 * IPv6 network is one client, and so is everything that is not an address.
 * An IPv6 client's /56 is counted as well (`countedNetwork`), and waits after
 * three times as many wrong sign-ins in a row from all of it.
 * Behind the web server with `TRUST_PROXY` off that is one address for
 * everybody: guessing then also keeps the real administrator waiting. The log
 * says so, and the remedy is `TRUST_PROXY`.
 *
 * Counts live in this process: an instance with several API processes allows
 * as many times the attempts, and a restart forgets them.
 */
@Injectable()
export class SignInGate {
  private readonly logger = new Logger('SignIn');
  private readonly clients = new Map<string, Attempts>();
  private readonly signIns = new OneAtATime();

  /** The clock, replaceable in a test. */
  now: () => number = Date.now;

  /**
   * `signIn`, from the look at whether the client has to wait to the count of how it ended, once the ones the client,
   * or its network, sent before it have ended. For a credential that takes a while to check: every try sent together
   * would otherwise be looked at before the first had been counted.
   */
  inTurn<T>(door: string, client: string, signIn: () => Promise<T>): Promise<T> {
    // The widest of what the client is counted as: whatever a try adds to is settled before the next one is looked at.
    return this.signIns.run(countsOf(door, client).at(-1)!.key, signIn);
  }

  /**
   * Refuse a client that has to wait, or whose network has to, before its
   * credential is looked at: while it waits, a right guess is worth as little
   * as a wrong one.
   */
  assertOpen(
    door: string,
    client: string,
    res?: { setHeader(name: string, value: string): void },
  ): void {
    const now = this.now();
    const wait = Math.max(
      0,
      ...countsOf(door, client).map(({ key }) => (this.clients.get(key)?.blockedUntil ?? 0) - now),
    );
    if (wait <= 0) return;
    const seconds = Math.ceil(wait / 1000);
    res?.setHeader('Retry-After', String(seconds));
    throw new HttpException(
      {
        error: 'TOO_MANY_ATTEMPTS',
        message: `Too many failed sign-ins. Try again in ${seconds} seconds.`,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /** Count a wrong sign-in, of the client and of its network, and say so in the log. */
  failed(door: string, client: string): void {
    const now = this.now();
    this.forgetOld(now);
    const [own, ...network] = countsOf(door, client).map(({ key, name, attempts }) => {
      const entry = this.clients.get(key) ?? { failures: 0, lastFailure: now, blockedUntil: 0 };
      entry.failures += 1;
      entry.lastFailure = now;
      const beyond = entry.failures - attempts;
      if (beyond >= 0)
        entry.blockedUntil = now + Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** beyond);
      // Re-inserted, so that the map stays ordered by the latest failure.
      this.clients.delete(key);
      this.clients.set(key, entry);
      return { name, entry, waits: beyond >= 0 };
    });
    const waiting = [own!, ...network].filter((one) => one.waits);
    // The network is named where it is what makes the client wait.
    const of = network
      .filter((one) => one.waits)
      .map((one) => `, ${one.entry.failures} in ${one.name}`)
      .join('');
    const until = Math.max(...waiting.map((one) => one.entry.blockedUntil));
    const wait = waiting.length > 0 ? `; next attempt in ${Math.ceil((until - now) / 1000)} s` : '';
    this.logger.warn(
      `failed ${door} sign-in from ${own!.name} (${own!.entry.failures} in a row${of}${wait})`,
    );
  }

  /** A correct sign-in: the client, and its network, start from nothing. */
  succeeded(door: string, client: string): void {
    for (const { key } of countsOf(door, client)) this.clients.delete(key);
  }

  private forgetOld(now: number): void {
    for (const [key, entry] of this.clients) {
      if (now - entry.lastFailure < FORGET_AFTER_MS && this.clients.size <= MAX_CLIENTS) break;
      this.clients.delete(key);
    }
  }
}

/** What a client's sign-ins at `door` are counted as: itself, and the /56 of an IPv6 client at three times as many. */
function countsOf(door: string, client: string): { key: string; name: string; attempts: number }[] {
  const name = countedAddress(client);
  const network = countedNetwork(client);
  return [
    { key: `${door}:${name}`, name, attempts: ATTEMPTS_BEFORE_WAIT },
    ...(network
      ? [
          {
            key: `${door}:net:${network}`,
            name: network,
            attempts: ATTEMPTS_BEFORE_WAIT * NETWORK_SHARE,
          },
        ]
      : []),
  ];
}
