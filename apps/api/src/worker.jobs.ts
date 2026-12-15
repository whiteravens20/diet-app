// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { INestApplicationContext, Logger } from '@nestjs/common';
import { AccountSecondFactor } from './auth/account-second-factor.service.js';
import { BrowserSignIn } from './auth/browser-sign-in.service.js';
import { pruneLinks } from './auth/one-time-links.js';
import { SessionsService } from './auth/sessions.service.js';
import { pruneIdempotencyKeys } from './common/idempotency.js';
import { pruneLimitLogs } from './common/limit-logs.js';
import { pruneSignOuts } from './common/panel-sign-outs.js';
import { runAlone } from './common/job-lock.js';
import { NotificationsService } from './notifications/notifications.service.js';
import { CookingReminderService } from './notifications/cooking-reminder.service.js';
import { DiaryReminderService } from './notifications/diary-reminder.service.js';
import { WaterReminderService } from './notifications/water-reminder.service.js';
import { WeightReminderService } from './notifications/weight-reminder.service.js';
import { PrismaService } from './prisma/prisma.service.js';
import { ProductImport } from './products/product-import.js';
import { PersonalRecipesService } from './recipes/personal-recipes.service.js';
import { recordWorkerPass } from './common/worker-pass.js';

/** A job of the worker: what the log calls it, and what it does. */
export type Job = readonly [name: string, run: () => Promise<unknown>];

/**
 * The jobs the worker runs, in the order it runs them. Hourly is often
 * enough for all of them: the reminder scan debounces per profile against
 * `lastWeightReminderAt`, so the user is never re-notified within their own
 * cadence window, and a deleted recipe waits days before it is removed for
 * good.
 */
export function workerJobs(app: INestApplicationContext, logger: Logger): Job[] {
  const weightReminders = app.get(WeightReminderService);
  const cookingReminders = app.get(CookingReminderService);
  const waterReminders = app.get(WaterReminderService);
  const diaryReminders = app.get(DiaryReminderService);
  const notifications = app.get(NotificationsService);
  const personalRecipes = app.get(PersonalRecipesService);
  const sessions = app.get(SessionsService);
  const secondFactor = app.get(AccountSecondFactor);
  const browsers = app.get(BrowserSignIn);
  const prisma = app.get(PrismaService);
  const products = app.get(ProductImport);

  return [
    ['weight-reminder scan', () => weightReminders.scan()],
    ['cooking-reminder scan', () => cookingReminders.scan()],
    ['water-reminder scan', () => waterReminders.scan()],
    ['diary-reminder scan', () => diaryReminders.scan()],
    [
      'removal of notifications nobody will look at again',
      async () => {
        const removed = await notifications.prune();
        if (removed > 0) logger.log(`Removed ${removed} old notification(s).`);
        const answers = await notifications.pruneThawAnswers();
        if (answers > 0)
          logger.log(`Removed ${answers} old answer(s) of what to take out of the freezer.`);
      },
    ],
    [
      'removal of deleted personal recipes',
      async () => {
        const removed = await personalRecipes.collectDeleted();
        if (removed > 0)
          logger.log(`Removed ${removed} deleted personal recipe(s) that nothing uses any more.`);
      },
    ],
    [
      'removal of ended sessions and of links that can no longer be followed',
      async () => {
        const tokens = (await sessions.prune()) + (await pruneSignOuts(prisma));
        const links =
          (await pruneLinks(prisma)) + (await secondFactor.prune()) + (await browsers.prune());
        if (tokens + links > 0)
          logger.log(
            `Removed ${tokens} token(s) and sign-out(s) of ended sessions and ${links} used or expired link(s), sign-in challenge(s) and browser code(s).`,
          );
      },
    ],
    [
      'removal of the keys of additions sent more than a week ago',
      async () => {
        const removed = await pruneIdempotencyKeys(prisma);
        if (removed > 0)
          logger.log(`Removed ${removed} key(s) of additions sent more than a week ago.`);
      },
    ],
    [
      'removal of the calls of models made more than a year ago, and the writes of products and the mails sent more than a day ago',
      async () => {
        const removed = await pruneLimitLogs(prisma);
        if (removed > 0)
          logger.log(
            `Removed ${removed} call(s) of models older than a year, and write(s) of products and mail(s) older than a day.`,
          );
      },
    ],
    [
      'a look at the codes of products people wrote',
      async () => {
        const replaced = await products.checkWrittenCodes();
        if (replaced > 0)
          logger.log(`${replaced} product(s) people wrote gave way to what Open Food Facts says.`);
      },
    ],
    [
      'removal of what no longer counts of the lookups of products',
      async () => {
        const removed = await products.prune();
        if (removed > 0)
          logger.log(
            `Removed ${removed} counted lookup(s), remembered code(s) and old product(s).`,
          );
      },
    ],
  ];
}

/**
 * Run the jobs one after another, each failing on its own: a job that throws
 * does not keep the next one from running. A job that is running somewhere
 * already is left to whoever runs it.
 */
export async function runJobs(
  prisma: PrismaService,
  jobs: readonly Job[],
  logger: Logger,
): Promise<void> {
  let failed = 0;
  for (const [name, run] of jobs) {
    try {
      const ran = await runAlone(prisma, name, async () => void (await run()));
      if (!ran) logger.log(`${name}: running elsewhere, left alone this time.`);
    } catch (err) {
      failed += 1;
      logger.error(`${name} failed: ${(err as Error).message}`);
    }
  }
  await recordWorkerPass(prisma, failed).catch((err: unknown) => {
    logger.error(`The pass could not be recorded: ${(err as Error).message}`);
  });
}
