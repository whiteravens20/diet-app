// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { createServer, type ServerResponse } from 'node:http';
import { createServer as createTcpServer, type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  outboundRequest,
  OutboundRequestError,
  type OutboundRequest,
  type Resolver,
} from './outbound-http.js';

/** What the stub server does with the next request; each test sets it. */
let respond: (path: string, body: string, res: ServerResponse) => void;
let port: number;
let hits = 0;

const server = createServer((req, res) => {
  hits += 1;
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => respond(req.url ?? '', Buffer.concat(chunks).toString('utf8'), res));
});

beforeAll(async () => {
  await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((closed) => server.close(closed));
});

const request = (overrides: Partial<OutboundRequest> = {}): OutboundRequest => ({
  method: 'GET',
  timeoutMs: 3_000,
  maxBytes: 10_000,
  publicOnly: false,
  ...overrides,
});

/** A resolver that answers from a table instead of the network. */
const resolver =
  (table: Record<string, string[]>): Resolver =>
  (hostname, _options, callback) => {
    const addresses = table[hostname];
    if (!addresses) {
      callback(
        Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }),
        [],
      );
      return;
    }
    callback(
      null,
      addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    );
  };

async function failure(call: Promise<unknown>): Promise<OutboundRequestError> {
  try {
    await call;
  } catch (err) {
    expect(err).toBeInstanceOf(OutboundRequestError);
    return err as OutboundRequestError;
  }
  throw new Error('the request was expected to fail');
}

