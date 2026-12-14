// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { type Messages, withEnglishUnder } from './fallback';

describe('the texts of a language with the English ones under them', () => {
  const english = {
    common: { save: 'Save', cancel: 'Cancel' },
    plans: { day: { title: 'Day {n}', empty: 'Nothing planned' } },
    title: 'Diet App',
  };

  it("keep the language's own texts and take a missing one from English, at any depth", () => {
    const merged = withEnglishUnder(english, {
      common: { save: 'Zapisz' },
      plans: { day: { title: 'Dzień {n}' } },
    });

    expect(merged).toEqual({
      common: { save: 'Zapisz', cancel: 'Cancel' },
      plans: { day: { title: 'Dzień {n}', empty: 'Nothing planned' } },
      title: 'Diet App',
    });
  });

  it('take a text the build compiled, an array, as a text and not as a group of texts', () => {
    // How the build hands over a text with an argument: its parts, not a string.
    const compiledEnglish = {
      plans: { count: ['', ['n', 2, { one: ['one plan'], other: ['many plans'] }]] },
    };
    const compiledOwn = {
      plans: { count: ['', ['n', 2, { one: ['jeden plan'], other: ['wiele planów'] }]] },
    };

    expect(
      withEnglishUnder(compiledEnglish as unknown as Messages, compiledOwn as unknown as Messages),
    ).toEqual(compiledOwn);
  });

  it('are the English texts for a language that has none, and leave both as they were', () => {
    const own = {};

    expect(withEnglishUnder(english, own)).toEqual(english);
    expect(own).toEqual({});
    expect(english.common).toEqual({ save: 'Save', cancel: 'Cancel' });
  });
});
