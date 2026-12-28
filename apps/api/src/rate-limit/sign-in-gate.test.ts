// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { HttpException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SignInGate } from './sign-in-gate.js';

describe('the gate that slows down wrong sign-ins', () => {
  let gate: SignInGate;
  let time: number;
  let logged: string[];

  beforeEach(() => {
    gate = new SignInGate();
    time = 1_000_000;
    gate.now = () => time;
    logged = [];
    vi.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
      logged.push(String(message));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** How long the client has to wait in seconds, or 0 when it may try. */
  const wait = (door = 'admin', client = '203.0.113.7'): number => {
    const headers: Record<string, string> = {};
    try {
      gate.assertOpen(door, client, { setHeader: (name, value) => (headers[name] = value) });
      return 0;
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(429);
      expect((err as HttpException).getResponse()).toMatchObject({ error: 'TOO_MANY_ATTEMPTS' });
      return Number(headers['Retry-After']);
    }
  };
  const fail = (times: number, door = 'admin', client = '203.0.113.7'): void => {
    for (let i = 0; i < times; i += 1) gate.failed(door, client);
  };

  it('lets four wrong sign-ins pass without a wait', () => {
    fail(4);

    expect(wait()).toBe(0);
  });

  it('makes the client wait after the fifth, and twice as long after each further one, up to a quarter of an hour', () => {
    fail(5);
    expect(wait()).toBe(30);

    const waits: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      time += wait() * 1000;
      expect(wait()).toBe(0);
      fail(1);
      waits.push(wait());
    }

    expect(waits).toEqual([60, 120, 240, 480, 900, 900, 900]);
  });

  it('counts down while the client waits', () => {
    fail(5);
    time += 12_500;

    expect(wait()).toBe(18);
  });

  it('starts from nothing after a correct sign-in', () => {
    fail(4);
    gate.succeeded('admin', '203.0.113.7');
    fail(4);

    expect(wait()).toBe(0);
  });

  it('counts each client and each door on its own', () => {
    fail(5, 'admin', '203.0.113.7');

    expect(wait('admin', '203.0.113.8')).toBe(0);
    expect(wait('reviewer', '203.0.113.7')).toBe(0);
    expect(wait('admin', '203.0.113.7')).toBe(30);
  });

  describe('for a credential that takes a while to check', () => {
    /** A wrong sign-in of each of `clients`, all sent together: how many of them were looked at. */
    const together = async (clients: string[]): Promise<number> => {
      let lookedAt = 0;
      await Promise.allSettled(
        clients.map((client) =>
          gate.inTurn('reviewer', client, async () => {
            gate.assertOpen('reviewer', client);
            lookedAt += 1;
            await new Promise((resolve) => setTimeout(resolve, 0));
            gate.failed('reviewer', client);
          }),
        ),
      );
      return lookedAt;
    };

    it('looks at sign-ins sent together one after another, and at no more of them than one by one', async () => {
      expect(await together(Array<string>(12).fill('203.0.113.7'))).toBe(5);
    });

    it('does so for the addresses of one network as well, which are counted together', async () => {
      // Five each of six /64 networks of one /56: fifteen wrong ones of all of them make every one of them wait.
      const clients = Array.from({ length: 30 }, (_, i) => `2001:db8:0:${(i % 6) + 1}::1`);

      expect(await together(clients)).toBe(15);
    });

    it('hands on what a sign-in answered and what it threw, and keeps no other client waiting', async () => {
      let letGo!: () => void;
      const held = new Promise<void>((resolve) => (letGo = resolve));
      const slow = gate.inTurn('reviewer', '203.0.113.7', () => held.then(() => 'in'));

      expect(await gate.inTurn('reviewer', '203.0.113.8', async () => 'in as well')).toBe(
        'in as well',
      );
      await expect(
        gate.inTurn('reviewer', '203.0.113.8', () => Promise.reject(new Error('wrong'))),
      ).rejects.toThrow('wrong');
      letGo();
      expect(await slow).toBe('in');
    });
  });

  it('forgets a client that has not failed for an hour', () => {
    fail(4);
    time += 61 * 60_000;
    // Somebody else failing is what clears out the old.
    fail(1, 'admin', '198.51.100.1');
    fail(1);

    expect(wait()).toBe(0);
    fail(3);
    expect(wait()).toBe(0);
  });

  it('logs every failure with the door, the client and the count', () => {
    fail(5);

    expect(logged).toHaveLength(5);
    expect(logged[0]).toBe('failed admin sign-in from 203.0.113.7 (1 in a row)');
    expect(logged[4]).toBe(
      'failed admin sign-in from 203.0.113.7 (5 in a row; next attempt in 30 s)',
    );
  });

  it('counts what is not an address as one client, and keeps none of it', () => {
    for (const client of ['x'.repeat(5000), 'made up', '203.0.113.7, 198.51.100.1', '', 'unknown'])
      gate.failed('admin', client);

    expect(wait('admin', 'made up again')).toBe(30);
    expect(wait('admin', '203.0.113.7')).toBe(0);
    expect(logged).toHaveLength(5);
    expect(logged.every((line) => line.startsWith('failed admin sign-in from unknown ('))).toBe(
      true,
    );
  });

  it('takes every address of one IPv6 network for the one client it is', () => {
    for (let i = 1; i <= 5; i += 1) gate.failed('admin', `2001:db8:1:2::${i}`);

    expect(wait('admin', '2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(30);
    expect(wait('admin', '2001:db8:1:3::1')).toBe(0);
    expect(logged[4]).toBe(
      'failed admin sign-in from 2001:db8:1:2::/64 (5 in a row; next attempt in 30 s)',
    );
  });

  it('makes every /64 of an IPv6 /56 wait once the /56 has failed fifteen times in a row, and names it in the log', () => {
    // Four from each of three /64s and three from a fourth: none of them is held up on its own.
    for (const network of [1, 2, 3]) fail(4, 'admin', `2001:db8:9:${network}::1`);
    fail(3, 'admin', '2001:db8:9:4::1');
    expect(wait('admin', '2001:db8:9:4::1')).toBe(30);
    expect(wait('admin', '2001:db8:9:50::1')).toBe(30);
    expect(wait('admin', '2001:db8:a:1::1')).toBe(0);
    expect(logged.at(-1)).toBe(
      'failed admin sign-in from 2001:db8:9:4::/64 (3 in a row, 15 in 2001:db8:9::/56; next attempt in 30 s)',
    );
    expect(logged.at(-2)).toBe('failed admin sign-in from 2001:db8:9:4::/64 (2 in a row)');

    // A right sign-in from one of its /64s: the /64 and the /56 start from nothing.
    time += 30_000;
    gate.succeeded('admin', '2001:db8:9:4::1');
    expect(wait('admin', '2001:db8:9:1::1')).toBe(0);
    fail(1, 'admin', '2001:db8:9:1::1');
    expect(wait('admin', '2001:db8:9:1::1')).toBe(30);
  });

  it('keeps no more clients in memory than its bound', () => {
    const address = (i: number): string => `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;
    for (let i = 0; i < 10_050; i += 1) gate.failed('admin', address(i));

    // The earliest were dropped to make room.
    fail(4, 'admin', address(0));
    expect(wait('admin', address(0))).toBe(0);
    fail(1, 'admin', address(0));
    expect(wait('admin', address(0))).toBe(30);
  });
});
