// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { BadRequestException } from '@nestjs/common';
import { OllamaUrlError } from './ollama-url.js';

/**
 * What an address of Ollama that the guard lets not through is answered with, whether it is saved or only tested: a
 * code, which a client says in the reader's language. Any other failure is given back as it came.
 */
export const addressRefusal = (err: unknown): unknown =>
  err instanceof OllamaUrlError
    ? new BadRequestException({ error: err.code, message: err.message })
    : err;
