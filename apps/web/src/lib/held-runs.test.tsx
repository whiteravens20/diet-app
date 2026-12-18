// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { heldRuns } from './held-runs';

/** What the browser is given: each box as [what it holds], a box inside a box as well. */
const shown = (text: string): string => {
  let markup = renderToStaticMarkup(<>{heldRuns(text)}</>).replaceAll(
    '<span class="inline-block max-w-full">',
    '[',
  );
  markup = markup.replaceAll('</span>', ']');
  return markup;
};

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
    expect(heldRuns('Bez twardych spacji')).toBe('Bez twardych spacji');
  });

  it('leaves a group of figures of at most eight characters whole', () => {
    expect(heldRuns('deficyt 550\u00a0kcal · 120\u00a0g\u00a0· Od\u00a018 gru')).toBe(
      'deficyt 550\u00a0kcal · 120\u00a0g\u00a0· Od\u00a018 gru',
    );
  });

  it('breaks a longer group at a figure first, and between a figure and its unit only after that', () => {
    expect(
      shown(
        'Dzień:\u00a01850\u00a0z\u00a02100\u00a0kcal\u00a0· białko\u00a087\u00a0z\u00a0120\u00a0g',
      ),
    ).toBe('[Dzień: 1850 [z\u00a02100 kcal\u00a0·]] [białko 87 z\u00a0120\u00a0g]');
    expect(shown('Zapotrzebowanie 2848\u00a0kcal\u00a0·')).toBe(
      'Zapotrzebowanie [2848 kcal\u00a0·]',
    );
  });

  it('breaks after an arrow, never before it', () => {
    expect(
      shown(
        'Posiłek:\u00a0512\u00a0→\u00a0640\u00a0kcal\u00a0· białko\u00a024\u00a0→\u00a031\u00a0g',
      ),
    ).toBe('[Posiłek: 512\u00a0→ [640 kcal\u00a0·]] [białko 24\u00a0→ 31\u00a0g]');
  });

  it('keeps a figure whole and its unit with it while its part fits a line', () => {
    expect(shown('2\u00a0300\u00a0kcal\u00a0dziennie')).toBe('[[2\u00a0300 kcal] dziennie]');
    expect(shown('dziś\u00a0średnio\u00a02286')).toBe('[dziś [średnio 2286]]');
  });

  it('keeps a sign with the word it stands by', () => {
    expect(shown('dzień\u00a0–\u00a034\u00a0kcal\u00a0do\u00a0celu')).toBe(
      '[[dzień\u00a0–\u00a034 kcal] do celu]',
    );
    expect(shown('deficyt\u00a0kaloryczny\u00a0· białko')).toBe(
      '[deficyt kaloryczny\u00a0·] białko',
    );
  });

  it('breaks a unit of two words joined by a slash after its slash, before its figure', () => {
    expect(shown('śr.\u00a02287\u00a0kcal/dzień\u00a0· 61%\u00a0ponownego')).toBe(
      '[[śr. [2287 kcal/]]<wbr/>dzień\u00a0·] [61% ponownego]',
    );
    expect(shown('około\u00a0kcal/dzień\u00a0razem')).toBe('[około kcal/<wbr/>dzień razem]');
    // A fraction of two figures stays whole, and a slash outside a run held together is left to the browser.
    expect(shown('Odhaczone\u00a02/5\u00a0· kcal/dzień 2\u00a0300')).toBe(
      '[Odhaczone 2/5\u00a0·] kcal/dzień 2\u00a0300',
    );
  });

  it('keeps a word of one letter with the next', () => {
    expect(shown('chleb\u00a0i\u00a0masło\u00a0razem')).toBe('[chleb i\u00a0masło razem]');
  });
});
