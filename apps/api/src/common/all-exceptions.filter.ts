// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';

interface Answer {
  status: number;
  error: string;
  message: string;
}

/** A code the web and mobile clients translate: `EMAIL_TAKEN`, not `Conflict`. */
const STABLE_CODE = /^[A-Z][A-Z0-9_]+$/;

/**
 * Answers for errors that arrive without a code of their own: raised by the
 * framework, a guard, the rate limiter or the body parser.
 */
const BY_STATUS: Record<number, Omit<Answer, 'status'>> = {
  400: { error: 'BAD_REQUEST', message: 'The request could not be understood.' },
  401: { error: 'UNAUTHORIZED', message: 'Sign in to continue.' },
  403: { error: 'FORBIDDEN', message: "You don't have access to that." },
  404: { error: 'NOT_FOUND', message: 'That does not exist.' },
  405: { error: 'METHOD_NOT_ALLOWED', message: 'That action is not available here.' },
  413: { error: 'PAYLOAD_TOO_LARGE', message: 'The request is too large.' },
  415: { error: 'UNSUPPORTED_MEDIA_TYPE', message: 'The server does not accept that format.' },
  429: { error: 'RATE_LIMITED', message: 'Too many requests. Try again in a moment.' },
};

/**
 * Database errors a request can cause while the code is right: two requests
 * race, or a row disappears between a check and a write. A service that knows
 * what the conflict means catches it first and throws its own code.
 */
const BY_DATABASE_CODE: Record<string, Answer> = {
  // Unique constraint: something with that value already exists.
  P2002: { status: 409, error: 'CONFLICT', message: 'That already exists.' },
  // Foreign key: the request names a record that is not there, or removes one still in use.
  P2003: {
    status: 409,
    error: 'REFERENCE_CONFLICT',
    message: 'The request refers to something that does not exist or is still in use.',
  },
  // The row an update or delete expected is gone.
  P2025: { status: 404, error: 'NOT_FOUND', message: 'That does not exist.' },
  // Two transactions wrote the same rows, or deadlocked.
  P2034: {
    status: 409,
    error: 'WRITE_CONFLICT',
    message: 'The data changed while the request was running. Try again.',
  },
};

/**
 * A text the database takes in no encoding, a NUL character in it (Postgres `22021`), which the driver hands
 * on as its own error: the request's fault, refused as a field is. The validation pipe refuses such a text
 * before anything is written; this is the net under it, for a text that reached the database another way.
 */
function textNoDatabaseTakes(exception: unknown): boolean {
  if (!(exception instanceof Prisma.PrismaClientKnownRequestError)) return false;
  const meta = exception.meta as
    { driverAdapterError?: { cause?: { code?: unknown; originalCode?: unknown } } } | undefined;
  const cause = meta?.driverAdapterError?.cause;
  return cause?.code === '22021' || cause?.originalCode === '22021';
}

/** What the driver says where it got no connection in time: from a pool all taken, or from a database that is silent. */
const NO_CONNECTION: ReadonlySet<string> = new Set([
  'timeout exceeded when trying to connect',
  'Connection terminated due to connection timeout',
]);

/**
 * Whether the database gave the request no connection: every one was taken for as long as a request waits, or it does
 * not answer. That passes, as a server busy with passwords does, and is answered the same.
 */
function databaseGaveNoConnection(exception: unknown): boolean {
  if (!(exception instanceof Prisma.PrismaClientKnownRequestError))
    return exception instanceof Error && NO_CONNECTION.has(exception.message);
  const meta = exception.meta as
    { driverAdapterError?: { cause?: { kind?: unknown } } } | undefined;
  return (
    exception.code === 'P1001' ||
    meta?.driverAdapterError?.cause?.kind === 'DatabaseNotReachable' ||
    // A transaction that began and went past its time has the same code.
    (exception.code === 'P2028' && exception.message.includes('Unable to start a transaction'))
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The body parser's own errors carry a `type` and the status the client should get. */
function bodyParserStatus(exception: unknown): number | null {
  if (typeof exception !== 'object' || exception === null) return null;
  const { type, status } = exception as { type?: unknown; status?: unknown };
  if (typeof type !== 'string' || typeof status !== 'number') return null;
  return status >= 400 && status < 500 ? status : null;
}

/**
 * Translates every thrown error into the shared `ApiError` envelope.
 * Sensitive details are never leaked — unexpected errors become a generic 500.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      const payload =
        typeof body === 'object' && body !== null
          ? (body as Record<string, unknown>)
          : { message: String(body) };
      const coded = typeof payload.error === 'string' && STABLE_CODE.test(payload.error);
      const generic = coded ? undefined : BY_STATUS[status];
      // A refusal that knows how long it lasts says so where clients look for it.
      if (typeof payload.retryAfterSeconds === 'number' && payload.retryAfterSeconds > 0) {
        res.setHeader('Retry-After', String(Math.ceil(payload.retryAfterSeconds)));
      }
      res.status(status).json({
        statusCode: status,
        error: generic?.error ?? payload.error ?? exception.name,
        message: generic?.message ?? payload.message ?? exception.message,
        ...(payload.issues ? { issues: payload.issues } : {}),
        // Only what an error puts under `details` on purpose: nothing else it carries leaves the server.
        ...(isRecord(payload.details) ? { details: payload.details } : {}),
      });
      return;
    }

    if (textNoDatabaseTakes(exception)) {
      this.logger.warn('Database error 22021 answered as 400 VALIDATION_FAILED');
      res.status(400).json({
        statusCode: 400,
        error: 'VALIDATION_FAILED',
        message: 'Request payload failed validation.',
      });
      return;
    }

    if (databaseGaveNoConnection(exception)) {
      this.logger.warn('No connection to the database in time, answered as 503 SERVER_BUSY');
      res.status(503).json({
        statusCode: 503,
        error: 'SERVER_BUSY',
        message: 'The server is busy right now. Try again in a moment.',
      });
      return;
    }

    const database =
      exception instanceof Prisma.PrismaClientKnownRequestError
        ? BY_DATABASE_CODE[exception.code]
        : undefined;
    if (database) {
      this.logger.warn(
        `Database error ${(exception as Prisma.PrismaClientKnownRequestError).code} answered as ${database.status} ${database.error}`,
      );
      res.status(database.status).json({
        statusCode: database.status,
        error: database.error,
        message: database.message,
      });
      return;
    }

    const parserStatus = bodyParserStatus(exception);
    if (parserStatus !== null) {
      const answer = BY_STATUS[parserStatus] ?? BY_STATUS[400]!;
      res.status(parserStatus).json({ statusCode: parserStatus, ...answer });
      return;
    }

    this.logger.error(
      'Unhandled exception',
      exception instanceof Error ? exception.stack : exception,
    );
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: 500,
      error: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred.',
    });
  }
}
