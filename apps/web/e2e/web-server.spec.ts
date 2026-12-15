// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import net from 'node:net';
import { expect, test } from './fixtures';

/** What the web server answers a request written out by hand, read until it closes the connection. */
function answerTo(address: URL, request: string): Promise<string> {
  return new Promise((done, fail) => {
    let answer = '';
    const socket = net.connect(Number(address.port || 80), address.hostname, () =>
      socket.write(request),
    );
    socket.setEncoding('latin1');
    socket.setTimeout(15_000, () => socket.destroy(new Error('no answer within 15 seconds')));
    socket.on('data', (chunk: string) => (answer += chunk));
    socket.on('error', fail);
    socket.on('close', () => done(answer));
  });
}

test.describe('the web server', () => {
  test('refuses to upgrade a connection, so that no request reaches the API as its sender wrote it', async ({
    baseURL,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'desktop-en',
      'the web server answers the same whoever asks',
    );
    test.skip(baseURL!.startsWith('https://'), 'a request written out by hand needs plain http');
    const address = new URL(baseURL!);

    // The address a client wrote would be believed from the web server: it says whose connection it accepted.
    const answer = await answerTo(
      address,
      `GET /api/config HTTP/1.1\r\nHost: ${address.host}\r\nConnection: Upgrade\r\n` +
        'Upgrade: websocket\r\nSec-WebSocket-Version: 13\r\n' +
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nX-Client-Address: 203.0.113.9\r\n\r\n',
    );

    expect(answer.split('\r\n')[0]).toBe('HTTP/1.1 400 Bad Request');
  });
});
