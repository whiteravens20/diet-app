// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Signing in with an address that has no account takes the same work as with one that has: a password is checked, and
 * then refused. What the check is made against there is `Passwords`' to know (`passwords.test.ts`).
 */
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service.js';

const MASTER = 'c'.repeat(64);

function signIn(account: { id: string; passwordHash: string } | null) {
  const matches = vi.fn().mockResolvedValue(false);
  const service = new AuthService(
    { user: { findUnique: vi.fn().mockResolvedValue(account) } } as never,
    { get: () => MASTER } as never,
    { verify: vi.fn().mockResolvedValue(true) } as never,
    {} as never,
    { normalise: (address: string) => address, indexOf: () => 'the-index' } as never,
    {} as never,
    { matches } as never,
    {} as never,
    {} as never,
  );
  return { matches, answer: service.login({ email: 'a@example.test', password: 'Whatever-1' }) };
}

describe('signing in with a wrong password', () => {
  it('checks it for an address nobody has as for one somebody has, and answers the same', async () => {
    const [nobody, somebody] = [signIn(null), signIn({ id: 'user-1', passwordHash: 'a-hash' })];

    const answers = await Promise.all(
      [nobody, somebody].map(({ answer }) => answer.catch((error: unknown) => error)),
    );

    expect(nobody.matches).toHaveBeenCalledExactlyOnceWith('Whatever-1', undefined);
    expect(somebody.matches).toHaveBeenCalledExactlyOnceWith('Whatever-1', 'a-hash');
    expect(answers[0]).toMatchObject({ response: { error: 'INVALID_CREDENTIALS' } });
    expect(answers[1]).toEqual(answers[0]);
  });
});
