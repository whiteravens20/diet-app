// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { Prisma } from '@prisma/client';
import { type AccountSession, type AuthResponse, MAX_OPEN_SESSIONS } from '@diet-app/shared';
import { deriveKey } from '../common/crypto.js';
import { holdAccount } from '../common/hold.js';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AccountEmail } from './account-email.js';
import { holdShown, type ShownAccount, wrongCredentials } from './shown-account.js';
import { ACCOUNT_AUDIENCE, TOKEN_ALGORITHM } from './token-kinds.js';

/** The account a session is of, as far as its answer shows it. */
export interface SessionAccount {
  id: string;
  displayName: string;
  role: 'user' | 'admin';
  emailVerified: boolean;
}

/**
 * A session as this service hands it out: always with its refresh token.
 * Whether that reaches the client in the answer or in a cookie is for
 * whoever answers the request to say.
 */
export type OpenedSession = AuthResponse & { tokens: { refreshToken: string } };

/** What is done in the transaction of a refresh, for the session that goes on. */
type Alongside = (
  tx: Prisma.TransactionClient,
  session: { userId: string; sessionId: string },
) => Promise<void>;

/**
 * For this long after a refresh token was used, presenting it again is taken
 * for a second request of the same client (two tabs waking up together) and
 * not for a copy of it.
 */
const JUST_USED_MS = 10_000;

/**
 * For this long after a refresh token was used, the very request that used it is answered when it comes again: a phone
 * that lost its network before the answer came may be without one for a night.
 */
const ASKED_AGAIN_MS = 86_400_000;

/**
 * How many used tokens a session keeps to find out one presented a second
 * time: five hours of a client that refreshes a quarter-hour token. One older
 * than them is refused like any token the server does not know, and the session
 * goes on; without a bound, a session would keep a token for every refresh of
 * its ninety days.
 */
export const USED_TOKENS_KEPT = 20;

const refused = (): UnauthorizedException =>
  new UnauthorizedException({ error: 'INVALID_REFRESH', message: 'Refresh token rejected.' });
const justRefreshed = (): ConflictException =>
  new ConflictException({
    error: 'SESSION_JUST_REFRESHED',
    message: 'Another request refreshed this session a moment ago. Go on with what it was given.',
  });

/**
 * The sessions of accounts. A session begins when an account signs in and is
 * a chain of refresh tokens from then on: each is used once, for an access
 * token and the next refresh token. Nobody can guess a refresh token, and it
 * is kept as a hash.
 *
 * A token that is presented a second time was copied: by whoever presents it
 * now, or by whoever used it first. Nobody can tell which, so the session
 * ends for both, and the account signs in again. That is what makes a copied
 * token worth nothing once its owner has gone on, and what tells the owner
 * when somebody else went on in their place.
 *
 * Its owner presents it again too, where the answer with the next token was
 * lost on its way. What tells them apart is the key the request was sent with
 * (`Idempotency-Key`), which only the client that made it has: the next token
 * is worked out from the token and the key, so that the same request is given
 * the same one again, for a day and while nobody has gone on with it.
 */
