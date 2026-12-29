// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { Logger, type INestApplication } from '@nestjs/common';

/** How long the end may take, in milliseconds: less than the ten seconds `docker stop` waits before it kills. */
const LONGEST = 8_000;

/** How long a client that is half way with a request may say nothing, in milliseconds, before it is waited for no more. */
const SILENT = 1_000;

/**
 * How `server` is closed with nobody who asked left without an answer: what is under way is answered, and each
 * connection closed after its answer. Nobody new is let in, and whoever asks nothing at that moment is closed at once,
 * so that nothing begins any more; one that stopped in the middle of asking is not waited for either. Node's own `close`
 * waits for a client that connected and sent nothing, for as long as it stays.
 */
export function closeAnswered(server: Server): () => Promise<void> {
  /** The connections that are open, each with what is under way on it. */
  const open = new Map<Socket, IncomingMessage | null>();
  let closing = false;
  server.on('connection', (socket: Socket) => {
    open.set(socket, null);
    socket.once('close', () => open.delete(socket));
  });
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    const { socket } = req;
    open.set(socket, req);
    res.once('close', () => {
      if (closing) socket.destroySoon();
      else if (open.get(socket) === req) open.set(socket, null);
    });
  });
  return () =>
    new Promise((closed) => {
      closing = true;
      server.close(() => closed());
      for (const [socket, req] of open) {
        if (!req) socket.destroy();
        else if (!req.complete) {
          socket.setTimeout(SILENT, () => socket.destroy());
          // All of it has come: its answer may take longer than its client may be silent.
          req.once('end', () => socket.setTimeout(0));
        }
      }
    });
}

/**
 * Ends the process on the signal of `docker stop`, and on Ctrl+C: as the first process of a container it gets no
 * handling of signals by default. The requests under way are answered first, while all they need is there; then the
 * application closes what it holds, and the process ends whatever timers are left. What does not end in `LONGEST` is cut
 * and said: an answer that takes longer, a statement a database gone quiet never finishes.
 */
export function endOnSignal(app: INestApplication): void {
  const close = closeAnswered(app.getHttpServer() as Server);
  const end = async (): Promise<void> => {
    const late = setTimeout(() => {
      Logger.warn('Not all that was under way ended in time, and it was cut.', 'Shutdown');
      process.exit(1);
    }, LONGEST);
    await close();
    await app.close();
    clearTimeout(late);
    process.exit(0);
  };
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void end());
}
