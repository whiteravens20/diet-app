// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SharedRecipe } from '@/lib/recipe-share';
import { made, pages } from '@/testing/paper';
import { recipePdf } from './recipe-pdf';

// A file says nothing a test could read: what it is made of is drawn on the page instead.
vi.mock('@react-pdf/renderer', () => import('@/testing/paper'));

const oats: SharedRecipe = {
  title: 'Owsianka z bananem',
  ingredientsHeading: 'Składniki na 2 porcje',
  ingredients: [
    { name: 'Płatki owsiane', amount: '120 g', note: null },
    { name: 'Banan', amount: '1 szt. (120 g)', note: 'w plastrach' },
  ],
  stepsHeading: 'Przygotowanie',
  steps: ['Podgrzej mleko.', 'Wsyp płatki.'],
  notes: ['Przepis z diet-app', 'Napisany z pomocą modelu'],
};

describe('a recipe as a document', () => {
  afterEach(() => {
    made.length = 0;
    pages.total = 1;
  });

  /** The document of `recipe`, as it reads from top to bottom. */
  async function read(recipe: SharedRecipe): Promise<string[]> {
    const file = await recipePdf(recipe, 'Diet App');
    expect(await file.text()).toBe(`document ${made.length}`);
    render(made.at(-1)!);
    return within(screen.getByRole('article', { name: recipe.title }))
      .getAllByText(/\S/)
      .map((said) => said.textContent!);
  }

  it('holds the name of the application, the title, what it takes, how it is made and where it is from, in that order', async () => {
    expect(await read(oats)).toEqual([
      'Diet App',
      'Owsianka z bananem',
      'Składniki na 2 porcje',
      'Płatki owsiane',
      '120 g',
      'Banan',
      'w plastrach',
      '1 szt. (120 g)',
      'Przygotowanie',
      '1.',
      'Podgrzej mleko.',
      '2.',
      'Wsyp płatki.',
      'Przepis z diet-app',
      'Napisany z pomocą modelu',
    ]);
  });

  it('keeps each heading with the first of what stands under it, so that none ends a page alone', async () => {
    await read(oats);

    for (const [heading, first, second] of [
      ['Składniki na 2 porcje', 'Płatki owsiane', 'Banan'],
      ['Przygotowanie', 'Podgrzej mleko.', 'Wsyp płatki.'],
    ] as const) {
      const whole = screen.getByText(heading).closest('[data-whole]')!;
      expect(whole).toHaveTextContent(first);
      // What comes after goes on over as many pages as it takes.
      expect(whole).not.toHaveTextContent(second);
    }
  });

  it('numbers its pages only where it takes more than one', async () => {
    pages.total = 3;
    expect((await read(oats)).at(-1)).toBe('3 / 3');
  });
});
