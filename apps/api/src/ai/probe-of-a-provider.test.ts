// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiTestService } from './ai-test.service.js';

/** Every name leads to this machine, as one can that somebody outside gave an internal address. */
vi.mock('node:dns', async (original) => ({
  ...(await original<typeof import('node:dns')>()),
  lookup: (_name: string, _options: object, found: (err: null, all: object[]) => void) =>
    found(null, [{ address: '127.0.0.1', family: 4 }]),
}));

/** The test of a provider waits for as long as the provider makes it wait, up to ten seconds. */
describe('a provider that is tested and does not answer', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(['openai', 'openrouter', 'anthropic'] as const)(
    'is given up on after ten seconds: %s',
    async (provider) => {
      const waits = vi.spyOn(AbortSignal, 'timeout');
      const signals: unknown[] = [];
      vi.stubGlobal('fetch', async (_url: unknown, { signal }: RequestInit = {}) => {
        signals.push(signal);
        return new Response('{"data":[]}');
      });

      await new AiTestService({} as never).test({ provider, apiKey: 'key' });

      // Every request it made carries a signal of its own that ends it then.
      expect(signals.length).toBeGreaterThan(0);
      expect(signals).toEqual(waits.mock.results.map(({ value }) => value as unknown));
      expect(new Set(waits.mock.calls.flat())).toEqual(new Set([10_000]));
    },
  );

  it('is given up on after ten seconds: ollama', async () => {
    const silent = createServer(() => undefined).listen(0, '127.0.0.1');
    await once(silent, 'listening');
    const { port } = silent.address() as AddressInfo;
    const service = new AiTestService({ get: () => `http://127.0.0.1:${port}` } as never);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    let told: unknown;
    const tested = service.test({ provider: 'ollama' }).then((answer) => (told = answer));
    await once(silent, 'request');
    await vi.advanceTimersByTimeAsync(9_900);
    expect(told).toBeUndefined();
    await vi.advanceTimersByTimeAsync(100);
    await tested;

    expect(told).toMatchObject({ ok: false, error: expect.stringContaining('10 s') as string });
    silent.closeAllConnections();
    silent.close();
  });
});

describe('the address of a model server that is tested', () => {
  it('is not asked where its public name leads inside, on an instance that takes any public one', async () => {
    const values: Record<string, string> = {
      OLLAMA_BASE_URL: 'http://ollama:11434',
      OLLAMA_USER_POLICY: 'public',
      OLLAMA_ALLOWED_HOSTS: '',
    };
    const service = new AiTestService({ get: (key: string) => values[key] } as never);

    expect(
      await service.test({ provider: 'ollama', baseUrl: 'http://models.example.test:11434' }),
    ).toMatchObject({
      ok: false,
      error: 'models.example.test does not resolve to a public address.',
    });
  });
});
