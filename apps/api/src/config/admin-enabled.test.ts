// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isAdminEnabled } from './env.js';

describe('the admin panel', () => {
  /** What `.env.example` has for the password: an operator who copied it has not chosen one. */
  const placeholder = /^ADMIN_PASSWORD=(.*)$/m.exec(
    readFileSync(resolve(__dirname, '../../../../.env.example'), 'utf8'),
  )![1]!;

  it.each([
    ['no password', ''],
    ['the password of the example', placeholder],
  ])('is closed with %s', (_what, password) => {
    expect(isAdminEnabled({ ADMIN_PASSWORD: password })).toBe(false);
  });

  it('is open with one the operator chose', () => {
    expect(placeholder).not.toBe('');
    expect(isAdminEnabled({ ADMIN_PASSWORD: 'a-password-of-the-operator' })).toBe(true);
  });
});
