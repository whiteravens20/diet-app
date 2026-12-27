// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { signInOf } from './application-role.js';

describe('the name and the password an address of the database signs in with', () => {
  it.each([
    ['as they are', 'postgresql://diet:s3cret@postgres:5432/diet_app', 's3cret'],
    [
      'with their codes read',
      'postgresql://diet:p%40ss%2Fword@postgres:5432/diet_app',
      'p@ss/word',
    ],
    ['without a password', 'postgresql://diet@postgres:5432/diet_app', ''],
    // Written into the address by Compose as they stand in .env: what they are is still read.
    [
      'with a "%" that begins no code',
      'postgresql://diet:half%of@postgres:5432/diet_app',
      'half%of',
    ],
    ['with a "/"', 'postgresql://diet:half/of@postgres:5432/diet_app', 'half/of'],
    ['with a "?" and a ":"', 'postgresql://diet:half?o:f@postgres:5432/diet_app', 'half?o:f'],
    // Read by the letter, the address is of a server named "diet" at the port 12.
    ['with a "#" after digits', 'postgresql://diet:12#34@postgres:5432/diet_app', '12#34'],
    ['with an "@"', 'postgresql://diet:p@ss@postgres:5432/diet_app', 'p@ss'],
  ])('are read %s', (_how, address, password) => {
    expect(signInOf(address)).toEqual({ username: 'diet', password });
  });

  it('are none where the address names neither, whatever its query holds', () => {
    expect(signInOf('postgresql://postgres:5432/diet_app?schema=public')).toEqual({
      username: '',
      password: '',
    });
    expect(
      signInOf('postgresql://diet:s3cret@postgres:5432/diet_app?application_name=a@b'),
    ).toEqual({ username: 'diet', password: 's3cret' });
  });

  it('are not read of what is no address', () => {
    expect(signInOf('the database')).toBeNull();
    expect(signInOf('diet@postgres')).toBeNull();
  });
});
