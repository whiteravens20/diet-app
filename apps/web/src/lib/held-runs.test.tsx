// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { heldRuns } from './held-runs';

/** What the browser is given: each box as [the words it holds]. */
const shown = (text: string): string =>
  renderToStaticMarkup(<>{heldRuns(text)}</>).replace(
    /<span class="inline-block max-w-full">(.*?)<\/span>/g,
    '[$1]',
  );

describe('heldRuns', () => {
  it('puts a run held together in a box that breaks between its words', () => {
    expect(shown('Od 1 gru · 57%\u00a0ponownego\u00a0użycia\u00a0składników')).toBe(
      'Od 1 gru · [57% ponownego użycia składników]',
    );
  });

  it('leaves a text with nothing to let go as it is', () => {
    expect(heldRuns('Kasza z\u00a0tofu i\u00a0pieczarkami')).toBe(
      'Kasza z\u00a0tofu i\u00a0pieczarkami',
    );
    expect(heldRuns('Zapotrzebowanie 2848\u00a0kcal\u00a0· deficyt 550\u00a0kcal')).toBe(
      'Zapotrzebowanie 2848\u00a0kcal\u00a0· deficyt 550\u00a0kcal',
    );
    expect(heldRuns('Bez twardych spacji')).toBe('Bez twardych spacji');
  });

  it('keeps a figure with its unit, its parts and the word before it', () => {
    expect(shown('2\u00a0300\u00a0kcal\u00a0dziennie')).toBe('[2\u00a0300\u00a0kcal dziennie]');
    expect(shown('dziś\u00a0średnio\u00a02286')).toBe('[dziś średnio\u00a02286]');
  });

  it('keeps a sign with the word it stands by', () => {
    expect(shown('dzień\u00a0–\u00a034\u00a0kcal\u00a0do\u00a0celu')).toBe(
      '[dzień\u00a0–\u00a034\u00a0kcal do celu]',
    );
    expect(shown('deficyt\u00a0kaloryczny\u00a0· białko')).toBe(
      '[deficyt kaloryczny\u00a0·] białko',
    );
  });

  it('keeps a word of one letter with the next', () => {
    expect(shown('chleb\u00a0i\u00a0masło\u00a0razem')).toBe('[chleb i\u00a0masło razem]');
  });
});
