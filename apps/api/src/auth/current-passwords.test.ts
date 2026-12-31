// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { HttpException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Passwords } from '../common/passwords.js';
import type { MailService } from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AccountEmail } from './account-email.js';
import { CurrentPasswords } from './current-passwords.js';

describe('the wait after wrong current passwords', () => {
  const holder = { id: 'holder', passwordHash: 'hash', emailEncrypted: 'sealed', locale: 'en' };

  beforeEach(() => void vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined));
  afterEach(() => void vi.restoreAllMocks());

  it('is half a minute, then twice as long after each further one, and never more than a quarter of an hour', async () => {
    const checks = new CurrentPasswords(
      {} as PrismaService,
      { matches: (given: string) => Promise.resolve(given === 'right') } as unknown as Passwords,
      { later: () => undefined } as unknown as MailService,
      {} as AccountEmail,
    );
    let clock = Date.now();
    checks.now = () => clock;
    /** What a try is refused with: the body of the answer. */
    const refused = async (given: string) => {
      const why: unknown = await checks.prove(holder, given).catch((err: unknown) => err);
      expect(why).toBeInstanceOf(HttpException);
      return (why as HttpException).getResponse() as { error: string; retryAfterSeconds?: number };
    };

    for (let wrong = 0; wrong < 4; wrong += 1)
      expect(await refused('wrong')).toMatchObject({ error: 'INVALID_PASSWORD' });

    const waits: number[] = [];
    for (let wrong = 0; wrong < 8; wrong += 1) {
      expect(await refused('wrong')).toMatchObject({ error: 'INVALID_PASSWORD' });
      const { error, retryAfterSeconds } = await refused('right');
      expect(error).toBe('TOO_MANY_PASSWORD_CHECKS');
      waits.push(retryAfterSeconds!);
      clock += retryAfterSeconds! * 1000;
    }
    expect(waits).toEqual([30, 60, 120, 240, 480, 900, 900, 900]);

    // Waited out, the right one is taken.
    await expect(checks.prove(holder, 'right')).resolves.toBeUndefined();
  });
});
