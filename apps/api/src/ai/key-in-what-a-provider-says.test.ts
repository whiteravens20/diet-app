// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What a provider says goes further than this process: the words of a failed call into the log, those of a tested key
 * back to whoever tests it, and an answer into the log, into the database and to the account that asked, which the
 * operator's key may have been used for. The key is in none of it: not where the provider repeats it, and not where it
 * cannot be sent at all, such as one with a line break in it that was saved before such were left out, whose error names
 * the header with the key in it.
 */
import type { ConfigService } from '@nestjs/config';
import type { AiProvider } from '@diet-app/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../config/env.js';
import { AiTestService } from './ai-test.service.js';
import { AiProviderError, type AiProviderAdapter } from './provider.interface.js';
import { AnthropicProvider } from './providers/anthropic.provider.js';
import { OpenAiProvider } from './providers/openai.provider.js';
import { OpenRouterProvider } from './providers/openrouter.provider.js';

/** Every provider that is sent a key. */
const ADAPTERS = {
  openai: new OpenAiProvider(),
  openrouter: new OpenRouterProvider(),
  anthropic: new AnthropicProvider(),
} satisfies Record<Exclude<AiProvider, 'ollama'>, AiProviderAdapter>;
const PROVIDERS = Object.keys(ADAPTERS) as (keyof typeof ADAPTERS)[];

const ask = (provider: keyof typeof ADAPTERS, apiKey: string) =>
  ADAPTERS[provider].chat([{ role: 'user', content: 'hello' }], {
    model: 'some-model',
    apiKey,
    maxTokens: 10,
    temperature: 0,
    timeoutMs: 5_000,
    dataPolicy: 'any',
  });
const test = (provider: keyof typeof ADAPTERS, apiKey: string) =>
  new AiTestService({} as ConfigService<Env, true>).test({ provider, apiKey });

/** Providers that answer every request with what `body` makes of the key it came with. */
function answering(status: number, body: (key: string) => object): void {
  vi.stubGlobal('fetch', async (_url: string | URL | Request, init: RequestInit = {}) => {
    // A key that no header can carry fails here, as in the real one, before anything is asked.
    const sent = new Headers(init.headers);
    const key = sent.get('x-api-key') ?? sent.get('authorization')!.replace('Bearer ', '');
    return new Response(JSON.stringify(body(key)), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe.each([
  ['that the provider repeats in a refusal', 'sk-the-key-of-an-account', ''],
  // Of a longer refusal a part is passed on: the key stands where it ends.
  ['that the provider repeats at length', 'sk-the-key-of-an-account', '. '.repeat(85)],
  ['that no header can carry', 'sk-the-key\nof-an-account', ''],
])('a key %s', (_what, apiKey, before) => {
  beforeEach(() => {
    answering(401, (key) => ({
      type: 'error',
      error: { type: 'invalid_request_error', message: `${before}Incorrect API key: ${key}` },
    }));
  });

  it.each(PROVIDERS)('is not in what the log is told of %s', async (provider) => {
    const failed: unknown = await ask(provider, apiKey).catch((err: unknown) => err);

    expect(failed).toBeInstanceOf(AiProviderError);
    expect((failed as AiProviderError).message).not.toMatch(/sk-the-key|of-an-account/);
  });

  it.each(PROVIDERS)('is not in the answer to a test of %s', async (provider) => {
    const { ok, error } = await test(provider, apiKey);

    expect(ok).toBe(false);
    expect(error).toBeTruthy();
    expect(error).not.toMatch(/sk-the-key|of-an-account/);
  });
});

describe('a key that the provider repeats in an answer', () => {
  beforeEach(() => {
    answering(200, (key) => {
      const text = `{"reason":"Because ${key} says so, and ${key} again"}`;
      return {
        // As OpenAI and OpenRouter answer, as Anthropic does, and the list of models of each.
        choices: [{ message: { content: text }, finish_reason: 'stop' }],
        content: [{ type: 'text', text }],
        usage: { input_tokens: 1, output_tokens: 1 },
        data: [{ id: `a-model-for-${key}` }],
      };
    });
  });

  it.each(PROVIDERS)('is not in what the model of %s wrote', async (provider) => {
    const { text } = await ask(provider, 'sk-the-key-of-an-account');

    expect(text).toBe('{"reason":"Because [key] says so, and [key] again"}');
  });

  it.each(PROVIDERS)('is not in the models a test of %s lists', async (provider) => {
    const { ok, models } = await test(provider, 'sk-the-key-of-an-account');

    expect(ok).toBe(true);
    expect(models).toEqual(['a-model-for-[key]']);
  });
});
