// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import net from 'node:net';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { answerTo } from '../testing/answer-to.js';
import { testDatabaseUrl } from '../testing/database.js';
import { connectionTo } from './prisma.service.js';

const BUSY = {
  status: 503,
  body: {
    statusCode: 503,
    error: 'SERVER_BUSY',
    message: 'The server is busy right now. Try again in a moment.',
  },
};

/** A client as the server's, on `url`, that has one connection and waits a fifth of a second for it. */
const clientOn = (url: string): PrismaClient =>
  new PrismaClient({
    adapter: new PrismaPg({ ...connectionTo(url), connectionTimeoutMillis: 200, max: 1 }),
    transactionOptions: { maxWait: 200 },
  });

/** What a request is answered that asks `client` for a statement, and one that asks it for a transaction. */
async function answersOf(client: PrismaClient): Promise<unknown[]> {
  const statement = await client.user.count().catch(answerTo);
  const transaction = await client.$transaction((tx) => tx.user.count()).catch(answerTo);
  return [statement, transaction];
}

/**
 * The words the driver and Prisma fail with are theirs to change: these run against the real ones, so that an update
 * that says it another way shows here.
 */
describe('a request the database gives no connection', () => {
  it('waits for one ten seconds, as a transaction does', () => {
    expect(connectionTo('postgresql://db/diet')).toEqual({
      connectionString: 'postgresql://db/diet',
      connectionTimeoutMillis: 10_000,
    });
  });

  it('is answered as by a busy server where every connection is taken, and served once one is free', async () => {
    const client = clientOn(testDatabaseUrl());
    await client.user.count();
    const taken = client.$queryRaw`SELECT pg_sleep(1)::text`.then(() => 'done');
    await new Promise((free) => setTimeout(free, 50));

    expect(await answersOf(client)).toEqual([BUSY, BUSY]);

    expect(await taken).toBe('done');
    expect(await client.user.count()).toEqual(expect.any(Number));
    await client.$disconnect();
  });

  it('is answered as by a busy server where the database says nothing', async () => {
    const silent = net.createServer(() => undefined);
    await new Promise<void>((open) => silent.listen(0, '127.0.0.1', open));
    const client = clientOn(
      `postgresql://diet:diet@127.0.0.1:${(silent.address() as net.AddressInfo).port}/diet`,
    );

    expect(await answersOf(client)).toEqual([BUSY, BUSY]);

    await client.$disconnect();
    silent.close();
  });

  it('is answered as by a busy server where no database is there', async () => {
    // A port that was free a moment ago.
    const none = net.createServer();
    await new Promise<void>((open) => none.listen(0, '127.0.0.1', open));
    const { port } = none.address() as net.AddressInfo;
    await new Promise((closed) => none.close(closed));
    const client = clientOn(`postgresql://diet:diet@127.0.0.1:${port}/diet`);

    expect(await answersOf(client)).toEqual([BUSY, BUSY]);

    await client.$disconnect();
  });
});