describe('outboundRequest', () => {
  it('sends a JSON body and returns the status and the text of the answer', async () => {
    let seen = '';
    respond = (path, body, res) => {
      seen = `${path} ${body}`;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    };

    const res = await outboundRequest(
      `http://127.0.0.1:${port}/api/chat`,
      request({ method: 'POST', body: { model: 'm' } }),
    );

    expect(res).toMatchObject({ status: 200, text: '{"ok":true}' });
    expect(seen).toBe('/api/chat {"model":"m"}');
  });

  it('sends the headers it is given', async () => {
    let seen: string | undefined;
    server.once('request', (req) => {
      seen = req.headers['x-asked-by'] as string | undefined;
    });
    respond = (_path, _body, res) => {
      res.writeHead(200);
      res.end('ok');
    };

    await outboundRequest(
      `http://127.0.0.1:${port}/`,
      request({ headers: { 'x-asked-by': 'a test' } }),
    );

    expect(seen).toBe('a test');
  });

  it('returns an error status as it is, for the caller to judge', async () => {
    respond = (_path, _body, res) => {
      res.writeHead(404, 'Not Found');
      res.end('no such model');
    };
    await expect(
      outboundRequest(`http://127.0.0.1:${port}/api/tags`, request()),
    ).resolves.toMatchObject({
      status: 404,
      statusText: 'Not Found',
      text: 'no such model',
    });
  });

  it('does not follow a redirect', async () => {
    respond = (path, _body, res) => {
      if (path === '/api/tags') {
        res.writeHead(307, { Location: `http://127.0.0.1:${port}/internal` });
        res.end();
        return;
      }
      res.writeHead(200);
      res.end('the internal page');
    };
    hits = 0;

    const res = await outboundRequest(`http://127.0.0.1:${port}/api/tags`, request());

    expect(res.status).toBe(307);
    expect(res.text).toBe('');
    // The place the redirect pointed at was never asked.
    expect(hits).toBe(1);
  });

  it('stops reading a body that grows past the limit', async () => {
    respond = (_path, _body, res) => {
      res.writeHead(200);
      const more = (): void => {
        if (res.destroyed) return;
        res.write('x'.repeat(4_000), () => setImmediate(more));
      };
      more();
    };

    const flood = await failure(
      outboundRequest(`http://127.0.0.1:${port}/`, request({ maxBytes: 10_000 })),
    );

    expect(flood.failure).toBe('too_large');
  });

  it('gives up after the deadline, whether the answer never starts or never ends', async () => {
    respond = () => {
      // Never answers.
    };
    expect(
      (await failure(outboundRequest(`http://127.0.0.1:${port}/`, request({ timeoutMs: 150 }))))
        .failure,
    ).toBe('timeout');

    respond = (_path, _body, res) => {
      res.writeHead(200);
      res.write('half an ans');
    };
    expect(
      (await failure(outboundRequest(`http://127.0.0.1:${port}/`, request({ timeoutMs: 150 }))))
        .failure,
    ).toBe('timeout');
  });

  it('reports a host that cannot be reached as a network failure', async () => {
    expect((await failure(outboundRequest('http://127.0.0.1:1/', request()))).failure).toBe(
      'network',
    );
  });

  it('says of a host the deadline came before a connection to that it was not reached, not that it was slow', async () => {
    // A name nobody resolves.
    const unresolved = await failure(
      outboundRequest(
        'http://silent.example/',
        request({ timeoutMs: 150, publicOnly: true }),
        () => undefined,
      ),
    );
    expect(unresolved.failure).toBe('network');
    expect(unresolved.message).toContain('No connection within');

    // A port that takes the connection and never says what it is.
    const silent = createTcpServer(() => undefined);
    await new Promise<void>((listening) => silent.listen(0, '127.0.0.1', listening));
    const { port: silentPort } = silent.address() as AddressInfo;
    const unsaid = await failure(
      outboundRequest(`https://127.0.0.1:${silentPort}/`, request({ timeoutMs: 150 })),
    );
    silent.close();
    expect(unsaid.failure).toBe('network');
  });

  describe('when only a public address may be dialled', () => {
    const names = resolver({
      'looks-public.example': ['127.0.0.1'],
      'two-faced.example': ['93.184.216.34', '10.0.0.7'],
      'mapped.example': ['::ffff:127.0.0.1'],
      'nowhere.example': [],
    });

    it('reaches a loopback name when no check is asked for, and refuses the same name when it is', async () => {
      respond = (_path, _body, res) => {
        res.writeHead(200);
        res.end('reached');
      };
      const open = await outboundRequest(
        `http://localhost:${port}/`,
        request({ publicOnly: false }),
      );
      expect(open.text).toBe('reached');

      hits = 0;
      const refused = await failure(
        outboundRequest(`http://localhost:${port}/`, request({ publicOnly: true })),
      );
      expect(refused.failure).toBe('address_not_public');
      expect(hits).toBe(0);
    });

    it.each(['looks-public.example', 'two-faced.example', 'mapped.example', 'nowhere.example'])(
      'refuses %s, which resolves to an address that is not public, without connecting',
      async (name) => {
        respond = (_path, _body, res) => {
          res.writeHead(200);
          res.end('reached');
        };
        hits = 0;

        const refused = await failure(
          outboundRequest(`http://${name}:${port}/api/tags`, request({ publicOnly: true }), names),
        );

        expect(refused.failure).toBe('address_not_public');
        expect(hits).toBe(0);
      },
    );

    it.each(['127.0.0.1', '[::1]', '2130706433', '0x7f000001', '127.1', '[::ffff:127.0.0.1]'])(
      'refuses the address %s, however it is written, without connecting',
      async (host) => {
        respond = (_path, _body, res) => {
          res.writeHead(200);
          res.end('reached');
        };
        hits = 0;

        const refused = await failure(
          outboundRequest(`http://${host}:${port}/`, request({ publicOnly: true })),
        );

        expect(refused.failure).toBe('address_not_public');
        expect(hits).toBe(0);
      },
    );

    it('reports a name that does not resolve as a network failure', async () => {
      const unknown = await failure(
        outboundRequest(
          `http://no-such-host.example:${port}/`,
          request({ publicOnly: true }),
          names,
        ),
      );
      expect(unknown.failure).toBe('network');
    });
  });
});
