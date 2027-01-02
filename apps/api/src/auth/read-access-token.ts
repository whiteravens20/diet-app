// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { JwtService } from '@nestjs/jwt';
import { ACCOUNT_AUDIENCE, TOKEN_ALGORITHM } from './token-kinds.js';

const named = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/**
 * Whose access token an `Authorization` header holds, and of which session, from the token alone: it is read as the
 * access-token guard reads it (`jwt.strategy.ts`: signed in the one way, made for an account, not expired, naming a
 * user and a session), but the database is not asked. For what runs before that guard, which decides whether the
 * request is let in. Null for a token that does not verify.
 */
export function readAccessToken(
  tokens: JwtService,
  header: string | undefined,
): { userId: string; sessionId: string } | null {
  if (!header?.startsWith('Bearer ')) return null;
  try {
    const { sub, sid } = tokens.verify<{ sub?: unknown; sid?: unknown }>(header.slice(7), {
      algorithms: [TOKEN_ALGORITHM],
      audience: ACCOUNT_AUDIENCE,
    });
    return named(sub) && named(sid) ? { userId: sub, sessionId: sid } : null;
  } catch {
    return null;
  }
}
