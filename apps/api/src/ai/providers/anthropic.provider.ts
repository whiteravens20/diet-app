// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Injectable } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';
import { THINKING_ROOM_TOKENS, type Reasoning } from '../operations.js';
import {
  AiProviderError,
  type AiProviderAdapter,
  type ChatMessage,
  type CompletionOptions,
  type CompletionResult,
} from '../provider.interface.js';
import { anthropicFailure, behindTheWait, whatFailed, withoutKey } from './failures.js';

/** What is said of thinking in a request: nothing, that there is to be none, or how much. */
type Thinking = Pick<
  Anthropic.MessageCreateParamsNonStreaming,
  'thinking' | 'output_config' | 'max_tokens'
>;

/**
 * Anthropic Messages API adapter. It sends no temperature, which the Messages
 * API refuses on every model from its version 2026-10-21: the model samples as
 * it does by default.
 *
 * Every Claude since 5 thinks unless it is told not to, and some cannot be
 * told: they refuse the request that asks for none, at once and unbilled, and
 * are asked again with the least they take. What a model thinks counts
 * against the cap: with nothing said, Claude Haiku 5.5 spent the whole cap of
 * a short answer on it and wrote nothing (2026-12-26).
 */
@Injectable()
export class AnthropicProvider implements AiProviderAdapter {
  readonly kind = 'anthropic' as const;

  async chat(messages: ChatMessage[], opts: CompletionOptions): Promise<CompletionResult> {
    if (!opts.apiKey) throw new AiProviderError('anthropic', 'missing API key');
    return this.inTurn(
      messages,
      opts,
      thinkingFor(opts.reasoning, opts.maxTokens),
      AbortSignal.timeout(opts.timeoutMs),
    );
  }

  /** The request asked the first of the `ways` to think, and the next where the model does not take it. */
  private async inTurn(
    messages: ChatMessage[],
    opts: CompletionOptions,
    [way, ...others]: [Thinking, ...Thinking[]],
    wait: AbortSignal,
  ): Promise<CompletionResult> {
    try {
      return await this.ask(messages, opts, way, wait);
    } catch (err) {
      const [next, ...rest] = others;
      // The refusal names the setting in its text alone, so any refusal of the request as it is asks the next way.
      if (next && err instanceof Anthropic.BadRequestError)
        return this.inTurn(messages, opts, [next, ...rest], wait);
      throw new AiProviderError(
        'anthropic',
        whatFailed(err, wait, opts),
        wait.aborted,
        false,
        anthropicFailure(err),
      );
    }
  }

  private async ask(
    messages: ChatMessage[],
    opts: CompletionOptions,
    thinking: Thinking,
    wait: AbortSignal,
  ): Promise<CompletionResult> {
    const client = new Anthropic({
      apiKey: opts.apiKey,
      timeout: behindTheWait(opts.timeoutMs),
      maxRetries: 0,
    });

    // Anthropic takes `system` separately from the message turns.
    const system = messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');
    const turns = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));

    const res = await client.messages.create(
      {
        model: opts.model,
        ...thinking,
        ...(system ? { system } : {}),
        messages: turns,
      },
      { signal: wait },
    );
    const text = res.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
    return {
      text: withoutKey(text, opts.apiKey),
      promptTokens: res.usage.input_tokens,
      outputTokens: res.usage.output_tokens,
      truncated: res.stop_reason === 'max_tokens',
    };
  }
}

/**
 * How a request is asked, one way after another until the model takes it. With
 * no thinking wanted: with it switched off, then with the least there is and
 * room for it beside the answer. With a little wanted: with the least there
 * is, then with nothing said, for the models that do not think unless asked.
 */
function thinkingFor(
  reasoning: Reasoning | undefined,
  maxTokens: number,
): [Thinking, ...Thinking[]] {
  const least = { output_config: { effort: 'low' } } as const;
  if (reasoning === 'none')
    return [
      { max_tokens: maxTokens, thinking: { type: 'disabled' } },
      { max_tokens: maxTokens + THINKING_ROOM_TOKENS, ...least },
    ];
  if (reasoning === 'low') return [{ max_tokens: maxTokens, ...least }, { max_tokens: maxTokens }];
  return [{ max_tokens: maxTokens }];
}
