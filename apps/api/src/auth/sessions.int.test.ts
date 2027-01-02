// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { SecondFactorSetup } from '@diet-app/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { anAuthenticator } from '../testing/authenticator.js';
import { resetDatabase } from '../testing/database.js';
import { aSession, aUser, as, race, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';
import { AccountSecondFactor } from './account-second-factor.service.js';
import { SessionsService, type OpenedSession } from './sessions.service.js';

const DAY = 86_400_000;

describe('the session of an account', () => {
  let t: TestApp;
  let sessions: SessionsService;
  let user: TestUser;

  beforeAll(async () => {
    t = await createTestApp();
    sessions = t.app.get(SessionsService);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    user = await aUser(t);
  });

  const refusedAs = (error: string) => ({ response: { error } });
  const refresh = (token: string) => sessions.refresh(token);
  /** Sign in again: a second session of the same account. */
  const signIn = (): Promise<OpenedSession> => aSession(t, user);
  /** Let the moment in which a token was just used go by. */
  const later = () =>
    t.prisma.refreshToken.updateMany({
      where: { rotatedAt: { not: null } },
      data: { rotatedAt: new Date(Date.now() - 11_000) },
    });
  const works = async (token: string): Promise<boolean> =>
    refresh(token).then(
      () => true,
      () => false,
    );

  describe('a refresh token', () => {
    it('is given for the next one once, and the session goes on with that', async () => {
      const second = (await refresh(user.refreshToken)).tokens.refreshToken;
      const third = (await refresh(second)).tokens.refreshToken;

      expect(new Set([user.refreshToken, second, third]).size).toBe(3);
      expect(await works(third)).toBe(true);
    });

    it('used a second time ends the whole session: the token that came after it stops working too', async () => {
      const second = (await refresh(user.refreshToken)).tokens.refreshToken;
      await later();

      await expect(refresh(user.refreshToken)).rejects.toMatchObject(refusedAs('INVALID_REFRESH'));

      expect(await works(second)).toBe(false);
    });

    it('that was copied is of no use once the owner has gone on, and using it ends the session it was copied from', async () => {
      const stolen = user.refreshToken;
      const owners = (await refresh(user.refreshToken)).tokens.refreshToken;
      await later();

      // Whoever copied the token tries it.
      expect(await works(stolen)).toBe(false);
      // The owner is signed out, which is how they learn of it; nobody holds a token that works.
      expect(await works(owners)).toBe(false);
    });

    it('that was copied and used first is found out when the owner comes back, however far the thief has gone on by then', async () => {
      const owners = user.refreshToken;
      let thiefs = (await refresh(user.refreshToken)).tokens.refreshToken;
      await later();
      thiefs = (await refresh(thiefs)).tokens.refreshToken;
      await later();
      thiefs = (await refresh(thiefs)).tokens.refreshToken;
      await later();

      await expect(refresh(owners)).rejects.toMatchObject(refusedAs('INVALID_REFRESH'));

      expect(await works(thiefs)).toBe(false);
    });

    it('used twice within a moment is two tabs, not a theft: the second is told so, and the session lives', async () => {
      const second = (await refresh(user.refreshToken)).tokens.refreshToken;

      await expect(refresh(user.refreshToken)).rejects.toMatchObject({
        status: 409,
        response: { error: 'SESSION_JUST_REFRESHED' },
      });

      expect(await works(second)).toBe(true);
    });

    it('presented by two requests at the same moment goes on as one session', async () => {
      const results = await race(2, () => refresh(user.refreshToken));

      const won = results.filter((result) => result.status === 'fulfilled');
      expect(won).toHaveLength(1);
      expect(results.find((result) => result.status === 'rejected')).toMatchObject({
        reason: refusedAs('SESSION_JUST_REFRESHED'),
      });
      // One token of the session works, and it is the one that was handed out.
      expect(
        await t.prisma.refreshToken.count({
          where: { userId: user.id, rotatedAt: null, revokedAt: null },
        }),
      ).toBe(1);
      expect(
        await works((won[0] as PromiseFulfilledResult<OpenedSession>).value.tokens.refreshToken),
      ).toBe(true);
    });

    it('that nobody was given is refused, and ends nothing', async () => {
      await expect(refresh('f'.repeat(96))).rejects.toMatchObject(refusedAs('INVALID_REFRESH'));

      expect(await works(user.refreshToken)).toBe(true);
    });
  });

  describe('a refresh token presented again under the key it was used with', () => {
    const KEY = '9c1f0c3e-3c61-4a0e-9a0c-2f7f5f1f6f10';
    /** Let the time since a token was used be `ms`. */
    const since = (ms: number) =>
      t.prisma.refreshToken.updateMany({
        where: { rotatedAt: { not: null } },
        data: { rotatedAt: new Date(Date.now() - ms) },
      });
    const sentWith = async (key: string | null, token = user.refreshToken) =>
      (await sessions.refresh(token, key)).tokens.refreshToken;

    it.each([
      ['at once', 0],
      ['a minute later', 60_000],
      ['after a night', 10 * 3_600_000],
    ])('%s is the request whose answer was lost: the same next token', async (_when, ms) => {
      const lost = await sentWith(KEY);
      await since(ms);

      expect(await sentWith(KEY)).toBe(lost);
      expect(await sentWith(KEY)).toBe(lost);

      // The session goes on with it, as if the first answer had come.
      expect(await works(lost)).toBe(true);
      expect(lost).toMatch(/^[0-9a-f]{96}$/);
    });

    it('is given the same one by another process of the API', async () => {
      const another = await createTestApp();
      try {
        const lost = await sentWith(KEY);
        const { tokens } = await another.app.get(SessionsService).refresh(user.refreshToken, KEY);

        expect(tokens.refreshToken).toBe(lost);
      } finally {
        await another.close();
      }
    });

    it('by two requests at the same moment is one, and both are given the same', async () => {
      const both = await race(2, () => sentWith(KEY));

      const given = both.map((one) => (one.status === 'fulfilled' ? one.value : one.reason));
      expect(given[0]).toMatch(/^[0-9a-f]{96}$/);
      expect(given[1]).toBe(given[0]);
      expect(
        await t.prisma.refreshToken.count({
          where: { userId: user.id, rotatedAt: null, revokedAt: null },
        }),
      ).toBe(1);
    });

    it('is a copy once somebody has gone on with the token that was given for it: the session ends', async () => {
      const next = await sentWith(KEY);
      const after = (await refresh(next)).tokens.refreshToken;
      await later();

      await expect(sentWith(KEY)).rejects.toMatchObject(refusedAs('INVALID_REFRESH'));

      expect(await works(after)).toBe(false);
    });

    it('is a copy more than a day later', async () => {
      const next = await sentWith(KEY);
      await since(DAY + 60_000);

      await expect(sentWith(KEY)).rejects.toMatchObject(refusedAs('INVALID_REFRESH'));

      expect(await works(next)).toBe(false);
    });

    it.each([
      ['another key', 'e7d8a2b4-0f3a-4d0e-8b2e-6a1d2c3b4a5f'],
      ['no key', null],
    ])(
      'is nobody’s business with %s: a copy of the token alone gets nothing',
      async (_what, key) => {
        const owners = await sentWith(KEY);
        await expect(sentWith(key)).rejects.toMatchObject(refusedAs('SESSION_JUST_REFRESHED'));
        await later();

        await expect(sentWith(key)).rejects.toMatchObject(refusedAs('INVALID_REFRESH'));

        expect(await works(owners)).toBe(false);
      },
    );

    it('gets nothing of a session that was ended meanwhile', async () => {
      const lost = await sentWith(KEY);
      await sessions.endAll(user.id);

      await expect(sentWith(KEY)).rejects.toMatchObject(refusedAs('INVALID_REFRESH'));

      expect(await works(lost)).toBe(false);
    });

    it('gets no token that has run out meanwhile', async () => {
      const lost = await sentWith(KEY);
      await since(3 * 3_600_000);
      await t.prisma.refreshToken.updateMany({
        where: { userId: user.id, rotatedAt: null },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      await expect(sentWith(KEY)).rejects.toMatchObject(refusedAs('INVALID_REFRESH'));
      expect(await works(lost)).toBe(false);
    });

    it('leads on from token to token, each worked out anew: the same key gives no two the same', async () => {
      const second = await sentWith(KEY);
      const third = await sentWith(KEY, second);

      expect(new Set([user.refreshToken, second, third]).size).toBe(3);
      expect(await works(third)).toBe(true);
    });
  });

  describe('a session', () => {
    it('says which one it is, and keeps being that one as it goes on', async () => {
      const opened = await signIn();
      const refreshed = await refresh(opened.tokens.refreshToken);

      expect(opened.sessionId).toMatch(/^[0-9a-f-]{36}$/);
      expect(refreshed.sessionId).toBe(opened.sessionId);
      expect((await signIn()).sessionId).not.toBe(opened.sessionId);
    });

    it('ends when it has lasted its longest, however often it was used', async () => {
      const opened = await signIn();
      const row = await t.prisma.refreshToken.findFirstOrThrow({
        where: { familyId: opened.sessionId },
      });
      // Ninety days from when it began, by default.
      expect(Math.round((row.familyExpiresAt.getTime() - row.createdAt.getTime()) / DAY)).toBe(90);

      // On its last day, a token is good for no longer than the session.
      const lastDay = new Date(Date.now() + DAY / 2);
      await t.prisma.refreshToken.updateMany({
        where: { familyId: opened.sessionId },
        data: { familyExpiresAt: lastDay },
      });
      const next = await refresh(opened.tokens.refreshToken);
      const nextRow = await t.prisma.refreshToken.findFirstOrThrow({
        where: { familyId: opened.sessionId, rotatedAt: null },
      });
      expect(nextRow.expiresAt.getTime()).toBe(lastDay.getTime());

      // And after it, none is good.
      await t.prisma.refreshToken.updateMany({
        where: { familyId: opened.sessionId },
        data: { familyExpiresAt: new Date(Date.now() - 1000) },
      });
      await expect(refresh(next.tokens.refreshToken)).rejects.toMatchObject(
        refusedAs('INVALID_REFRESH'),
      );
    });

    it('ends when it is signed out of, with every token it ever had', async () => {
      const first = (await signIn()).tokens.refreshToken;
      const second = (await refresh(first)).tokens.refreshToken;

      await sessions.end(second);
      await later();

      expect(await works(second)).toBe(false);
      expect(await works(first)).toBe(false);
    });

    it('is one of several: what ends one leaves the others', async () => {
      const laptop = await signIn();
      const phone = await signIn();
      const next = (await refresh(laptop.tokens.refreshToken)).tokens.refreshToken;
      await later();

      // The laptop's session is ended by a token used twice; the phone's is signed out of.
      await refresh(laptop.tokens.refreshToken).catch(() => undefined);
      expect(await works(next)).toBe(false);
      expect(await works(phone.tokens.refreshToken)).toBe(true);
      expect(await works(user.refreshToken)).toBe(true);
    });
  });

  describe('changed while a refresh of it is under way', () => {
    /** What a refresh waits for before it writes its next token, while a test holds it. */
    const LOCK = 471_100;

    beforeEach(async () => {
      await t.prisma.$executeRawUnsafe(`
        CREATE FUNCTION wait_before_a_token() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_advisory_xact_lock(${LOCK}); RETURN NEW; END $$`);
      await t.prisma.$executeRawUnsafe(`
        CREATE TRIGGER wait_before_a_token BEFORE INSERT ON "RefreshToken"
        FOR EACH ROW EXECUTE FUNCTION wait_before_a_token()`);
    });

    afterEach(async () => {
      await t.prisma.$executeRawUnsafe('DROP FUNCTION wait_before_a_token CASCADE');
    });

    /** Wait until `many` requests to the database wait for a lock. */
    const waiting = (many: number) =>
      vi.waitFor(async () => {
        const [found] = await t.prisma.$queryRaw<{ many: number }[]>`
          SELECT count(*)::int AS many FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        expect(found!.many).toBe(many);
      });

    /** Run `first` as far as the lock and `second` as far as `first` lets it, then let both go on to their ends. */
    async function together<A, B>(
      first: () => Promise<A>,
      second: () => Promise<B>,
    ): Promise<[A, B]> {
      let goOn!: () => void;
      const held = new Promise<void>((resolve) => (goOn = resolve));
      let locked!: () => void;
      const holds = new Promise<void>((resolve) => (locked = resolve));
      const holding = t.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK})`;
        locked();
        await held;
      });
      await holds;
      const one = first();
      await waiting(1);
      const other = second();
      await waiting(2);
      goOn();
      await holding;
      return Promise.all([one, other]);
    }

    it.each([
      ['by signing out everywhere', (session: OpenedSession) => sessions.endAll(session.user.id)],
      ['by signing out', (session: OpenedSession) => sessions.end(session.tokens.refreshToken)],
      [
        'from another device',
        (session: OpenedSession) => sessions.endOne(session.user.id, session.sessionId),
      ],
    ])('and ended %s, is over with the token the refresh answers with', async (_how, end) => {
      const session = await signIn();

      const [refreshed] = await together(
        () => refresh(session.tokens.refreshToken),
        () => end(session),
      );

      expect(await works(refreshed.tokens.refreshToken)).toBe(false);
      expect(await sessions.isOpen(user.id, session.sessionId)).toBe(false);
    });

    describe('by the second step switched on', () => {
      /** What switches the second step on from the session of `user`, ready to be sent. */
      async function switchOn(): Promise<() => Promise<void>> {
        const app = anAuthenticator(t);
        const setup: SecondFactorSetup = await t.app
          .get(AccountSecondFactor)
          .propose(user.id, { currentPassword: user.password });
        return () =>
          t
            .http()
            .post('/api/users/me/second-factor')
            .set(as(user))
            .send({ enrolment: setup.enrolment, code: app.code(setup.secret) })
            .expect(201)
            .then(() => undefined);
      }

      it('in another session, is over for good: it does not come back once the step is switched off', async () => {
        const other = await signIn();

        const [refreshed] = await together(
          () => refresh(other.tokens.refreshToken),
          await switchOn(),
        );
        await t.app.get(AccountSecondFactor).removeFor(user.email);

        expect(await works(refreshed.tokens.refreshToken)).toBe(false);
        expect(await sessions.isOpen(user.id, other.sessionId)).toBe(false);
      });

      it('in this one, goes on, whichever of the two comes first', async () => {
        const [refreshed] = await together(() => refresh(user.refreshToken), await switchOn());
        const next = await refresh(refreshed.tokens.refreshToken);
        await t.app.get(AccountSecondFactor).removeFor(user.email);

        // The other way round: the change holds the account, and the refresh looked at its token before it.
        await t.prisma.$executeRawUnsafe(`
          CREATE TRIGGER wait_before_a_change BEFORE UPDATE ON "RefreshToken"
          FOR EACH ROW EXECUTE FUNCTION wait_before_a_token()`);
        const [, after] = await together(await switchOn(), () => refresh(next.tokens.refreshToken));

        expect(await works(after.tokens.refreshToken)).toBe(true);
      });
    });
  });
});
