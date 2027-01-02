// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * A request that reaches the API twice, as it does when its answer was lost: what it asks is done once, and the one
 * answer there is goes to both.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Body, Controller, Get, Module, Post, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANSWER_KEPT_MS,
  AnsweredAgain,
  MOST_BYTES_KEPT,
  MOST_TIMES_AGAIN,
} from './answered-again.js';
import { IdempotencyKey } from './idempotency-key.decorator.js';

/** How often each route did its work. */
let done: Record<string, number>;
/** What the work of `/slow` waits for. */
let goOn: Promise<void>;
const count = (what: string): number => (done[what] = (done[what] ?? 0) + 1);

@Controller()
class Routes {
  @Post('add')
  add(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Set-Cookie', [`next=${count('add')}`, 'marker=1']);
    return { added: done.add, body };
  }

  @Post('other')
  other() {
    return { other: count('other') };
  }

  @Get('add')
  look() {
    return { looked: count('look') };
  }

  @Post('slow')
  async slow() {
    const nth = count('slow');
    await goOn;
    return { slow: nth };
  }

  /** Knows its requests by their keys itself. */
  @Post('own')
  async own(@IdempotencyKey() key: string | null) {
    const nth = count('own');
    await goOn;
    return { key, nth };
  }

  /** Fails the first time with what the body says, and works after it. */
  @Post('fails')
  fails(@Body() body: { status: number }, @Res({ passthrough: true }) res: Response) {
    if (count('fails') === 1) res.status(body.status);
    return { tried: done.fails };
  }

  /** Writes its answer part by part, in words, in bytes and in another encoding. */
  @Post('parts')
  parts(@Res() res: Response) {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.write(`${count('parts')}. żółć, `);
    res.write(Buffer.from('zażółć, '));
    res.write('67c499c59b2c20', 'hex');
    res.end('gęślą');
  }

  /** Answers with a quarter of what all kept answers may take together. */
  @Post('large')
  large() {
    return { nth: count('large'), text: 'x'.repeat(MOST_BYTES_KEPT / 4) };
  }
}

@Module({ controllers: [Routes] })
class Small {}

