// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The script run as Compose runs it, with the owner's password put into the address as it is written. It stops before
 * it asks a database for anything, and none answers at the address.
 */
const startedAt = (address: string) =>
  spawnSync(process.execPath, ['--import', 'tsx', join(__dirname, 'db-init.ts')], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DATABASE_URL: address,
      POSTGRES_APP_PASSWORD: '3f9a1c7e5b2d8046a1c3e5f7',
    },
  });
const startedWith = (password: string) =>
  startedAt(`postgresql://diet:${password}@127.0.0.1:1/diet_app?schema=public`);

describe('the start of an install whose owner chose a password the address of the database cannot hold', () => {
  it.each([
    ['a "%" that begins no code', 'half%of-a-long-password-of-mine'],
    ['a "/"', 'half/of-a-long-password-of-mine'],
    ['a "#"', 'half#of-a-long-password-of-mine'],
  ])('is told which setting is wrong and what to run: %s', (_, password) => {
    const { status, stderr } = startedWith(password);

    expect(status).toBe(1);
    expect(stderr).toContain('POSTGRES_PASSWORD');
    expect(stderr).toContain('scripts/init-env.sh');
    // What is wrong is said without the password itself.
    expect(stderr).not.toContain(password);
  });

  it('is told what an address looks like where DATABASE_URL is none', () => {
    const { status, stderr } = startedAt('the database');

    expect(status).toBe(1);
    expect(stderr).toContain('postgresql://name:password@host:5432/database');
  });
});
