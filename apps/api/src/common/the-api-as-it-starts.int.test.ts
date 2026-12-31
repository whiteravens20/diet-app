// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * `main.ts` as the container runs it, on an instance that does not show its contract. Everything else about the API is
 * tested on an application the tests put together themselves; what this file alone does is asked here.
 */
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestApp, type TestApp } from '../testing/test-app.js';

/** A port nothing listens at. */
async function aFreePort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, 'close');
  return port;
}

describe('the API as it starts', () => {
  /** Gives the process its settings and its database; it is not the one that is asked. */
  let t: TestApp;
  let started: INestApplication;
  let root: string;

  beforeAll(async () => {
    const port = await aFreePort();
    root = `http://127.0.0.1:${port}`;
    t = await createTestApp({ API_PORT: String(port), SWAGGER_ENABLED: 'false' });
    const written = [process.stdout, process.stderr].map((stream) =>
      vi.spyOn(stream, 'write').mockReturnValue(true),
    );
    const create = vi.spyOn(NestFactory, 'create');

    await import('../main.js');
    started = (await create.mock.results[0]!.value) as INestApplication;
    await vi.waitFor(async () => expect((await fetch(`${root}/api/health`)).status).toBe(200), {
      timeout: 20_000,
      interval: 100,
    });
    for (const one of [...written, create]) one.mockRestore();
  });

  afterAll(async () => {
    await started?.close();
    await t.close();
  });

  it.each(['/api/docs', '/api/docs-json', '/api/docs-yaml', '/api/docs/swagger-ui-init.js'])(
    'shows its contract to nobody unless it is told to: %s',
    async (path) => {
      expect((await fetch(root + path)).status).toBe(404);
    },
  );

  it.each([
    ['what is there', '/api/health', 200],
    ['what takes a session', '/api/users/me', 401],
    ['what is not there', '/api/nothing-of-the-kind', 404],
  ])('tells a browser how to take its answer about %s', async (_what, path, status) => {
    const answer = await fetch(root + path);

    expect(answer.status).toBe(status);
    expect(Object.fromEntries(answer.headers)).toMatchObject({
      'content-security-policy': "default-src 'none';frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'SAMEORIGIN',
      'referrer-policy': 'no-referrer',
    });
    expect(answer.headers.has('x-powered-by')).toBe(false);
  });

  it.each(['http://localhost:3000', 'https://elsewhere.example', 'null'])(
    'lets the application alone read an answer, asked from %s',
    async (origin) => {
      for (const asked of [
        { headers: { Origin: origin } },
        // What a browser asks first, before it sends a change.
        { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' } },
      ]) {
        const { headers } = await fetch(`${root}/api/health`, asked);
        expect(headers.get('access-control-allow-origin')).toBe('http://localhost:3000');
      }
    },
  );
});
