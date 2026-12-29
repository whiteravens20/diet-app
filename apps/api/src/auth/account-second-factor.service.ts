// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { createHash, randomBytes } from 'node:crypto';
import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import {
  type RecoveryCodes,
  type SecondFactorChallenge,
  type SecondFactorConfirmRequest,
  type SecondFactorProofRequest,
  type SecondFactorSetup,
  type SecondFactorSetupRequest,
  type SecondFactorSignInRequest,
  type SecondFactorState,
} from '@diet-app/shared';
import { holdAccount } from '../common/hold.js';
import { storedLocale } from '../common/stored-settings.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AccountEmail } from './account-email.js';
import { CurrentPasswords } from './current-passwords.js';
import { alreadyOn, notOn, SecondFactors, wrongCode } from './second-factors.js';
import { holdShown, type ShownAccount } from './shown-account.js';

/** How long an account has for its code once its password was right. */
const CHALLENGE_SECONDS = 5 * 60;

/** As much of an account as its second factor needs. */
interface Holder {
  id: string;
  emailEncrypted: string;
  locale: string;
}

/** What changes or ends an account with a second factor was asked without a code. */
const codeRequired = (): UnauthorizedException =>
  new UnauthorizedException({
    error: 'SECOND_FACTOR_CODE_REQUIRED',
    message:
      'This account has two-step sign-in on: enter the code from your authenticator app, or a recovery code, as well.',
  });

const noSuchChallenge = (): UnauthorizedException =>
  new UnauthorizedException({
    error: 'INVALID_SIGN_IN_CHALLENGE',
    message:
      'This sign-in took too long or was finished already. Sign in with your password again.',
  });

/**
 * The second factor of an account: setting it up, signing in with it, and
 * taking it away again.
 *
 * Setting one up and taking it away are for the holder of the account, who
 * shows the password again; taking it away takes a code as well. A password
 * that was reset by mail leaves the factor where it is: whoever reads the
 * mailbox does not hold the app. The holder who lost the app and the recovery
 * codes turns to the operator of the instance.
 */
