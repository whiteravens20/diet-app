// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Reviewer-session cookie helpers.
 *
 * The cookie carries a signed token with the reviewer's label, 7-day TTL,
 * httpOnly + sameSite=strict. It is signed with a key of its own and made for
 * the reviewer panel (its audience says so): it is no access token of an
 * account, and an access token is no reviewer session.
 */
import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import { REVIEWER_AUDIENCE, TOKEN_ALGORITHM } from '../auth/token-kinds.js';
import { earlierCookieTakenAway, hostCookieName } from '../common/cookies.js';
import { deriveKey } from '../common/crypto.js';
import { panelSessionOf, type PanelSession } from '../common/panel-sign-outs.js';
import type { Env } from '../config/env.js';

/** A reviewer's cookie, as an instance over http names it (`reviewerCookieName`). */
export const REVIEWER_COOKIE_NAME = 'reviewer_session';

/** A reviewer's cookie's name on the instance at `appUrl` (`hostCookieName`). */
export const reviewerCookieName = (appUrl: string): string =>
  hostCookieName(REVIEWER_COOKIE_NAME, appUrl);

/**
 * Secret the reviewer cookie is signed and verified with: the dedicated
 * REVIEWER_SESSION_SECRET, or a key derived from the data secret when the
 * operator has not set one. Either way it is never the key of user access
 * tokens, so a reviewer cookie cannot pass as one and neither secret leaks the
 * other.
 */
export function resolveReviewerSecret(config: ConfigService<Env, true>): string {
  return (
    config.get('REVIEWER_SESSION_SECRET', { infer: true }) ??
    deriveKey(config.get('DATA_ENCRYPTION_SECRET', { infer: true }), 'reviewer-session')
  );
}
/** 7 days, in seconds. */
const REVIEWER_COOKIE_TTL_SECONDS = 7 * 24 * 60 * 60;

interface ReviewerClaims {
  label: string;
  /** The epoch of the reviewer settings the session was begun in. */
  epoch: number;
  iat: number;
  exp: number;
}

export interface ReviewerSession {
  label: string;
  /** Cookie issuance time as ISO-8601 string. */
  issuedAt: string;
}

export function signReviewerCookie(
  jwt: JwtService,
  secret: string,
  payload: { label: string; epoch: number },
): { token: string; maxAgeSeconds: number } {
  const token = jwt.sign(
    { label: payload.label, epoch: payload.epoch },
    {
      secret,
      expiresIn: REVIEWER_COOKIE_TTL_SECONDS,
      algorithm: TOKEN_ALGORITHM,
      audience: REVIEWER_AUDIENCE,
      // The session's own id, which its sign-out notes (`PanelSignOut`).
      jwtid: randomUUID(),
    },
  );
  return { token, maxAgeSeconds: REVIEWER_COOKIE_TTL_SECONDS };
}

/**
 * The session a cookie holds, when it is one of the epoch the reviewer
 * settings are in now: the password changed or the panel closed since, and it
 * is none.
 */
export function verifyReviewerCookie(
  jwt: JwtService,
  secret: string,
  token: string,
  epoch: number,
): ReviewerSession | null {
  try {
    const claims = jwt.verify<ReviewerClaims>(token, {
      secret,
      algorithms: [TOKEN_ALGORITHM],
      audience: REVIEWER_AUDIENCE,
    });
    if (typeof claims.label !== 'string' || claims.epoch !== epoch) return null;
    return {
      label: claims.label,
      issuedAt: new Date(claims.iat * 1000).toISOString(),
    };
  } catch {
    return null;
  }
}

/**
 * The session a reviewer's cookie of the epoch `epoch` holds (`verifyReviewerCookie`) as its sign-out names it: its id
 * and when its token runs out; null for any other cookie, or one made before sessions had an id.
 */
export function reviewerSessionOf(
  jwt: JwtService,
  secret: string,
  token: string,
  epoch: number,
): PanelSession | null {
  if (verifyReviewerCookie(jwt, secret, token, epoch) === null) return null;
  return panelSessionOf(jwt.decode<{ jti?: unknown; exp?: unknown }>(token));
}

/**
 * The `Set-Cookie`s of a reviewer's session: its cookie (`clear=true` ends it with `Max-Age=0`), named by the
 * instance's address (`reviewerCookieName`), and the end of one of the earlier name that `brought` holds.
 */
export function buildReviewerSetCookie(opts: {
  token: string | null;
  maxAgeSeconds: number;
  clear?: boolean;
  /** The instance's address: over https the cookie is `Secure`, sent over TLS alone, and named `__Host-`. */
  appUrl: string;
  brought: string | undefined;
}): string[] {
  const value = opts.clear ? '' : (opts.token ?? '');
  const segments = [
    `${reviewerCookieName(opts.appUrl)}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    // Never sent along with a request that another site caused.
    'SameSite=Strict',
  ];
  if (opts.appUrl.startsWith('https://')) segments.push('Secure');
  segments.push(`Max-Age=${opts.clear ? 0 : opts.maxAgeSeconds}`);
  return [
    segments.join('; '),
    ...earlierCookieTakenAway(opts.brought, REVIEWER_COOKIE_NAME, '/', opts.appUrl),
  ];
}