@Injectable()
export class SessionsService {
  private readonly logger = new Logger('Sessions');
  private readonly nextTokenKey: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly emails: AccountEmail,
  ) {
    this.nextTokenKey = deriveKey(
      this.config.get('DATA_ENCRYPTION_SECRET', { infer: true }),
      'next-refresh-token',
    );
  }

  /**
   * Open a session for an account that has just proved who it is.
   * `secondFactor` says that it did so with the second step as well: the
   * session of an account that has a second factor counts only then.
   * `lastsSeconds` ends it sooner than a session of the instance ends.
   * None is opened where the account got another password or address since
   * `user` was read, or a second factor this sign-in has not shown.
   */
  async open(
    user: SessionAccount & ShownAccount,
    email: string,
    label: string | null = null,
    { secondFactor = false, lastsSeconds = Infinity } = {},
  ): Promise<OpenedSession> {
    const now = Date.now();
    const familyId = randomUUID();
    const familyExpiresAt = new Date(
      now + Math.min(this.config.get('JWT_SESSION_TTL', { infer: true }), lastsSeconds) * 1000,
    );
    const refreshToken = newToken();
    const expiresAt = this.tokenExpiry(now, familyExpiresAt);
    await this.prisma.$transaction(async (tx) => {
      await holdShown(tx, user);
      if (!secondFactor && (await tx.secondFactor.count({ where: { userId: user.id } })) > 0)
        throw wrongCredentials();
      await tx.refreshToken.create({
        data: {
          userId: user.id,
          tokenHash: sha256(refreshToken),
          familyId,
          familyExpiresAt,
          label,
          expiresAt,
          secondFactorAt: secondFactor ? new Date(now) : null,
        },
      });
      // The sessions past the most an account keeps open end, the ones used longest ago.
      await tx.$executeRaw`
        UPDATE "RefreshToken" SET "revokedAt" = NOW()
        WHERE "revokedAt" IS NULL AND "familyId" IN (
          SELECT "familyId" FROM "RefreshToken"
          WHERE "userId" = ${user.id} AND "rotatedAt" IS NULL AND "revokedAt" IS NULL
            AND "expiresAt" > NOW() AND "familyExpiresAt" > NOW()
          ORDER BY "createdAt" DESC OFFSET ${MAX_OPEN_SESSIONS})`;
    });
    return this.answer(user, email, { refreshToken, expiresAt, now }, familyId);
  }

  /**
   * Exchange a refresh token for the next pair of its session. `key` is the
   * one the request was sent with, or none: the same request sent again is
   * given the same next token. `alongside` is done in the same transaction,
   * with the account held: what it refuses leaves the token as it was, for
   * the client to go on with.
   */
  async refresh(
    refreshToken: string,
    key: string | null = null,
    alongside?: Alongside,
  ): Promise<OpenedSession> {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(refreshToken) },
      include: { user: { include: { secondFactor: { select: { id: true } } } } },
    });
    const now = Date.now();
    if (
      !stored ||
      stored.revokedAt ||
      stored.expiresAt.getTime() < now ||
      stored.familyExpiresAt.getTime() < now
    )
      throw refused();
    if (stored.user.secondFactor && !stored.secondFactorAt) throw refused();
    const next = key === null ? newToken() : this.nextToken(refreshToken, key);
    const goesOn = (expiresAt: Date): Promise<OpenedSession> =>
      this.answer(
        stored.user,
        this.emails.open(stored.user.emailEncrypted, stored.user.id),
        { refreshToken: next, expiresAt, now },
        stored.familyId,
      );
    const unusedYet = (): Promise<Date | null> => this.unusedUntil(next, stored, alongside);
    if (stored.rotatedAt) {
      const usedFor = now - stored.rotatedAt.getTime();
      const given = key !== null && usedFor <= ASKED_AGAIN_MS && (await unusedYet());
      if (given) return goesOn(given);
      if (usedFor <= JUST_USED_MS) throw justRefreshed();
      await this.close(stored.userId, { familyId: stored.familyId });
      this.logger.warn(
        `A refresh token of account ${stored.userId} was presented a second time: its session was ended.`,
      );
      throw refused();
    }

    const expiresAt = this.tokenExpiry(now, stored.familyExpiresAt);
    const claimed = await this.prisma.$transaction(async (tx) => {
      // The account is held before the token is taken, as whatever ends sessions holds it before it ends them: the token
      // of a session that was ended is refused here, or its next one is there to be ended as well.
      await holdAccount(tx, stored.userId);
      // Only one request gets to use a token, however many present it together. What it says of the second step is read
      // as it is now: the step may have been switched on in this session since the look.
      const [taken] = await tx.refreshToken.updateManyAndReturn({
        where: { id: stored.id, rotatedAt: null, revokedAt: null },
        data: { rotatedAt: new Date(now) },
        select: { secondFactorAt: true },
      });
      if (!taken) return false;
      await tx.refreshToken.create({
        data: {
          userId: stored.userId,
          tokenHash: sha256(next),
          familyId: stored.familyId,
          familyExpiresAt: stored.familyExpiresAt,
          label: stored.label,
          secondFactorAt: taken.secondFactorAt,
          expiresAt,
        },
      });
      // The session keeps its newest used tokens, to find one out that is presented again: an older one is refused, and the session goes on.
      await tx.$executeRaw`
        DELETE FROM "RefreshToken"
        WHERE "familyId" = ${stored.familyId} AND "rotatedAt" IS NOT NULL AND "id" NOT IN (
          SELECT "id" FROM "RefreshToken" WHERE "familyId" = ${stored.familyId} AND "rotatedAt" IS NOT NULL
          ORDER BY "rotatedAt" DESC LIMIT ${USED_TOKENS_KEPT})`;
      await alongside?.(tx, { userId: stored.userId, sessionId: stored.familyId });
      return true;
    });
    if (!claimed) {
      // Another request took the token between the look and the claim, this one's twin perhaps, or the session was ended.
      const given = key !== null && (await unusedYet());
      if (given) return goesOn(given);
      const again = await this.prisma.refreshToken.findUnique({
        where: { id: stored.id },
        select: { revokedAt: true },
      });
      throw again?.revokedAt ? refused() : justRefreshed();
    }
    return goesOn(expiresAt);
  }

  /** The token that comes after `refreshToken` for a request sent with `key`: worked out, so that the request sent again is given the same. */
  private nextToken(refreshToken: string, key: string): string {
    return createHmac('sha384', Buffer.from(this.nextTokenKey, 'hex'))
      .update(`${refreshToken}:${key}`)
      .digest('hex');
  }

  /**
   * Until when `next` is good, where a request was given it in the place of `used` and nobody has gone on with it yet;
   * null otherwise. `alongside` is done for the request that is given it again.
   */
  private unusedUntil(
    next: string,
    used: { userId: string; familyId: string },
    alongside?: Alongside,
  ): Promise<Date | null> {
    return this.prisma.$transaction(async (tx) => {
      await holdAccount(tx, used.userId);
      const given = await tx.refreshToken.findFirst({
        where: {
          tokenHash: sha256(next),
          rotatedAt: null,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { expiresAt: true },
      });
      if (!given) return null;
      await alongside?.(tx, { userId: used.userId, sessionId: used.familyId });
      return given.expiresAt;
    });
  }

  /** End the session a refresh token belongs to, with every token it ever had. */
  async end(refreshToken: string): Promise<void> {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(refreshToken) },
      select: { userId: true, familyId: true },
    });
    if (stored) await this.close(stored.userId, { familyId: stored.familyId });
  }

  /**
   * Whether a session of an account is open: begun, not ended, and not past
   * its longest. An access token is good for as long as its session is, and
   * no longer: signing out, a new password, or a refresh token that turned up
   * twice ends what the access tokens of that session can do at once, and an
   * account that was deleted has no session.
   *
   * Where the account has a second factor, the session must have passed it:
   * one that began with the password alone is no session of that account,
   * however it came to be.
   */
  async isOpen(userId: string, sessionId: string): Promise<boolean> {
    const token = await this.prisma.refreshToken.findFirst({
      where: {
        familyId: sessionId,
        userId,
        revokedAt: null,
        familyExpiresAt: { gt: new Date() },
        ...PASSED_THE_SECOND_STEP,
      },
      select: { id: true },
    });
    return token !== null;
  }

  /** The sessions of an account that are open, the one used last first: fifty at most, and signing out everywhere ends the rest as well. */
  async list(userId: string): Promise<AccountSession[]> {
    const now = new Date();
    // The token of a session that has not been used yet is where the session stands.
    const open = await this.prisma.refreshToken.findMany({
      where: {
        userId,
        rotatedAt: null,
        revokedAt: null,
        expiresAt: { gt: now },
        familyExpiresAt: { gt: now },
        ...PASSED_THE_SECOND_STEP,
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_OPEN_SESSIONS,
    });
    const began = await this.prisma.refreshToken.groupBy({
      by: ['familyId'],
      where: { familyId: { in: open.map((token) => token.familyId) } },
      _min: { createdAt: true },
    });
    const startOf = new Map(began.map((family) => [family.familyId, family._min.createdAt]));
    return open.map((token) => ({
      id: token.familyId,
      label: token.label,
      startedAt: (startOf.get(token.familyId) ?? token.createdAt).toISOString(),
      lastUsedAt: token.createdAt.toISOString(),
      endsAt: token.familyExpiresAt.toISOString(),
    }));
  }

  /** End one session of an account. */
  async endOne(userId: string, sessionId: string): Promise<void> {
    if ((await this.close(userId, { familyId: sessionId })) === 0)
      throw new NotFoundException({
        error: 'SESSION_NOT_FOUND',
        message: 'That session is not open.',
      });
  }

  /** End every session of an account: it is signed out everywhere. */
  async endAll(userId: string): Promise<void> {
    await this.close(userId);
  }

  /**
   * End the sessions of an account, or those of them `which` names, and say how many of their tokens that took. The
   * account is held: a refresh under way has then left the token it answers with, which ends too.
   */
  private close(userId: string, which: { familyId?: string } = {}): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      await holdAccount(tx, userId);
      const { count } = await tx.refreshToken.updateMany({
        where: { ...which, userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return count;
    });
  }

  /** A token is good until it has not been used for the refresh lifetime, and never past the end of its session. */
  private tokenExpiry(now: number, familyExpiresAt: Date): Date {
    const unused = now + this.config.get('JWT_REFRESH_TTL', { infer: true }) * 1000;
    return new Date(Math.min(unused, familyExpiresAt.getTime()));
  }

  private async answer(
    user: SessionAccount,
    email: string,
    refresh: { refreshToken: string; expiresAt: Date; now: number },
    sessionId: string,
  ): Promise<OpenedSession> {
    const accessTtl = this.config.get('JWT_ACCESS_TTL', { infer: true });
    // Whose it is and of which session, and nothing else: whatever a client
    // shows of the account comes from the API, not from inside a token.
    const accessToken = await this.jwt.signAsync(
      { sub: user.id, sid: sessionId },
      {
        secret: this.config.get('JWT_ACCESS_SECRET', { infer: true }),
        expiresIn: accessTtl,
        algorithm: TOKEN_ALGORITHM,
        audience: ACCOUNT_AUDIENCE,
      },
    );
    return {
      user: {
        id: user.id,
        email,
        displayName: user.displayName,
        role: user.role,
        emailVerified: user.emailVerified,
      },
      tokens: {
        accessToken,
        refreshToken: refresh.refreshToken,
        expiresIn: accessTtl,
        refreshExpiresIn: Math.round((refresh.expiresAt.getTime() - refresh.now) / 1000),
      },
      sessionId,
    };
  }
}

/** For a query of tokens: of an account without a second factor, or of a session that passed it. */
const PASSED_THE_SECOND_STEP = {
  OR: [{ secondFactorAt: { not: null } }, { user: { secondFactor: { is: null } } }],
} satisfies Prisma.RefreshTokenWhereInput;

const newToken = (): string => randomBytes(48).toString('hex');

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
