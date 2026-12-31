// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  LoginRequest,
  PasswordResetConfirm,
  PasswordResetRequest,
  RegisterRequest,
  SecondFactorChallenge,
  SecondFactorSignInRequest,
} from '@diet-app/shared';
import type { Locale } from '@diet-app/shared';
import { deriveKey } from '../common/crypto.js';
import { holdAccount } from '../common/hold.js';
import { storedLocale } from '../common/stored-settings.js';
import { Passwords } from '../common/passwords.js';
import { isUniqueViolation } from '../common/prisma-errors.js';
import type { Env } from '../config/env.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ResetSenders } from '../rate-limit/reset-senders.js';
import { AccountEmail } from './account-email.js';
import {
  MAILS_A_DAY,
  mailsOfTheDay,
  secondsUntilAPlace,
  verificationWait,
} from './account-mails.js';
import { AccountSecondFactor } from './account-second-factor.service.js';
import { hashOfLink, retirePending } from './one-time-links.js';
import { type OpenedSession, SessionsService } from './sessions.service.js';
import { wrongCredentials } from './shown-account.js';
import { TurnstileService } from './turnstile.service.js';

/** A link with less time left than this is not sent again: a new one is made. */
const VERIFICATION_LINK_WORTH_SENDING_MS = 10 * 60_000;

