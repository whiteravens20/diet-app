// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The words of a failed call go into the log, and those of a tested key back to whoever tests it. The key is in
 * neither: not where a provider repeats it in its refusal, and not where it cannot be sent at all, such as one with a
 * line break in it that was saved before such were left out, whose error names the header with the key in it.
 */
import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../config/env.js';
import { AiTestService } from './ai-test.service.js';
import { AiProviderError, type AiProviderAdapter } from './provider.interface.js';
import { AnthropicProvider } from './providers/anthropic.provider.js';
import { OpenAiProvider } from './providers/openai.provider.js';
import { OpenRouterProvider } from './providers/openrouter.provider.js';

const ADAPTERS = {
  openai: new OpenAiProvider(),
  openrouter: new OpenRouterProvider(),
  anthropic: new AnthropicProvider(),
} satisfies Record<string, AiProviderAdapter>;
const PROVIDERS = Object.keys(ADAPTERS) as (keyof typeof ADAPTERS)[];

describe.each([
  ['that the provider repeats', 'sk-the-key-of-an-account', ''],
  // Of a longer refusal a part is passed on: the key stands where it ends.
  ['that the provider repeats at length', 'sk-the-key-of-an-account', '. '.repeat(85)],
  ['that no header can carry', 'sk-the-key\nof-an-account', ''],
])('a key %s', (_what, apiKey, before) => {
  beforeEach(() => {
    vi.stubGlobal('fetch', async (_url: string | URL | Request, init: RequestInit = {}) => {
      // As the real one does, before anything is asked.
      const sent = new Headers(init.headers);
      const key = sent.get('x-api-key') ?? sent.get('authorization')?.replace('Bearer ', '');
      const error = {
        type: 'invalid_request_error',
        message: `${before}Incorrect API key: ${key}`,
      };
      return new Response(JSON.stringify({ type: 'error', error }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(PROVIDERS)('is not in what the log is told of %s', async (provider) => {
    const failed: unknown = await ADAPTERS[provider]
      .chat([{ role: 'user', content: 'hello' }], {
        model: 'some-model',
        apiKey,
        maxTokens: 10,
        temperature: 0,
        timeoutMs: 5_000,
        dataPolicy: 'any',
      })
      .catch((err: unknown) => err);

    expect(failed).toBeInstanceOf(AiProviderError);
    expect((failed as AiProviderError).message).not.toMatch(/sk-the-key|of-an-account/);
  });

  it.each(PROVIDERS)('is not in the answer to a test of %s', async (provider) => {
    const service = new AiTestService({} as ConfigService<Env, true>);

    const { ok, error } = await service.test({ provider, apiKey });

    expect(ok).toBe(false);
    expect(error).toBeTruthy();
    expect(error).not.toMatch(/sk-the-key|of-an-account/);
  });
});
