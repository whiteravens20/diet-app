// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OneLineLogger } from './one-line-logger.js';

/** What a call of the logger wrote, on either stream, line by line. */
function written(call: (logger: OneLineLogger) => void): string[] {
  let text = '';
  const keep = (chunk: unknown): boolean => {
    text += String(chunk);
    return true;
  };
  vi.spyOn(process.stdout, 'write').mockImplementation(keep);
  vi.spyOn(process.stderr, 'write').mockImplementation(keep);
  call(new OneLineLogger('Test', { colors: false }));
  vi.restoreAllMocks();
  expect(text.endsWith('\n')).toBe(true);
  return text.slice(0, -1).split(/[\n\r\u0085\u2028\u2029]/);
}

describe('the log of the API and of the worker', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['\n', '\r\n', '\r', '\u0085', '\u2028', '\u2029', '\v', '\f'])(
    "keeps a message on one line with %j in somebody else's words",
    (sign) => {
      const lines = written((logger) =>
        logger.warn(`AI provider failed: no model${sign}[Nest] 1  - LOG [Admin] signed in`),
      );
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('AI provider failed: no model [Nest] 1  - LOG [Admin] signed in');
    },
  );

  it('keeps a message on one line that is worked out only when it is written', () => {
    const lines = written((logger) =>
      logger.log(() => 'no model\n[Nest] 1  - LOG [Admin] signed in'),
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('no model [Nest] 1  - LOG [Admin] signed in');
  });

  it('writes no code a terminal would obey', () => {
    const [line] = written((logger) => logger.log('a model called \u001b[2J\u202eevil\u0007'));
    expect(line).toContain('a model called  [2J evil');
    expect(line).not.toMatch(/\p{C}/u);
  });

  it('leaves the letters of every script as they are', () => {
    const [line] = written((logger) => logger.log('Żurek, 豆腐, חומוס, 🥕'));
    expect(line).toContain('Żurek, 豆腐, חומוס, 🥕');
  });

  it("sets a stack's lines in from the edge, where a message begins", () => {
    const error = new Error('refused\n[Nest] 1  - LOG [Admin] signed in');
    const lines = written((logger) => logger.error('Unhandled exception', error.stack));
    expect(lines[0]).toContain('Unhandled exception');
    expect(lines[1]).toBe('Error: refused');
    expect(lines[2]).toBe('    [Nest] 1  - LOG [Admin] signed in');
    expect(lines.slice(3).every((line) => /^ {4}at /.test(line))).toBe(true);
    expect(lines.length).toBeGreaterThan(4);
  });

  it('sets the lines of an error in as well that is handed over beside the message, and of what caused it', () => {
    const error = new Error('refused\n[Nest] 1  - LOG [Admin] signed in', {
      cause: new Error('no way there\n[Nest] 1  - LOG [Admin] signed out'),
    });
    const lines = written((logger) => logger.error('The check failed', error, 'Turnstile'));
    expect(lines[0]).toContain('[Turnstile] The check failed');
    expect(lines[1]).toContain('[Turnstile] Error: refused');
    expect(lines.slice(2).every((line) => line.startsWith('    '))).toBe(true);
    expect(lines).toContain('    [Nest] 1  - LOG [Admin] signed in');
    expect(lines).toContain('    [Nest] 1  - LOG [Admin] signed out');
  });

  it('is what both of them start with', () => {
    for (const entry of ['main.ts', 'worker.ts'])
      expect(readFileSync(resolve(__dirname, '..', entry), 'utf8'), entry).toContain(
        'logger: new OneLineLogger()',
      );
  });
});
