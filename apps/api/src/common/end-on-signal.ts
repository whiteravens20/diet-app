// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { Logger, type INestApplication } from '@nestjs/common';

/** How long the end may take, in milliseconds: less than the ten seconds `docker stop` waits before it kills. */
const LONGEST = 8_000;

/** How long a client that is half way with a request may say nothing, in milliseconds, before it is waited for no more. */
const SILENT = 1_000;

/**
 * How `server` is closed with nobody who asked left without an answer: nobody new is let in, what is under way is
 * answered, and each connection closed after its answer. One that asks nothing is not waited for, nor one that stopped
 * in the middle of asking. Node's own `close` waits for a client that connected and sent nothing, for as long as it
 * stays.
 */
export function closeAnswered(server: Server): () => Promise<void> {
  const underWay = new Set<IncomingMessage>();
  let closing = false;
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    underWay.add(req);
    res.once('close', () => {
      underWay.delete(req);
      if (!closing) return;
      if (underWay.size === 0) server.closeAllConnections();
      else req.socket.destroySoon();
    });
  });
  return () =>
    new Promise((closed) => {
      closing = true;
      server.close(() => closed());
      if (underWay.size === 0) server.closeAllConnections();
      for (const req of underWay) {
        if (req.complete) continue;
        req.socket.setTimeout(SILENT, () => req.socket.destroy());
        // All of it has come: its answer may take longer than its client may be silent.
        req.once('end', () => req.socket.setTimeout(0));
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
