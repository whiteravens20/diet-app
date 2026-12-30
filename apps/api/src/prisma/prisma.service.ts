// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from '@prisma/client';
import type { WorkerEnv } from '../config/env.js';

/**
 * How long a transaction may wait for a connection and how long it may last, in milliseconds. Prisma's own two and five
 * seconds are too tight for a plan of four weeks, or a list that touches many rows of a pantry, where the disk is slow or
 * the machine is busy: the write would be cut off at the same place every time.
 */
const TRANSACTIONS = { maxWait: 10_000, timeout: 30_000 } as const;

/**
 * How the driver connects: a statement waits for a connection, one of the pool or a new one, as long as a transaction
 * does. Left to the driver it waits for ever, so a database gone quiet kept every request waiting until it was back;
 * now a request is refused as by a busy server (`AllExceptionsFilter`). A statement under way has no limit here: a load
 * of the catalogue or an import of products has ones longer than any request's, and the driver puts a connection whose
 * statement it gave up on back into the pool, with its transaction still open.
 */
export const connectionTo = (url: string) => ({
  connectionString: url,
  connectionTimeoutMillis: TRANSACTIONS.maxWait,
});

/** How much of a slow statement is written to the log. */
const MOST_OF_A_STATEMENT = 400;

/** A statement as the log gets it: one line, of a length. It holds placeholders, never the values that went with them. */
export function statementForLog(query: string): string {
  const line = query.replace(/\s+/g, ' ').trim();
  return line.length > MOST_OF_A_STATEMENT ? `${line.slice(0, MOST_OF_A_STATEMENT)}…` : line;
}

/**
 * Prisma client wrapper with Nest lifecycle hooks. Prisma 7 connects through a
 * driver adapter — here the `pg` adapter, pointed at the boot-validated
 * `DATABASE_URL` (resolved via ConfigService, not raw process.env).
 *
 * With `SLOW_QUERY_MS` set, every statement is timed and one that took that
 * long or longer is logged as a warning: the statement with its placeholders,
 * and how long it took. The values of a statement are data of the instance's
 * users and are not logged.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger('Database');

  constructor(config: ConfigService<WorkerEnv, true>) {
    const slow = config.get('SLOW_QUERY_MS', { infer: true });
    super({
      adapter: new PrismaPg(connectionTo(config.get('DATABASE_URL', { infer: true }))),
      transactionOptions: TRANSACTIONS,
      ...(slow === undefined ? {} : { log: [{ emit: 'event' as const, level: 'query' as const }] }),
    });
    if (slow !== undefined) {
      this.onStatement((event) => {
        if (event.duration >= slow)
          this.logger.warn(
            `A statement took ${Math.round(event.duration)} ms: ${statementForLog(event.query)}`,
          );
      });
    }
  }

  /**
   * Hear of every statement and how long it took. Nothing is heard unless
   * `SLOW_QUERY_MS` is set, which is what makes the client time its statements.
   */
  onStatement(listener: (event: Prisma.QueryEvent) => void): void {
    (
      this as unknown as { $on(event: 'query', listener: (event: Prisma.QueryEvent) => void): void }
    ).$on('query', listener);
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  /** The last step of an end: until then what is under way still needs the database. */
  async onApplicationShutdown(): Promise<void> {
    await this.$disconnect();
  }
}
