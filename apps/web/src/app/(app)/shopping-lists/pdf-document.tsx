// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { Document, Page, StyleSheet, Text, View, pdf } from '@react-pdf/renderer';
import type { DisplayUnit } from '@diet-app/shared';
import type { ReactNode } from 'react';
import type { ShownItem, ShownList } from './list-view';
import { ensureFontRegistered, Mark } from '@/lib/pdf-common';
import { saveFile } from '@/lib/save-file';
import { packsStand, packsText, stillToBuy } from './packs';
import { rowAmount } from './row-amount';
import { DOT } from '@/lib/figure-line';

/*
 * Self-hosted PDF generator for the shopping list, set in the typeface the
 * application carries with it (lib/pdf-common.tsx).
 */

/*
 * Two on-disk shapes from the same generator:
 *
 *  - 'pretty-a4'  — full-page A4 portrait shopping notebook with per-item
 *                   dashed write-in lines for marking actual bought
 *                   quantities. Looks like a finished document.
 *  - 'foldable-a4' — A4 portrait. List in the top half, dashed fold line
 *                    across the middle, blank lined "Notatki" area in the
 *                    bottom half. Print on A4, fold once → A5 landscape
 *                    pocket notebook. A list longer than the half goes on
 *                    over as much as it takes, and the notes come after it.
 */
const A4 = { width: 595.28, height: 841.89 } as const;
const FOLD_Y = A4.height / 2;
/** What stays white along the edges of the sheet that folds. */
const MARGIN = 24;

type Mode = 'pretty-a4' | 'foldable-a4';

const sharedStyles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    paddingBottom: 5,
    marginBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#000',
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  brandText: { fontSize: 11, fontFamily: 'Inter', fontWeight: 700 },
  dateText: {
    fontSize: 6.5,
    color: '#555',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginTop: 1,
  },
  planText: {
    fontSize: 8,
    fontFamily: 'Inter',
    fontWeight: 700,
    textAlign: 'right',
    maxWidth: 220,
  },
  columnsRow: { flexDirection: 'row', gap: 14 },
  column: { flex: 1, flexDirection: 'column' },
  section: { marginBottom: 6 },
  sectionTitle: {
    fontSize: 7.5,
    fontFamily: 'Inter',
    fontWeight: 700,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    paddingBottom: 1,
    marginBottom: 3,
    borderBottomWidth: 0.5,
    borderBottomColor: '#999',
  },
});

const prettyStyles = StyleSheet.create({
  page: { padding: 32, fontSize: 11, fontFamily: 'Inter', color: '#000' },
  item: { marginBottom: 8 },
  itemTopRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  checkbox: { width: 11, height: 11, borderWidth: 0.9, borderColor: '#000' },
  checkboxFilled: { backgroundColor: '#000' },
  itemName: { flex: 1, fontSize: 10.5 },
  pantryHint: { fontSize: 8, color: '#666' },
  // Under the name, which the box and its gap stand before.
  under: { marginLeft: 18, fontSize: 8, color: '#666' },
  qty: { fontSize: 10, color: '#333', minWidth: 90, textAlign: 'right' },
  qtyOf: { fontSize: 7.5, color: '#777' },
  writeInRow: {
    marginTop: 3,
    marginLeft: 18,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 4,
  },
  writeInLabel: { fontSize: 7, color: '#888' },
  writeInLine: {
    flex: 1,
    borderBottomWidth: 0.5,
    borderBottomColor: '#888',
    borderStyle: 'dashed',
    height: 10,
  },
});

const foldableStyles = StyleSheet.create({
  page: { paddingVertical: MARGIN, fontSize: 9, fontFamily: 'Inter', color: '#000' },
  // At least down to the fold, and never pressed together to end there.
  topHalf: { minHeight: FOLD_Y - MARGIN, paddingHorizontal: MARGIN },
  // A point short of the half, so that what is rounded on the way takes no page more.
  bottomHalf: { height: FOLD_Y - MARGIN - 1 },
  notes: { paddingTop: MARGIN - 4, paddingHorizontal: MARGIN },
  foldLineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: -4,
    paddingHorizontal: 16,
  },
  foldLine: {
    flex: 1,
    borderTopWidth: 0.5,
    borderTopColor: '#999',
    borderStyle: 'dashed',
    height: 0,
  },
  foldLabel: {
    fontSize: 6,
    color: '#999',
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  item: { marginBottom: 2 },
  itemTopRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  checkbox: { width: 8, height: 8, borderWidth: 0.7, borderColor: '#000' },
  checkboxFilled: { backgroundColor: '#000' },
  itemName: { flex: 1, fontSize: 8 },
  pantryHint: { fontSize: 6, color: '#666' },
  under: { marginLeft: 12, fontSize: 6, color: '#666' },
  qty: { fontSize: 7.5, color: '#333', minWidth: 70, textAlign: 'right' },
  qtyOf: { fontSize: 6, color: '#777' },
  notesTitle: {
    fontSize: 8,
    fontFamily: 'Inter',
    fontWeight: 700,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 8,
    color: '#555',
  },
  notesLine: {
    borderBottomWidth: 0.4,
    borderBottomColor: '#bbb',
    height: 18,
  },
});

