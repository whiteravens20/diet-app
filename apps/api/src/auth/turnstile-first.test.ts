// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The three forms that Turnstile stands in front of. Where it says no the request ends there: no account is looked
 * for, no password is checked and no mail is made.
 */
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service.js';

/** Something the request has no business with once it was refused: whatever is asked of it fails the test. */
const outOfReach = new Proxy(
  {},
  {
    get: (_target, name) => {
      throw new Error(`${String(name)} was reached`);
    },
  },
) as never;

describe('a request Turnstile does not take for a person', () => {
  const verify = vi.fn().mockResolvedValue(false);
  const auth = new AuthService(
    outOfReach,
    { get: () => 'c'.repeat(64) } as never,
    { verify } as never,
    outOfReach,
    outOfReach,
    outOfReach,
    outOfReach,
    outOfReach,
    outOfReach,
  );
  const form = { email: 'a@example.test', password: 'Whatever-1', turnstileToken: 'a-token' };

  it.each<[string, () => Promise<unknown>]>([
    ['signs nobody up', () => auth.register({ ...form, displayName: 'A' }, 'en')],
    ['signs nobody in', () => auth.login(form)],
    ['has no password reset', () => auth.requestPasswordReset(form, '203.0.113.1')],
  ])('%s', async (_what, send) => {
    verify.mockClear();

    await expect(send()).rejects.toMatchObject({ response: { error: 'TURNSTILE_FAILED' } });

    expect(verify).toHaveBeenCalledExactlyOnceWith('a-token');
  });
});
