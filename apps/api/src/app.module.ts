// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AdminModule } from './admin/admin.module.js';
import { DraftsModule } from './admin/drafts/drafts.module.js';
import { LibraryModule } from './admin/library/library.module.js';
import { AiModule } from './ai/ai.module.js';
import { AppConfigModule } from './app-config/app-config.module.js';
import { AuthModule } from './auth/auth.module.js';
import { NoStoreForSessions } from './common/no-store.interceptor.js';
import { PasswordsModule } from './common/passwords.js';
import { configurationBy } from './config/configuration.js';
import { type Env, validateEnv } from './config/env.js';
import { DiaryModule } from './diary/diary.module.js';
import { ProductsModule } from './products/products.module.js';
import { FavoriteSetsModule } from './favorite-sets/favorite-sets.module.js';
import { FavoritesModule } from './favorites/favorites.module.js';
import { HealthModule } from './health/health.module.js';
import { IngredientsModule } from './ingredients/ingredients.module.js';
import { InstanceSettingsModule } from './instance-settings/instance-settings.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { MealPlansModule } from './meal-plans/meal-plans.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { PolicyReportsModule } from './policy-reports/policy-reports.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ClientThrottlerGuard } from './rate-limit/client-throttler.guard.js';
import { RateLimitModule } from './rate-limit/rate-limit.module.js';
import { ProfilesModule } from './profiles/profiles.module.js';
import { RecipesModule } from './recipes/recipes.module.js';
import { ReviewModule } from './review/review.module.js';
import { ShoppingListsModule } from './shopping-lists/shopping-lists.module.js';
import { UsersModule } from './users/users.module.js';
import { ThawModule } from './thaw/thaw.module.js';
import { WaterModule } from './water/water.module.js';
import { WeightsModule } from './weights/weights.module.js';

@Module({
  imports: [
    configurationBy(validateEnv),
    // Global rate limiting — active regardless of whether Turnstile is enabled.
    // Whom a request is counted against: see ClientThrottlerGuard.
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        throttlers: [
          {
            ttl: config.get('RATE_LIMIT_WINDOW', { infer: true }) * 1000,
            limit: config.get('RATE_LIMIT_MAX', { infer: true }),
          },
        ],
      }),
    }),
    RateLimitModule,
    PrismaModule,
    PasswordsModule,
    HealthModule,
    AppConfigModule,
    AuthModule,
    ProfilesModule,
    RecipesModule,
    IngredientsModule,
    MealPlansModule,
    FavoritesModule,
    FavoriteSetsModule,
    ShoppingListsModule,
    AiModule,
    AdminModule,
    DraftsModule,
    LibraryModule,
    InstanceSettingsModule,
    InventoryModule,
    ReviewModule,
    UsersModule,
    WeightsModule,
    ThawModule,
    WaterModule,
    DiaryModule,
    ProductsModule,
    NotificationsModule,
    PolicyReportsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ClientThrottlerGuard },
    { provide: APP_INTERCEPTOR, useClass: NoStoreForSessions },
  ],
})
export class AppModule {}
