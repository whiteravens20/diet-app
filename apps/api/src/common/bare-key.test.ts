// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { bareKey } from './bare-key.js';

describe('the key to a service, as it was typed', () => {
  it.each([
    ['as it is', 'sk-or-v1-0123456789abcdef'],
    ['copied over two lines', 'sk-or-v1-\n0123456789abcdef'],
    ['copied over two lines on Windows', 'sk-or-v1-\r\n0123456789abcdef'],
    ['with blanks around it and in it', '  sk-or-v1- 0123456789abcdef\t'],
    ['with a blank that breaks no line', 'sk-or-v1-\u00a00123456789abcdef'],
    ['with signs nobody sees', '\ufeffsk-or-v1-\u200b0123456789\u2060abcdef\u0000'],
  ])('is read without what is no part of it: %s', (_how, typed) => {
    expect(bareKey(typed)).toBe('sk-or-v1-0123456789abcdef');
  });

  it('is none where it is blanks alone', () => {
    expect(bareKey(' \n ')).toBe('');
  });
});
