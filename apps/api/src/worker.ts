// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { OneLineLogger } from './common/one-line-logger.js';
import { PrismaService } from './prisma/prisma.service.js';
import { ProductImport } from './products/product-import.js';
import { runJobs, workerJobs } from './worker.jobs.js';
import { WorkerModule } from './worker.module.js';

/**
 * Scheduled-tasks process. Runs as a separate container
 * (`npm run start:worker`), so the API can be scaled to several replicas
 * without any of them running these jobs. Each job takes a lock of the
 * database's for as long as it runs: a second worker, or an old one that is
 * still up while a new one starts, leaves a job to whoever is at it.
 */
async function bootstrap(): Promise<void> {
  // No bufferLogs: nothing flushes the buffer of a context without a server, so
  // buffering would swallow every log — including scan errors.
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    logger: new OneLineLogger(),
  });
  const prisma = app.get(PrismaService);
  const logger = new Logger('Worker');
  const jobs = workerJobs(app, logger);

  const tickMs = 60 * 60 * 1000;
  void runJobs(prisma, jobs, logger);
  const tick = setInterval(() => void runJobs(prisma, jobs, logger), tickMs);
  logger.log(`Worker started — every 1h: ${jobs.map(([name]) => name).join(', ')}`);

  // The import of products is looked at every minute beside the pass, which it
  // does not hold up however long it reads; a run the administrator asked for
  // begins within that minute.
  const products = app.get(ProductImport);
  const lookAtImport = (): void =>
    void products.runIfDue().catch((err: unknown) => {
      logger.error(`The import of products failed: ${(err as Error).message}`);
    });
  const importTick = setInterval(lookAtImport, 60_000);

  const shutdown = async (): Promise<void> => {
    clearInterval(tick);
    clearInterval(importTick);
    await app.close();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

void bootstrap();
