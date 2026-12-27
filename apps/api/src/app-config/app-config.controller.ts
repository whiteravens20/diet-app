// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { productsOffered } from '../products/offered.js';
import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ALLERGENS,
  CUISINES,
  MacroKinds,
  MEAL_SLOTS_BY_COUNT,
  MealCountKey,
  NamedDiet,
  PLAN_RELAXATIONS,
  PublicConfig,
  type MealType,
} from '@diet-app/shared';
import { confirmationUnlocksAi, operatorAiTerms } from '../ai/ai-quota.service.js';
import { Answers } from '../common/answers.decorator.js';
import { CatalogueCoverageService } from '../catalogue/catalogue-coverage.service.js';
import type { Env } from '../config/env.js';
import { COVERAGE_FLOOR, supplyByMealCount } from '../engine/coverage.js';
import { carbFloor, macroSplitOf, wholePercent } from '../engine/nutrition.js';
import { LESS_WASTE_EFFECT, NO_WASTE_EFFECT } from '../engine/optimizer.js';
import { LESS_WASTE, NO_WASTE, NO_WASTE_DAYS } from '../engine/waste-levels.js';
import { MailService } from '../mail/mail.service.js';
import { TurnstileService } from '../auth/turnstile.service.js';
import { PACKAGE_VERSION } from './package-version.js';

/**
 * Public, unauthenticated runtime configuration for the web app. Exposes only
 * non-secret operator choices the front-end needs before sign-in (whether to
 * render Turnstile + the site key, whether email flows are available), what
 * the operator publishes about the instance, the terms of its own AI, which
 * diets the catalogue has recipes for, the limits the operator set for
 * accounts and plans, whether
 * products with a barcode are offered, how a plan's days are laid out, and
 * what a plan that wastes less does on each diet.
 * Mirrors the unauthenticated HealthController, and is limited like it and
 * every other route.
 */
@Controller('config')
export class AppConfigController {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly turnstile: TurnstileService,
    private readonly mail: MailService,
    private readonly coverage: CatalogueCoverageService,
  ) {}

  /** What a page has to know before anybody has signed in: whether signing up asks for a challenge, whether mail is on, what AI the instance offers, how many recipes and ingredients its catalogue holds and how well it serves each diet. */
  @Get()
  @Answers(PublicConfig)
  async get(): Promise<PublicConfig> {
    const catalogue = await this.coverage.recent();
    return {
      turnstile: {
        enabled: this.turnstile.enabled,
        siteKey: this.config.get('TURNSTILE_SITE_KEY', { infer: true }) ?? null,
      },
      email: {
        enabled: this.mail.enabled,
        confirmationUnlocksAi: this.mail.enabled && confirmationUnlocksAi(this.config),
      },
      ai: {
        ollamaUserPolicy: this.config.get('OLLAMA_USER_POLICY', { infer: true }),
        operator: operatorAiTerms(this.config, this.mail.enabled),
      },
      instance: {
        supportUrl: this.config.get('SUPPORT_URL', { infer: true }) ?? null,
        operatorContact: this.config.get('OPERATOR_CONTACT', { infer: true }) ?? null,
        androidAppUrl: this.config.get('ANDROID_APP_URL', { infer: true }) ?? null,
        version: this.config.get('APP_VERSION', { infer: true }) ?? PACKAGE_VERSION,
      },
      catalogue: {
        supply: supplyByMealCount(catalogue.matrix),
        recipes: catalogue.recipes,
        ingredients: catalogue.ingredients,
      },
      accounts: { maxProfiles: this.config.get('MAX_PROFILES_PER_ACCOUNT', { infer: true }) },
      products: {
        offered: productsOffered(this.config),
        lookups: this.config.get('OPEN_FOOD_FACTS_LOOKUPS', { infer: true }),
        // A product of one's own may say its alcohol.
        alcohol: true,
      },
      plans: {
        maxRepeatsPerRecipe:
          this.config.get('DEFAULT_MAX_REPEATS_PER_RECIPE', { infer: true }) ?? null,
        mealSlots: Object.fromEntries(
          MealCountKey.options.map((count) => [count, MEAL_SLOTS_BY_COUNT[Number(count)]!]),
        ) as Record<MealCountKey, MealType[]>,
        relaxations: [...PLAN_RELAXATIONS],
        lessWaste: LESS_WASTE_EFFECT,
        noWaste: NO_WASTE_EFFECT,
        waste: {
          less: { restsOfDay: Math.round(LESS_WASTE.rests.ofDay * 100) },
          none: {
            restsOfDay: Math.round(NO_WASTE.rests.ofDay * 100),
            daysInARow: NO_WASTE.repeats!.daysInARow,
            timesAWeek: NO_WASTE.repeats!.timesAWeek,
            twiceADay: NO_WASTE.repeats!.twiceADay,
            meatAndFishDays: NO_WASTE_DAYS.meatAndFish,
            otherDays: NO_WASTE_DAYS.other,
          },
        },
        splits: Object.fromEntries(
          NamedDiet.options.map((diet) => [diet, wholePercent(macroSplitOf(diet))]),
        ) as PublicConfig['plans']['splits'],
        // The diets whose carbohydrate is a ceiling, which the engine counts less its fibre (`countedMacros`).
        carbsLessFibre: NamedDiet.options.filter((diet) => carbFloor(diet) !== null),
        meatlessBreakfasts: { least: COVERAGE_FLOOR, byDiet: catalogue.meatlessBreakfasts },
        sweetBreakfasts: { least: COVERAGE_FLOOR, byDiet: catalogue.sweetBreakfasts },
      },
      profiles: {
        diaryOnly: true,
        macroGrams: true,
        macroKinds: {
          protein: [...MacroKinds.shape.protein.options],
          fat: [...MacroKinds.shape.fat.options],
          carbs: [...MacroKinds.shape.carbs.options],
        },
        cuisines: [...CUISINES],
        allergens: [...ALLERGENS],
        weekKinds: true,
        diaryReminders: true,
        goalDate: true,
        mealShares: true,
      },
      pantry: { clear: true },
      diary: { recent: true },
    };
  }
}
