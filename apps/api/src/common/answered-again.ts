// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { createHash } from 'node:crypto';
import type { OutgoingHttpHeaders } from 'node:http';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ADMIN_COOKIE } from '../admin/admin-session.js';
import { REFRESH_COOKIE } from '../auth/session-cookies.js';
import { REVIEWER_COOKIE_NAME } from '../review/session.js';
import { readCookie } from './cookies.js';
import { KNOWN_BY_ITS_ROUTE } from './idempotency-key.decorator.js';

/** How long an answer is kept for its request sent again. */
export const ANSWER_KEPT_MS = 10 * 60_000;
/** The most all kept answers take together: the oldest go first. */
export const MOST_BYTES_KEPT = 16 * 1024 * 1024;
/** What an answer takes beside its body: its headers, its name, its place. */
const BYTES_BESIDE = 2048;
/**
 * How many times one request is answered again. The limiter counts none of them, so that the last request it let in
 * still gets its answer; this is what keeps a sender from asking for one answer without end.
 */
export const MOST_TIMES_AGAIN = 20;
/** The refusals another try gets past. */
const TRY_AGAIN: ReadonlySet<number> = new Set([408, 425, 429]);
/** The cookies of the panels: each is the same for as long as somebody is signed in to one. */
const PANELS = [ADMIN_COOKIE, REVIEWER_COOKIE_NAME];

interface Answer {
  status: number;
  headers: OutgoingHttpHeaders;
  body: Buffer;
}

interface Kept {
  /** Null when the answer was one that another try gets past, or its route's to give. */
  answer: Promise<Answer | null>;
  bytes: number;
  /** How many times the request came again. */
  times: number;
  end: NodeJS.Timeout;
}

/**
 * A request sent again with its key (`Idempotency-Key`) gets the answer the first one got, and nothing is done twice.
 *
 * A browser sends a request again by itself, a POST as well, when a connection it had used before breaks without an
 * answer, and so does the network library of an application; and somebody whom nothing answered presses again. The
 * first request may have been carried out by then, or be at work still: an entry would be written twice, a model asked
 * and paid twice, and what can be done only once (a sign-up, new recovery codes) would be refused, and its one answer
 * lost for good.
 *
 * Only the very same request gets the answer: the same key, route, body and session. It waits for a first one
 * that is still at work. What failed here, or was held up, is tried anew. A route that takes the key itself is asked
 * again once the first is over: it knows the request by a record of its own, for longer and in every process.
 *
 * The answers are in the memory of this process for ten minutes and nowhere else: some hold what the database has only
 * as a hash, a session's tokens or recovery codes.
 */
export class AnsweredAgain {
  private readonly answers = new Map<string, Kept>();
  private bytes = 0;

  /** `sessionOf` names the session an `Authorization` header proves; null where it proves none. */
  constructor(private readonly sessionOf: (authorization: string) => string | null = () => null) {}

  readonly use = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const which = nameOf(req, this.sessionOf);
    if (which !== null) {
      for (let first = this.answers.get(which); first; first = this.answers.get(which)) {
        first.times += 1;
        if (first.times > MOST_TIMES_AGAIN) {
          next(new HttpException('Asked again too often.', HttpStatus.TOO_MANY_REQUESTS));
          return;
        }
        const answer = await first.answer;
        if (answer) return give(res, answer);
      }
      this.keep(which, answerOf(res));
    }
    next();
  };

  private keep(which: string, answer: Promise<Answer | null>): void {
    const kept: Kept = {
      answer,
      bytes: 0,
      times: 0,
      // The process does not stay for the sake of an answer.
      end: setTimeout(() => this.forget(which, kept), ANSWER_KEPT_MS).unref(),
    };
    this.answers.set(which, kept);
    void answer.then((given) => {
      if (this.answers.get(which) !== kept) return;
      if (!given) return this.forget(which, kept);
      kept.bytes = given.body.length + BYTES_BESIDE;
      this.bytes += kept.bytes;
      // In the order they came; one still at work takes nothing yet.
      for (const [name, old] of this.answers) {
        if (this.bytes <= MOST_BYTES_KEPT) break;
        if (old.bytes > 0) this.forget(name, old);
      }
    });
  }

  private forget(which: string, kept: Kept): void {
    if (this.answers.get(which) !== kept) return;
    clearTimeout(kept.end);
    this.answers.delete(which);
    this.bytes -= kept.bytes;
  }
}

/** What makes a request the same as another; null for one without a key, one that changes nothing, or one whose body was not read. */
function nameOf(req: Request, sessionOf: (authorization: string) => string | null): string | null {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || req.method === 'GET' || req.method === 'HEAD') return null;
  const body: unknown = req.body;
  if (body === undefined && hasBody(req)) return null;
  const asked = [key, req.method, req.originalUrl, body ?? null, whoAsks(req, sessionOf)];
  return createHash('sha256').update(JSON.stringify(asked)).digest('hex');
}

/**
 * Who asks. Of an account it is the session its access token proves, not the token: that is replaced every quarter of
 * an hour, and the session's cookie whenever a page is loaded, in another tab too. Over https the cookie goes with
 * every request, so it says who asks only where nothing else does.
 */
function whoAsks(
  { headers: { authorization, cookie } }: Request,
  sessionOf: (authorization: string) => string | null,
): unknown[] {
  const held = (name: string): string | null =>
    readCookie(cookie, `__Host-${name}`) ?? readCookie(cookie, name) ?? null;
  const session = authorization ? sessionOf(authorization) : null;
  // A session that was proved is kept apart from what a header only says: one that names a session is not of it.
  const proof = [session === null ? (authorization ?? null) : { session }, ...PANELS.map(held)];
  return proof.some((one) => one !== null) ? proof : [held(REFRESH_COOKIE)];
}

const hasBody = ({ headers }: Request): boolean =>
  headers['transfer-encoding'] !== undefined || Number(headers['content-length'] ?? 0) > 0;

/** The answer a request is given, once it is whole: whether anybody is still there to take it does not matter. */
function answerOf(res: Response): Promise<Answer | null> {
  return new Promise((done) => {
    const parts: Buffer[] = [];
    const take = (part: unknown, encoding: unknown): void => {
      if (typeof part === 'string')
        parts.push(
          Buffer.from(part, typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8'),
        );
      else if (part instanceof Uint8Array) parts.push(Buffer.from(part));
    };
    const write = res.write.bind(res) as (...args: unknown[]) => boolean;
    const end = res.end.bind(res) as (...args: unknown[]) => Response;
    res.write = ((...args: unknown[]) => {
      take(args[0], args[1]);
      return write(...args);
    }) as Response['write'];
    res.end = ((...args: unknown[]) => {
      take(args[0], args[1]);
      const status = res.statusCode;
      const again = status < 500 && !TRY_AGAIN.has(status) && !res.locals[KNOWN_BY_ITS_ROUTE];
      done(again ? { status, headers: { ...res.getHeaders() }, body: Buffer.concat(parts) } : null);
      return end(...args);
    }) as Response['end'];
  });
}

function give(res: Response, answer: Answer): void {
  res.status(answer.status);
  for (const [name, value] of Object.entries(answer.headers))
    if (value !== undefined) res.setHeader(name, value);
  res.end(answer.body);
}
