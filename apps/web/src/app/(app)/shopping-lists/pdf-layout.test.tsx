// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { join } from 'node:path';
import { cloneElement, type ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ShownItem, ShownList } from './list-view';
import { downloadShoppingListPdf } from './pdf-document';

/** A part of a sheet as the library lays it out: where it stands in the part that holds it, and its lines. */
interface Laid {
  type: string;
  box: { top: number; left: number; width: number; height: number };
  lines?: { string: string; height: number; xAdvance: number }[];
  children?: Laid[];
}

/** The sheets of the last document, laid out as they are printed: the library tells whoever asks for a document made. */
const { sheets } = vi.hoisted(() => ({ sheets: [] as Laid[] }));
vi.mock('@react-pdf/renderer', async (original) => {
  const real = await original<typeof import('@react-pdf/renderer')>();
  const onRender = (made: unknown) => {
    const { _INTERNAL__LAYOUT__DATA_: laid } = made as { _INTERNAL__LAYOUT__DATA_: Laid };
    sheets.splice(0, sheets.length, ...laid.children!);
  };
  const pdf: typeof real.pdf = (document) =>
    real.pdf(cloneElement(document as never, { onRender }));
  // What the application serves is read from its files: no server hands it out here. Of a picture its place is all that matters.
  const register = ({ family, fonts }: { family: string; fonts: { src: string }[] }) =>
    real.Font.register({
      family,
      fonts: fonts.map((font) => ({
        ...font,
        src: join(process.cwd(), 'public', new URL(font.src).pathname),
      })),
    });
  const Image = ({ style }: ComponentProps<typeof real.View>) => <real.View style={style} />;
  return { ...real, pdf, Image, Font: { ...real.Font, register } };
});
vi.mock('@/lib/save-file', () => ({ saveFile: () => undefined }));

/** A text and the place it takes on its sheet, which may be more than the box it was given. */
interface Said {
  text: string;
  top: number;
  bottom: number;
  left: number;
  right: number;
}

function said({ type, box, lines = [], children = [] }: Laid, top = 0, left = 0): Said[] {
  const at = { top: top + box.top, left: left + box.left };
  if (type !== 'TEXT') return children.flatMap((child) => said(child, at.top, at.left));
  const height = lines.reduce((sum, line) => sum + line.height, 0);
  return [
    {
      ...at,
      text: lines.map((line) => line.string).join(' '),
      bottom: at.top + Math.max(box.height, height),
      right: at.left + Math.max(box.width, ...lines.map((line) => line.xAdvance)),
    },
  ];
}

/** The texts of a sheet drawn over one another, by more than what a line leaves above and under its letters. */
const overOneAnother = (texts: Said[]): string[] =>
  texts.flatMap((one, n) =>
    texts
      .slice(n + 1)
      .filter(
        (other) =>
          Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top) > 1 &&
          Math.min(one.right, other.right) - Math.max(one.left, other.left) > 1,
      )
      .map((other) => `${one.text} | ${other.text}`),
  );

const LATER = [
  'Z tego 1 opakowanie kup najwcześniej w środę (10 lut).',
  'Z tego 1 opakowanie kup najwcześniej w niedzielę (14 lut).',
];

const row = (name: string): ShownItem =>
  ({
    id: name,
    name,
    totalQuantity: 985,
    displayUnit: 'g',
    gramsPerPiece: null,
    alreadyHaveQuantity: 100,
    toBuyQuantity: 885,
    purchasedQuantity: null,
    packs: { count: 2, size: 500, sizeUnit: 'g', quantity: 1000 },
    buyLater: [],
    checked: false,
  }) as unknown as ShownItem;

/** `aisles` aisles of `rows` rows each, and the first of each says who needs what of it and when to buy the rest. */
const aList = (aisles: number, rows: number): Pick<ShownList, 'groups'> => ({
  groups: Array.from({ length: aisles }, (_, aisle) => ({
    category: `dział ${aisle}`,
    estimatedCalories: 0,
    items: Array.from({ length: rows }, (_, n) =>
      row(n === 0 ? `Polędwiczka wieprzowa ${aisle}` : `Kasza gryczana ${aisle}-${n}`),
    ),
  })) as unknown as ShownList['groups'],
});

