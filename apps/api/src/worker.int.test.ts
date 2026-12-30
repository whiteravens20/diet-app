// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { INestApplicationContext, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SeedRunner } from './admin/seed/runner.js';
import { runAlone } from './common/job-lock.js';
import { workerEnvSchema } from './config/env.js';
import { PlanGenerationService } from './meal-plans/plan-generation.service.js';
import { PrismaService } from './prisma/prisma.service.js';
import { ProductImport } from './products/product-import.js';
import { resetDatabase } from './testing/database.js';
import { aProfile, aUser } from './testing/factories.js';
import { createTestApp, type TestApp } from './testing/test-app.js';
import { type Job, runJobs, workerJobs } from './worker.jobs.js';

describe('the worker', () => {
  /** The API beside it: it gives the test its settings, its database and an account. */
  let t: TestApp;
  let worker: INestApplicationContext;
  let prisma: PrismaService;
  let jobs: Job[];
  const log = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const logger = log as unknown as Logger;

  beforeAll(async () => {
    t = await createTestApp();
    const { WorkerModule } = await import('./worker.module.js');
    worker = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
    prisma = worker.get(PrismaService);
    jobs = workerJobs(worker, logger);
  });

  afterAll(async () => {
    await worker.close();
    await t.close();
  });

  beforeEach(async () => {
    await resetDatabase(t.prisma);
    vi.clearAllMocks();
  });

  describe('says how its pass went, for the administrator', () => {
    const pass = () => t.prisma.jobState.findUnique({ where: { name: 'worker pass' } });

    it('with the jobs that failed, each failing on its own', async () => {
      const before = Date.now();

      await runJobs(
        prisma,
        [
          ['first', () => Promise.reject(new Error('no'))],
          ['second', () => Promise.resolve()],
          ['third', () => Promise.reject(new Error('no'))],
        ],
        logger,
      );

      const row = await pass();
      expect(row?.state).toEqual({ failed: 2 });
      expect(row!.heartbeatAt.getTime()).toBeGreaterThanOrEqual(before);
    });

    it('and starts anew with each pass', async () => {
      await runJobs(prisma, [['first', () => Promise.reject(new Error('no'))]], logger);
      await runJobs(prisma, [['first', () => Promise.resolve()]], logger);

      expect((await pass())?.state).toEqual({ failed: 0 });
    });
  });

  it("starts with what its jobs need, and without the plans and the administrator's runners", () => {
    expect(jobs.length).toBeGreaterThan(0);
    expect(() => worker.get(PlanGenerationService, { strict: false })).toThrow();
    expect(() => worker.get(SeedRunner, { strict: false })).toThrow();
  });

  it("holds none of the API's secrets, though they stand in the environment it was started in", () => {
    for (const key of [
      'JWT_ACCESS_SECRET',
      'AI_KEY_ENCRYPTION_SECRET',
      'DATA_ENCRYPTION_SECRET',
      'ADMIN_PASSWORD',
    ]) {
      expect(t.app.get(ConfigService).get(key), key).toBeTruthy();
      expect(worker.get(ConfigService).get(key), key).toBeUndefined();
    }
  });

  it('reads no setting it is not told, as it starts, runs its jobs and looks at the import', async () => {
    const { WorkerModule } = await import('./worker.module.js');
    const read = vi.spyOn(ConfigService.prototype, 'get');
    const another = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
    const settings = another.get(ConfigService);

    await runJobs(another.get(PrismaService), workerJobs(another, logger), logger);
    await another.get(ProductImport).runIfDue();

    await another.close();
    const asked = read.mock.calls.flatMap(([key], at) =>
      read.mock.contexts[at] === settings ? [String(key)] : [],
    );
    read.mockRestore();
    expect(asked).toContain('DATABASE_URL');
    expect(asked).toContain('OPEN_FOOD_FACTS_COUNTRIES');
    expect(asked.filter((key) => !(key in workerEnvSchema.shape))).toEqual([]);
    expect(log.error).not.toHaveBeenCalled();
  });

  it('runs every job where none of them finds anything to do', async () => {
    await runJobs(prisma, jobs, logger);

    expect(log.error).not.toHaveBeenCalled();
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('does what its jobs are for: a profile that is due is reminded', async () => {
    const profile = await aProfile(t, await aUser(t), { weightReminderCadence: 'daily' });

    await runJobs(prisma, jobs, logger);

    expect(log.error).not.toHaveBeenCalled();
    expect(
      await t.prisma.notification.count({
        where: { profileId: profile.id, type: 'weight_reminder' },
      }),
    ).toBe(1);
  });

  it('removes the keys of additions sent more than a week ago, and keeps the newer ones', async () => {
    const user = await aUser(t);
    const eightDaysAgo = new Date(Date.now() - 8 * 86_400_000);
    await t.prisma.idempotencyKey.createMany({
      data: [
        { userId: user.id, key: 'old', digest: 'd', resultId: 'r', createdAt: eightDaysAgo },
        { userId: user.id, key: 'new', digest: 'd', resultId: 'r' },
      ],
    });

    await runJobs(prisma, jobs, logger);

    expect(log.error).not.toHaveBeenCalled();
    expect((await t.prisma.idempotencyKey.findMany()).map((kept) => kept.key)).toEqual(['new']);
  });

  it('removes the calls of models made more than a year ago, and the writes of products and the mails sent more than a day ago, and keeps the newer ones', async () => {
    const user = await aUser(t);
    const longAgo = new Date(Date.now() - 367 * 86_400_000);
    const lately = new Date(Date.now() - 365 * 86_400_000);
    const yesterday = new Date(Date.now() - 25 * 3_600_000);
    const thisMorning = new Date(Date.now() - 23 * 3_600_000);
    const call = {
      userId: user.id,
      provider: 'openai',
      operation: 'meal-swap',
      model: 'some-model',
      outcome: 'COMPLETED' as const,
    };
    await t.prisma.aiUsageLog.createMany({
      data: [
        { ...call, model: 'old', createdAt: longAgo },
        { ...call, model: 'new', createdAt: lately },
      ],
    });
    // Kept no longer than the day the limits of products read.
    await t.prisma.ownProductChange.createMany({
      data: [
        { userId: user.id, kind: 'written', at: yesterday },
        { userId: user.id, kind: 'sent', at: thisMorning },
      ],
    });
    // Kept no longer than the day the limits of mails read.
    await t.prisma.accountMail.createMany({
      data: [
        { userId: user.id, kind: 'password_reset', at: yesterday },
        { userId: user.id, kind: 'verification', at: thisMorning },
      ],
    });

    await runJobs(prisma, jobs, logger);

    expect(log.error).not.toHaveBeenCalled();
    expect((await t.prisma.aiUsageLog.findMany()).map((kept) => kept.model)).toEqual(['new']);
    expect((await t.prisma.ownProductChange.findMany()).map((kept) => kept.kind)).toEqual(['sent']);
    expect((await t.prisma.accountMail.findMany()).map((kept) => kept.kind)).toEqual([
      'verification',
    ]);
  });

  it('leaves a job that runs elsewhere to whoever runs it, and runs the others', async () => {
    const ran = vi.fn().mockResolvedValue(undefined);
    const two: Job[] = [
      ['a job that runs elsewhere', ran],
      ['the job after it', ran],
    ];
    let done: () => void = () => undefined;
    const elsewhere = new Promise<void>((resolve) => (done = resolve));
    let held: Promise<boolean> = Promise.resolve(false);
    await new Promise<void>((taken) => {
      held = runAlone(t.prisma, 'a job that runs elsewhere', () => {
        taken();
        return elsewhere;
      });
    });

    await runJobs(prisma, two, logger);
    done();

    expect(await held).toBe(true);
    expect(ran).toHaveBeenCalledTimes(1);
    expect(log.log).toHaveBeenCalledWith(
      'a job that runs elsewhere: running elsewhere, left alone this time.',
    );
    expect(log.error).not.toHaveBeenCalled();
  });

  it('goes on with the next job when one fails, and says which one failed', async () => {
    const after = vi.fn().mockResolvedValue(undefined);

    await runJobs(
      prisma,
      [
        ['a job that fails', () => Promise.reject(new Error('no'))],
        ['the job after it', after],
      ],
      logger,
    );

    expect(log.error).toHaveBeenCalledWith('a job that fails failed: no');
    expect(after).toHaveBeenCalledTimes(1);
  });
});