type BuildOpts = {
  list: Pick<ShownList, 'groups'>;
  /** Who needs what of a row of a household list, said under its name; null for a plan's row. */
  sharesOf: (item: ShownItem) => string | null;
  /** Of a row of fresh meat or fish, which of its packs to buy later and from which day, under its name. */
  laterOf: (item: ShownItem) => string[];
  appName: string;
  planTitle: string;
  dateRangeLabel: string;
  notesLabel: string;
  foldHereLabel: string;
  boughtLabel: string;
  categoryLabel: (key: string) => string;
  formatQty: (qty: number, unit: DisplayUnit) => string;
  ofLabel: (count: number) => string;
  haveLabel: string;
  mode: Mode;
};

/**
 * Build the document. Strings are passed pre-translated by the caller so this
 * module stays decoupled from next-intl (which would not work inside the PDF
 * worker context anyway).
 */
function buildShoppingListPdf(opts: BuildOpts) {
  ensureFontRegistered();
  return opts.mode === 'foldable-a4' ? buildFoldable(opts) : buildPretty(opts);
}

function splitGroups(list: Pick<ShownList, 'groups'>) {
  // Two-column split, balance by item count so each column ends roughly the
  // same height — visually steadier than dumping every group in the left col.
  const counts = list.groups.map((g) => g.items.length);
  const total = counts.reduce((a, b) => a + b, 0);
  let acc = 0;
  let splitAt = list.groups.length;
  for (let i = 0; i < list.groups.length; i++) {
    acc += counts[i] ?? 0;
    if (acc >= total / 2) {
      splitAt = i + 1;
      break;
    }
  }
  return {
    leftGroups: list.groups.slice(0, splitAt),
    rightGroups: list.groups.slice(splitAt),
  };
}

/** What is said of a row under its name, each on a line of its own: who needs what of it, and what of it to buy later. */
const underName = ({ sharesOf, laterOf }: BuildOpts, item: ShownItem): string[] =>
  [sharesOf(item), ...laterOf(item)].filter((said) => said !== null);

/** The aisles of a column. The heading of one goes with its first row: alone at the foot of a page it would head nothing. */
function aisles(
  { categoryLabel }: BuildOpts,
  groups: ShownList['groups'],
  renderItem: (item: ShownItem) => ReactNode,
) {
  return groups.map(({ category, items: [first, ...rest] }) => (
    <View key={category} style={sharedStyles.section}>
      <View wrap={false}>
        <Text style={sharedStyles.sectionTitle}>{categoryLabel(category)}</Text>
        {first && renderItem(first)}
      </View>
      {rest.map(renderItem)}
    </View>
  ));
}

function buildPretty(opts: BuildOpts) {
  const { list, appName, planTitle, dateRangeLabel, formatQty, ofLabel, haveLabel, boughtLabel } =
    opts;
  const { leftGroups, rightGroups } = splitGroups(list);

  function renderItem(i: ShownItem) {
    // Auto-mark items fully covered by the pantry — nothing to buy means the
    // shopper can ignore the row, but it still appears so they can see "this
    // recipe needed flour, you already have it".
    const isCovered = stillToBuy(i) === 0 && i.alreadyHaveQuantity > 0;
    const isChecked = i.checked || isCovered;
    return (
      <View key={i.id} style={prettyStyles.item} wrap={false}>
        <View style={prettyStyles.itemTopRow}>
          <View
            style={
              isChecked
                ? [prettyStyles.checkbox, prettyStyles.checkboxFilled]
                : prettyStyles.checkbox
            }
          />
          <Text style={prettyStyles.itemName}>
            {i.name}
            {i.alreadyHaveQuantity > 0 && (
              <Text style={prettyStyles.pantryHint}> {`(${haveLabel})`}</Text>
            )}
          </Text>
          <Text style={prettyStyles.qty}>
            {rowAmount(stillToBuy(i), i, formatQty)}
            {i.alreadyHaveQuantity > 0 && (
              <Text style={prettyStyles.qtyOf}> {ofLabel(i.totalQuantity)}</Text>
            )}
            {packsStand(i) && (
              <Text style={prettyStyles.qtyOf}>
                {DOT}
                {packsText(i.packs, formatQty)}
              </Text>
            )}
          </Text>
        </View>
        {underName(opts, i).map((said) => (
          <Text key={said} style={prettyStyles.under}>
            {said}
          </Text>
        ))}
        <View style={prettyStyles.writeInRow}>
          <Text style={prettyStyles.writeInLabel}>{boughtLabel}:</Text>
          <View style={prettyStyles.writeInLine} />
        </View>
      </View>
    );
  }

  return (
    <Document>
      <Page size={[A4.width, A4.height]} style={prettyStyles.page}>
        <View style={sharedStyles.header}>
          <View style={sharedStyles.brandRow}>
            <Mark size={26} />
            <View>
              <Text style={sharedStyles.brandText}>{appName}</Text>
              <Text style={sharedStyles.dateText}>{dateRangeLabel}</Text>
            </View>
          </View>
          <Text style={sharedStyles.planText}>{planTitle}</Text>
        </View>
        <View style={sharedStyles.columnsRow}>
          <View style={sharedStyles.column}>{aisles(opts, leftGroups, renderItem)}</View>
          <View style={sharedStyles.column}>{aisles(opts, rightGroups, renderItem)}</View>
        </View>
      </Page>
    </Document>
  );
}

