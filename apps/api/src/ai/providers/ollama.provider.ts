// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { Injectable } from '@nestjs/common';
import { outboundRequest, OutboundRequestError } from '../../common/outbound-http.js';
import { ollamaEndpoint } from '../ollama-url.js';
import { LITTLE_THINKING_TOKENS } from '../operations.js';
import {
  AiProviderError,
  type AiProviderAdapter,
  type ChatMessage,
  type CompletionOptions,
  type CompletionResult,
} from '../provider.interface.js';

/**
 * Ollama adapter — local, self-hosted models. Needs no API key; the admin
 * points `OLLAMA_BASE_URL` at a reachable Ollama instance. This is the
 * recommended default for fully self-hosted, key-free deployments.
 *
 * The request goes through `outboundRequest`, not the `ollama` npm client: the
 * address may be a user's, and the deadline has to cancel the request in
 * flight. Without that, a model too slow for the prompt would hold the request
 * until some proxy in front of the API gave up on it.
 */

/**
 * How few characters a token of the application's prompts may hold. Counted by the tokenizers of Llama 3.2 and Qwen 3
 * on every prompt it sends (2026-12-26), a token held 2.2 to 3.7 of them, and 1.8 in the shortest ones, which leave
 * room to spare in the smallest window.
 */
const CHARACTERS_A_TOKEN = 2.2;

/** The window grows by this many tokens: Ollama loads a model anew for every other size it is asked for. */
const WINDOW_STEP = 4_096;

/**
 * The window a request needs: its prompt and the longest answer it allows. Left unsaid, Ollama takes its own default,
 * 4,096 tokens on a machine with less than 24 GB of graphics memory, and cuts a longer prompt to half of that without
 * a word: the model then answers without its rules.
 */
function windowFor(messages: ChatMessage[], maxTokens: number): number {
  const characters = messages.reduce((sum, message) => sum + message.content.length, 0);
  const tokens = Math.ceil(characters / CHARACTERS_A_TOKEN) + maxTokens;
  return Math.ceil(tokens / WINDOW_STEP) * WINDOW_STEP;
}

/**
 * The largest response body that is read. An admin batch of recipes is a few
 * hundred kilobytes; an endpoint that sends more is not answering the prompt,
 * and the body is not buffered beyond this.
 */
const MAX_RESPONSE_BYTES = 2_000_000;

interface OllamaChatResponse {
  message?: { content?: string };
  prompt_eval_count?: number;
  eval_count?: number;
  done_reason?: string;
}

@Injectable()
export class OllamaProvider implements AiProviderAdapter {
  readonly kind = 'ollama' as const;

  async chat(messages: ChatMessage[], opts: CompletionOptions): Promise<CompletionResult> {
    // No model here is let to think: what a cap holds for a little of it would only make the window larger, and a
    // larger window takes memory the model itself may need.
    const longestAnswer = opts.maxTokens - (opts.reasoning === 'low' ? LITTLE_THINKING_TOKENS : 0);
    try {
      const res = await outboundRequest(
        ollamaEndpoint(opts.baseUrl ?? 'http://localhost:11434', 'api/chat'),
        {
          method: 'POST',
          body: {
            model: opts.model,
            messages,
            stream: false,
            ...(opts.json ? { format: 'json' } : {}),
            // A model that thinks unless told not to would spend the cap, and the wait, on it before it writes a word.
            ...(opts.reasoning ? { think: false } : {}),
            // A prompt that does not fit all the same is an error to pass on, never one that is cut.
            truncate: false,
            options: {
              temperature: opts.temperature,
              num_predict: longestAnswer,
              num_ctx: windowFor(messages, longestAnswer),
            },
          },
          timeoutMs: opts.timeoutMs,
          maxBytes: MAX_RESPONSE_BYTES,
          publicOnly: opts.publicOnly ?? false,
        },
      );
      if (res.status < 200 || res.status >= 300) {
        throw new AiProviderError(
          'ollama',
          `Ollama HTTP ${res.status} ${res.statusText}${res.text ? `: ${res.text.slice(0, 200)}` : ''}`,
          false,
          false,
          // A model the server does not have is a 404, a prompt longer than the model can read a 400, and a server
          // whose queue is full or whose model is still loading a 503; anything else is its own error.
          res.status === 404 || res.status === 400
            ? 'request_refused'
            : res.status === 503
              ? 'busy'
              : 'other',
        );
      }
      const body = JSON.parse(res.text) as OllamaChatResponse;
      return {
        text: body.message?.content ?? '',
        promptTokens: body.prompt_eval_count ?? 0,
        outputTokens: body.eval_count ?? 0,
        truncated: body.done_reason === 'length',
      };
    } catch (err) {
      if (err instanceof AiProviderError) throw err;
      const timedOut = err instanceof OutboundRequestError && err.failure === 'timeout';
      const message = timedOut
        ? `Ollama did not answer within ${Math.round(opts.timeoutMs / 1000)} s; the model may be too slow for this prompt.`
        : err instanceof Error
          ? err.message
          : String(err);
      throw new AiProviderError('ollama', message, timedOut);
    }
  }
}
