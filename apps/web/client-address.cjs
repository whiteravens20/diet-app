// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.
'use strict';

/**
 * Loaded before the web server (`node --require client-address.cjs server.js`): every request the
 * server accepts carries in X-Client-Address the address of the connection it came on, over
 * whatever a client wrote there, and the server hands it on to the API with the rest of the
 * request. The API believes the header from this server alone, by its address on the Compose
 * network (`apps/api/src/rate-limit/web-server.ts`), and so tells its clients apart where no
 * reverse proxy says who they are.
 *
 * The application opens no connection of another protocol (no WebSocket, no tunnel), so a request
 * to upgrade its connection, or to open a tunnel, is refused here and the connection closed before
 * the web server routes it: the server would hand such a request on to the API as the client
 * wrote it.
 */
const http = require('node:http');

const REFUSED = 'HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n';
// A client that goes away before the answer is written leaves nothing to be done.
const gone = () => {};

const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function emitWithClientAddress(event, req, ...rest) {
  // Every event that carries a request: one to answer, one that asks before it sends its body,
  // an upgrade, a tunnel.
  if (req instanceof http.IncomingMessage && req.socket) {
    req.headers['x-client-address'] = req.socket.remoteAddress ?? '';
  }
  if (event === 'upgrade' || event === 'connect') {
    const socket = rest[0];
    socket.on('error', gone);
    socket.end(REFUSED, () => socket.destroy());
    return true;
  }
  return emit.call(this, event, req, ...rest);
};