describe('a request that comes twice', () => {
  let app: NestExpressApplication;
  let at: string;
  const KEY = { 'idempotency-key': 'a-key-of-the-page' };
  const ask = (
    path: string,
    body: unknown = {},
    headers: Record<string, string> = KEY,
    method = 'POST',
  ) =>
    fetch(`${at}/${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: method === 'GET' ? undefined : JSON.stringify(body),
    });
  const told = async (answer: globalThis.Response) => (await answer.json()) as unknown;

  beforeEach(async () => {
    done = {};
    goOn = Promise.resolve();
    app = await NestFactory.create<NestExpressApplication>(Small, { logger: false });
    app.useBodyParser('json');
    app.use(new AnsweredAgain((header) => /^Bearer (\w+)\.\d$/.exec(header)?.[1] ?? null).use);
    await app.listen(0, '127.0.0.1');
    at = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    vi.useRealTimers();
    await app.close();
  });

  it('is done once, and gets the same answer: its status, its words and its cookies', async () => {
    const first = await ask('add', { ml: 250 });
    const second = await ask('add', { ml: 250 });

    expect(done.add).toBe(1);
    expect(second.status).toBe(201);
    expect(second.headers.getSetCookie()).toEqual(['next=1', 'marker=1']);
    expect(second.headers.get('content-type')).toBe(first.headers.get('content-type'));
    expect(await told(second)).toEqual(await told(first));
  });

  it('gets an answer that was written part by part whole, in the order it was written', async () => {
    const first = await (await ask('parts')).text();
    const second = await (await ask('parts')).text();

    expect(first).toBe('1. żółć, zażółć, gęś, gęślą');
    expect(second).toBe(first);
    expect(done.parts).toBe(1);
  });

  it('waits for the first while that is at work, and gets its answer though nobody took it', async () => {
    let finish!: () => void;
    goOn = new Promise((resolve) => (finish = resolve));
    const headers = { 'content-type': 'application/json', ...KEY };
    const gone = http.request(`${at}/slow`, { method: 'POST', headers });
    gone.on('error', () => undefined);
    gone.end('{}');
    await vi.waitFor(() => expect(done.slow).toBe(1));
    gone.destroy();
    const second = ask('slow');
    await new Promise((resolve) => setTimeout(resolve, 50));
    finish();

    expect(await told(await second)).toEqual({ slow: 1 });
    expect(done.slow).toBe(1);
  });

  it.each([
    ['another key', ['add', { ml: 250 }, { 'idempotency-key': 'another-key' }]],
    ['no key', ['add', { ml: 250 }, {}]],
    ['something else to ask for', ['add', { ml: 330 }, KEY]],
    ['another account', ['add', { ml: 250 }, { ...KEY, authorization: 'Bearer b' }]],
    ['another session of a browser', ['add', { ml: 250 }, { ...KEY, cookie: 'diet_refresh=b' }]],
    ['one over TLS', ['add', { ml: 250 }, { ...KEY, cookie: '__Host-admin_session=b' }]],
  ] as [string, Parameters<typeof ask>][])('is another one with %s', async (_what, second) => {
    await ask('add', { ml: 250 });
    await ask(...second);

    expect(done.add).toBe(2);
  });

  it('goes to a route that knows it by its key itself, once the first is over', async () => {
    let finish!: () => void;
    goOn = new Promise((resolve) => (finish = resolve));
    const first = ask('own');
    await vi.waitFor(() => expect(done.own).toBe(1));
    const second = ask('own');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(done.own).toBe(1);
    finish();

    expect(await told(await first)).toEqual({ key: 'a-key-of-the-page', nth: 1 });
    expect(await told(await second)).toEqual({ key: 'a-key-of-the-page', nth: 2 });
  });

  it('is the same one with the next access token and the next cookie of its session', async () => {
    const as = (session: string, nth: number) =>
      ask(
        'add',
        {},
        {
          ...KEY,
          authorization: `Bearer ${session}.${nth}`,
          cookie: `__Host-diet_refresh=${session}-${nth}`,
        },
      );

    await as('mine', 1);
    await as('mine', 2);
    expect(done.add).toBe(1);

    await as('somebody', 1);
    expect(done.add).toBe(2);
  });

  it('is another one with a header that proves no session, whatever it looks like', async () => {
    await ask('add', {}, { ...KEY, authorization: 'Bearer mine.1' });
    await ask('add', {}, { ...KEY, authorization: 'Bearer mine.forged' });
    await ask('add', {}, { ...KEY, authorization: 'Bearer mine.forged-again' });
    // The session's name alone.
    await ask('add', {}, { ...KEY, authorization: 'mine' });
    await ask('add', {}, { ...KEY, authorization: '{"session":"mine"}' });

    expect(done.add).toBe(5);
  });

  it('is the same one in a panel though the account of the same browser went on meanwhile', async () => {
    const panel = (nth: number) =>
      ask(
        'add',
        {},
        { ...KEY, cookie: `__Host-admin_session=panel; __Host-diet_refresh=account-${nth}` },
      );

    await panel(1);
    await panel(2);

    expect(done.add).toBe(1);
  });

  it('is another one on another route', async () => {
    await ask('add');

    expect(await told(await ask('other'))).toEqual({ other: 1 });
  });

  it('is the same one though a cookie that proves nothing has changed', async () => {
    await ask('add', {}, { ...KEY, cookie: 'NEXT_LOCALE=en; diet_refresh=a' });
    await ask('add', {}, { ...KEY, cookie: 'NEXT_LOCALE=pl; diet_refresh=a' });

    expect(done.add).toBe(1);
  });

  it('is answered anew each time when it changes nothing', async () => {
    await ask('add', undefined, KEY, 'GET');
    await ask('add', undefined, KEY, 'GET');

    expect(done.look).toBe(2);
  });

  it.each([500, 503, 429, 408])('is tried anew after a %i', async (status) => {
    expect((await ask('fails', { status })).status).toBe(status);
    expect(await told(await ask('fails', { status }))).toEqual({ tried: 2 });
    expect(await told(await ask('fails', { status }))).toEqual({ tried: 2 });
  });

  it('gets a refusal again that no other try gets past', async () => {
    expect((await ask('fails', { status: 409 })).status).toBe(409);
    expect((await ask('fails', { status: 409 })).status).toBe(409);
    expect(done.fails).toBe(1);
  });

  it('is a new one ten minutes later, when its answer is gone from the memory by itself', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await ask('add');
    vi.advanceTimersByTime(ANSWER_KEPT_MS - 1000);
    await ask('add');
    expect(done.add).toBe(1);
    vi.advanceTimersByTime(1000);

    await ask('add');

    expect(done.add).toBe(2);
  });

  it('is looked at by itself where what it holds was not read: another form than JSON', async () => {
    const form = (body: string) =>
      fetch(`${at}/add`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', ...KEY },
        body,
      });

    await form('ml=250');
    await form('ml=330');

    expect(done.add).toBe(2);
  });

  it('is the same one where neither of the two holds anything', async () => {
    const bare = () => fetch(`${at}/add`, { method: 'POST', headers: KEY });

    await bare();
    await bare();

    expect(done.add).toBe(1);
  });

  it('is answered again twenty times and no more: nobody lives on one answer, which no limit counts', async () => {
    await ask('add');
    const statuses = [];
    for (let time = 0; time <= MOST_TIMES_AGAIN; time++) statuses.push((await ask('add')).status);

    expect(statuses).toEqual([...Array<number>(MOST_TIMES_AGAIN).fill(201), 429]);
    expect(done.add).toBe(1);
  });

  it('finds the newest answers when more were given than are kept', async () => {
    const large = async (n: number) =>
      (
        (await told(await ask('large', {}, { 'idempotency-key': `key-${n}` }))) as {
          nth: number;
        }
      ).nth;
    for (let n = 1; n <= 6; n++) expect(await large(n)).toBe(n);

    expect(await large(6)).toBe(6);
    // The first is not there any more, and is done again.
    expect(await large(1)).toBe(7);
  });
});

it('keeps no more of answers without a body than of any other', async () => {
  const again = new AnsweredAgain(() => null);
  let done = 0;
  const ask = async (key: number): Promise<void> => {
    const res = {
      statusCode: 204,
      getHeaders: () => ({}),
      write: () => true,
      end: () => undefined,
    };
    const given = { ...res, locals: {}, status: () => undefined, setHeader: () => undefined };
    const req = {
      method: 'POST',
      originalUrl: '/read',
      headers: { 'idempotency-key': String(key) },
    };
    await again.use(req as never, given as never, () => {
      done += 1;
      given.end();
    });
  };

  // Each counts for two kilobytes: a sender with ever new keys fills no memory with them.
  const kept = MOST_BYTES_KEPT / 2048;
  for (let key = 0; key <= kept + 1; key++) await ask(key);
  done = 0;
  await ask(kept + 1);
  expect(done).toBe(0);
  await ask(0);
  expect(done).toBe(1);
});
