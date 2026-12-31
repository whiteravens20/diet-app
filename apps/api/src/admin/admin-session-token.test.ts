// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What the administrator's cookie has to be: signed with the key of the panel, in the one way, and made for the panel.
 * Each token here holds what a real session holds, and is wrong in one thing alone. And how the credentials are
 * compared, which no answer shows.
 */
import { timingSafeEqual } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { describe, expect, it, vi } from 'vitest';
import { ACCOUNT_AUDIENCE, ADMIN_AUDIENCE, REVIEWER_AUDIENCE } from '../auth/token-kinds.js';
import { deriveKey } from '../common/crypto.js';
import { adminSessionOf, isAdministrator, signAdminSession } from './admin-session.js';

vi.mock('node:crypto', async (original) => {
  const real = await original<typeof import('node:crypto')>();
  return { ...real, timingSafeEqual: vi.fn(real.timingSafeEqual) };
});

const MASTER = 'c3'.repeat(32);
const VALUES: Record<string, string> = {
  DATA_ENCRYPTION_SECRET: MASTER,
  JWT_ACCESS_SECRET: 'the-key-of-access-tokens-0123456789',
  ADMIN_USER: 'admin',
  ADMIN_PASSWORD: 'a-long-admin-password',
};
const config = { get: (key: string) => VALUES[key] } as never;

describe("the token of the administrator's session", () => {
  const jwt = new JwtService({});
  const held = jwt.decode<Record<string, unknown>>(signAdminSession(config, 0));
  const { epoch, credentials, jti } = held;
  /** The session again, signed with its own key: `how` says the way, and what it is for. */
  const again = (how: {
    secret?: string;
    algorithm?: 'HS256' | 'HS512';
    audience?: string;
  }): string =>
    jwt.sign(
      { epoch, credentials, jti },
      { secret: deriveKey(MASTER, 'admin-session'), expiresIn: 60, algorithm: 'HS256', ...how },
    );

  it('is one when it is signed again as it was, so that the refusals below say something', () => {
    expect(adminSessionOf(config, again({ audience: ADMIN_AUDIENCE }), 0)).toMatchObject({
      id: jti,
    });
  });

  it.each([
    [
      'signed with the key of access tokens',
      { audience: ADMIN_AUDIENCE, secret: VALUES.JWT_ACCESS_SECRET },
    ],
    ['signed in another way with the same key', { algorithm: 'HS512', audience: ADMIN_AUDIENCE }],
    ['that says nothing of what it is for', {}],
    ['made for an account', { audience: ACCOUNT_AUDIENCE }],
    ['made for the reviewers', { audience: REVIEWER_AUDIENCE }],
  ] as const)('is none %s', (_name, how) => {
    expect(adminSessionOf(config, again(how), 0)).toBeNull();
  });
});

describe("the administrator's credentials", () => {
  it.each([
    ['a wrong name', 'nobody', 'a-long-admin-password'],
    ['a wrong password', 'admin', 'a-long-admin-passworD'],
  ])('are both compared in constant time, for %s too', (_what, user, password) => {
    vi.mocked(timingSafeEqual).mockClear();

    expect(isAdministrator(config, user, password)).toBe(false);

    expect(timingSafeEqual).toHaveBeenCalledTimes(2);
  });
});
