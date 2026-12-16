// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  TimeZone,
  type ChangeEmailRequest,
  type ChangePasswordRequest,
  type DeleteAccountRequest,
  type SessionUser,
  type UpdateUserSettings,
} from '@diet-app/shared';
import { holdAccount } from '../common/hold.js';
import { Passwords } from '../common/passwords.js';
import {
  storedAiMode,
  storedLocale,
  storedPalette,
  storedTheme,
  storedWeightUnit,
} from '../common/stored-settings.js';
import type { Env } from '../config/env.js';
import { adminAccessOf, carryUsageOfAccount } from '../ai/ai-quota.service.js';
import { AccountEmail } from '../auth/account-email.js';
import { AccountSecondFactor } from '../auth/account-second-factor.service.js';
import { CurrentPasswords } from '../auth/current-passwords.js';
import { MAILS_A_DAY, mailsOfTheDay, secondsUntilAPlace } from '../auth/account-mails.js';
import { AuthService } from '../auth/auth.service.js';
import { hashOfLink, retirePendingLinks } from '../auth/one-time-links.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { removePersonalRecipesOf } from '../recipes/personal-recipes.service.js';

/**
 * `users` covers the account-mutation surface that auth doesn't: reading the
 * current session user (including locale/theme), patching settings, rotating
 * password (with current-password proof), and hard-deleting the account.
 *
 * Auth-flow concerns (login, refresh, password-reset link) stay in `auth/`.
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly mail: MailService,
    private readonly auth: AuthService,
    private readonly emails: AccountEmail,
    private readonly passwords: Passwords,
    private readonly secondFactor: AccountSecondFactor,
    private readonly currentPasswords: CurrentPasswords,
  ) {}

  async getMe(userId: string): Promise<SessionUser> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user)
      throw new NotFoundException({ error: 'USER_NOT_FOUND', message: 'Account not found.' });
    return this.toSessionUser(user);
  }

  async updateSettings(userId: string, dto: UpdateUserSettings): Promise<SessionUser> {
    // The request passed the contract on its way in: what is left to say is that it names nothing.
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException({ error: 'EMPTY_UPDATE', message: 'Nothing to update.' });
    }
    // Flipping to `byok` with zero enabled provider configs would silently
    // produce an empty failover chain and every AI feature would fall back to
    // deterministic — the user would think they enabled AI but nothing
    // happens. Reject the flip and tell the UI to point at the providers card.
    if (dto.aiMode === 'byok') {
      const enabled = await this.prisma.aiProviderConfig.count({
        where: { userId, enabled: true },
      });
      if (enabled === 0) {
        throw new BadRequestException({
          error: 'BYOK_NO_PROVIDER',
          message: 'Add at least one provider key before switching to bring-your-own.',
        });
      }
    }
    // The operator's provider is for the accounts the operator lets use it.
    if (dto.aiMode === 'admin') {
      const account = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { emailVerified: true, operatorAiApprovedAt: true },
      });
      if (
        account &&
        adminAccessOf(this.config.get('AI_ADMIN_ACCESS', { infer: true }), account) !== 'granted'
      ) {
        throw new ForbiddenException({
          error: 'AI_NOT_PERMITTED',
          message: "This instance's AI is not open to this account.",
        });
      }
    }
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(dto.displayName !== undefined ? { displayName: dto.displayName } : {}),
        ...(dto.locale !== undefined ? { locale: dto.locale, localeChosen: true } : {}),
        ...(dto.theme !== undefined ? { theme: dto.theme } : {}),
        ...(dto.palette !== undefined ? { palette: dto.palette } : {}),
        ...(dto.aiMode !== undefined ? { aiMode: dto.aiMode } : {}),
        ...(dto.weightUnit !== undefined ? { weightUnit: dto.weightUnit } : {}),
        ...(dto.timeZone !== undefined ? { timeZone: dto.timeZone } : {}),
      },
    });
    return this.toSessionUser(user);
  }

  /**
   * The account, for whoever gave the password it has, and with the second factor on a code as well: what changes or
   * ends an account asks for them again.
   */
  private async holder(userId: string, proof: { currentPassword: string; code?: string }) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user)
      throw new NotFoundException({ error: 'USER_NOT_FOUND', message: 'Account not found.' });
    // Wrong ones are counted for the account, and its tries wait after the fifth in a row.
    await this.currentPasswords.prove(user, proof.currentPassword);
    await this.secondFactor.proveFactor(user, proof.code);
    return user;
  }

  async changePassword(userId: string, dto: ChangePasswordRequest): Promise<void> {
    const user = await this.holder(userId, dto);
    const passwordHash = await this.passwords.hash(dto.newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash } });
      // Invalidate every active session so the rotation actually forces a re-login
      // everywhere the credentials might be cached.
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await retirePendingLinks(tx, userId);
    });
    if (this.mail.enabled) {
      this.mail.sendPasswordChangedNotice(
        this.emails.open(user.emailEncrypted, user.id),
        storedLocale(user.locale),
      );
    }
  }

  /**
   * Requests an email change. Only available when SMTP is configured (the one
   * email action gated entirely on mail): a confirmation link is sent to the
   * NEW address and the change only lands once that link is followed
   * (`AuthService.confirmEmailChange`). Three asks a day: each mails a new
   * address that may be anybody's, and one refused for an address that has an
   * account tells whether it has one.
   */
  async requestEmailChange(userId: string, dto: ChangeEmailRequest): Promise<void> {
    if (!this.mail.enabled) {
      throw new BadRequestException({
        error: 'EMAIL_CHANGE_REQUIRES_SMTP',
        message: 'Changing your email requires the operator to configure SMTP.',
      });
    }
    const user = await this.holder(userId, dto);
    const newEmail = this.emails.normalise(dto.newEmail);
    const newEmailIndex = this.emails.indexOf(newEmail);

    const raw = randomBytes(32).toString('hex');
    const now = Date.now();
    const taken = await this.prisma.$transaction(async (tx) => {
      await holdAccount(tx, userId);
      const asked = await mailsOfTheDay(tx, userId, 'address_change', now);
      if (asked.length >= MAILS_A_DAY.address_change) {
        const seconds = secondsUntilAPlace(asked, now);
        throw new HttpException(
          {
            error: 'EMAIL_CHANGE_DAILY_LIMIT',
            message: `This account asked for another address ${MAILS_A_DAY.address_change} times in the last day. Ask again in ${Math.ceil(seconds / 3600)} hours.`,
            retryAfterSeconds: seconds,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      // Counted before the address is looked up: a refusal below uses up its place too.
      await tx.accountMail.create({ data: { userId, kind: 'address_change', at: new Date(now) } });
      // Covers both "already in use by someone else" and "this is already your
      // address" — either way there's nothing to change.
      if (await tx.user.findUnique({ where: { emailIndex: newEmailIndex } })) return true;
      // One link at a time: asking again makes the earlier one stop working.
      await tx.emailChangeToken.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: new Date(now) },
      });
      await tx.emailChangeToken.create({
        data: {
          userId,
          newEmailEncrypted: this.emails.sealPending(newEmail, userId),
          newEmailIndex,
          tokenHash: hashOfLink(raw),
          expiresAt: new Date(now + 3_600_000),
        },
      });
      return false;
    });
    if (taken)
      throw new BadRequestException({ error: 'EMAIL_TAKEN', message: 'Email already registered.' });
    const link = `${this.config.get('APP_URL', { infer: true })}/confirm-email-change?token=${raw}`;
    const locale = storedLocale(user.locale);
    this.mail.sendEmailChange(newEmail, link, locale);
    // The address the account has is told: its holder may not be who asked.
    this.mail.sendEmailChangeRequestedNotice(
      this.emails.open(user.emailEncrypted, user.id),
      newEmail,
      locale,
    );
  }

  /** Re-sends the verification email for a logged-in, still-unverified user. */
  async resendVerification(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user)
      throw new NotFoundException({ error: 'USER_NOT_FOUND', message: 'Account not found.' });
    if (user.emailVerified) {
      throw new BadRequestException({
        error: 'EMAIL_ALREADY_VERIFIED',
        message: 'This email address is already verified.',
      });
    }
    await this.auth.resendVerificationEmail(
      userId,
      this.emails.open(user.emailEncrypted, user.id),
      storedLocale(user.locale),
    );
  }

  async deleteAccount(userId: string, dto: DeleteAccountRequest): Promise<void> {
    await this.holder(userId, dto);
    // Everything the account owns goes, in one transaction and in this order:
    // what holds a recipe before the recipes, and the account last.
    await this.prisma.$transaction(
      async (tx) => {
        const ofTheAccount = { profile: { userId } };
        // Plans, with their days, meals and shopping lists.
        await tx.mealPlan.deleteMany({ where: ofTheAccount });
        await tx.favorite.deleteMany({ where: ofTheAccount });
        await tx.favoriteSet.deleteMany({ where: ofTheAccount });
        // Its own recipes, and what the curation queue holds of them.
        await removePersonalRecipesOf(tx, userId);
        // The record of its AI calls; what they count for stays, without the account.
        await carryUsageOfAccount(
          tx,
          userId,
          this.config.get('AI_ADMIN_NEW_ACCOUNT_DAYS', { infer: true }),
        );
        // With the account itself: its profiles (their weights, notifications,
        // preferences and pantry), its provider keys and every token of it.
        await tx.user.delete({ where: { id: userId } });
      },
      { timeout: 30_000 },
    );
  }

  private toSessionUser(user: {
    id: string;
    emailEncrypted: string;
    displayName: string;
    role: 'user' | 'admin';
    emailVerified: boolean;
    locale: string;
    localeChosen: boolean;
    theme: string;
    palette: string;
    aiMode: string;
    weightUnit: string | null;
    timeZone: string | null;
  }): SessionUser {
    return {
      id: user.id,
      email: this.emails.open(user.emailEncrypted, user.id),
      displayName: user.displayName,
      role: user.role,
      emailVerified: user.emailVerified,
      locale: storedLocale(user.locale),
      localeChosen: user.localeChosen,
      theme: storedTheme(user.theme),
      palette: storedPalette(user.palette),
      aiMode: storedAiMode(user.aiMode),
      weightUnit: storedWeightUnit(user.weightUnit),
      timeZone: storedTimeZone(user.timeZone),
    };
  }
}

/** A time zone as it was kept, which this runtime knows; null for one it does not (or for none). */
function storedTimeZone(zone: string | null): string | null {
  return zone !== null && TimeZone.safeParse(zone).success ? zone : null;
}
