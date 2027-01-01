// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { made } from '@/testing/paper';
import { plain } from '@/testing/spaces';
import type { ShownItem, ShownList } from './list-view';
import { downloadShoppingListPdf, printShoppingListPdf } from './pdf-document';

// A file says nothing a test could read: what it is made of is drawn on the page instead.
vi.mock('@react-pdf/renderer', () => import('@/testing/paper'));
const { saveFile } = vi.hoisted(() => ({
  saveFile: vi.fn<(file: Blob, name: string) => void>(),
}));
vi.mock('@/lib/save-file', () => ({ saveFile }));

const row = (name: string, more: Partial<ShownItem> = {}): ShownItem => ({
  id: name,
  ingredientId: name,
  name,
  category: 'vegetables',
  totalQuantity: 500,
  unit: 'g',
  displayUnit: 'g',
  gramsPerPiece: null,
  alreadyHaveQuantity: 0,
  pantries: [],
  toBuyQuantity: 500,
  purchasedQuantity: null,
  boughtLooseOn: null,
  byWeight: false,
  frozenKept: 0,
  pantryBestBefore: null,
  pastInPantry: false,
  estimatedCalories: 100,
  packs: null,
  buyLater: [],
  checked: false,
  ...more,
});

const aisle = (category: string, ...items: ShownItem[]) =>
  ({ category, estimatedCalories: 0, items }) as ShownList['groups'][number];

/** What the page hands over: its words come translated. */
const words = {
  appName: 'Diet App',
  planTitle: 'Week of balance',
  dateRangeLabel: 'Jan 5 – 11, 2026',
  notesLabel: 'Notes',
  foldHereLabel: 'Fold here',
  boughtLabel: 'Bought',
  haveLabel: 'at home',
  categoryLabel: (key: string) => `Aisle of ${key}`,
  formatQty: (quantity: number, unit: string) => `${quantity} ${unit}`,
  ofLabel: (count: number) => `of ${count}`,
  sharesOf: () => null,
  laterOf: () => [],
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  saveFile.mockClear();
  made.length = 0;
});

describe.each(['pretty-a4', 'foldable-a4'] as const)('a shopping list on paper (%s)', (mode) => {
  /** The sheet for `groups`, drawn on the page. */
  async function sheet(groups: ShownList['groups'], more: object = {}): Promise<HTMLElement> {
    await downloadShoppingListPdf({ ...words, ...more, list: { groups }, mode, filename: 'l.pdf' });
    return render(made.at(-1)!).container;
  }
  const lines = (paper: HTMLElement) =>
    [...paper.querySelectorAll('[data-style="item"]')].map((line) => ({
      ticked: line.querySelector('[data-style~="checkboxFilled"]') !== null,
      name: line.querySelector('[data-style="itemName"]')!.textContent,
      // Under the line of the name and the amount, never on it: set beside them they are drawn over them.
      hints: [...line.querySelectorAll(':scope > [data-style="under"]')].map(
        (hint) => hint.textContent,
      ),
      amount: plain(line.querySelector('[data-style="qty"]')!.textContent),
    }));

  it('says whose it is and for which days, and has every aisle with its rows', async () => {
    const paper = await sheet([
      aisle('vegetables', row('Carrot'), row('Leek')),
      aisle('dairy', row('Kefir')),
    ]);

    for (const said of ['Diet App', 'Week of balance', 'Jan 5 – 11, 2026'])
      expect(paper).toHaveTextContent(said);
    expect(
      [...paper.querySelectorAll('[data-style="section"]')].map((one) => [
        one.querySelector('[data-style="sectionTitle"]')!.textContent,
        one.querySelectorAll('[data-style="item"]').length,
      ]),
    ).toEqual([
      ['Aisle of vegetables', 2],
      ['Aisle of dairy', 1],
    ]);
    // The end of a page comes between two rows, never through one, and never between a heading and its first row.
    for (const line of paper.querySelectorAll('[data-style="item"]'))
      expect(line).toHaveAttribute('data-whole');
    for (const one of paper.querySelectorAll('[data-style="section"]')) {
      const top = one.querySelector('[data-style="sectionTitle"]')!.parentElement!;
      expect(top).toHaveAttribute('data-whole');
      expect(top.querySelectorAll('[data-style="item"]')).toHaveLength(1);
      // The aisle itself goes on over as many pages as it takes.
      expect(one).not.toHaveAttribute('data-whole');
    }
  });

  it('says of a row what is at home beside what it needs, and its packs', async () => {
    const paper = await sheet([
      aisle(
        'dairy',
        row('Kefir', {
          totalQuantity: 900,
          alreadyHaveQuantity: 400,
          toBuyQuantity: 500,
          packs: { count: 2, size: 250, sizeUnit: 'g', quantity: 500 },
        }),
        row('Eggs', {
          totalQuantity: 3,
          toBuyQuantity: 3,
          displayUnit: 'piece',
          gramsPerPiece: 60,
        }),
      ),
    ]);

    expect(lines(paper)).toEqual([
      { ticked: false, name: 'Kefir (at home)', hints: [], amount: '500 g of 900 · 2 × 250 g' },
      { ticked: false, name: 'Eggs', hints: [], amount: '3 piece (180 g)' },
    ]);
  });

  it('ticks what is ticked, and what the pantry holds whole', async () => {
    const paper = await sheet([
      aisle(
        'vegetables',
        row('Carrot'),
        row('Leek', { checked: true }),
        row('Onion', { alreadyHaveQuantity: 500, toBuyQuantity: 0 }),
      ),
    ]);

    expect(lines(paper).map(({ name, ticked }) => [name, ticked])).toEqual([
      ['Carrot', false],
      ['Leek', true],
      ['Onion (at home)', true],
    ]);
  });

  it('says under a row who needs what of it, and which packs to buy later', async () => {
    const paper = await sheet([aisle('meat', row('Chicken'), row('Pork'))], {
      sharesOf: ({ name }: ShownItem) => (name === 'Chicken' ? 'Adam 300 g · Ola 200 g' : null),
      laterOf: ({ name }: ShownItem) => (name === 'Chicken' ? ['1 pack from Thursday'] : []),
    });

    expect(lines(paper).map(({ hints }) => hints)).toEqual([
      ['Adam 300 g · Ola 200 g', '1 pack from Thursday'],
      [],
    ]);
  });

  it('stands in two columns with about as many rows in each', async () => {
    const some = (count: number, of: string) =>
      Array.from({ length: count }, (_, n) => row(`${of} ${n}`));
    const paper = await sheet([
      aisle('vegetables', ...some(5, 'v')),
      aisle('dairy', ...some(1, 'd')),
      aisle('grains', ...some(4, 'g')),
      aisle('spices', ...some(2, 's')),
    ]);

    expect(
      [...paper.querySelectorAll('[data-style="column"]')].map(
        (column) => column.querySelectorAll('[data-style="item"]').length,
      ),
    ).toEqual([6, 6]);
  });

  it('has room to write what was bought: beside each row, or on lines under the fold', async () => {
    const paper = await sheet([aisle('vegetables', row('Carrot'))]);

    const beside = paper.querySelectorAll('[data-style="writeInLine"]').length;
    const under = paper.querySelectorAll('[data-style="notesLine"]').length;
    if (mode === 'pretty-a4') {
      expect([beside, under]).toEqual([1, 0]);
      expect(paper).toHaveTextContent('Bought:');
    } else {
      expect(beside).toBe(0);
      expect(under).toBeGreaterThan(10);
      expect(paper).toHaveTextContent('Fold here');
      expect(paper).toHaveTextContent('Notes');
    }
  });
});

