// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MailService } from '../mail/mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AccountEmail } from './account-email.js';
import { HeldSignIns } from './held-sign-ins.js';

const QUARTER_MS = 15 * 60_000;
const START = Date.UTC(2026, 0, 1);

/** The class with the clock in the test's hands; the notice to the owner is looked at, and never written. */
function heldSignIns() {
  const later = vi.fn();
  const held = new HeldSignIns(
    {} as PrismaService,
    { later } as unknown as MailService,
    { normalise: (typed: string) => typed.trim().toLowerCase() } as unknown as AccountEmail,
  );
  let at = START;
  held.now = () => at;
  return {
    later,
    refused: (email: unknown) => held.usedUp({ body: { email } }),
    asked: (request: Record<string, unknown>) => held.usedUp(request),
    pass: (ms: number) => {
      at += ms;
    },
  };
}

describe('sign-ins of an account that are held', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockReturnValue(undefined);
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it('are told of once a wait, however often the account is refused and however its address is written', () => {
    const { refused, later, pass } = heldSignIns();

    refused('ewa@example.org');
    refused(' EWA@example.org ');
    pass(QUARTER_MS - 1);
    refused('ewa@example.org');

    expect(warn).toHaveBeenCalledOnce();
    expect(later).toHaveBeenCalledOnce();

    pass(1);
    refused('ewa@example.org');
    expect(warn).toHaveBeenCalledTimes(2);
    expect(later).toHaveBeenCalledTimes(2);
  });

  it('are told of for each account, in a line that names none', () => {
    const { refused, later } = heldSignIns();

    refused('ewa@example.org');
    refused('adam@example.org');

    expect(later).toHaveBeenCalledTimes(2);
    for (const [line] of warn.mock.calls) expect(line).not.toMatch(/ewa|adam|example/);
  });

  it.each([
    ['no body', {}],
    ['a body without an address', { body: {} }],
    ['an address that is no text', { body: { email: ['ewa@example.org'] } }],
  ])(
    'are nobody’s when the request has %s: nothing is told and nothing breaks',
    (_what, request) => {
      const { asked, later } = heldSignIns();

      asked(request);

      expect(warn).not.toHaveBeenCalled();
      expect(later).not.toHaveBeenCalled();
    },
  );

  it('are remembered for the ten thousand accounts held last: beyond it the longest held is forgotten', () => {
    const { refused, later } = heldSignIns();
    for (let n = 0; n <= 10_000; n += 1) refused(`account-${n}@example.org`);
    later.mockClear();

    refused('account-1@example.org');
    expect(later).not.toHaveBeenCalled();
    refused('account-0@example.org');
    expect(later).toHaveBeenCalledOnce();
  });
});
