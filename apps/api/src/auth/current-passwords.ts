// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { holdAccount } from '../common/hold.js';
import { OneAtATime } from '../common/one-at-a-time.js';
import { Passwords } from '../common/passwords.js';
import { storedLocale } from '../common/stored-settings.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MAILS_A_DAY, mailsOfTheDay } from './account-mails.js';
import { AccountEmail } from './account-email.js';

/** The wrong current passwords in a row after which the next try waits. */
const CHECKS_BEFORE_WAIT = 5;
/** The first wait. Every further wrong password doubles it, up to the longest. */
const FIRST_WAIT_MS = 30_000;
const LONGEST_WAIT_MS = 15 * 60_000;
/** An account that has not given a wrong password for this long starts from nothing again. */
const FORGET_AFTER_MS = 60 * 60_000;
/** The most accounts remembered at once; beyond it the one that failed longest ago is forgotten. */
const MAX_ACCOUNTS = 10_000;

/** As much of an account as asking for its password takes. */
interface Holder {
  id: string;
  passwordHash: string;
  emailEncrypted: string;
  locale: string;
}

interface Checks {
  failures: number;
  lastFailure: number;
  blockedUntil: number;
}

/**
 * The password an account has, asked again where its settings change or end it (the password, the address, the second
 * step of signing in, the account's end): whoever holds one of its sessions must not be able to guess at it freely.
 *
 * Wrong ones are counted for the account, wherever they come from: after the fifth in a row the next try waits, thirty
 * seconds at first and twice as long after each further wrong one, up to a quarter of an hour; while it waits, a right
 * password is worth as little as a wrong one. A right one clears the count, and an hour without a wrong one forgets
 * it. When the wait first starts the owner is told by mail, once a day, and the log says so without naming the
 * account. Each route that asks also lets an account five tries a minute (`PASSWORD_CHECK`).
 *
 * Tries an account sends together are looked at one after another: checking a password takes its time, and every one
 * of them would otherwise be looked at before the first had been counted.
 *
 * Counts live in this process, as the sign-in gate's do: a restart forgets them.
 */
@Injectable()
export class CurrentPasswords {
  private readonly logger = new Logger('Password');
  private readonly accounts = new Map<string, Checks>();
  private readonly tries = new OneAtATime();

  /** The clock, replaceable in a test. */
  now: () => number = Date.now;

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: Passwords,
    private readonly mail: MailService,
    private readonly emails: AccountEmail,
  ) {}

  /** Pass where `given` is the password of `holder`, or throw: 401 `INVALID_PASSWORD`, 429 while its tries wait. */
  prove(holder: Holder, given: string): Promise<void> {
    return this.tries.run(holder.id, () => this.look(holder, given));
  }

  /** One try, once the ones before it have been counted. */
  private async look(holder: Holder, given: string): Promise<void> {
    const now = this.now();
    const waitMs = (this.accounts.get(holder.id)?.blockedUntil ?? 0) - now;
    if (waitMs > 0) {
      const seconds = Math.ceil(waitMs / 1000);
      throw new HttpException(
        {
          error: 'TOO_MANY_PASSWORD_CHECKS',
          message: `Too many wrong passwords. Try again in ${seconds} seconds.`,
          retryAfterSeconds: seconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (await this.passwords.matches(given, holder.passwordHash)) {
      this.accounts.delete(holder.id);
      return;
    }
    if (this.failed(holder.id, now)) {
      this.logger.warn(
        `${CHECKS_BEFORE_WAIT} wrong current passwords in a row for one account in its settings: its next try waits`,
      );
      this.mail.later('wrong-passwords notice', () => this.tellTheOwner(holder, now));
    }
    throw new UnauthorizedException({
      error: 'INVALID_PASSWORD',
      message: 'Current password is incorrect.',
    });
  }

  /** Count a wrong password of the account; true where this one starts its tries waiting. */
  private failed(account: string, now: number): boolean {
    for (const [key, entry] of this.accounts) {
      if (now - entry.lastFailure < FORGET_AFTER_MS && this.accounts.size < MAX_ACCOUNTS) break;
      this.accounts.delete(key);
    }
    // An hour without a wrong one forgets the account's count, wherever it stands in the map.
    const known = this.accounts.get(account);
    const entry =
      known && now - known.lastFailure < FORGET_AFTER_MS
        ? known
        : { failures: 0, lastFailure: now, blockedUntil: 0 };
    entry.failures += 1;
    entry.lastFailure = now;
    const beyond = entry.failures - CHECKS_BEFORE_WAIT;
    if (beyond >= 0)
      entry.blockedUntil = now + Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** beyond);
    // Re-inserted, so that the map stays ordered by the latest wrong password.
    this.accounts.delete(account);
    this.accounts.set(account, entry);
    return beyond === 0;
  }

  /** The owner is mailed once a day. */
  private async tellTheOwner(holder: Holder, now: number): Promise<void> {
    const told = await this.prisma.$transaction(async (tx) => {
      await holdAccount(tx, holder.id);
      const sent = await mailsOfTheDay(tx, holder.id, 'password_checks_held', now);
      if (sent.length >= MAILS_A_DAY.password_checks_held) return false;
      await tx.accountMail.create({
        data: { userId: holder.id, kind: 'password_checks_held', at: new Date(now) },
      });
      return true;
    });
    if (told)
      this.mail.sendPasswordChecksHeldNotice(
        this.emails.open(holder.emailEncrypted, holder.id),
        storedLocale(holder.locale),
      );
  }
}