@Injectable()
export class AccountSecondFactor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly factors: SecondFactors,
    private readonly currentPasswords: CurrentPasswords,
    private readonly emails: AccountEmail,
    private readonly mail: MailService,
  ) {}

  state(userId: string): Promise<SecondFactorState> {
    return this.factors.stateOf(userId);
  }

  isOn(userId: string): Promise<boolean> {
    return this.factors.has({ userId });
  }

  /** A secret to set an authenticator app up with. */
  async propose(userId: string, dto: SecondFactorSetupRequest): Promise<SecondFactorSetup> {
    const holder = await this.holderOf(userId, dto.currentPassword);
    if (await this.isOn(userId)) throw alreadyOn();
    return this.factors.propose({ userId }, this.addressOf(holder));
  }

  /**
   * The first code from the app: from now on signing in takes one. The
   * session that set it up has shown the code and goes on; every other
   * session of the account ends, because it began with a password alone.
   */
  async begin(
    userId: string,
    sessionId: string,
    dto: SecondFactorConfirmRequest,
  ): Promise<RecoveryCodes> {
    const now = new Date();
    const recoveryCodes = await this.factors.begin(
      { userId },
      dto.enrolment,
      dto.code,
      async (tx) => {
        // The account is held first, as whatever ends sessions holds it: a refresh under way has then left its next token.
        await holdAccount(tx, userId);
        await tx.refreshToken.updateMany({
          where: { userId, familyId: sessionId },
          data: { secondFactorAt: now },
        });
        await tx.refreshToken.updateMany({
          where: { userId, familyId: { not: sessionId }, revokedAt: null },
          data: { revokedAt: now },
        });
      },
    );
    const holder = await this.prisma.user.findUnique({ where: { id: userId } });
    if (holder)
      this.mail.sendSecondFactorOnNotice(this.addressOf(holder), storedLocale(holder.locale));
    return { recoveryCodes };
  }

  /** Switch the second factor off: signing in takes the password alone again. */
  async end(userId: string, dto: SecondFactorProofRequest): Promise<void> {
    const holder = await this.holderOf(userId, dto.currentPassword);
    await this.prove(holder, dto.code, notOn);
    await this.factors.remove({ userId });
    this.mail.sendSecondFactorOffNotice(
      this.addressOf(holder),
      'holder',
      storedLocale(holder.locale),
    );
  }

  /** New recovery codes in the place of the ones the account had. */
  async newRecoveryCodes(userId: string, dto: SecondFactorProofRequest): Promise<RecoveryCodes> {
    const holder = await this.holderOf(userId, dto.currentPassword);
    await this.prove(holder, dto.code, notOn);
    const recoveryCodes = await this.factors.replaceRecoveryCodes(userId);
    if (!recoveryCodes) throw notOn();
    return { recoveryCodes };
  }

  /**
   * The operator takes the second factor off the account of an address,
   * for a holder who lost the app and the recovery codes. The account is
   * told, at the address it has.
   */
  async removeFor(address: string): Promise<void> {
    const holder = await this.prisma.user.findUnique({
      where: { emailIndex: this.emails.indexOf(this.emails.normalise(address)) },
    });
    if (!holder || !(await this.factors.remove({ userId: holder.id }))) {
      throw new NotFoundException({
        error: 'SECOND_FACTOR_NOT_FOUND',
        message: 'No account with that address has a second factor.',
      });
    }
    this.mail.sendSecondFactorOffNotice(
      this.addressOf(holder),
      'operator',
      storedLocale(holder.locale),
    );
  }

  /**
   * What an account with a second factor gets for its password: not a
   * session, but the right to try a code, for a few minutes.
   */
  async challenge(holder: ShownAccount): Promise<SecondFactorChallenge> {
    const challenge = randomBytes(32).toString('hex');
    await this.prisma.$transaction(async (tx) => {
      await holdShown(tx, holder);
      await tx.signInChallenge.create({
        data: {
          userId: holder.id,
          tokenHash: sha256(challenge),
          expiresAt: new Date(Date.now() + CHALLENGE_SECONDS * 1000),
        },
      });
    });
    return { secondFactor: { challenge, expiresIn: CHALLENGE_SECONDS } };
  }

  /**
   * The second step of signing in. Returns the account that has now shown
   * both its password and a code. A wrong code leaves the challenge good for
   * another try; a right one uses it up.
   */
  async answer(dto: SecondFactorSignInRequest) {
    const challenge = await this.prisma.signInChallenge.findUnique({
      where: { tokenHash: sha256(dto.challenge) },
      include: { user: true },
    });
    if (!challenge || challenge.usedAt || challenge.expiresAt.getTime() < Date.now())
      throw noSuchChallenge();
    // An account that switched its factor off meanwhile signs in with its password.
    await this.prove(challenge.user, dto.code, noSuchChallenge);
    const used = await this.prisma.signInChallenge.updateMany({
      where: { id: challenge.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (used.count !== 1) throw noSuchChallenge();
    return challenge.user;
  }

  /** Remove the challenges nobody can answer any more. Returns how many were removed. */
  async prune(): Promise<number> {
    return (
      await this.prisma.signInChallenge.deleteMany({
        where: { OR: [{ usedAt: { not: null } }, { expiresAt: { lt: new Date() } }] },
      })
    ).count;
  }

  /**
   * For what changes or ends the account of `holder`, who has shown its password: with the second factor on, a code as
   * well, checked as the sign-in's second step checks one (its waits and its guard against a code used twice
   * included); without the factor, nothing more. 401 `SECOND_FACTOR_CODE_REQUIRED` where the code is missing.
   */
  async proveFactor(holder: Holder, code: string | undefined): Promise<void> {
    if (!(await this.factors.has({ userId: holder.id }))) return;
    if (code === undefined) throw codeRequired();
    await this.prove(holder, code, codeRequired);
  }

  /** Pass with a code for the second factor of `holder`, or throw: `none` where the account has no second factor. */
  private async prove(holder: Holder, code: string, none: () => Error): Promise<void> {
    const check = await this.factors.check({ userId: holder.id }, code);
    if (check === null) throw none();
    const locale = storedLocale(holder.locale);
    if (!check.accepted) {
      // Whoever got this far knows the password. If it is not the holder, the holder should hear of it.
      if (check.nowWaits) this.mail.sendSecondFactorFailedNotice(this.addressOf(holder), locale);
      throw wrongCode();
    }
    if (check.by === 'recovery-code') {
      this.mail.sendRecoveryCodeUsedNotice(
        this.addressOf(holder),
        await this.factors.recoveryCodesLeft(holder.id),
        locale,
      );
    }
  }

  /** The account, for whoever shows its password: wrong ones are counted for the account (`CurrentPasswords`). */
  private async holderOf(userId: string, password: string) {
    const holder = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!holder)
      throw new NotFoundException({ error: 'USER_NOT_FOUND', message: 'Account not found.' });
    await this.currentPasswords.prove(holder, password);
    return holder;
  }

  private addressOf(holder: Holder): string {
    return this.emails.open(holder.emailEncrypted, holder.id);
  }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