describe.each(['pretty-a4', 'foldable-a4'] as const)(
  'a shopping list as it is printed (%s)',
  (mode) => {
    async function printed(list: Pick<ShownList, 'groups'>): Promise<Said[][]> {
      const meat = ({ name }: ShownItem) => name.startsWith('Polędwiczka');
      await downloadShoppingListPdf({
        list,
        sharesOf: (item) => (meat(item) ? 'Ala 400 g · Olek 585 g' : null),
        laterOf: (item) => (meat(item) ? LATER : []),
        appName: 'Diet App',
        planTitle: '10 sty 2027 · 7 dni · Zbilansowana',
        dateRangeLabel: '10–16 sty 2027',
        notesLabel: 'Notatki',
        foldHereLabel: 'Zegnij tutaj',
        boughtLabel: 'kupione',
        haveLabel: 'mam',
        categoryLabel: (category) => category,
        formatQty: (quantity, unit) => `${quantity} ${unit}`,
        ofLabel: (count) => `(z ${count})`,
        mode,
        filename: 'list.pdf',
      });
      return sheets.map((sheet) => said(sheet));
    }

    it('has nothing drawn over anything else, a row that says more than its name included', async () => {
      const [sheet, ...more] = await printed(aList(4, 4));

      expect(more).toEqual([]);
      expect(sheet!.filter(({ text }) => text.startsWith('Ala 400 g'))).toHaveLength(4);
      expect(overOneAnother(sheet!)).toEqual([]);
      // No word is broken in two, by the rules of whatever language.
      expect(sheet!.filter(({ text }) => /-( |$)/.test(text))).toEqual([]);
    });

    it('breaks a name that is one word longer than its line, and keeps it clear of the amount', async () => {
      const name = 'Pierogiruskiezesmażonącebulkąiśmietanąodserca';
      const [sheet] = await printed({
        groups: [{ category: 'dania', estimatedCalories: 0, items: [row(name)] }],
      } as unknown as Pick<ShownList, 'groups'>);

      expect(overOneAnother(sheet!)).toEqual([]);
      expect(sheet!.map(({ text }) => text.replaceAll('- ', ''))).toContainEqual(
        expect.stringContaining(name),
      );
    });

    it('goes on over as many sheets as it takes, and no heading ends one', async () => {
      const list = aList(9, 11);
      const all = await printed(list);

      expect(all.length).toBeGreaterThan(1);
      expect(all.flatMap(overOneAnother)).toEqual([]);
      for (const sheet of all) for (const { bottom } of sheet) expect(bottom).toBeLessThan(842);
      const names = all.flat().map(({ text }) => text);
      for (const { items } of list.groups)
        for (const { name } of items)
          expect(names.filter((text) => text.startsWith(`${name} `) || text === name)).toHaveLength(
            1,
          );
      list.groups.forEach((_, aisle) => {
        const sheet = all.find((one) => one.some(({ text }) => text === `DZIAŁ ${aisle}`))!;
        const heading = sheet.find(({ text }) => text === `DZIAŁ ${aisle}`)!;
        const first = sheet.find(({ text }) => text.startsWith(`Polędwiczka wieprzowa ${aisle}`));
        expect(first?.left).toBeGreaterThan(heading.left);
        expect(first?.top).toBeGreaterThan(heading.top);
        expect(first!.top - heading.bottom).toBeLessThan(10);
      });
    });

    if (mode === 'foldable-a4')
      it('folds in the middle of its sheet, and keeps its notes whole after a list that is longer', async () => {
        const fold = (sheet: Said[]) => sheet.find(({ text }) => text === 'ZEGNIJ TUTAJ');
        const [short] = await printed(aList(2, 5));
        expect(Math.abs(fold(short!)!.top + 3 - 421)).toBeLessThan(5);

        const long = await printed(aList(9, 11));
        expect(long.map((sheet) => fold(sheet) !== undefined)).toEqual([
          ...long.slice(1).map(() => false),
          true,
        ]);
        // Nothing of the list stands on its lines.
        const last = long.at(-1)!;
        const notes = last.find(({ text }) => text === 'NOTATKI')!;
        expect(last.filter(({ top }) => top > notes.top)).toEqual([]);
      });
  },
);
