// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Module } from '@nestjs/common';
import { configurationBy } from './config/configuration.js';
import { validateWorkerEnv } from './config/env.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ProductSourceModule } from './products/product-source.module.js';
import { PersonalRecipesModule } from './recipes/personal-recipes.module.js';

/**
 * What the worker's jobs need, and no more: the personal recipes, the
 * notifications and the import of products. The signing in, the stored keys,
 * the plans, the catalogue, the administrator's runners and the limiter of
 * requests are the API's, and so are the secrets they work with: the worker
 * is told its own settings alone (`workerEnvSchema`).
 */
@Module({
  imports: [
    configurationBy(validateWorkerEnv),
    PrismaModule,
    PersonalRecipesModule,
    NotificationsModule,
    ProductSourceModule,
  ],
})
export class WorkerModule {}
