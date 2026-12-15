// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { beforeEach, describe, expect, it } from 'vitest';
import { NETWORK_SHARE } from './client-address.js';
import { RESETS_A_DAY_FROM_ONE_SENDER, ResetSenders } from './reset-senders.js';

const DAY_MS = 86_400_000;

describe('the reset mails one sender may have an account sent in a day', () => {
  let senders: ResetSenders;
  let time: number;

  beforeEach(() => {
    senders = new ResetSenders();
    time = 1_000_000_000;
    senders.now = () => time;
  });

  it(`are ${RESETS_A_DAY_FROM_ONE_SENDER} for each account, until the first is a day old`, () => {
    for (let i = 0; i < RESETS_A_DAY_FROM_ONE_SENDER; i += 1)
      expect(senders.take('account-1', '203.0.113.7')).toBe(true);

    expect(senders.take('account-1', '203.0.113.7')).toBe(false);
    expect(senders.take('account-2', '203.0.113.7')).toBe(true);
    expect(senders.take('account-1', '203.0.113.8')).toBe(true);
    time += DAY_MS + 1;
    expect(senders.take('account-1', '203.0.113.7')).toBe(true);
  });

  it('are three times as many for all of an IPv6 /56 together, and one its network refuses takes no place of the sender', () => {
    for (let network = 0; network < NETWORK_SHARE; network += 1)
      for (let i = 0; i < RESETS_A_DAY_FROM_ONE_SENDER; i += 1)
        expect(senders.take('account-1', `2001:db8:5:${network}::1`)).toBe(true);

    expect(senders.take('account-1', '2001:db8:5:ff::1')).toBe(false);
    expect(senders.take('account-1', '2001:db8:5:100::1')).toBe(true);
    expect(senders.take('account-2', '2001:db8:5:ff::1')).toBe(true);
    // The /64 refused by its network has all its own five once the day is over.
    time += DAY_MS + 1;
    for (let i = 0; i < RESETS_A_DAY_FROM_ONE_SENDER; i += 1)
      expect(senders.take('account-1', '2001:db8:5:ff::1')).toBe(true);
  });
});
