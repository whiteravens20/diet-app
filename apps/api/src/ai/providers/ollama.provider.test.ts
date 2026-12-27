// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Reasoning } from '../operations.js';
import { AiProviderError, type CompletionOptions } from '../provider.interface.js';
import { OllamaProvider } from './ollama.provider.js';

/** What the stub server does with the next request; each test sets it. */
let respond: (body: string, res: ServerResponse) => void;
let baseUrl: string;
/** The path and query the last request asked for. */
let asked = '';

const server = createServer((req, res) => {
  asked = req.url ?? '';
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => respond(Buffer.concat(chunks).toString('utf8'), res));
});

beforeAll(async () => {
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((closed) => server.close(closed));
});

const json = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

const chat = (opts: Partial<CompletionOptions> = {}) =>
  new OllamaProvider().chat([{ role: 'user', content: 'hello' }], {
    model: 'test-model',
    baseUrl,
    maxTokens: 300,
    temperature: 0.2,
    timeoutMs: 5_000,
    dataPolicy: 'no_training',
    ...opts,
  });

async function failure(call: Promise<unknown>): Promise<AiProviderError> {
  try {
    await call;
  } catch (err) {
    expect(err).toBeInstanceOf(AiProviderError);
    return err as AiProviderError;
  }
  throw new Error('the call was expected to fail');
}

