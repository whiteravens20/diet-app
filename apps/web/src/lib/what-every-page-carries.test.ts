// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config';
import { contentSecurityPolicy, SECURITY_HEADERS } from './security-headers';

describe('what every page carries', () => {
  /** Turnstile's challenge is a frame of Cloudflare's, and the one thing of another site there can be. */
  const TURNSTILE = 'frame-src https://challenges.cloudflare.com';

  it.each([
    [{ https: false, turnstile: false }, []],
    [{ https: true, turnstile: false }, []],
    [{ https: true, turnstile: true }, [TURNSTILE]],
  ])('names no other site in any part of its policy, with %o', (instance, others) => {
    const directives = contentSecurityPolicy({ nonce: 'AAAA', ...instance }).split('; ');

    // An address, a scheme anything can be asked for over, or a wildcard.
    const elsewhere = directives.filter((one) => /\*|\w+:\/\/|\s(?:https?|wss?|ftp):/.test(one));
    expect(elsewhere).toEqual(others);
    // What no part of its own names is held to the first.
    expect(directives).toContain("default-src 'self'");
  });

  it('has the headers that are the same for every response, on every path', async () => {
    const rules = await nextConfig.headers!();

    expect(rules).toEqual([{ source: '/:path*', headers: [...SECURITY_HEADERS] }]);
    expect(SECURITY_HEADERS.map(({ key }) => key)).toEqual(
      expect.arrayContaining(['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy']),
    );
  });
});
