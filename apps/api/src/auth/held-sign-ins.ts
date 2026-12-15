// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { holdAccount } from '../common/hold.js';
import { storedLocale } from '../common/stored-settings.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CountUsedUp } from '../rate-limit/trackers.js';
import { MAILS_A_DAY, mailsOfTheDay } from './account-mails.js';
import { AccountEmail } from './account-email.js';

/** How long the sign-ins of an account are held once its fifty are used up: the count's quarter of an hour. */
const HELD_MS = 15 * 60_000;
/** The most accounts remembered at once; beyond it the one held longest ago is forgotten. */
const MAX_HELD = 10_000;

/**
 * What is told when fifty wrong passwords in a quarter of an hour hold the
 * sign-ins of an account (the sign-in's count by account): the owner, once a
 * day, by mail, and the operator, once a wait, by a line in the log that names
 * neither the account nor where the passwords came from.
 *
 * The limiter refuses every sign-in of the account for as long as the wait
 * lasts, and tells this of each; the account is looked up after the answer,
 * as a reset is, so that a refusal takes as long whether the address has an
 * account or not. Without mail the line is all that is told.
 *
 * What was told lately lives in this process, as the limiter's counts do; the
 * mail's one a day is kept in the database.
 */
@Injectable()
export class HeldSignIns implements CountUsedUp {
  private readonly logger = new Logger('SignIn');
  /** The addresses whose sign-ins are held, by a digest, and until when: told once a wait. */
  private readonly held = new Map<string, number>();

  /** The clock, replaceable in a test. */
  now: () => number = Date.now;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly emails: AccountEmail,
  ) {}

  usedUp(req: Record<string, unknown>): void {
    const typed = (req.body as { email?: unknown } | undefined)?.email;
    if (typeof typed !== 'string') return;
    const email = this.emails.normalise(typed);
    const key = createHash('sha256').update(email).digest('hex');
    const now = this.now();
    if ((this.held.get(key) ?? 0) > now) return;
    // Re-inserted, so that the map stays ordered by the latest wait.
    this.held.delete(key);
    this.held.set(key, now + HELD_MS);
    if (this.held.size > MAX_HELD) this.held.delete(this.held.keys().next().value!);
    this.logger.warn(
      'fifty wrong passwords for one account in a quarter of an hour: its sign-ins wait until the quarter is over',
    );
    this.mail.later('held-sign-ins notice', () => this.tellTheOwner(email, now));
  }

  /** The owner of the account of `email`, if there is one, is mailed once a day. */
  private async tellTheOwner(email: string, now: number): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { emailIndex: this.emails.indexOf(email) },
      select: { id: true, locale: true },
    });
    if (!user) return;
    const told = await this.prisma.$transaction(async (tx) => {
      await holdAccount(tx, user.id);
      const sent = await mailsOfTheDay(tx, user.id, 'sign_in_held', now);
      if (sent.length >= MAILS_A_DAY.sign_in_held) return false;
      await tx.accountMail.create({
        data: { userId: user.id, kind: 'sign_in_held', at: new Date(now) },
      });
      return true;
    });
    if (told) this.mail.sendSignInsHeldNotice(email, storedLocale(user.locale));
  }
}
