// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { once } from 'node:events';
import { createServer, type RequestListener, type Server, type ServerResponse } from 'node:http';
import net, { type AddressInfo, type Socket } from 'node:net';
import { Logger, type INestApplication } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeAnswered, endOnSignal } from './end-on-signal.js';

const servers: Server[] = [];

/** A server that answers with `answer`, and how it is closed. */
async function serving(answer: RequestListener) {
  const server = createServer(answer);
  servers.push(server);
  const close = closeAnswered(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return { server, close, port };
}

/** A client that has connected, and said nothing yet. */
async function connected(port: number): Promise<Socket> {
  const client = net.connect(port, '127.0.0.1');
  client.on('error', () => undefined);
  await once(client, 'connect');
  return client;
}

/** The same client once it has asked for the page `of`, on a connection it means to keep. */
const asks = (client: Socket, of = '/') =>
  client.write(`GET ${of} HTTP/1.1\r\nHost: api\r\nConnection: keep-alive\r\n\r\n`);

/** What came first: the end of `work`, or half a second. */
const soon = (work: Promise<unknown>) =>
  Promise.race([
    work.then(() => 'ended'),
    new Promise((late) => setTimeout(() => late('still waiting'), 500)),
  ]);

/** Requests that wait for their answer until they are let go, by their page. */
function held() {
  const waiting = new Map<string, () => void>();
  return {
    answer: ((req, res) => void waiting.set(req.url!, () => res.end('answer'))) as RequestListener,
    asked: (page: string) => vi.waitFor(() => expect(waiting.has(page)).toBe(true)),
    letGo: (page: string) => waiting.get(page)!(),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  for (const server of servers.splice(0)) server.closeAllConnections();
});

describe('a server that is closed', () => {
  it('waits for no client that connected and asked nothing, nor for one that keeps its connection for later', async () => {
    const { close, port } = await serving((_req, res) => res.end('answer'));
    const silent = await connected(port);
    const kept = await connected(port);
    asks(kept);
    await once(kept, 'data');

    expect(await soon(close())).toBe('ended');
    await vi.waitFor(() => expect([silent.destroyed, kept.destroyed]).toEqual([true, true]));
  });

  it('gives a request under way its answer first, whoever else is connected, and lets nobody new in', async () => {
    const pages = held();
    const { close, port } = await serving(pages.answer);
    await connected(port);
    const asking = await connected(port);
    asks(asking, '/under-way');
    await pages.asked('/under-way');

    const closed = close();
    expect(await soon(closed)).toBe('still waiting');
    await expect(once(net.connect(port, '127.0.0.1'), 'connect')).rejects.toThrow('ECONNREFUSED');

    const answer = once(asking, 'data');
    pages.letGo('/under-way');
    expect(String((await answer)[0])).toContain('answer');
    expect(await soon(closed)).toBe('ended');
  });

  it('closes a connection with its answer while another request is still under way: no more is asked on it', async () => {
    const pages = held();
    const { close, port } = await serving(pages.answer);
    const [first, second] = [await connected(port), await connected(port)];
    asks(first, '/first');
    asks(second, '/second');
    await pages.asked('/first');
    await pages.asked('/second');

    const closed = close();
    const ended = once(first.resume(), 'close');
    pages.letGo('/first');
    expect(await soon(ended)).toBe('ended');
    expect(second.destroyed).toBe(false);

    pages.letGo('/second');
    expect(await soon(closed)).toBe('ended');
  });

  it('hears nothing more from a client that asked nothing until then, whatever else is still under way', async () => {
    const pages = held();
    const { close, port } = await serving(pages.answer);
    const late = await connected(port);
    const asking = await connected(port);
    asks(asking, '/under-way');
    await pages.asked('/under-way');

    const closed = close();
    // Half a request, sent only now: let in, it would hold the end for as long as its client is silent.
    late.write('POST /late HTTP/1.1\r\nHost: api\r\nContent-Length: 20\r\n\r\nhalf');
    await vi.waitFor(() => expect(late.destroyed).toBe(true));

    pages.letGo('/under-way');
    expect(await soon(closed)).toBe('ended');
  });

  it('waits no more than a second for a client that stopped in the middle of its request', async () => {
    const { close, port } = await serving((req, res) => {
      req.resume().once('end', () => res.end('answer'));
    });
    const half = await connected(port);
    half.write('POST / HTTP/1.1\r\nHost: api\r\nContent-Length: 20\r\n\r\nhalf');
    // It has come as far as the server: a request whose rest is still to come.
    await new Promise((later) => setTimeout(later, 50));

    const closed = close();
    expect(await soon(closed)).toBe('still waiting');
    await new Promise((later) => setTimeout(later, 500));
    expect(await soon(closed)).toBe('ended');
  });

  it('answers a request whose rest is still on its way, however long the two take together', async () => {
    const { close, port } = await serving((req, res) => {
      req.resume().once('end', () => setTimeout(() => res.end('answer'), 1_200));
    });
    const slow = await connected(port);
    slow.write('POST / HTTP/1.1\r\nHost: api\r\nContent-Length: 4\r\n\r\n');
    await new Promise((later) => setTimeout(later, 50));

    const closed = close();
    const answer = once(slow, 'data');
    for (const piece of ['r', 'e', 's', 't']) {
      await new Promise((later) => setTimeout(later, 400));
      slow.write(piece);
    }

    expect(String((await answer)[0])).toContain('answer');
    expect(await soon(closed)).toBe('ended');
  });
});

describe('a process told to end', () => {
  /** What `app` does as the signal comes, in the order it happened; `signal` sends it. */
  function told(app: { server: Server; close: () => Promise<void> }) {
    const log: string[] = [];
    vi.spyOn(process, 'exit').mockImplementation(
      ((code: number) => void log.push(`exit ${code}`)) as never,
    );
    const listening = vi.spyOn(process, 'once').mockReturnThis();
    endOnSignal({ getHttpServer: () => app.server, close: app.close } as INestApplication);
    const signals = new Map(listening.mock.calls as unknown as [string, () => void][]);
    listening.mockRestore();
    return { log, signals };
  }

  it('answers what is under way, closes the application after it, and ends with nothing to say', async () => {
    let underWay: ServerResponse | undefined;
    const { server, port } = await serving((_req, res) => void (underWay = res));
    const { log, signals } = told({
      server,
      close: async () =>
        void log.push(`application closed, answered: ${underWay?.writableFinished}`),
    });
    expect([...signals.keys()]).toEqual(['SIGTERM', 'SIGINT']);
    const asking = await connected(port);
    asks(asking);
    await vi.waitFor(() => expect(underWay).toBeDefined());

    signals.get('SIGTERM')!();
    await new Promise((later) => setTimeout(later, 50));
    expect(log).toEqual([]);

    underWay!.end('answer');
    await vi.waitFor(() => expect(log).toEqual(['application closed, answered: true', 'exit 0']));
  });

  it('cuts what has not ended in eight seconds, and says so', async () => {
    vi.useFakeTimers();
    const said = vi.spyOn(Logger, 'warn').mockReturnValue(undefined);
    const { log, signals } = told({ server: createServer(), close: () => new Promise(() => {}) });

    signals.get('SIGINT')!();
    await vi.advanceTimersByTimeAsync(7_999);
    expect(log).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);

    expect(log).toEqual(['exit 1']);
    expect(said).toHaveBeenCalledWith(
      'Not all that was under way ended in time, and it was cut.',
      'Shutdown',
    );
  });
});
