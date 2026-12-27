// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  AddCustomMealRequest,
  AiMealSwapPreview,
  AiSuggestIngredientRequest,
  AiSuggestIngredientResponse,
  AiSwapMealRequest,
  ApplyDaySettingsRequest,
  ApplyMealSwapRequest,
  ChangedPlan,
  DayHistory,
  DaySettings,
  DaySettingsPreview,
  EvenWeekRequest,
  RetargetPlanRequest,
  TakeMealCountRequest,
  DayVariations,
  GeneratePlanRequest,
  KeepDayRequest,
  UndoChangeRequest,
  KeepFrozenRequest,
  KeepLeftRequest,
  EatenPantries,
  EatenPantry,
  LeftoverOffer,
  LeftoverOfferQuery,
  MealPlan,
  MealPlanPage,
  MealSwapPreview,
  PlanCalendar,
  PlanCalendarQuery,
  PlanListQuery,
  PlanOverviewAnswer,
  PlanOverviewQuery,
  PutLeftoverRequest,
  RebalanceRequest,
  RebalanceResult,
  RegenerateDayRequest,
  RegenerateRequest,
  RerollPreview,
  SetMealEatenRequest,
  HoldPortionRequest,
  SetCookApartRequest,
  SetSharedMealRequest,
  RemoveMealQuery,
  SubstituteSuggestion,
  SwapIngredientRequest,
  SwapIngredientResponse,
  SwapMealRequest,
  SwapPreview,
  TakeDayVariationRequest,
  UndoLeftoverQuery,
  UndoSwapRequest,
  UseUpSuggestions,
  WeighRequest,
  type Locale,
} from '@diet-app/shared';
import { ClientDate } from '../common/client-date.decorator.js';
import { CurrentUser, type RequestUser } from '../common/current-user.decorator.js';
import { IdempotencyKey } from '../common/idempotency-key.decorator.js';
import { RequestLocale } from '../common/request-locale.decorator.js';
import { Answers, AnswersListOf } from '../common/answers.decorator.js';
import { requiredDate, requiredUuid, ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { CountsAs } from '../rate-limit/request-weight.js';
import { DaySettingsService } from './day-settings.service.js';
import { DayVariationsService } from './day-variations.service.js';
import { IngredientSwapService } from './ingredient-swap.service.js';
import { LeftoversService } from './leftovers.service.js';
import { MealPlansService } from './meal-plans.service.js';
import { MealSwapService } from './meal-swap.service.js';
import { PlanCalendarService } from './plan-calendar.service.js';
import { PlanGenerationService } from './plan-generation.service.js';
import { PlanOverviewService } from './plan-overview.service.js';
import { UseUpService } from './use-up.service.js';

@Controller('meal-plans')
@UseGuards(JwtAuthGuard)
export class MealPlansController {
  constructor(
    private readonly plans: MealPlansService,
    private readonly generation: PlanGenerationService,
    private readonly ingredients: IngredientSwapService,
    private readonly swaps: MealSwapService,
    private readonly overviews: PlanOverviewService,
    private readonly calendars: PlanCalendarService,
    private readonly useUp: UseUpService,
    private readonly variations: DayVariationsService,
    private readonly settings: DaySettingsService,
    private readonly leftovers: LeftoversService,
  ) {}

  /** The plans of a profile, a page at a time, narrowed by their days and by whether they are over. */
  @Get()
  @Answers(MealPlanPage)
  list(
    @CurrentUser() user: RequestUser,
    @Query(new ZodValidationPipe(PlanListQuery)) query: PlanListQuery,
    @ClientDate() today: string | null,
  ) {
    return this.plans.list(user.id, query, today);
  }

  /**
   * What the profile's plan of the moment comes to.
   *
   * Declared before the route of one plan, whose id it is not.
   */
  @Get('overview')
  @Answers(PlanOverviewAnswer)
  overview(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Query(new ZodValidationPipe(PlanOverviewQuery)) query: PlanOverviewQuery,
    @ClientDate() today: string | null,
  ) {
    return this.overviews.overview(user.id, locale, query.profileId, today);
  }

  /**
   * The days of the profile's plans in a span of days, for a calendar.
   *
   * Declared before the route of one plan, whose id it is not. A calendar is
   * leafed through a month at a time, and a month is one request: the limit
   * is that of somebody who leafs fast.
   */
  @Get('calendar')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Answers(PlanCalendar)
  calendar(
    @CurrentUser() user: RequestUser,
    @Query(new ZodValidationPipe(PlanCalendarQuery)) query: PlanCalendarQuery,
  ) {
    return this.calendars.calendar(user.id, query);
  }

  /** One plan, with its days and their meals. */
  @Get(':id')
  @Answers(MealPlan)
  get(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @ClientDate() today: string | null,
  ) {
    return this.plans.get(user.id, locale, id, today);
  }

  /**
   * Make a plan for a profile: the planner fills its days within the limits
   * of the profile. 422 `PLAN_NEEDS_RELAXATION` when it cannot, with the
   * limits that would have to give way. A profile holds at most a hundred
   * plans.
   *
   * Limited more tightly than other routes: choosing the recipes is work of
   * the API process.
   */
  @Post('generate')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  // A joint plan is two plans of work.
  @CountsAs((req) => ((req.body as { withProfileId?: unknown } | undefined)?.withProfileId ? 2 : 1))
  @Answers(MealPlan)
  generate(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Body(new ZodValidationPipe(GeneratePlanRequest)) dto: GeneratePlanRequest,
    @ClientDate() today: string | null,
  ) {
    return this.generation.generate(user.id, locale, dto, today);
  }

  /** Make a plan again, or the days of it that the request names. */
  @Post(':id/regenerate')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Answers(ChangedPlan)
  regenerate(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Body(new ZodValidationPipe(RegenerateRequest)) options: RegenerateRequest,
    @ClientDate() today: string | null,
  ) {
    return this.generation.regenerate(user.id, locale, id, options, today);
  }

  /**
   * What making a plan again, or the days of it that the request names, would
   * do to it as it stands: the days and the meals replaced, and what is kept
   * and why, read as the re-roll reads the plan. Nothing is drawn and nothing
   * is written. Asked again as the choice changes in a window, so it is held
   * to what a window asks for in a minute.
   */
  @Post(':id/regenerate/preview')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Answers(RerollPreview)
  previewRegenerate(
    @CurrentUser() user: RequestUser,
    @Param('id', requiredUuid) id: string,
    @Body(new ZodValidationPipe(RegenerateRequest)) request: RegenerateRequest,
    @ClientDate() today: string | null,
  ) {
    const { from, to, ...options } = request;
    return this.generation.previewReroll(user.id, id, { from, to }, options, today);
  }

  /** What re-rolling the meals of a single day would do, as the preview of the plan says it of that day. */
  @Post(':id/days/:dayId/regenerate/preview')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Answers(RerollPreview)
  previewRegenerateDay(
    @CurrentUser() user: RequestUser,
    @Param('id', requiredUuid) id: string,
    @Param('dayId', requiredUuid) dayId: string,
    @Body(new ZodValidationPipe(RegenerateDayRequest)) options: RegenerateDayRequest,
    @ClientDate() today: string | null,
  ) {
    return this.generation.previewRerollDay(user.id, id, dayId, options, today);
  }

  /** Re-roll the meals of a single day. */
  @Post(':id/days/:dayId/regenerate')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Answers(ChangedPlan)
  regenerateDay(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('dayId', requiredUuid) dayId: string,
    @Body(new ZodValidationPipe(RegenerateDayRequest)) options: RegenerateDayRequest,
    @ClientDate() today: string | null,
  ) {
    return this.generation.regenerateDay(user.id, locale, id, dayId, options, today);
  }

  /**
   * Other ways to fill a day: the engine makes them as it makes a day again,
   * and a model puts them in order and says a sentence of each when the
   * request asks for one. Nothing is written. One request makes the day five
   * times over, so it is held to half of what making a day again is.
   */
  @Post(':id/days/:dayId/variations')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Answers(DayVariations)
  dayVariations(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('dayId', requiredUuid) dayId: string,
    @Body(new ZodValidationPipe(WeighRequest)) dto: WeighRequest,
    @ClientDate() today: string | null,
  ) {
    return this.variations.offer(user.id, locale, id, dayId, dto, today);
  }

  /** Fill a day the way it was offered. */
  @Post(':id/days/:dayId/variations/take')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Answers(ChangedPlan)
  takeDayVariation(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('dayId', requiredUuid) dayId: string,
    @Body(new ZodValidationPipe(TakeDayVariationRequest)) dto: TakeDayVariationRequest,
    @ClientDate() today: string | null,
  ) {
    return this.variations.take(user.id, locale, id, dayId, dto, today);
  }

  /** A day of the plan and its changes ("Historia dnia"): what holds it, its changes the latest first, the undo of the last. */
  @Get(':id/days/:dayId/history')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Answers(DayHistory)
  dayHistory(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('dayId', requiredUuid) dayId: string,
  ) {
    return this.plans.dayHistory(user.id, locale, id, dayId);
  }

  /** "Zostaw porcje jak są": every meal of the day a sizing could move gets the user's hold on its portion. */
  @Post(':id/days/:dayId/keep')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Answers(DayHistory)
  keepDay(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('dayId', requiredUuid) dayId: string,
    @Body(new ZodValidationPipe(KeepDayRequest)) dto: KeepDayRequest,
    @ClientDate() today: string | null,
  ) {
    return this.plans.keepDay(user.id, locale, id, dayId, dto, today);
  }

  /** "Cofnij tę zmianę" of a change the day's history takes back whole: the day as the change found it. */
  @Post(':id/days/:dayId/undo')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Answers(RebalanceResult)
  undoChange(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('dayId', requiredUuid) dayId: string,
    @Body(new ZodValidationPipe(UndoChangeRequest)) dto: UndoChangeRequest,
    @ClientDate() today: string | null,
  ) {
    return this.plans.undoChange(user.id, locale, id, dayId, dto.eventId, today);
  }

  /** "Odblokuj porcje dnia": take every hold of a day's portions off, and size the day. */
  @Post(':id/days/:dayId/release')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Answers(RebalanceResult)
  releaseDay(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('dayId', requiredUuid) dayId: string,
    @ClientDate() today: string | null,
  ) {
    return this.plans.releaseDay(user.id, locale, id, dayId, today);
  }

  /**
   * What changing the settings of a day would do: its target, and which of
   * its meals stay, change their amount, get another recipe or go. Nothing is
   * kept: where no recipe is drawn, the figures are those of the change
   * itself, made and taken back. Asked again as the settings are changed in a
   * window, so it is held to what a window asks for in a minute.
   */
  @Post(':id/days/:dayId/settings/preview')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Answers(DaySettingsPreview)
  previewDaySettings(
    @CurrentUser() user: RequestUser,
    @Param('id', requiredUuid) id: string,
    @Param('dayId', requiredUuid) dayId: string,
    @Body(new ZodValidationPipe(DaySettings)) dto: DaySettings,
    @ClientDate() today: string | null,
  ) {
    return this.settings.preview(user.id, id, dayId, dto, today);
  }

  /** Change the settings of a day of a running plan, as the preview at `revision` said. Draws recipes as making the day again does. */
  @Put(':id/days/:dayId/settings')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Answers(ChangedPlan)
  applyDaySettings(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('dayId', requiredUuid) dayId: string,
    @Body(new ZodValidationPipe(ApplyDaySettingsRequest)) dto: ApplyDaySettingsRequest,
    @ClientDate() today: string | null,
  ) {
    return this.settings.apply(user.id, locale, id, dayId, dto, today);
  }

  /**
   * Even out the week of a plan that a day is in: the days of it from today on
   * that share it get the targets that bring its average back to the plan's
   * target, their dishes in other portions (`EvenWeekRequest`).
   */
  @Post(':id/weeks/even')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Answers(ChangedPlan)
  evenWeek(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Body(new ZodValidationPipe(EvenWeekRequest)) dto: EvenWeekRequest,
    @ClientDate() today: string | null,
  ) {
    return this.settings.evenWeek(user.id, locale, id, dto, today);
  }

  /**
   * Take the profile's target from today: the plan's target becomes the one
   * the profile has now, its days from today get their targets from it, kinds
   * of day and their own targets kept, the same dishes in other portions;
   * days before today stay (`RetargetPlanRequest`).
   */
  @Post(':id/retarget')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Answers(ChangedPlan)
  retarget(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Body(new ZodValidationPipe(RetargetPlanRequest)) dto: RetargetPlanRequest,
    @ClientDate() today: string | null,
  ) {
    return this.generation.retarget(user.id, locale, id, dto.revision, today);
  }

  /**
   * Take the profile's number of meals a day from today ("Uzupełnij lub odejmij"): the times of day it adds filled,
   * a time the other plan of a joint plan holds a dish at with that dish, shared; the dishes of the times it drops that
   * were not eaten gone; every other dish staying, and the days sized again (`TakeMealCountRequest`).
   */
  @Post(':id/meal-count')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Answers(ChangedPlan)
  takeMealCount(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Body(new ZodValidationPipe(TakeMealCountRequest)) dto: TakeMealCountRequest,
    @ClientDate() today: string | null,
  ) {
    return this.generation.takeMealCount(user.id, locale, id, dto.revision, today);
  }

  /**
   * "Dodaj do spiżarni": what a pack the menu opens and does not finish leaves goes into the pantry as fresh food,
   * dated its last day, once (`KeepLeftRequest`).
   */
  @Post(':id/left')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Answers(MealPlan)
  keepLeft(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Body(new ZodValidationPipe(KeepLeftRequest)) dto: KeepLeftRequest,
    @ClientDate() today: string | null,
  ) {
    return this.plans.keepLeft(user.id, locale, id, dto, today);
  }

  /**
   * "Dodaj do spiżarni": what is left of a rest of meat or fish the plan puts in the freezer goes into the pantry as
   * frozen, in packages none bigger than the plan's portion of it, once (`KeepFrozenRequest`).
   */
  @Post(':id/frozen')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Answers(MealPlan)
  keepFrozen(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Body(new ZodValidationPipe(KeepFrozenRequest)) dto: KeepFrozenRequest,
    @ClientDate() today: string | null,
  ) {
    return this.plans.keepFrozen(user.id, locale, id, dto, today);
  }

  /**
   * Delete a plan. Its shopping lists go with it, and what was obtained for days still ahead goes into the pantry;
   * what was eaten from it stays in the diary, each meal marked eaten as an entry of its day.
   */
  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @ClientDate() today: string | null,
  ) {
    await this.plans.remove(user.id, locale, id, today);
  }

  /**
   * A recipe to put in the place of a planned meal, with what the swap would do. Nothing is kept: the figures are those
   * of the swap itself, made and taken back, which is why an account asks for at most 60 a minute, and its offers, a
   * model's among them, are made one at a time.
   */
  @Post('swap-meal/preview')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Answers(MealSwapPreview)
  previewSwap(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Body(new ZodValidationPipe(SwapMealRequest)) dto: SwapMealRequest,
    @ClientDate() today: string | null,
  ) {
    return this.swaps.preview(user.id, locale, dto, today);
  }

  /** Make a swap that was offered, on the plan as it was when the offer was made. */
  @Post('swap-meal')
  @Answers(RebalanceResult)
  applySwap(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Body(new ZodValidationPipe(ApplyMealSwapRequest)) dto: ApplyMealSwapRequest,
    @ClientDate() today: string | null,
  ) {
    return this.swaps.apply(user.id, locale, dto, today);
  }

  /**
   * Take back the last swap of a meal or of an ingredient, while the plan is as
   * that swap left it: the dishes and the portions of the days it changed.
   */
  @Post('swap-meal/undo')
  @HttpCode(200)
  @Answers(RebalanceResult)
  undoSwap(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Body(new ZodValidationPipe(UndoSwapRequest)) dto: UndoSwapRequest,
    @ClientDate() today: string | null,
  ) {
    return this.plans.undoSwap(user.id, locale, dto, today);
  }

  /**
   * Add a user-authored custom meal to a day. A day takes one while it holds
   * fewer than twenty meals. Sent again with the same `Idempotency-Key` within
   * a week, it is answered with the plan as it is now, without a rebalance, and
   * adds nothing.
   */
  @Post(':id/days/:date/custom-meal')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Answers(RebalanceResult)
  addCustomMeal(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @IdempotencyKey() key: string | null,
    @Param('id', requiredUuid) id: string,
    @Param('date', requiredDate) date: string,
    @Body(new ZodValidationPipe(AddCustomMealRequest)) dto: AddCustomMealRequest,
    @ClientDate() today: string | null,
  ) {
    return this.plans.addCustomMeal(user.id, locale, id, date, dto, key, today);
  }

  /** Take a meal off its day, whichever it is (rebalances the day). */
  @Delete(':id/meals/:mealId')
  @Answers(RebalanceResult)
  removeMeal(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('mealId', requiredUuid) mealId: string,
    @Query(new ZodValidationPipe(RemoveMealQuery)) query: RemoveMealQuery,
    @ClientDate() today: string | null,
  ) {
    return this.plans.removeMeal(user.id, locale, id, mealId, today, query.forAll === true);
  }

  /** Mark a planned meal eaten or not eaten (rebalances the day). */
  @Patch(':id/meals/:mealId/eaten')
  @Answers(RebalanceResult)
  setEaten(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('mealId', requiredUuid) mealId: string,
    @Body(new ZodValidationPipe(SetMealEatenRequest)) dto: SetMealEatenRequest,
    @ClientDate() today: string | null,
  ) {
    return this.plans.setEaten(user.id, locale, id, mealId, dto.eaten, today, dto.forAll);
  }

  /**
   * "Zablokuj porcję" / "Odblokuj porcję": hold a planned meal's portion, which no sizing of its day then moves, or
   * take the hold off, which sizes the day.
   */
  @Patch(':id/meals/:mealId/hold')
  @Answers(RebalanceResult)
  holdPortion(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('mealId', requiredUuid) mealId: string,
    @Body(new ZodValidationPipe(HoldPortionRequest)) dto: HoldPortionRequest,
    @ClientDate() today: string | null,
  ) {
    return this.plans.holdPortion(user.id, locale, id, mealId, dto.held, today);
  }

  /**
   * What eating the meal takes off the pantry on a day no shopping list covers, offered once it is marked eaten, and
   * what was taken ("Zdejmij ze spiżarni to, co zjedzono"). Nothing changes by itself.
   */
  @Get(':id/meals/:mealId/pantry')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Answers(EatenPantry)
  mealPantry(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('mealId', requiredUuid) mealId: string,
    @ClientDate() today: string | null,
  ) {
    return this.plans.mealPantry(user.id, locale, id, mealId, today);
  }

  /** Take what eating the meal ate off the pantry, as offered: once, until it is given back. */
  @Post(':id/meals/:mealId/pantry-take')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Answers(EatenPantry)
  takeMealPantry(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('mealId', requiredUuid) mealId: string,
    @ClientDate() today: string | null,
  ) {
    return this.plans.takeMealPantry(user.id, locale, id, mealId, today);
  }

  /** Give back to the pantry what eating the meal took off it ("Oddaj do spiżarni"). */
  @Post(':id/meals/:mealId/pantry-return')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Answers(EatenPantry)
  returnMealPantry(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('mealId', requiredUuid) mealId: string,
    @ClientDate() today: string | null,
  ) {
    return this.plans.returnMealPantry(user.id, locale, id, mealId, today);
  }

  /**
   * What eating the meal takes off the pantry and took, and of a shared meal of a joint plan the other person's
   * portion with it, this plan's first: both worked out at once, each from its own pantry first and then what it
   * lacks from the other's, so that no food is offered twice. Nothing changes by itself.
   */
  @Get(':id/meals/:mealId/pantry/both')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Answers(EatenPantries)
  mealPantries(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('mealId', requiredUuid) mealId: string,
    @ClientDate() today: string | null,
  ) {
    return this.plans.mealPantries(user.id, locale, id, mealId, today);
  }

  /** Take what both portions of a shared meal ate off the pantries, as offered together: once, until it is given back. */
  @Post(':id/meals/:mealId/pantry-take/both')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Answers(EatenPantries)
  takeMealPantries(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('mealId', requiredUuid) mealId: string,
    @ClientDate() today: string | null,
  ) {
    return this.plans.takeMealPantries(user.id, locale, id, mealId, today);
  }

  /**
   * Where what is left of a meal of today or yesterday can go, or the rest of the pot cooked already a meal is eaten
   * from (`fromPot`): the next day, and the meals of it a leftover may replace.
   */
  @Get(':id/meals/:mealId/leftover')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Answers(LeftoverOffer)
  leftoverOffer(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('mealId', requiredUuid) mealId: string,
    @Query(new ZodValidationPipe(LeftoverOfferQuery)) query: LeftoverOfferQuery,
    @ClientDate() today: string | null,
  ) {
    return this.leftovers.offer(user.id, locale, id, mealId, today, query.fromPot === true);
  }

  /** Put what is left of a meal in as a meal of the next day, in the place of the dish at a time of day (rebalances both days). */
  @Post(':id/meals/:mealId/leftover')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Answers(RebalanceResult)
  putLeftover(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('mealId', requiredUuid) mealId: string,
    @Body(new ZodValidationPipe(PutLeftoverRequest)) dto: PutLeftoverRequest,
    @ClientDate() today: string | null,
  ) {
    return this.leftovers.put(user.id, locale, id, mealId, dto, today);
  }

  /** Undo a leftover not eaten: the dish it replaced and the meal it was left of come back (rebalances both days). */
  @Delete(':id/meals/:mealId/leftover')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Answers(RebalanceResult)
  undoLeftover(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('mealId', requiredUuid) mealId: string,
    @Query(new ZodValidationPipe(UndoLeftoverQuery)) query: UndoLeftoverQuery,
    @ClientDate() today: string | null,
  ) {
    return this.leftovers.undo(user.id, locale, id, mealId, query.forAll === true, today);
  }

  /** Say how a meal the plan shares with its joint plan is cooked: each portion apart, or in one pot. */
  @Patch(':id/shared-meals/:sharedMealId')
  @Answers(MealPlan)
  setSharedMeal(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('sharedMealId', requiredUuid) sharedMealId: string,
    @Body(new ZodValidationPipe(SetSharedMealRequest)) dto: SetSharedMealRequest,
    @ClientDate() today: string | null,
  ) {
    return this.plans.setSharedMeal(user.id, locale, id, sharedMealId, dto.apart, today);
  }

  /**
   * Say how the dishes both people of a joint plan eat are cooked, many at once: from today and for every shared dish
   * made later, or on one day; the shared meals either of them has eaten stay (`SetCookApartRequest`).
   */
  @Patch(':id/cook-apart')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Answers(MealPlan)
  setCookApart(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Body(new ZodValidationPipe(SetCookApartRequest)) dto: SetCookApartRequest,
    @ClientDate() today: string | null,
  ) {
    return this.plans.setCookApart(user.id, locale, id, dto.apart, dto.date, today);
  }

  /** Share what a day, or the rest of the plan, has left among its meals again, or put servings back as the `restore` of an earlier answer says. */
  @Post(':id/rebalance')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Answers(RebalanceResult)
  rebalance(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Body(new ZodValidationPipe(RebalanceRequest)) dto: RebalanceRequest,
    @ClientDate() today: string | null,
  ) {
    return this.plans.rebalance(user.id, locale, id, dto, today);
  }

  /**
   * A recipe to put in the place of a planned meal, as `swap-meal/preview`
   * offers one, with a model asked which of the recipes the engine puts
   * before it to take. `aiMeta` says who picked; nothing is kept. Made one at
   * a time with the account's other offers.
   */
  @Post('ai-swap-meal/preview')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Answers(AiMealSwapPreview)
  previewAiSwap(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Body(new ZodValidationPipe(AiSwapMealRequest)) dto: AiSwapMealRequest,
    @ClientDate() today: string | null,
  ) {
    return this.swaps.previewWithAi(user.id, locale, dto, today);
  }

  /**
   * Swaps that would use up what the plan opens: the engine finds them, and a
   * model puts them in order and says a sentence of each when the request
   * asks for one. Nothing is written; a suggestion is taken as any swap is.
   * The limit is that of making a plan: every meal of the plan is looked at.
   */
  @Post(':id/use-up')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Answers(UseUpSuggestions)
  useUpSuggestions(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Body(new ZodValidationPipe(WeighRequest)) dto: WeighRequest,
    @ClientDate() today: string | null,
  ) {
    return this.useUp.suggest(user.id, locale, id, dto, today);
  }

  /**
   * AI-ranked ingredient suggestion. Returns just an `ingredientId`;
   * the caller still runs preview/apply so nutrition is engine-recomputed.
   */
  @Post('swap-ingredient/ai-suggest')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Answers(AiSuggestIngredientResponse)
  aiSuggestIngredient(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Body(new ZodValidationPipe(AiSuggestIngredientRequest)) dto: AiSuggestIngredientRequest,
    @ClientDate() today: string | null,
  ) {
    return this.ingredients.aiSuggestIngredient(user.id, locale, dto, today);
  }

  /** The substitutes the catalogue's own rules name for the ingredients of a planned meal. */
  @Get(':id/meals/:mealId/substitutes')
  @AnswersListOf(SubstituteSuggestion)
  substitutes(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Param('id', requiredUuid) id: string,
    @Param('mealId', requiredUuid) mealId: string,
    @ClientDate() today: string | null,
  ) {
    return this.ingredients.suggestions(user.id, locale, id, mealId, today);
  }

  /**
   * What swapping an ingredient of a meal for another would do to the meal. Nothing is kept: the figures are those of
   * the substitution itself, made and taken back, which is why an account asks for at most 60 a minute, and they are
   * made one at a time with the account's other offers.
   */
  @Post('swap-ingredient/preview')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Answers(SwapPreview)
  previewIngredientSwap(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Body(new ZodValidationPipe(SwapIngredientRequest)) dto: SwapIngredientRequest,
    @ClientDate() today: string | null,
  ) {
    return this.ingredients.previewIngredientSwap(user.id, locale, dto, today);
  }

  /** Make a substitution: the meal gets a recipe of the account's own, the planned one with the ingredient swapped. */
  @Post('swap-ingredient/apply')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Answers(SwapIngredientResponse)
  applyIngredientSwap(
    @CurrentUser() user: RequestUser,
    @RequestLocale() locale: Locale,
    @Body(new ZodValidationPipe(SwapIngredientRequest)) dto: SwapIngredientRequest,
    @ClientDate() today: string | null,
  ) {
    return this.ingredients.applyIngredientSwap(user.id, locale, dto, today);
  }
}
