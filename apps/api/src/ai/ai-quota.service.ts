// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type {
  AdminAiAccess,
  AiFallbackReason,
  AiMode,
  AiQuotaStatus,
  OperatorAiAccess,
  OperatorAiTerms,
} from '@diet-app/shared';
import { newAccountsLimit, type Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** A call to a provider, as the usage log records it. */
export interface UsageCall {
  provider: string;
  model: string;
  operation: string;
  /** Who pays: 'admin' is the operator's provider, 'byok' the user's own. */
  mode: 'admin' | 'byok';
}

/** How a call ended, with what the provider reported about it. */
export interface UsageResult {
  outcome: 'COMPLETED' | 'FAILED' | 'TIMED_OUT';
  promptTokens?: number;
  outputTokens?: number;
  latencyMs: number;
}

/**
 * A call that was paid for: the provider answered it, whether or not the answer could be used, or was at work on it
 * when the wait for it was over, and bills what it did. One that was refused, failed or never reached it was not.
 */
const PAID_FOR = Prisma.sql`"outcome" IN ('COMPLETED', 'TIMED_OUT')`;

/**
 * Which rows of the usage log count against an allowance: calls to the
 * operator's provider in the last thirty days that were paid for, plus the
 * ones still in flight. A row left PENDING for longer than any call lasts was
 * abandoned (the process stopped in mid-call) and stops holding a place.
 */
const COUNTED = Prisma.sql`
  "mode" = 'admin'
  AND "createdAt" >= NOW() - INTERVAL '30 days'
  AND (${PAID_FOR} OR ("outcome" = 'PENDING' AND "createdAt" >= NOW() - INTERVAL '5 minutes'))`;

/**
 * Which days of calls made by accounts that were deleted since still count
 * for the instance: a day counts as long as any of it is inside the thirty
 * days, since nothing but the day was kept.
 */
const CARRIED = Prisma.sql`"day" >= (NOW() - INTERVAL '30 days')::date`;

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;

/** What says whether an account may use the operator's provider. */
interface AccessHolder {
  emailVerified: boolean;
  operatorAiApprovedAt: Date | null;
}

/**
 * Whether confirming an address lets its account use the instance's AI: the
 * one thing a confirmation unlocks, where the instance lends a provider to
 * confirmed accounts and allows them calls.
 */
export function confirmationUnlocksAi(config: ConfigService<Env, true>): boolean {
  return (
    config.get('AI_DEFAULT_PROVIDER', { infer: true }) !== undefined &&
    config.get('AI_ADMIN_ACCESS', { infer: true }) === 'confirmed' &&
    config.get('AI_ADMIN_USER_MONTHLY_LIMIT', { infer: true }) > 0 &&
    config.get('AI_ADMIN_INSTANCE_MONTHLY_LIMIT', { infer: true }) > 0
  );
}

/**
 * The terms of the instance's own AI as they apply, or null where it offers
 * none: the router has no provider to ask without both a provider and a model
 * (`isAdminProviderConfigured`), and a limit of none, an account's or the
 * instance's, closes it to every account (as `confirmationUnlocksAi` reads it).
 * Where the instance sends no mail, an address counts as confirmed at sign-up,
 * so confirmed accounts are every account.
 */
export function operatorAiTerms(
  config: ConfigService<Env, true>,
  mailEnabled: boolean,
): OperatorAiTerms | null {
  const provider = config.get('AI_DEFAULT_PROVIDER', { infer: true });
  const model = config.get('AI_DEFAULT_MODEL', { infer: true });
  const monthlyLimit = config.get('AI_ADMIN_USER_MONTHLY_LIMIT', { infer: true });
  const instanceMonthlyLimit = config.get('AI_ADMIN_INSTANCE_MONTHLY_LIMIT', { infer: true });
  if (
    provider === undefined ||
    model === undefined ||
    model === '' ||
    monthlyLimit === 0 ||
    instanceMonthlyLimit === 0
  )
    return null;
  const access = config.get('AI_ADMIN_ACCESS', { infer: true });
  return {
    // OpenRouter alone is told which of its endpoints may serve a request.
    dataPolicy:
      provider === 'openrouter' ? config.get('AI_ADMIN_DATA_POLICY', { infer: true }) : null,
    access: access === 'confirmed' && !mailEnabled ? 'everyone' : access,
    monthlyLimit,
    instanceMonthlyLimit,
  };
}

/** Whether `account` may use the operator's provider under `level`, or what it lacks for it. */
export function adminAccessOf(level: OperatorAiAccess, account: AccessHolder): AdminAiAccess {
  if (level === 'confirmed' && !account.emailVerified) return 'email_unconfirmed';
  if (level === 'approved' && account.operatorAiApprovedAt === null) return 'not_approved';
  return 'granted';
}

/**
 * Before an account is deleted: its rows of the usage log go, and what its
 * calls count for in the instance's allowance stays, by day and without the
 * account. Otherwise an account that used up its allowance could be deleted
 * and made again, and the instance's own limit would never be reached. The
 * calls of an account that is still new, younger than `newAccountDays`,
 * stay counted for the new accounts' part as well, for the same reason.
 */
export async function carryUsageOfAccount(
  tx: Prisma.TransactionClient,
  userId: string,
  newAccountDays: number,
): Promise<void> {
  const [account] = await tx.$queryRaw<Array<{ isNew: boolean }>>`
    SELECT "createdAt" > NOW() - make_interval(days => ${newAccountDays}::int) AS "isNew" FROM "User" WHERE "id" = ${userId}`;
  const ofNew = account?.isNew ? Prisma.sql`COUNT(*)` : Prisma.sql`0`;
  await tx.$executeRaw`
    INSERT INTO "AiUsageOfDeletedAccounts" ("day", "calls", "newAccountCalls")
    SELECT "createdAt"::date, COUNT(*), ${ofNew}
    FROM "AiUsageLog"
    WHERE "userId" = ${userId} AND "mode" = 'admin' AND ${PAID_FOR} AND "createdAt" >= NOW() - INTERVAL '30 days'
    GROUP BY 1
    ON CONFLICT ("day") DO UPDATE SET
      "calls" = "AiUsageOfDeletedAccounts"."calls" + EXCLUDED."calls",
      "newAccountCalls" = "AiUsageOfDeletedAccounts"."newAccountCalls" + EXCLUDED."newAccountCalls"`;
  await tx.aiUsageLog.deleteMany({ where: { userId } });
  // Days that count for nothing any more.
  await tx.$executeRaw`DELETE FROM "AiUsageOfDeletedAccounts" WHERE NOT (${CARRIED})`;
}

/** An account as an allowance judges it. */
interface Asker extends AccessHolder {
  /** Younger than `AI_ADMIN_NEW_ACCOUNT_DAYS`. */
  isNew: boolean;
  /** When it stops being new. */
  newUntil: Date;
}

/**
 * The log of calls to AI providers, and the monthly allowances on the
 * operator's provider that are counted from it: one per user, one for all
 * users together, and a part of the latter for the accounts that are new.
 * Calls on a user's own provider are logged but never limited. Who may use
 * the operator's provider at all is the operator's setting (`AI_ADMIN_ACCESS`).
 *
 * The new accounts' part keeps a wave of accounts made for the purpose from
 * using up what the instance allows, and with it every other user's AI: what
 * they can take together is a share, and an account that keeps to the rules
 * has its own allowance whole once it is no longer new.
 *
 * **Time source.** All rolling-window arithmetic uses the database's `NOW()`
 * rather than JS `Date.now()`. The api container's wall clock is allowed to
 * drift (and inside Docker often does) — the source of truth is the same
 * Postgres clock that wrote the `createdAt` timestamps, so the cutoff and
 * the row timestamps are always coherent. This avoids a class of bugs where
 * a misconfigured container TZ or NTP-less host would expire users' quotas
 * early or late by hours/days.
 */
@Injectable()
export class AiQuotaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /**
   * True when the admin chain in `AiKeyService.adminChainFromEnv` will actually
   * resolve to a non-empty chain — i.e. when the operator has set BOTH
   * `AI_DEFAULT_PROVIDER` AND `AI_DEFAULT_MODEL`. Checking only the provider
   * here would let the Settings UI offer `admin` mode for an env that the
   * router treats as misconfigured (silent fallback to deterministic).
   */
  isAdminProviderConfigured(): boolean {
    const provider = this.config.get('AI_DEFAULT_PROVIDER', { infer: true });
    const model = this.config.get('AI_DEFAULT_MODEL', { infer: true });
    return provider !== undefined && model !== undefined && model !== '';
  }

  /** Monthly call limit for admin-mode users. 0 means admin mode is disabled. */
  monthlyLimit(): number {
    return this.config.get('AI_ADMIN_USER_MONTHLY_LIMIT', { infer: true });
  }

  /** Monthly call limit of the operator's provider for all users together. */
  instanceLimit(): number {
    return this.config.get('AI_ADMIN_INSTANCE_MONTHLY_LIMIT', { infer: true });
  }

  /** Who the operator lets use its provider. */
  access(): OperatorAiAccess {
    return this.config.get('AI_ADMIN_ACCESS', { infer: true });
  }

  /** How many days an account counts as new. */
  newAccountDays(): number {
    return this.config.get('AI_ADMIN_NEW_ACCOUNT_DAYS', { infer: true });
  }

  /** How many calls of the instance's limit the new accounts may make together. */
  newAccountsLimit(): number {
    return newAccountsLimit({
      AI_ADMIN_INSTANCE_MONTHLY_LIMIT: this.instanceLimit(),
      AI_ADMIN_NEW_ACCOUNTS_PERCENT: this.config.get('AI_ADMIN_NEW_ACCOUNTS_PERCENT', {
        infer: true,
      }),
    });
  }

  /** Whether the account may use the instance's own AI, by the access the operator chose (`AI_ADMIN_ACCESS`). */
  async mayUseOperatorAi(userId: string): Promise<boolean> {
    const asker = await this.asker(this.prisma, userId);
    return asker !== null && adminAccessOf(this.access(), asker) === 'granted';
  }

  /**
   * Snapshot the user's quota — what the app-shell chip and Settings card
   * render. `limit` is the operator's env-configured monthly cap and is
   * returned regardless of the caller's mode (the Settings UI gates the
   * `admin` option on it). `remaining` and `resetAt` are only meaningful for
   * `admin` callers, so they're null for `none`/`byok`. `used` is still the
   * rolling-30d count of admin calls so a user who flips back byok→admin
   * sees their prior usage.
   */
  async status(userId: string, mode: AiMode): Promise<AiQuotaStatus> {
    const used = await this.countUsed(this.prisma, userId);
    const instanceLimitReached = (await this.countUsed(this.prisma, null)) >= this.instanceLimit();
    const adminProviderConfigured = this.isAdminProviderConfigured();
    const limit = this.monthlyLimit();
    const asker = await this.asker(this.prisma, userId);
    const adminAccess = asker ? adminAccessOf(this.access(), asker) : 'not_approved';
    const isNew = asker?.isNew ?? false;
    const newAccountsLimitReached =
      this.newAccountDays() > 0 && (await this.countNew(this.prisma)) >= this.newAccountsLimit();
    const common = {
      mode,
      limit,
      used,
      instanceLimitReached,
      adminProviderConfigured,
      adminAccess,
      newUntil: isNew ? asker!.newUntil.toISOString() : null,
      newAccountsLimitReached,
    };
    if (mode !== 'admin') return { ...common, remaining: null, resetAt: null };
    if (adminAccess !== 'granted') return { ...common, remaining: 0, resetAt: null };
    const heldAsNew = isNew && newAccountsLimitReached;
    // While the instance is full, a place comes free when its oldest call ages out.
    let resetAt = await this.oldestCountedAt(instanceLimitReached ? null : userId);
    if (heldAsNew && !instanceLimitReached) {
      // The account's own place, once it is no longer new, unless its own limit holds it longer.
      const ownFull = used >= limit;
      const newUntil = asker!.newUntil.toISOString();
      resetAt = ownFull && resetAt !== null && resetAt > newUntil ? resetAt : newUntil;
    }
    return {
      ...common,
      remaining: instanceLimitReached || heldAsNew ? 0 : Math.max(0, limit - used),
      resetAt,
    };
  }

  /**
   * Record that a provider is about to be asked, and return the row to settle
   * when it answers. For the operator's provider this is also where who may
   * use it and its allowances are enforced, the user's, the instance's and
   * the new accounts': the counts and the new row are written under one lock,
   * so calls started at the same moment cannot all take the last place.
   */
  async begin(
    userId: string,
    call: UsageCall,
  ): Promise<{ id: string } | { refused: AiFallbackReason }> {
    const data = { userId, ...call, outcome: 'PENDING' as const };
    if (call.mode !== 'admin') {
      return this.prisma.aiUsageLog.create({ data, select: { id: true } });
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ai-allowance'))`;
      const asker = await this.asker(tx, userId);
      if (!asker || adminAccessOf(this.access(), asker) !== 'granted') {
        return { refused: 'not_permitted' as const };
      }
      const limit = this.monthlyLimit();
      if (limit === 0 || (await this.countUsed(tx, userId)) >= limit) {
        return { refused: 'quota_exhausted' as const };
      }
      if ((await this.countUsed(tx, null)) >= this.instanceLimit()) {
        return { refused: 'instance_quota_exhausted' as const };
      }
      if (asker.isNew && (await this.countNew(tx)) >= this.newAccountsLimit()) {
        return { refused: 'new_accounts_quota_exhausted' as const };
      }
      return tx.aiUsageLog.create({ data, select: { id: true } });
    });
  }

  /**
   * Record how a call ended. One that was not paid for gives its place in the
   * allowance back. The row of a call is gone when its account was deleted
   * while the provider was answering: there is nothing to record then.
   */
  async end(id: string, result: UsageResult): Promise<void> {
    await this.prisma.aiUsageLog.updateMany({ where: { id }, data: result });
  }

  /** How many calls count against the instance's allowance now. */
  instanceUsed(): Promise<number> {
    return this.countUsed(this.prisma, null);
  }

  /**
   * Counted calls of one user, or of the whole instance when `userId` is
   * null: those of the accounts that exist, and those that accounts deleted
   * since had made.
   */
  private async countUsed(db: Db, userId: string | null): Promise<number> {
    const rows = await db.$queryRaw<Array<{ count: bigint }>>(
      userId === null
        ? Prisma.sql`
            SELECT ((SELECT COUNT(*) FROM "AiUsageLog" WHERE ${COUNTED})
              + (SELECT COALESCE(SUM("calls"), 0) FROM "AiUsageOfDeletedAccounts" WHERE ${CARRIED}))::bigint AS count`
        : Prisma.sql`SELECT COUNT(*)::bigint AS count FROM "AiUsageLog" WHERE ${COUNTED} AND "userId" = ${userId}`,
    );
    return Number(rows[0]?.count ?? 0n);
  }

  /** The account, as an allowance judges it; null when it is gone. */
  private async asker(db: Db, userId: string): Promise<Asker | null> {
    const rows = await db.$queryRaw<Asker[]>`
      SELECT "emailVerified", "operatorAiApprovedAt",
        "createdAt" + make_interval(days => ${this.newAccountDays()}::int) > NOW() AS "isNew",
        "createdAt" + make_interval(days => ${this.newAccountDays()}::int) AS "newUntil"
      FROM "User" WHERE "id" = ${userId}`;
    return rows[0] ?? null;
  }

  /**
   * Counted calls of the accounts that are new now, and of the ones that were
   * new when they were deleted, on the days they could still have been.
   */
  private async countNew(db: Db): Promise<number> {
    const days = this.newAccountDays();
    const rows = await db.$queryRaw<Array<{ count: bigint }>>`
      SELECT ((SELECT COUNT(*) FROM "AiUsageLog" WHERE ${COUNTED}
          AND "userId" IN (SELECT "id" FROM "User" WHERE "createdAt" > NOW() - make_interval(days => ${days}::int)))
        + (SELECT COALESCE(SUM("newAccountCalls"), 0) FROM "AiUsageOfDeletedAccounts"
          WHERE ${CARRIED} AND "day" >= (NOW() - make_interval(days => ${days}::int))::date))::bigint AS count`;
    return Number(rows[0]?.count ?? 0n);
  }

  /** When the oldest counted call stops counting: of one user, or of the instance when `userId` is null. */
  private async oldestCountedAt(userId: string | null): Promise<string | null> {
    const rows = await this.prisma.$queryRaw<Array<{ resetAt: Date | null }>>(
      userId === null
        ? Prisma.sql`
            SELECT LEAST(
              (SELECT MIN("createdAt") FROM "AiUsageLog" WHERE ${COUNTED}),
              -- A day that was kept counts until all of it is outside the thirty days.
              (SELECT (MIN("day") + 1)::timestamp FROM "AiUsageOfDeletedAccounts" WHERE ${CARRIED})
            ) + INTERVAL '30 days' AS "resetAt"`
        : Prisma.sql`SELECT MIN("createdAt") + INTERVAL '30 days' AS "resetAt" FROM "AiUsageLog" WHERE ${COUNTED} AND "userId" = ${userId}`,
    );
    const resetAt = rows[0]?.resetAt;
    return resetAt ? resetAt.toISOString() : null;
  }
}
