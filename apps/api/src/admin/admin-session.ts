// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The administrator's session.
 *
 * The administrator is whoever knows `ADMIN_USER` and `ADMIN_PASSWORD`. They
 * are given once, at sign-in, for a session cookie; no request after that
 * carries the password. The cookie is signed with a key of its own, is read
 * by no script, and is sent to the admin routes alone and with nothing that
 * another site causes.
 *
 * A session ends by itself after eight hours, and before that when the
 * credentials of the instance change (the session holds a mark of them, made
 * with the session key, that says nothing about them) or when the
 * administrator ends every session (the epoch moves on).
 */
import { randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ADMIN_AUDIENCE, TOKEN_ALGORITHM } from '../auth/token-kinds.js';
import { earlierCookieTakenAway, hostCookieName } from '../common/cookies.js';
import { deriveKey } from '../common/crypto.js';
import { panelSessionOf, type PanelSession } from '../common/panel-sign-outs.js';
import type { Env } from '../config/env.js';

/** The administrator's cookie, as an instance over http names it (`adminCookieName`). */
export const ADMIN_COOKIE = 'admin_session';
const ADMIN_PATH = '/api/admin';

/** The administrator's cookie's name on the instance at `appUrl` (`hostCookieName`). */
export const adminCookieName = (appUrl: string): string => hostCookieName(ADMIN_COOKIE, appUrl);
const ADMIN_SESSION_SECONDS = 8 * 60 * 60;

const jwt = new JwtService({});
const keyOf = (config: ConfigService<Env, true>): string =>
  deriveKey(config.get('DATA_ENCRYPTION_SECRET', { infer: true }), 'admin-session');

/** The size of the blocks two values are compared in: more than a value of a request can fill. */
const COMPARED_BYTES = 1024;

/**
 * Compare a value that was given with the one the instance holds, without
 * the time taken saying where they differ, or that their lengths do. Both
 * are laid out in blocks of one size and the blocks are compared whole. The
 * size follows the value the instance holds where that is the longer.
 */
export function sameText(given: string, held: string): boolean {
  const size = Math.max(COMPARED_BYTES, Buffer.byteLength(held));
  const left = Buffer.alloc(size);
  const right = Buffer.alloc(size);
  left.write(given);
  right.write(held);
  const alike = timingSafeEqual(left, right);
  // Blocks that are alike hold the same value only if the values are as long: "a" is not "a" with a zero byte after it.
  const asLong = Buffer.byteLength(given) === Buffer.byteLength(held);
  return alike && asLong;
}

/** Whether these are the credentials of the instance. Both are compared whatever the first says. */
export function isAdministrator(
  config: ConfigService<Env, true>,
  user: string,
  password: string,
): boolean {
  const userOk = sameText(user, config.get('ADMIN_USER', { infer: true }));
  const passwordOk = sameText(password, config.get('ADMIN_PASSWORD', { infer: true }));
  return userOk && passwordOk;
}

const marks = new WeakMap<object, string>();

/**
 * What a session holds of the credentials it was begun with: enough to
 * notice that they changed, and nothing to learn them from. It is made with a
 * function that is slow on purpose, salted with the session key, and once for
 * a process: the credentials of an instance do not change while it runs.
 */
function credentialsMark(config: ConfigService<Env, true>): string {
  const made = marks.get(config);
  if (made) return made;
  const credentials = JSON.stringify([
    config.get('ADMIN_USER', { infer: true }),
    config.get('ADMIN_PASSWORD', { infer: true }),
  ]);
  const mark = scryptSync(credentials, Buffer.from(keyOf(config), 'hex'), 16).toString('hex');
  marks.set(config, mark);
  return mark;
}

export function signAdminSession(
  config: ConfigService<Env, true>,
  epoch: number,
  lifetimeSeconds = ADMIN_SESSION_SECONDS,
): string {
  return jwt.sign(
    { epoch, credentials: credentialsMark(config) },
    {
      secret: keyOf(config),
      expiresIn: lifetimeSeconds,
      algorithm: TOKEN_ALGORITHM,
      audience: ADMIN_AUDIENCE,
      // The session's own id, which its sign-out notes (`PanelSignOut`).
      jwtid: randomUUID(),
    },
  );
}

/**
 * The session a cookie holds, where it is one that counts: signed here, not run out, of this epoch, begun with the
 * credentials the instance has now, and with an id of its own; null otherwise. Whether it was signed out of is the
 * caller's to ask (`isSignedOut`).
 */
export function adminSessionOf(
  config: ConfigService<Env, true>,
  token: string,
  epoch: number,
): PanelSession | null {
  try {
    const claims = jwt.verify<{
      epoch?: unknown;
      credentials?: unknown;
      jti?: unknown;
      exp?: unknown;
    }>(token, { secret: keyOf(config), algorithms: [TOKEN_ALGORITHM], audience: ADMIN_AUDIENCE });
    return claims.epoch === epoch &&
      typeof claims.credentials === 'string' &&
      sameText(claims.credentials, credentialsMark(config))
      ? panelSessionOf(claims)
      : null;
  } catch {
    return null;
  }
}

/**
 * The `Set-Cookie`s of a session that begins, or with `null` of one that ends: its cookie, sent to the panel's routes
 * over http and to every path over https (`hostCookieName`), and the end of one of the earlier name that `brought`
 * holds. A route behind the panel's guard has none to take away: the sign-in took it.
 */
export function adminCookie(token: string | null, appUrl: string, brought?: string): string[] {
  const https = appUrl.startsWith('https://');
  return [
    [
      `${adminCookieName(appUrl)}=${encodeURIComponent(token ?? '')}`,
      `Path=${https ? '/' : ADMIN_PATH}`,
      'HttpOnly',
      // Never sent along with a request that another site caused.
      'SameSite=Strict',
      ...(https ? ['Secure'] : []),
      `Max-Age=${token === null ? 0 : ADMIN_SESSION_SECONDS}`,
    ].join('; '),
    ...earlierCookieTakenAway(brought, ADMIN_COOKIE, ADMIN_PATH, appUrl),
  ];
}
