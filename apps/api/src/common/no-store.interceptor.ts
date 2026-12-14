// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants.js';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import type { Observable } from 'rxjs';
import { AdminSessionGuard } from '../admin/admin-session.guard.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { ReviewerSessionGuard } from '../review/reviewer-session.guard.js';

/** The guards of the routes that ask for a session: of an account, of the administrator, of a reviewer. */
const SESSIONS: readonly unknown[] = [JwtAuthGuard, AdminSessionGuard, ReviewerSessionGuard];

/**
 * What a route that asks for a session answers is kept by no cache: a diary,
 * a body weight or a profile read in a browser would otherwise stay in its
 * disk cache, past signing out, on a computer others use. The header is set
 * before the handler runs, so a refusal of the route says it too. The routes
 * anybody may ask (the public configuration, the health of the instance) are
 * left as they are.
 */
@Injectable()
export class NoStoreForSessions implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const guards = this.reflector.getAllAndMerge<unknown[]>(GUARDS_METADATA, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (guards.some((guard) => SESSIONS.includes(guard)))
      context.switchToHttp().getResponse<Response>().setHeader('Cache-Control', 'no-store');
    return next.handle();
  }
}
