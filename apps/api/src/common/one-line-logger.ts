// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { inspect } from 'node:util';
import { ConsoleLogger, type LogLevel } from '@nestjs/common';

/** What acts on a line or on a terminal and is not read: a line break, an escape code, a sign that turns the text's direction. */
const NOT_READ = /[\p{C}\p{Zl}\p{Zp}]+/gu;

const onOneLine = (text: string): string => text.replace(NOT_READ, ' ');

/** What has lines of its own, as an error's stack has, keeps them: each but the first set in from the edge, where a message begins. */
const setIn = (text: string): string =>
  text
    .split('\n')
    .map((line, at) => (at === 0 ? onOneLine(line) : `    ${onOneLine(line).trim()}`))
    .join('\n');

/**
 * The log of the API and of the worker, each message on one line. Some of what goes into it are other people's words: the
 * name of a model as its owner typed it, what the model wrote, what its server says went wrong. A line break among them
 * would begin a line that reads as one of the application's own.
 */
export class OneLineLogger extends ConsoleLogger {
  protected override stringifyMessage(message: unknown, logLevel: LogLevel): string {
    const said = this.resolveMessage(message);
    if (typeof said === 'string') return super.stringifyMessage(onOneLine(said), logLevel);
    // An error handed over beside the message is written with its stack and with what caused it.
    return setIn(inspect(said, { ...this.inspectOptions, colors: false }));
  }

  protected override printStackTrace(stack: string): void {
    if (stack) super.printStackTrace(setIn(stack));
  }
}