describe('the file of a shopping list', () => {
  const list = { groups: [aisle('vegetables', row('Carrot'))] };

  it('is handed to the browser under the name of the list', async () => {
    await downloadShoppingListPdf({ ...words, list, mode: 'pretty-a4', filename: 'list.pdf' });

    expect(saveFile).toHaveBeenCalledTimes(1);
    const [file, name] = saveFile.mock.calls[0]!;
    expect(name).toBe('list.pdf');
    expect(await file.text()).toBe('document 1');
  });

  describe('to be printed', () => {
    const revoked = vi.fn();
    beforeEach(() => {
      vi.useFakeTimers();
      revoked.mockClear();
      // The DOM the tests run in makes no address for a file.
      vi.stubGlobal(
        'URL',
        Object.assign(URL, { createObjectURL: () => 'blob:a-list', revokeObjectURL: revoked }),
      );
    });
    afterEach(() => vi.useRealTimers());

    const print = () => printShoppingListPdf({ ...words, list, mode: 'foldable-a4' });

    it("opens in a tab of its own, prints there once the browser's viewer has it, and is let go of later", async () => {
      const tab = Object.assign(new EventTarget(), { focus: vi.fn(), print: vi.fn() });
      const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);

      await print();
      expect(open).toHaveBeenCalledWith('blob:a-list', '_blank', 'noopener');
      expect(tab.print).not.toHaveBeenCalled();
      tab.dispatchEvent(new Event('load'));
      expect(tab.print).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(30_000);
      expect(revoked).not.toHaveBeenCalled();
      vi.advanceTimersByTime(60_000);
      expect(revoked).toHaveBeenCalledWith('blob:a-list');
    });

    it('is there to be printed by hand where the viewer does not let itself be told, or no tab opened', async () => {
      const tab = Object.assign(new EventTarget(), {
        focus: vi.fn(),
        print: vi.fn(() => {
          throw new Error('not from here');
        }),
      });
      vi.spyOn(window, 'open')
        .mockReturnValueOnce(tab as unknown as Window)
        .mockReturnValueOnce(null);

      await print();
      expect(() => tab.dispatchEvent(new Event('load'))).not.toThrow();
      await expect(print()).resolves.toBeUndefined();
    });
  });
});
