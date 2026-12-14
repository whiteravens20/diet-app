// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Body, Controller, Delete, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ThawAnswer, ThawAnswerRequest } from '@diet-app/shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Answers } from '../common/answers.decorator.js';
import { ClientDate } from '../common/client-date.decorator.js';
import { CurrentUser, type RequestUser } from '../common/current-user.decorator.js';
import { requiredDate, requiredUuid, ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { ThawService } from './thaw.service.js';

@Controller('profiles/:profileId/thaw')
@UseGuards(JwtAuthGuard)
export class ThawController {
  constructor(private readonly thaw: ThawService) {}

  /**
   * What a day takes out of the freezer, answered (`ThawAnswerRequest`): the packages taken out ("Wyjęte", "Wybierz
   * paczki"), or "Nic nie wyjmuję". A package of the pantry's freezer goes into the fresh stock of its food, thawed; one a
   * shopping list took, and a portion of a rest the plan froze itself, are noted; each comes out once, and the plan eats
   * it on its day and the next alone. Answered with the day's answer. A day before the client's, 409 `THAW_DAY_GONE`; a
   * day no plan of the profile holds, 404 `DAY_NOT_FOUND`.
   */
  @Post()
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Answers(ThawAnswer)
  answer(
    @CurrentUser() user: RequestUser,
    @Param('profileId', requiredUuid) profileId: string,
    @ClientDate() today: string | null,
    @Body(new ZodValidationPipe(ThawAnswerRequest)) dto: ThawAnswerRequest,
  ) {
    return this.thaw.answer(user.id, profileId, dto, today);
  }

  /**
   * "Cofnij": the answer of the day taken back, and what it took out of the pantry's freezer back in it, with its
   * numbers and days. Only before the day: on it, 409 `THAW_ANSWER_KEPT`.
   */
  @Delete(':date')
  @HttpCode(204)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  undo(
    @CurrentUser() user: RequestUser,
    @Param('profileId', requiredUuid) profileId: string,
    @Param('date', requiredDate) date: string,
    @ClientDate() today: string | null,
  ) {
    return this.thaw.undo(user.id, profileId, date, today);
  }
}
