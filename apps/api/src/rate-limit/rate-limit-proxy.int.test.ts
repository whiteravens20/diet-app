// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Logger } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { HeldSignIns } from '../auth/held-sign-ins.js';
import { Passwords } from '../common/passwords.js';
import { MailService } from '../mail/mail.service.js';
import { resetDatabase } from '../testing/database.js';
import { asAdmin, aUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { SignInGate } from './sign-in-gate.js';
import { WebServer } from './web-server.js';

/** One reverse proxy stands in front and is trusted: it writes the client's address into the header. */
describe('rate limits behind one trusted proxy', () => {
  let t: TestApp;
  let sequence = 0;

  beforeAll(async () => {
    t = await createTestApp({ TRUST_PROXY: '1' });
    await resetDatabase(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  const register = (forwardedFor: string) =>
    t
      .http()
      .post('/api/auth/register')
      .set('X-Forwarded-For', forwardedFor)
      .send({
        email: `visitor-${(sequence += 1)}-${Date.now().toString(36)}@example.test`,
        password: 'Integration-Passw0rd',
        displayName: 'Visitor',
      });
  const basic = asAdmin;

  describe('signing in', () => {
    const login = (from: string, email: string, password: string) =>
      t.http().post('/api/auth/login').set('X-Forwarded-For', from).send({ email, password });

    it('counts wrong passwords against the account and the address together, so that a stranger cannot keep the owner out', async () => {
      const owner = await aUser(t);
      for (let i = 0; i < 10; i += 1)
        expect((await login('203.0.113.101', owner.email, 'not-the-password')).status).toBe(401);

      // The address that guessed is held up for a quarter of an hour, right password or not.
      const held = await login('203.0.113.101', owner.email, owner.password);
      expect(held.status).toBe(429);
      expect(held.body.error).toBe('RATE_LIMITED');
      expect(Number(held.headers['retry-after'])).toBeGreaterThan(600);
      // The owner, at another address, signs in as if nothing had happened.
      expect((await login('203.0.113.102', owner.email, owner.password)).status).toBe(200);
    });

    it("takes the proxy's word for the address, whatever the web server's own header says", async () => {
      // The tests' requests come from the loopback, which the web server's name is made to resolve to.
      const web = t.app.get(WebServer);
      web.resolve = async () => ['127.0.0.1', '::1'];
      await web.refresh();
      try {
        const owner = await aUser(t);
        const tried = (client: string, password: string) =>
          login('203.0.113.131', owner.email, password).set('X-Client-Address', client);
        for (let i = 0; i < 10; i += 1)
          expect((await tried(`203.0.113.${140 + i}`, 'not-the-password')).status).toBe(401);

        expect((await tried('203.0.113.150', owner.password)).status).toBe(429);
      } finally {
        web.resolve = async () => [];
        await web.refresh();
      }
    });

    it('takes every address of one IPv6 network for the one client it is', async () => {
      const owner = await aUser(t);
      for (let i = 0; i < 10; i += 1)
        await login(`2001:db8:1:2::${i + 1}`, owner.email, 'not-the-password');

      expect(
        (await login('2001:db8:1:2:aaaa:bbbb:cccc:dddd', owner.email, owner.password)).status,
      ).toBe(429);
      expect((await login('2001:db8:1:3::1', owner.email, owner.password)).status).toBe(200);
    });

    it('lets one account be tried fifty times in a quarter of an hour from everywhere together', async () => {
      const owner = await aUser(t);
      for (let address = 1; address <= 5; address += 1) {
        for (let i = 0; i < 10; i += 1)
          expect(
            (await login(`203.0.113.${110 + address}`, owner.email, 'not-the-password')).status,
          ).toBe(401);
      }

      // Five addresses used up what the account allows: a sixth is refused before its password is looked at.
      expect((await login('203.0.113.120', owner.email, owner.password)).status).toBe(429);
      // Nobody else's account is held up by it.
      const other = await aUser(t);
      expect((await login('203.0.113.120', other.email, other.password)).status).toBe(200);
    });

    it("counts the tries at one account from all of an IPv6 /56 together, before the account's own, so that its /64s cannot keep the owner out", async () => {
      const owner = await aUser(t);
      const seen: number[] = [];
      for (let network = 1; network <= 6; network += 1)
        for (let i = 0; i < 10; i += 1)
          seen.push(
            (await login(`2001:db8:5:${network}::1`, owner.email, 'not-the-password')).status,
          );

      // Thirty from the /56, and the rest refused before the account's fifty see them.
      expect(seen).toEqual([...Array(30).fill(401), ...Array(30).fill(429)]);
      expect((await login('2001:db8:6:1::1', owner.email, owner.password)).status).toBe(200);
      // A sender in the same /56 waits with it.
      expect((await login('2001:db8:5:99::1', owner.email, owner.password)).status).toBe(429);
    });

    it("tells the owner by mail once a day, and the log once a wait, when the account's fifty are used up", async () => {
      const owner = await aUser(t);
      const mail = t.app.get(MailService);
      const notice = vi.spyOn(mail, 'sendSignInsHeldNotice');
      const lines: string[] = [];
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
        lines.push(String(message));
      });
      const held = () => lines.filter((line) => line.startsWith('fifty wrong passwords'));
      try {
        const fifty = async (email: string) => {
          for (let address = 1; address <= 5; address += 1)
            for (let i = 0; i < 10; i += 1)
              await login(`198.51.100.${address}`, email, 'not-the-password');
        };
        await fifty(owner.email);
        for (let i = 0; i < 3; i += 1)
          expect((await login(`198.51.100.${20 + i}`, owner.email, owner.password)).status).toBe(
            429,
          );
        await mail.idle();
        expect(notice).toHaveBeenCalledTimes(1);
        expect(notice).toHaveBeenCalledWith(owner.email, 'en');
        expect(held()).toHaveLength(1);
        expect(held()[0]).not.toContain(owner.email);
        expect(held()[0]).not.toContain('198.51.100');

        // The next wait, later the same day: the log says so again, and the owner is not mailed again.
        const gate = t.app.get(HeldSignIns);
        gate.now = () => Date.now() + 16 * 60_000;
        expect((await login('198.51.100.30', owner.email, owner.password)).status).toBe(429);
        await mail.idle();
        expect(notice).toHaveBeenCalledTimes(1);
        expect(held()).toHaveLength(2);
        expect(
          await t.prisma.accountMail.count({ where: { userId: owner.id, kind: 'sign_in_held' } }),
        ).toBe(1);
        gate.now = Date.now;

        // An address that has no account is held as well, and nobody is mailed.
        await fifty('nobody-held@example.test');
        expect((await login('198.51.100.40', 'nobody-held@example.test', 'x')).status).toBe(429);
        await mail.idle();
        expect(notice).toHaveBeenCalledTimes(1);
        expect(held()).toHaveLength(3);
      } finally {
        warn.mockRestore();
        notice.mockRestore();
      }
    });
  });

  describe('a route that tries a credential', () => {
    const fresh = (): string => `nobody-${(sequence += 1)}-${Date.now().toString(36)}@example.test`;
    const statuses = async (
      count: number,
      send: (index: number) => Promise<{ status: number }>,
    ): Promise<number[]> => {
      const seen: number[] = [];
      for (let index = 0; index < count; index += 1) seen.push((await send(index)).status);
      return seen;
    };

    it('counts sign-ins against the address they come from as well, whatever the account', async () => {
      const user = await aUser(t);
      const login = (from: string, email: string, password: string) =>
        t.http().post('/api/auth/login').set('X-Forwarded-For', from).send({ email, password });

      // Thirty accounts in a quarter of an hour, one try each: no account ran out, the address did.
      expect(await statuses(30, () => login('203.0.113.130', fresh(), 'whatever-it-is'))).toEqual(
        Array(30).fill(401),
      );
      expect((await login('203.0.113.130', user.email, user.password)).status).toBe(429);
      expect((await login('203.0.113.131', user.email, user.password)).status).toBe(200);
    });

    it('counts made-up tokens against the address they come from', async () => {
      const refresh = (from: string, refreshToken: string) =>
        t.http().post('/api/auth/refresh').set('X-Forwarded-For', from).send({ refreshToken });

      expect(await statuses(31, (index) => refresh('203.0.113.140', `made-up-${index}`))).toEqual([
        ...Array(30).fill(401),
        429,
      ]);
      expect((await refresh('203.0.113.141', 'made-up-0')).status).toBe(401);
    });

    it('lets one address ask for fifteen password resets in a quarter of an hour, whoever they are for', async () => {
      const ask = (from: string) =>
        t
          .http()
          .post('/api/auth/password-reset/request')
          .set('X-Forwarded-For', from)
          .send({ email: fresh() });

      expect(await statuses(16, () => ask('203.0.113.150'))).toEqual([...Array(15).fill(202), 429]);
      expect((await ask('203.0.113.151')).status).toBe(202);
    });

    it('lets each sender ask five resets of one address in a quarter of an hour, and all of them together twenty', async () => {
      const email = fresh();
      const ask = (from: string) =>
        t
          .http()
          .post('/api/auth/password-reset/request')
          .set('X-Forwarded-For', from)
          .send({ email });

      for (let sender = 1; sender <= 4; sender += 1)
        expect(await statuses(6, () => ask(`203.0.113.17${sender}`))).toEqual([
          ...Array(5).fill(202),
          429,
        ]);
      expect((await ask('203.0.113.175')).status).toBe(429);
    });

    it('counts the requests of all of an IPv6 /56 together, at three times what one sender may, and says what the sender has left', async () => {
      // The headers of a route that tries no credential are the sender's own count, not its network's.
      const health = await t.http().get('/api/health').set('X-Forwarded-For', '2001:db8:d:1::1');
      expect(Number(health.headers['x-ratelimit-limit'])).toBe(100_000);
      expect(Number(health.headers['x-ratelimit-remaining'])).toBe(99_999);

      const ask = (from: string) =>
        t
          .http()
          .post('/api/auth/password-reset/request')
          .set('X-Forwarded-For', from)
          .send({ email: fresh() });
      const seen: number[] = [];
      for (let network = 1; network <= 4; network += 1)
        for (let i = 0; i < 12; i += 1) seen.push((await ask(`2001:db8:d:${network}::1`)).status);

      // Fifteen a quarter of an hour from one sender, none of whom sent so many, and forty-five from its /56.
      expect(seen.slice(0, 45)).toEqual(Array(45).fill(202));
      expect(seen.slice(45)).toEqual([429, 429, 429]);
    });

    it('lets the senders of one IPv6 /56 together ask three times what one may of one address', async () => {
      const email = fresh();
      const ask = (from: string) =>
        t
          .http()
          .post('/api/auth/password-reset/request')
          .set('X-Forwarded-For', from)
          .send({ email });

      for (let network = 1; network <= 3; network += 1)
        expect(await statuses(5, () => ask(`2001:db8:7:${network}::1`))).toEqual(
          Array(5).fill(202),
        );
      expect((await ask('2001:db8:7:4::1')).status).toBe(429);
      expect((await ask('2001:db8:8:1::1')).status).toBe(202);
    });

    it('lets one address try ten links from mails a minute', async () => {
      const verify = (from: string, token: string) =>
        t.http().post('/api/auth/verify-email').set('X-Forwarded-For', from).send({ token });

      expect(await statuses(11, (index) => verify('203.0.113.160', `token-${index}`))).toEqual([
        ...Array(10).fill(400),
        429,
      ]);
      expect((await verify('203.0.113.161', 'token-0')).status).toBe(400);
    });
  });

  it('gives two clients an allowance each, of accounts in a day and of requests in a minute', async () => {
    const first: string[] = [];
    let held: number | undefined;
    for (let i = 0; i < 11; i += 1) {
      const res = await register('203.0.113.7');
      first.push(res.status === 201 ? 'opened' : (res.body as { error: string }).error);
      held ??= res.status === 429 ? Number(res.headers['retry-after']) : undefined;
    }

    expect(first).toEqual([
      ...Array(3).fill('opened'),
      ...Array(7).fill('TOO_MANY_SIGN_UPS'),
      'RATE_LIMITED',
    ]);
    // Until the first of the three is a day old.
    expect(held).toBeGreaterThan(86_000);
    expect((await register('203.0.113.8')).status).toBe(201);
  });

  it('gives all of an IPv6 /56 together three times the accounts one address opens in a day', async () => {
    const opened: number[] = [];
    for (let network = 1; network <= 4; network += 1)
      for (let i = 0; i < 3; i += 1)
        opened.push((await register(`2001:db8:9:${network}::1`)).status);

    expect(opened).toEqual([...Array(9).fill(201), ...Array(3).fill(429)]);
    expect((await register('2001:db8:a:1::1')).status).toBe(201);
  });

  it('counts a sign-up refused for an address that has an account as one that opened an account', async () => {
    const taken = await aUser(t);
    for (let i = 0; i < 3; i += 1) {
      const again = await t
        .http()
        .post('/api/auth/register')
        .set('X-Forwarded-For', '203.0.113.9')
        .send({ email: taken.email, password: 'Integration-Passw0rd', displayName: 'Again' });
      expect(again.status).toBe(409);
    }

    // Three refusals told of three addresses: the day's places of that client are used up.
    const fourth = await register('203.0.113.9');
    expect(fourth.status).toBe(429);
    expect(fourth.body.error).toBe('TOO_MANY_SIGN_UPS');
    expect((await register('203.0.113.19')).status).toBe(201);
  });

  it('counts the health probe for each client on its own', async () => {
    const remaining = async (from: string): Promise<number> =>
      Number(
        (await t.http().get('/api/health').set('X-Forwarded-For', from).expect(200)).headers[
          'x-ratelimit-remaining'
        ],
      );

    const first = await remaining('203.0.113.170');
    expect(first).toBeGreaterThan(0);
    expect(await remaining('203.0.113.170')).toBe(first - 1);
    // Somebody flooding the route from one address does not use up a probe's allowance at another.
    expect(await remaining('203.0.113.171')).toBe(first);
  });

  it('believes the address the proxy wrote, not one a client wrote in front of it', async () => {
    // The proxy appends what it saw; whatever stood there before is the client's own claim.
    const res = await register('198.51.100.99, 203.0.113.7');

    // Counted as 203.0.113.7, whose allowance the first test used up.
    expect(res.status).toBe(429);
  });

  it('shows the administrator the client it took the request for', async () => {
    const res = await t
      .http()
      .get('/api/admin/connection')
      .set(basic)
      .set('X-Forwarded-For', '198.51.100.99, 203.0.113.21')
      .expect(200);

    expect(res.body).toMatchObject({
      clientAddress: '203.0.113.21',
      forwardedFor: '198.51.100.99, 203.0.113.21',
      forwardedHops: 2,
      trustProxy: 1,
      countedAsProxy: false,
      overTrusted: false,
    });
    expect(res.body.peerAddress).not.toBe('203.0.113.21');
  });

  it('tells the administrator when the setting counts a proxy the request did not pass', async () => {
    // No proxy wrote the header: whoever reaches the API this way could write it themselves.
    const res = await t.http().get('/api/admin/connection').set(basic).expect(200);

    expect(res.body).toMatchObject({
      forwardedFor: null,
      forwardedHops: 0,
      trustProxy: 1,
      overTrusted: true,
    });
  });

  it('counts a wrong administrator password against the client, not against the proxy', async () => {
    const signIn = (password: string, from: string) =>
      t
        .http()
        .post('/api/admin/session')
        .set({ Origin: 'http://localhost:3000', 'X-Forwarded-For': from })
        .send({ user: 'admin', password });
    for (let i = 0; i < 5; i += 1) await signIn('not-the-password', '203.0.113.50').expect(401);

    // The guesser waits; the administrator, at another address, does not.
    expect(
      (await signIn('integration-test-admin-password', '203.0.113.50').expect(429)).body.error,
    ).toBe('TOO_MANY_ATTEMPTS');
    await signIn('integration-test-admin-password', '203.0.113.60').expect(204);
  });

  it("looks at the reviewers' password once the tries a client sent before have been counted: the one after the fifth wrong one waits", async () => {
    await t
      .http()
      .patch('/api/admin/instance-settings')
      .set(basic)
      .send({ reviewerEnabled: true, reviewerPassword: 'Reviewers-Passw0rd' })
      .expect(200);
    const gate = t.app.get(SignInGate);
    const passwords = t.app.get(Passwords);
    const matches = passwords.matches.bind(passwords);
    let goOn!: () => void;
    const held = new Promise<void>((resolve) => (goOn = resolve));
    const looked = vi
      .spyOn(passwords, 'matches')
      .mockImplementation((given, hash) => held.then(() => matches(given, hash)));
    const asked = vi.spyOn(gate, 'inTurn');
    const signIn = async (password: string) => {
      const res = await t
        .http()
        .post('/api/review/auth')
        .set({ Origin: 'http://localhost:3000', 'X-Forwarded-For': '203.0.113.70' })
        .send({ password, label: 'pl reviewer' });
      return [res.status, res.body.error];
    };
    for (let i = 0; i < 4; i += 1) gate.failed('reviewer', '203.0.113.70');

    // The right one is sent while the fifth wrong one is being looked at.
    const wrong = signIn('not-the-password');
    await vi.waitFor(() => expect(looked).toHaveBeenCalledTimes(1));
    const right = signIn('Reviewers-Passw0rd');
    await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
    goOn();

    expect(await wrong).toEqual([401, 'INVALID_REVIEWER_PASSWORD']);
    expect(await right).toEqual([429, 'TOO_MANY_ATTEMPTS']);
    expect(looked).toHaveBeenCalledTimes(1);
    looked.mockRestore();
    asked.mockRestore();
  });
});
