// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Injectable } from '@nestjs/common';
import OpenAI from 'openai';
import { THINKING_ROOM_TOKENS, type Reasoning } from '../operations.js';
import {
  AiProviderError,
  type AiProviderAdapter,
  type ChatMessage,
  type CompletionOptions,
  type CompletionResult,
} from '../provider.interface.js';
import { openAiFailure } from './failures.js';

/**
 * OpenAI Chat Completions adapter. It sends no temperature: every model since
 * GPT-5 refuses one, and the ones before sample at their own default without.
 *
 * How much a model may be told to think differs from model to model. One that
 * cannot do without thinking refuses `none`, and one that never thinks refuses
 * the setting itself, both at once and unbilled: the request is then asked
 * again with the least the model takes, and last with nothing said.
 */
@Injectable()
export class OpenAiProvider implements AiProviderAdapter {
  readonly kind = 'openai' as const;

  async chat(messages: ChatMessage[], opts: CompletionOptions): Promise<CompletionResult> {
    if (!opts.apiKey) throw new AiProviderError('openai', 'missing API key');
    const least: (Reasoning | undefined)[] = opts.reasoning ? ['low', undefined] : [undefined];
    return this.inTurn(
      messages,
      opts,
      opts.reasoning === 'none' ? ['none', ...least] : least,
      Date.now() + opts.timeoutMs,
    );
  }

  /** The request asked the first of the `ways` to think, and the next where the model does not take it. */
  private async inTurn(
    messages: ChatMessage[],
    opts: CompletionOptions,
    [way, ...others]: (Reasoning | undefined)[],
    deadline: number,
  ): Promise<CompletionResult> {
    try {
      return await this.ask(messages, opts, way, deadline - Date.now());
    } catch (err) {
      if (others.length > 0 && refusedForThinking(err))
        return this.inTurn(messages, opts, others, deadline);
      throw new AiProviderError(
        'openai',
        describe(err),
        err instanceof OpenAI.APIConnectionTimeoutError,
        false,
        openAiFailure(err),
      );
    }
  }

  private async ask(
    messages: ChatMessage[],
    opts: CompletionOptions,
    reasoning: Reasoning | undefined,
    timeoutMs: number,
  ): Promise<CompletionResult> {
    const client = new OpenAI({
      apiKey: opts.apiKey,
      timeout: Math.max(1, timeoutMs),
      maxRetries: 0,
    });
    // A model asked not to think that thinks all the same needs room for it.
    const room = opts.reasoning === 'none' && reasoning !== 'none' ? THINKING_ROOM_TOKENS : 0;
    const res = await client.chat.completions.create({
      model: opts.model,
      messages,
      max_completion_tokens: opts.maxTokens + room,
      ...(reasoning ? { reasoning_effort: reasoning } : {}),
      ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
    });
    return {
      text: res.choices[0]?.message?.content ?? '',
      promptTokens: res.usage?.prompt_tokens ?? 0,
      outputTokens: res.usage?.completion_tokens ?? 0,
      truncated: res.choices[0]?.finish_reason === 'length',
    };
  }
}

/** Whether OpenAI refused the request for how much it asked the model to think, and not for anything else of it. */
function refusedForThinking(err: unknown): boolean {
  if (!(err instanceof OpenAI.APIError) || err.status !== 400) return false;
  return /reasoning/i.test(`${err.param ?? ''} ${err.message}`);
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