function buildFoldable(opts: BuildOpts) {
  const {
    list,
    appName,
    planTitle,
    dateRangeLabel,
    notesLabel,
    foldHereLabel,
    formatQty,
    ofLabel,
    haveLabel,
  } = opts;
  const { leftGroups, rightGroups } = splitGroups(list);

  function renderItem(i: ShownItem) {
    const isCovered = stillToBuy(i) === 0 && i.alreadyHaveQuantity > 0;
    const isChecked = i.checked || isCovered;
    return (
      <View key={i.id} style={foldableStyles.item} wrap={false}>
        <View style={foldableStyles.itemTopRow}>
          <View
            style={
              isChecked
                ? [foldableStyles.checkbox, foldableStyles.checkboxFilled]
                : foldableStyles.checkbox
            }
          />
          <Text style={foldableStyles.itemName}>
            {i.name}
            {i.alreadyHaveQuantity > 0 && (
              <Text style={foldableStyles.pantryHint}> {`(${haveLabel})`}</Text>
            )}
          </Text>
          <Text style={foldableStyles.qty}>
            {rowAmount(stillToBuy(i), i, formatQty)}
            {i.alreadyHaveQuantity > 0 && (
              <Text style={foldableStyles.qtyOf}> {ofLabel(i.totalQuantity)}</Text>
            )}
            {packsStand(i) && (
              <Text style={foldableStyles.qtyOf}>
                {DOT}
                {packsText(i.packs, formatQty)}
              </Text>
            )}
          </Text>
        </View>
        {underName(opts, i).map((said) => (
          <Text key={said} style={foldableStyles.under}>
            {said}
          </Text>
        ))}
      </View>
    );
  }

  // Bottom-half lined rows. 18pt per row, ~A4 half minus padding gives room
  // for ~18 lines — enough for write-ins without crowding the fold.
  const notesLines = Array.from({ length: 18 });

  return (
    <Document>
      <Page size={[A4.width, A4.height]} style={foldableStyles.page}>
        <View style={foldableStyles.topHalf}>
          <View style={sharedStyles.header}>
            <View style={sharedStyles.brandRow}>
              <Mark />
              <View>
                <Text style={sharedStyles.brandText}>{appName}</Text>
                <Text style={sharedStyles.dateText}>{dateRangeLabel}</Text>
              </View>
            </View>
            <Text style={sharedStyles.planText}>{planTitle}</Text>
          </View>
          <View style={sharedStyles.columnsRow}>
            <View style={sharedStyles.column}>{aisles(opts, leftGroups, renderItem)}</View>
            <View style={sharedStyles.column}>{aisles(opts, rightGroups, renderItem)}</View>
          </View>
        </View>

        <View style={foldableStyles.bottomHalf} wrap={false}>
          <View style={foldableStyles.foldLineRow}>
            <View style={foldableStyles.foldLine} />
            <Text style={foldableStyles.foldLabel}>{foldHereLabel}</Text>
            <View style={foldableStyles.foldLine} />
          </View>
          <View style={foldableStyles.notes}>
            <Text style={foldableStyles.notesTitle}>{notesLabel}</Text>
            {notesLines.map((_, idx) => (
              <View key={idx} style={foldableStyles.notesLine} />
            ))}
          </View>
        </View>
      </Page>
    </Document>
  );
}

/** Trigger a browser download of the generated PDF. */
export async function downloadShoppingListPdf(opts: BuildOpts & { filename: string }) {
  const { filename, ...rest } = opts;
  const doc = buildShoppingListPdf(rest);
  saveFile(await pdf(doc).toBlob(), filename);
}

/**
 * Open the PDF in a new tab so the user can review and print it with their
 * PDF viewer's native print button. The hidden-iframe + iframe.print() trick
 * is unreliable for blob PDFs in modern Chrome (the viewer mounts inside the
 * iframe but its contentWindow.print() silently no-ops), so we just hand the
 * PDF off to the browser's viewer. Blob URL is revoked after a generous
 * timeout — long enough for the viewer to fetch + render.
 */
export async function printShoppingListPdf(opts: BuildOpts) {
  const doc = buildShoppingListPdf(opts);
  const blob = await pdf(doc).toBlob();
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank', 'noopener');
  // Best-effort auto-print when the viewer loads. Many setups will ignore
  // this (cross-origin viewer frame, popup-blocker rules), but when it does
  // fire the print dialog opens unattended. Failure mode is identical to
  // success-minus-print: PDF visible, user hits Ctrl/Cmd+P.
  if (win) {
    win.addEventListener('load', () => {
      try {
        win.focus();
        win.print();
      } catch {
        /* viewer ignored — user prints manually */
      }
    });
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
