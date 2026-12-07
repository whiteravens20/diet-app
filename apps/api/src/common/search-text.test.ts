// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { SEARCH_FOLDS, likeEscaped, searchFolded, searchWords } from './search-text.js';

describe('a name as a search reads it', () => {
  it('has small letters without marks, Polish ones among them', () => {
    expect(searchFolded('Żurek z ŁOSOSIEM, ćwikła i śledź')).toBe(
      'zurek z lososiem, cwikla i sledz',
    );
    expect(searchFolded('Crème brûlée, Ñoquis, Øl')).toBe('creme brulee, noquis, ol');
  });

  it('keeps what is no Latin letter as it stands, a letter that would become two among them', () => {
    expect(searchFolded('50% off_now ß 3,5 g')).toBe('50% off_now ß 3,5 g');
  });

  it('reads the signs of a LIKE in the words of a search as they stand', () => {
    expect(likeEscaped('50% off_now \\ x')).toBe('50\\% off\\_now \\\\ x');
    expect(searchWords('RYŻ 100%')).toBe('ryz 100\\%');
  });

  it('reads each letter as one letter, never as itself', () => {
    for (const [from, to] of SEARCH_FOLDS) {
      expect([...to]).toHaveLength(1);
      expect(to).not.toBe(from);
    }
  });
});