describe('OllamaProvider', () => {
  it('sends the model, the messages and the limits, and returns the reply with its token counts', async () => {
    let sent: Record<string, unknown> = {};
    respond = (body, res) => {
      sent = JSON.parse(body) as Record<string, unknown>;
      json(res, 200, {
        message: { content: 'hi there' },
        prompt_eval_count: 11,
        eval_count: 3,
        done_reason: 'stop',
      });
    };

    await expect(chat()).resolves.toEqual({
      text: 'hi there',
      promptTokens: 11,
      outputTokens: 3,
      truncated: false,
    });
    expect(sent).toMatchObject({
      model: 'test-model',
      messages: [{ role: 'user', content: 'hello' }],
      stream: false,
      options: { temperature: 0.2, num_predict: 300 },
    });
    expect(sent).not.toHaveProperty('format');
    expect(sent).not.toHaveProperty('think');
  });

  it('asks for the window its prompt and its answer need, and never to have the prompt cut', async () => {
    const asks: { num_ctx: number; num_predict: number }[] = [];
    respond = (body, res) => {
      const sent = JSON.parse(body) as { truncate: boolean; options: (typeof asks)[number] };
      expect(sent.truncate).toBe(false);
      asks.push(sent.options);
      json(res, 200, { message: { content: 'ok' } });
    };
    // As long as the prompts were on 2026-12-27: a meal swap, a recipe in two languages, a batch of recipes.
    const ofLength = (characters: number, maxTokens: number, reasoning: Reasoning) =>
      new OllamaProvider().chat(
        [
          { role: 'system', content: 'x'.repeat(characters / 2) },
          { role: 'user', content: 'y'.repeat(characters / 2) },
        ],
        {
          model: 'test-model',
          baseUrl,
          maxTokens,
          temperature: 0.2,
          timeoutMs: 5_000,
          reasoning,
          dataPolicy: 'any',
        },
      );

    await ofLength(4_838, 400, 'none');
    await ofLength(18_374, 4_000, 'low');
    await ofLength(49_212, 7_100, 'low');

    // Told not to think, a model has no use for the thousand tokens its cap holds for a little of it.
    expect(asks.map((one) => one.num_predict)).toEqual([400, 3_000, 6_100]);
    // Their tokens, by the hungrier of the two tokenizers they were counted with, and the longest answer allowed.
    expect(asks[0]!.num_ctx).toBeGreaterThanOrEqual(2_188 + 400);
    expect(asks[1]!.num_ctx).toBeGreaterThanOrEqual(7_107 + 3_000);
    expect(asks[2]!.num_ctx).toBeGreaterThanOrEqual(18_299 + 6_100);
    // The short ones stay at the window Ollama opens by itself, so that the model is not loaded anew for them.
    expect(asks.map((one) => one.num_ctx)).toEqual([4_096, 12_288, 28_672]);
  });

  it('asks a model not to think wherever the thinking is to be held down', async () => {
    const asks: unknown[] = [];
    respond = (body, res) => {
      asks.push((JSON.parse(body) as { think?: unknown }).think);
      json(res, 200, { message: { content: 'ok' } });
    };

    await chat({ reasoning: 'none' });
    await chat({ reasoning: 'low' });
    await chat();

    expect(asks).toEqual([false, false, undefined]);
  });

  it('says so when the model stopped at the token limit', async () => {
    respond = (_body, res) =>
      json(res, 200, { message: { content: '{"recipes":[' }, done_reason: 'length' });
    await expect(chat()).resolves.toMatchObject({ truncated: true });
  });

  it('gives up on a model that does not answer in time, and says it timed out', async () => {
    respond = () => {
      // Never answers.
    };
    const started = performance.now();
    const slow = await failure(chat({ timeoutMs: 150 }));
    expect(slow.timedOut).toBe(true);
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('gives up on a body that stops arriving', async () => {
    respond = (_body, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.write('{"message":{"content":"half an ans');
    };
    expect((await failure(chat({ timeoutMs: 150 }))).timedOut).toBe(true);
  });

  it('asks for a JSON object when the caller wants one', async () => {
    let sent: Record<string, unknown> = {};
    respond = (body, res) => {
      sent = JSON.parse(body) as Record<string, unknown>;
      json(res, 200, { message: { content: '{}' } });
    };

    await expect(chat({ json: true })).resolves.toMatchObject({
      text: '{}',
      promptTokens: 0,
      outputTokens: 0,
    });
    expect(sent.format).toBe('json');
  });

  it('reports an error status with what the server said', async () => {
    respond = (_body, res) => json(res, 503, { error: 'model is loading' });
    const loading = await failure(chat());
    expect(loading.message).toContain('503');
    expect(loading.message).toContain('model is loading');
    expect(loading.timedOut).toBe(false);
    expect(loading.failure).toBe('busy');
  });

  it('reports a model the server does not have as a request to change', async () => {
    respond = (_body, res) =>
      json(res, 404, { error: "model 'test-model' not found, try pulling it first" });
    const missing = await failure(chat());
    expect(missing.failure).toBe('request_refused');
  });

  it('reports a prompt longer than the model can read as a request to change', async () => {
    // As Ollama 0.40 says it, asked not to cut the prompt.
    respond = (_body, res) =>
      json(res, 400, {
        error:
          'request (8235 tokens) exceeds the available context size (4096 tokens), try increasing it',
      });
    const long = await failure(chat());
    expect(long.failure).toBe('request_refused');
    expect(long.message).toContain('exceeds the available context size');
  });

  it("reports any other status as the server's own error", async () => {
    respond = (_body, res) => json(res, 500, { error: 'unexpected EOF' });
    const broken = await failure(chat());
    expect(broken.failure).toBe('other');
  });

  it('reports a host that refuses the connection as a failure, not as a timeout', async () => {
    const refused = await failure(chat({ baseUrl: 'http://127.0.0.1:1' }));
    expect(refused.timedOut).toBe(false);
    expect(refused.failure).toBe('other');
  });

  it('does not follow a redirect to wherever a server points', async () => {
    let asked = 0;
    respond = (_body, res) => {
      asked += 1;
      res.writeHead(307, { Location: `${baseUrl}/somewhere-else` });
      res.end();
    };

    const redirected = await failure(chat());

    expect(redirected.message).toContain('307');
    expect(asked).toBe(1);
  });

  it('refuses a name that resolves to an internal address when only a public one may be dialled', async () => {
    let asked = 0;
    respond = (_body, res) => {
      asked += 1;
      json(res, 200, { message: { content: 'reached' } });
    };

    const refused = await failure(
      chat({ baseUrl: baseUrl.replace('127.0.0.1', 'localhost'), publicOnly: true }),
    );

    expect(refused.message).toContain('public address');
    expect(refused.timedOut).toBe(false);
    expect(asked).toBe(0);
  });

  it('gives up on a body that is not JSON', async () => {
    respond = (_body, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html>a login page</html>');
    };
    expect((await failure(chat())).timedOut).toBe(false);
  });

  it('stops reading a response that never ends', async () => {
    // A megabyte at a time, for as long as the client keeps the connection open.
    const megabyte = 'x'.repeat(1_000_000);
    let written = 0;
    respond = (_body, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.write('{"message":{"content":"');
      const more = (): void => {
        if (res.destroyed) return;
        written += megabyte.length;
        res.write(megabyte, () => setImmediate(more));
      };
      more();
    };

    const flood = await failure(chat());
    expect(flood.timedOut).toBe(false);
    expect(flood.message).toContain('more than');
    // The server was cut off after a few megabytes, not left to fill the memory.
    expect(written).toBeLessThan(50_000_000);
  });

  it('asks the chat route of the server, and of the path an operator gave a proxy in front of it', async () => {
    respond = (_, res) => json(res, 200, { message: { content: 'ok' } });
    await chat();
    expect(asked).toBe('/api/chat');
    await chat({ baseUrl: `${baseUrl}/ollama/` });
    expect(asked).toBe('/ollama/api/chat');
  });

  it('never lets what an address holds past its path decide the route', async () => {
    respond = (_, res) => json(res, 200, { message: { content: 'ok' } });
    await chat({ baseUrl: `${baseUrl}/?x=/api/pull#y` });
    expect(asked).toBe('/api/chat');
  });

  it('keeps what a server answered to one line in the error, however it broke its lines', async () => {
    const lineBreak = String.fromCharCode(10);
    const carriageReturn = String.fromCharCode(13);
    const lineSeparator = String.fromCharCode(0x2028);
    respond = (_, res) => {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end(`oops${lineBreak}[Nest] 1  - ERROR forged${carriageReturn}${lineSeparator}line`);
    };
    const error = await failure(chat());
    expect(error.message).toContain('oops');
    expect(error.message).not.toMatch(/[\n\r]/);
    expect(error.message.includes(lineSeparator)).toBe(false);
  });
});
