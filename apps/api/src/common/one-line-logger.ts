// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { ConsoleLogger, type LogLevel } from '@nestjs/common';

/** What acts on a line or on a terminal and is not read: a line break, an escape code, a sign that turns the text's direction. */
const NOT_READ = /[\p{C}\p{Zl}\p{Zp}]+/gu;

const onOneLine = (text: string): string => text.replace(NOT_READ, ' ');

/**
 * The log of the API and of the worker, each message on one line. Some of what goes into it are other people's words: the
 * name of a model as its owner typed it, what the model wrote, what its server says went wrong. A line break among them
 * would begin a line that reads as one of the application's own.
 */
export class OneLineLogger extends ConsoleLogger {
  protected override stringifyMessage(message: unknown, logLevel: LogLevel): string {
    return super.stringifyMessage(
      typeof message === 'string' ? onOneLine(message) : message,
      logLevel,
    );
  }

  /** A stack keeps its lines, each but the first set in from the edge, where a message begins. */
  protected override printStackTrace(stack: string): void {
    if (!stack) return;
    super.printStackTrace(
      stack
        .split('\n')
        .map((line, at) => (at === 0 ? onOneLine(line) : `    ${onOneLine(line).trim()}`))
        .join('\n'),
    );
  }
}
