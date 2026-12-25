// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ArgumentsHost } from '@nestjs/common';
import { vi } from 'vitest';
import { AllExceptionsFilter } from '../common/all-exceptions.filter.js';

/** What a request that ends in `exception` is answered: the status and the body the filter writes. */
export function answerTo(exception: unknown): { status: number; body: Record<string, unknown> } {
  const written = { status: 0, body: {} as Record<string, unknown> };
  const res = {
    status(code: number) {
      written.status = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      written.body = body;
    },
  };
  const host = { switchToHttp: () => ({ getResponse: () => res }) } as unknown as ArgumentsHost;
  const filter = new AllExceptionsFilter();
  // The filter logs what it could not classify; keep the test output quiet.
  vi.spyOn(filter['logger'], 'error').mockImplementation(() => undefined);
  vi.spyOn(filter['logger'], 'warn').mockImplementation(() => undefined);
  filter.catch(exception, host);
  return written;
}