@Injectable()
export class AuthService {
  private readonly linkKey: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly turnstile: TurnstileService,
    private readonly mail: MailService,
    private readonly emails: AccountEmail,
    private readonly sessions: SessionsService,
    private readonly passwords: Passwords,
    private readonly secondFactor: AccountSecondFactor,
    private readonly resetSenders: ResetSenders,
  ) {
    this.linkKey = deriveKey(
      this.config.get('DATA_ENCRYPTION_SECRET', { infer: true }),
      'verification-link',
    );
  }

  async register(
    dto: RegisterRequest,
    locale: Locale = 'en',
    openedFrom: string | null = null,
  ): Promise<OpenedSession> {
    await this.assertHuman(dto.turnstileToken);
    const email = this.emails.normalise(dto.email);
    const emailIndex = this.emails.indexOf(email);

    const existing = await this.prisma.user.findUnique({ where: { emailIndex } });
    if (existing) throw emailTaken();

    const passwordHash = await this.passwords.hash(dto.password);
    // The id is chosen here: the address is sealed for the account it belongs to.
    const id = randomUUID();
    const user = await this.prisma.user
      .create({
        data: {
          id,
          emailIndex,
          emailEncrypted: this.emails.seal(email, id),
          passwordHash,
          displayName: dto.displayName,
          // The language the account signed up in is its own from the start: its mails go out in it, and
          // the web puts it on every browser the account signs in on.
          locale,
          localeChosen: true,
          // With mail configured the address must be confirmed via an emailed
          // link; without it there's nothing to verify against, so the account is
          // trusted-verified immediately ("od ręki").
          emailVerified: !this.mail.enabled,
        },
      })
      // Two registrations of one address can both pass the check above. The
      // unique index decides, and the one that loses gets the usual answer.
      .catch(rethrowAsEmailTaken);
    if (this.mail.enabled) {
      // The first of the day's verification mails (`MAILS_A_DAY`).
      await this.prisma.accountMail.create({ data: { userId: user.id, kind: 'verification' } });
      await this.sendVerificationEmail(user.id, email, locale);
    }
    return this.sessions.open(user, email, openedFrom);
  }

  /**
   * Mails the link that confirms the address of an account. While the link
   * the account was sent before is good for a while yet, the same one goes
   * out again: every mail the account holds then leads to the same place,
   * and asking again leaves no pile of valid links behind. Otherwise a new
   * link is made, and the ones before stop working.
   */
  async sendVerificationEmail(userId: string, email: string, locale: Locale): Promise<void> {
    const now = Date.now();
    const latest = await this.prisma.emailVerificationToken.findFirst({
      where: { userId, usedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    // A link made before links could be sent again holds a token nobody can work out from the row.
    const sameAgain =
      latest &&
      latest.expiresAt.getTime() - now > VERIFICATION_LINK_WORTH_SENDING_MS &&
      hashOfLink(this.verificationToken(latest.id)) === latest.tokenHash;
    let id: string;
    if (sameAgain) {
      id = latest.id;
      await this.prisma.emailVerificationToken.update({
        where: { id },
        data: { lastSentAt: new Date(now) },
      });
    } else {
      id = randomUUID();
      await this.prisma.$transaction([
        this.prisma.emailVerificationToken.updateMany({
          where: { userId, usedAt: null },
          data: { usedAt: new Date(now) },
        }),
        this.prisma.emailVerificationToken.create({
          data: {
            id,
            userId,
            tokenHash: hashOfLink(this.verificationToken(id)),
            expiresAt: new Date(now + 3_600_000),
          },
        }),
      ]);
    }
    const link = `${this.config.get('APP_URL', { infer: true })}/verify-email?token=${this.verificationToken(id)}`;
    this.mail.sendEmailVerification(email, link, locale);
  }

  /**
   * The same for an account that asks for the mail again: five a day in all,
   * the sign-up's among them, and each a longer wait after the last than the
   * one before (`verificationWait`). The mail may be on its way, and an
   * account that was registered with somebody else's address is no way to
   * fill their mailbox.
   */
  async resendVerificationEmail(userId: string, email: string, locale: Locale): Promise<void> {
    const now = Date.now();
    await this.prisma.$transaction(async (tx) => {
      await holdAccount(tx, userId);
      const sent = await mailsOfTheDay(tx, userId, 'verification', now);
      if (sent.length >= MAILS_A_DAY.verification) {
        const seconds = secondsUntilAPlace(sent, now);
        throw new HttpException(
          {
            error: 'VERIFICATION_DAILY_LIMIT',
            message: `${MAILS_A_DAY.verification} verification mails went to this address in the last day. Ask again in ${Math.ceil(seconds / 3600)} hours.`,
            retryAfterSeconds: seconds,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      const latest = await tx.emailVerificationToken.findFirst({
        where: { userId, usedAt: null },
        orderBy: { lastSentAt: 'desc' },
      });
      const wait = latest ? latest.lastSentAt.getTime() + verificationWait(sent.length) - now : 0;
      if (wait > 0) {
        const seconds = Math.ceil(wait / 1000);
        throw new HttpException(
          {
            error: 'VERIFICATION_SENT_RECENTLY',
            message: `A verification mail was sent a moment ago. Ask again in ${seconds} seconds.`,
            retryAfterSeconds: seconds,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      await tx.accountMail.create({ data: { userId, kind: 'verification', at: new Date(now) } });
    });
    await this.sendVerificationEmail(userId, email, locale);
  }

  /**
   * The token of a verification link, worked out from the id of its row with
   * a key of the application's. The row holds only its hash, as for every
   * link, and the same link can still be sent a second time.
   */
  private verificationToken(id: string): string {
    return createHmac('sha256', Buffer.from(this.linkKey, 'hex'))
      .update(`email-verification:${id}`)
      .digest('hex');
  }

  /**
   * The password of an account: for a session, or, where the account has a
   * second factor, for the challenge of the second step.
   */
  async login(
    dto: LoginRequest,
    openedFrom: string | null = null,
  ): Promise<OpenedSession | SecondFactorChallenge> {
    await this.assertHuman(dto.turnstileToken);
    return this.signIn(this.emails.normalise(dto.email), dto.password, openedFrom);
  }

  private async signIn(
    email: string,
    password: string,
    openedFrom: string | null,
  ): Promise<OpenedSession | SecondFactorChallenge> {
    const user = await this.prisma.user.findUnique({
      where: { emailIndex: this.emails.indexOf(email) },
    });
    // The check is made for an account that does not exist too, so that the answer takes as long.
    const ok = await this.passwords.matches(password, user?.passwordHash);
    if (!user || !ok) throw wrongCredentials();
    if (this.passwords.isOfAnotherCost(user.passwordHash)) {
      const passwordHash = await this.passwords.hash(password);
      const { count } = await this.prisma.user.updateMany({
        where: { id: user.id, passwordHash: user.passwordHash },
        data: { passwordHash },
      });
      // Another sign-in did the same a moment ago, or the password was changed: the account is looked at as it is now.
      if (count === 0) return this.signIn(email, password, openedFrom);
      user.passwordHash = passwordHash;
    }
    if (await this.secondFactor.isOn(user.id)) return this.secondFactor.challenge(user);
    return this.sessions.open(user, email, openedFrom);
  }

  /** The second step: a code for the challenge the password was answered with. */
  async finishLogin(
    dto: SecondFactorSignInRequest,
    openedFrom: string | null = null,
  ): Promise<OpenedSession> {
    const user = await this.secondFactor.answer(dto);
    return this.sessions.open(user, this.emails.open(user.emailEncrypted, user.id), openedFrom, {
      secondFactor: true,
    });
  }

  /**
   * Never reveals whether the address has an account: not by what it
   * answers, and not by how long it takes. Whether there is an account is
   * looked up after the answer, with everything that follows from it.
   * `sender`: the address the request came from, which is given five of the
   * account's twenty mails a day (`ResetSenders`).
   */
  async requestPasswordReset(dto: PasswordResetRequest, sender: string | undefined): Promise<void> {
    await this.assertHuman(dto.turnstileToken);
    const email = this.emails.normalise(dto.email);
    this.mail.later('password reset', () => this.sendResetLink(email, sender));
  }

  /**
   * Make a reset link for the account of `email`, if there is one, and mail
   * it; unless the day has no place for it, when nothing changes and nothing
   * goes out, and the links mailed before keep working.
   */
  private async sendResetLink(email: string, sender: string | undefined): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { emailIndex: this.emails.indexOf(email) },
    });
    if (!user) return;

    const raw = randomBytes(32).toString('hex');
    const now = Date.now();
    const made = await this.prisma.$transaction(async (tx) => {
      await holdAccount(tx, user.id);
      const sent = await mailsOfTheDay(tx, user.id, 'password_reset', now);
      if (sent.length >= MAILS_A_DAY.password_reset || !this.resetSenders.take(user.id, sender))
        return false;
      await tx.accountMail.create({
        data: { userId: user.id, kind: 'password_reset', at: new Date(now) },
      });
      // One link at a time: asking again makes the earlier one stop working.
      await tx.passwordResetToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date(now) },
      });
      await tx.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: hashOfLink(raw),
          expiresAt: new Date(now + 3_600_000), // 1 hour
        },
      });
      return true;
    });
    if (!made) return;
    const link = `${this.config.get('APP_URL', { infer: true })}/reset-password?token=${raw}`;
    // Emails the link when SMTP is configured. Without SMTP, MailService logs
    // it outside production only. Use the user's stored locale.
    this.mail.sendPasswordReset(email, link, storedLocale(user.locale));
  }

  /** Confirms an email address from a verification link. */
  async verifyEmail(rawToken: string): Promise<void> {
    const token = await this.prisma.emailVerificationToken.findUnique({
      where: { tokenHash: hashOfLink(rawToken) },
    });
    const invalid = () =>
      new BadRequestException({
        error: 'INVALID_VERIFICATION_TOKEN',
        message: 'Verification link is invalid or expired.',
      });
    if (!token || token.usedAt || token.expiresAt < new Date()) throw invalid();
    await this.prisma.$transaction(async (tx) => {
      if (!(await usedNow(tx.emailVerificationToken, token.id))) throw invalid();
      await tx.user.update({ where: { id: token.userId }, data: { emailVerified: true } });
    });
  }

  /**
   * Confirms a pending email change from the link sent to the *new* address.
   * Re-checks the new address is still free, promotes it onto the User (marking
   * it verified), and revokes active sessions so the next sign-in uses the new
   * identity.
   */
  async confirmEmailChange(rawToken: string): Promise<void> {
    const token = await this.prisma.emailChangeToken.findUnique({
      where: { tokenHash: hashOfLink(rawToken) },
    });
    const invalid = () =>
      new BadRequestException({
        error: 'INVALID_EMAIL_CHANGE_TOKEN',
        message: 'Email-change link is invalid or expired.',
      });
    if (!token || token.usedAt || token.expiresAt < new Date()) throw invalid();
    const clash = await this.prisma.user.findUnique({ where: { emailIndex: token.newEmailIndex } });
    if (clash && clash.id !== token.userId) throw emailTaken();
    const account = await this.prisma.user.findUniqueOrThrow({
      where: { id: token.userId },
      select: { emailEncrypted: true, locale: true },
    });
    const newEmail = this.emails.openPending(token.newEmailEncrypted, token.userId);
    await this.prisma
      .$transaction(async (tx) => {
        if (!(await usedNow(tx.emailChangeToken, token.id))) throw invalid();
        await tx.user.update({
          where: { id: token.userId },
          data: {
            // Sealed anew: as the address of the account, no longer as one it asked for.
            emailEncrypted: this.emails.seal(newEmail, token.userId),
            emailIndex: token.newEmailIndex,
            emailVerified: true,
          },
        });
        await tx.refreshToken.updateMany({
          where: { userId: token.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await retirePending(tx, token.userId, { addressToo: true });
      })
      // Someone registered the address after the check above.
      .catch(rethrowAsEmailTaken);
    // The address the account had is told that it has another.
    this.mail.sendEmailChangedNotice(
      this.emails.open(account.emailEncrypted, token.userId),
      newEmail,
      storedLocale(account.locale),
    );
  }

  async confirmPasswordReset(dto: PasswordResetConfirm): Promise<void> {
    const token = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: hashOfLink(dto.token) },
    });
    const invalid = () =>
      new BadRequestException({
        error: 'INVALID_RESET_TOKEN',
        message: 'Reset link is invalid or expired.',
      });
    if (!token || token.usedAt || token.expiresAt < new Date()) throw invalid();
    const passwordHash = await this.passwords.hash(dto.password);
    await this.prisma.$transaction(async (tx) => {
      if (!(await usedNow(tx.passwordResetToken, token.id))) throw invalid();
      await tx.user.update({ where: { id: token.userId }, data: { passwordHash } });
      // Invalidate every active session.
      await tx.refreshToken.updateMany({
        where: { userId: token.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await retirePending(tx, token.userId);
    });
    // As after a change by its holder: the account is told that its password is another now.
    const account = await this.prisma.user.findUnique({
      where: { id: token.userId },
      select: { emailEncrypted: true, locale: true },
    });
    if (account)
      this.mail.sendPasswordChangedNotice(
        this.emails.open(account.emailEncrypted, token.userId),
        storedLocale(account.locale),
      );
  }

  private async assertHuman(token: string | undefined): Promise<void> {
    if (!(await this.turnstile.verify(token))) {
      throw new BadRequestException({
        error: 'TURNSTILE_FAILED',
        message: 'Anti-abuse check failed.',
      });
    }
  }
}

/**
 * Use a link, for the one request that may: true when this call marked it
 * used, false when another had by then. Two requests that follow one link at
 * the same moment both find it unused when they look it up; only one of them
 * gets to mark it.
 */
async function usedNow(
  links: {
    updateMany(args: {
      where: { id: string; usedAt: null };
      data: { usedAt: Date };
    }): Promise<{ count: number }>;
  },
  id: string,
): Promise<boolean> {
  return (
    (await links.updateMany({ where: { id, usedAt: null }, data: { usedAt: new Date() } }))
      .count === 1
  );
}

function emailTaken(): ConflictException {
  return new ConflictException({ error: 'EMAIL_TAKEN', message: 'Email already registered.' });
}

/** Turns the unique index refusing an address into the answer a client expects. */
function rethrowAsEmailTaken(error: unknown): never {
  throw isUniqueViolation(error) ? emailTaken() : error;
}
