// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
import { type Duplex, PassThrough } from 'node:stream';
import { afterAll, describe, expect, it } from 'vitest';

const original = http.Server.prototype.emit;
createRequire(import.meta.url)('../../client-address.cjs');

afterAll(() => {
  http.Server.prototype.emit = original;
});

/** A server of the tests on the loopback, for as long as `run` runs. */
async function serving(server: http.Server, run: (port: number) => Promise<void>): Promise<void> {
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  try {
    await run((server.address() as AddressInfo).port);
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
}

/** What a server answers a request written out by hand, read until it closes the connection. */
function answerTo(port: number, request: string): Promise<string> {
  return new Promise((done, fail) => {
    let answer = '';
    const socket = net.connect(port, '127.0.0.1', () => socket.write(request));
    socket.setEncoding('latin1');
    socket.on('data', (chunk: string) => (answer += chunk));
    socket.on('error', fail);
    socket.on('close', () => done(answer));
  });
}

const FORGED = 'X-Client-Address: 203.0.113.9\r\n';

describe('the address the web server hands on', () => {
  it('is that of the connection it accepted, whatever the client wrote in the header', async () => {
    const server = http.createServer((req, res) => {
      res.end(String(req.headers['x-client-address']));
    });
    await serving(server, async (port) => {
      const forged = await fetch(`http://127.0.0.1:${port}/`, {
        headers: { 'x-client-address': '203.0.113.9' },
      });
      expect(await forged.text()).toBe('127.0.0.1');
      const plain = await fetch(`http://127.0.0.1:${port}/`);
      expect(await plain.text()).toBe('127.0.0.1');
    });
  });

  it.each([
    ['asks the server before it sends its body', 'checkContinue', '100-continue'],
    ['expects something else of the server', 'checkExpectation', 'something-else'],
  ] as const)(
    'is that of the connection for a request that %s',
    async (_what, event, expectation) => {
      const server = http.createServer();
      server.on(event, (req: http.IncomingMessage, res: http.ServerResponse) => {
        res.end(String(req.headers['x-client-address']));
      });
      await serving(server, async (port) => {
        const answer = await answerTo(
          port,
          `POST / HTTP/1.1\r\nHost: 127.0.0.1\r\nExpect: ${expectation}\r\nContent-Length: 0\r\n` +
            `Connection: close\r\n${FORGED}\r\n`,
        );
        expect(answer.split('\r\n\r\n')[1]).toBe('127.0.0.1');
      });
    },
  );
});

describe('a request to change what the connection carries', () => {
  it.each([
    [
      'an upgrade to a WebSocket',
      'upgrade',
      'GET /api/config HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n' +
        'Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n',
    ],
    [
      'an upgrade to another protocol',
      'upgrade',
      'GET /api/config HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade, HTTP2-Settings\r\n' +
        'Upgrade: h2c\r\nHTTP2-Settings: AAMAAABkAAQAAP__\r\n',
    ],
    ['a tunnel', 'connect', 'CONNECT 203.0.113.9:443 HTTP/1.1\r\nHost: 203.0.113.9:443\r\n'],
  ] as const)(
    'is refused and the connection closed before the server routes it: %s',
    async (_what, event, head) => {
      // What reached the server's own handlers, which would hand the request on as it is.
      const reached: unknown[] = [];
      const server = http.createServer((req, res) => {
        reached.push(req.headers['x-client-address']);
        res.end();
      });
      server.on(event, (req: http.IncomingMessage, socket: Duplex) => {
        reached.push(req.headers['x-client-address']);
        socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\n\r\n');
      });
      await serving(server, async (port) => {
        const answer = await answerTo(port, `${head}${FORGED}\r\n`);
        expect(answer.split('\r\n')[0]).toBe('HTTP/1.1 400 Bad Request');
        expect(reached).toEqual([]);
      });
    },
  );

  it('leaves the server up when the connection fails before the answer is written', () => {
    const server = http.createServer();
    const socket = new PassThrough();
    server.emit('upgrade', new http.IncomingMessage(socket as never), socket, Buffer.alloc(0));

    // A failure of a connection that nothing listens to would end the whole server.
    expect(() => socket.emit('error', new Error('read ECONNRESET'))).not.toThrow();
  });
});
