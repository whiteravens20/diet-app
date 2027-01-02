// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { BadRequestException, type ExecutionContext, createParamDecorator } from '@nestjs/common';
import type { Response } from 'express';

/** The header a client names the key of a request in. */
const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';

/** Says of an answer, in its `locals`, that its route knows the request by its key itself when it comes again. */
export const KNOWN_BY_ITS_ROUTE = 'knownByItsRoute';

/** What a key may be: one to 128 visible characters, as a UUID is. */
const KEY = /^[\x21-\x7e]{1,128}$/;

/**
 * The key a client sent with a request it may send again when the answer is
 * lost (`Idempotency-Key`), for a route that knows the request by a record of
 * its own when it comes again: an addition is answered from what the first
 * one wrote (`writeOnce`), a refresh with the same next token
 * (`SessionsService.refresh`). Every other route leaves that to
 * `AnsweredAgain`, which keeps nothing of a route that takes the key here.
 * The key is a string, quoted or not, as the IETF draft writes it. A request
 * without one is carried out as it comes; a key of another form is refused.
 *
 * Usage: `create(@IdempotencyKey() key: string | null) { … }`
 */
export const IdempotencyKey = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | null => {
    const http = ctx.switchToHttp();
    http.getResponse<Response>().locals[KNOWN_BY_ITS_ROUTE] = true;
    const request = http.getRequest<{ headers: Record<string, string | string[] | undefined> }>();
    return idempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER]);
  },
);

/** The key a request names in its header; null when it names none. */
export function idempotencyKey(header: string | string[] | undefined): string | null {
  if (header === undefined) return null;
  const key = typeof header === 'string' ? header.trim().replace(/^"(.*)"$/, '$1') : '';
  if (!KEY.test(key)) {
    throw new BadRequestException({
      statusCode: 400,
      error: 'VALIDATION_FAILED',
      message: 'Request payload failed validation.',
      issues: [
        {
          path: IDEMPOTENCY_KEY_HEADER,
          message: 'Must be one to 128 visible characters, such as a UUID.',
          code: 'custom',
        },
      ],
    });
  }
  return key;
}
