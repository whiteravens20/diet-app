// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { made } from '@/testing/paper';
import type { ShownItem } from './list-view';
import { downloadShoppingListPdf } from './pdf-document';

vi.mock('@react-pdf/renderer', () => import('@/testing/paper'));
vi.mock('@/lib/save-file', () => ({ saveFile: () => undefined }));

it.each(['pretty-a4', 'foldable-a4'] as const)(
  'a list on paper says of a row bought in part what is still to be bought, as the screen and the text of the list do (%s)',
  async (mode) => {
    // 1 kg is needed; 600 g were bought in the first shop.
    const potatoes = {
      id: 'potatoes',
      name: 'Potatoes',
      totalQuantity: 1000,
      displayUnit: 'g',
      gramsPerPiece: null,
      alreadyHaveQuantity: 0,
      toBuyQuantity: 1000,
      purchasedQuantity: 600,
      packs: null,
      buyLater: [],
      checked: false,
    } as unknown as ShownItem;
    await downloadShoppingListPdf({
      list: { groups: [{ category: 'vegetables', estimatedCalories: 0, items: [potatoes] }] },
      sharesOf: () => null,
      laterOf: () => [],
      appName: 'Diet App',
      planTitle: 'Plan',
      dateRangeLabel: 'Jan 5 – 11, 2026',
      notesLabel: 'Notes',
      foldHereLabel: 'Fold here',
      boughtLabel: 'Bought',
      haveLabel: 'at home',
      categoryLabel: (key) => key,
      formatQty: (quantity, unit) => `${quantity} ${unit}`,
      ofLabel: (count) => `of ${count}`,
      mode,
      filename: 'list.pdf',
    });

    const paper = render(made.at(-1)!).container;

    expect(paper.querySelector('[data-style="qty"]')).toHaveTextContent(/^400 g/);
  },
);
