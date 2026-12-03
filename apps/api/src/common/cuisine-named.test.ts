// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { cuisineNamed } from './cuisine-named.js';

describe('the cuisine a text names', () => {
  it('is one the application knows, however it is written', () => {
    expect(cuisineNamed('Middle Eastern')).toBe('middle_eastern');
    expect(cuisineNamed(' middle-eastern ')).toBe('middle_eastern');
    expect(cuisineNamed('Greek')).toBe('greek');
  });

  it('is none for other words, for none and for what is not text', () => {
    expect(cuisineNamed('something light for summer')).toBeNull();
    expect(cuisineNamed('none')).toBeNull();
    expect(cuisineNamed('')).toBeNull();
    expect(cuisineNamed(null)).toBeNull();
    expect(cuisineNamed(42)).toBeNull();
  });
});
