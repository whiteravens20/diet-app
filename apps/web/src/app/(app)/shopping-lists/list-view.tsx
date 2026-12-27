// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

/** One shopping list: its rows by aisle, what is ticked and what is at home, and the ways to take it out of the application. */
import dynamic from 'next/dynamic';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { EllipsisVertical, Package, Pencil, Search } from 'lucide-react';
import type {
  DisplayUnit,
  HouseholdListItem,
  ShoppingList,
  ShoppingListGroup,
  ShoppingListItem,
} from '@diet-app/shared';
import { copyText } from '@/lib/clipboard';
import { countedGrams, farBeyond, type FarPart } from '@/lib/counted-amount';
import { CSV_DIALECTS, csvOf } from '@/lib/csv';
import { DOT, held } from '@/lib/figure-line';
import { heldRuns } from '@/lib/held-runs';
import { useUnitName } from '@/lib/ingredient-format';
import { saveText } from '@/lib/save-file';
import { Button, PlainButton } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { CopyByHand } from '@/components/copy-by-hand';
import { Card, CardContent } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/input';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import { AiOffNote } from '@/components/ai-off-note';
import { Skeleton } from '@/components/ui/skeleton';
import { laterLines, packsStand, packsText } from './packs';
import { useCountedInGrams } from './counted-in-grams';
import { rowAmount } from './row-amount';

/**
 * What a list could do without, asked under its rows: fetched after the rows, which are what a first visit is for.
 * Waited for in its place, so that the window of a copy by hand stays open.
 */
const ListProposals = dynamic(
  () => import('./list-proposals').then((section) => section.ListProposals),
  { ssr: false, loading: () => <Skeleton className="h-10" /> },
);

/** The question an amount far beyond what its row needs asks before it is sent: fetched when one is. */
const FarBeyondDialog = dynamic(
  () => import('@/components/far-beyond-dialog').then((loaded) => loaded.FarBeyondDialog),
  { ssr: false, loading: () => null },
);

/** A row as the view shows it: of a plan's list, or of a household list with what each profile needs of it. */
export type ShownItem = ShoppingListItem & { shares?: HouseholdListItem['shares'] };

/** A list as the view shows it: a plan's, or a household's. */
export interface ShownList {
  id: string;
  fromDate: string;
  toDate: string;
  createdAt: string;
  stale: boolean;
  totalEstimatedCalories: number;
  groups: {
    category: ShoppingListGroup['category'];
    estimatedCalories: number;
    items: ShownItem[];
  }[];
}

/** Whose pantry holds what is at home for a row, in one line: "Adam 615 g". Null where only the row's own counts. */
function pantriesLine(
  item: ShownItem,
  formatQty: (qty: number, unit: DisplayUnit) => string,
): string | null {
  if (item.pantries.length === 0) return null;
  return item.pantries
    .map((one) => held(`${one.profile} ${formatQty(one.quantity, item.displayUnit)}`))
    .join(DOT);
}

/** Who needs what of a row of a household list, in one line: "Adam 150 g · Ewa 150 g". Null for a plan's row. */
function sharesLine(
  item: ShownItem,
  formatQty: (qty: number, unit: DisplayUnit) => string,
): string | null {
  if (!item.shares) return null;
  return item.shares
    .map((share) => held(`${share.profile} ${formatQty(share.totalQuantity, item.displayUnit)}`))
    .join(DOT);
}

export function ListView({
  profileId,
  aiEnabled,
  aiOffNote,
  list,
  proposalsOf,
  forWhom,
  packsHint,
  busy,
  locked,
  formatQty,
  categoryLabel,
  summaryLabel,
  boughtLabel,
  ofLabel,
  deleteLabel,
  deleteConfirm,
  printNotebookLabel,
  printPdfLabel,
  printGeneratingPdfLabel,
  printPdfErrorLabel,
  notesLabel,
  foldHereLabel,
  appName,
  planTitle,
  haveLabel,
  staleLabel,
  staleUpdateLabel,
  staleUpdateHint,
  onPatch,
  onDelete,
  onUpdate,
}: {
  profileId: string | null;
  aiEnabled: boolean;
  /** The id of the line that says why what asks a model is off, on an account where it is. */
  aiOffNote: string | undefined;
  list: ShownList;
  /** The plan's list the proposals are for; null for a household list, whose proposals are its parts'. */
  proposalsOf: ShoppingList | null;
  /** Whom a household list is for, said under its dates. */
  forWhom?: string;
  /** What the packs of a row do, where the list's own words differ from a plan's list's. */
  packsHint?: string;
  /** Something of the list is on its way to the server: what the server works out of a row waits for its answer. */
  busy: boolean;
  /** The list is being made again or removed: nothing of it can be ticked either. */
  locked: boolean;
  formatQty: (qty: number, unit: DisplayUnit) => string;
  categoryLabel: (key: string) => string;
  summaryLabel: (checked: number, total: number, kcal: number) => string;
  boughtLabel: string;
  ofLabel: (count: number) => string;
  deleteLabel: string;
  deleteConfirm: string;
  printNotebookLabel: string;
  printPdfLabel: string;
  printGeneratingPdfLabel: string;
  printPdfErrorLabel: string;
  notesLabel: string;
  foldHereLabel: string;
  appName: string;
  planTitle: string;
  haveLabel: string;
  staleLabel: string;
  staleUpdateLabel: string;
  staleUpdateHint: string;
  onPatch: (item: ShoppingListItem, patch: RowPatch) => void;
  onDelete: (listId: string) => void;
  /** Make the list again for its days: the answer to a stale list. */
  onUpdate: () => void;
}) {
  const totalItems = useMemo(
    () => list.groups.reduce((n, g) => n + g.items.length, 0),
    [list.groups],
  );
  const checkedItems = useMemo(
    () => list.groups.reduce((n, g) => n + g.items.filter((i) => i.checked).length, 0),
    [list.groups],
  );
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const t = useTranslations('shoppingLists');
  // What somebody in a shop is looking for on the list: the entries whose name holds the words, under the aisles they are in.
  const [find, setFind] = useState('');
  // The field to look with opens behind the magnifier, and stays while it holds words: a list is never cut down by a
  // field that is not shown.
  const [findAsked, setFindAsked] = useState(false);
  const findShown = findAsked || find !== '';
  const magnifier = useRef<HTMLButtonElement>(null);
  const findId = useId();
  /** The field to look with closed, and what it held with it: the whole list again. */
  const closeFind = (): void => {
    setFind('');
    setFindAsked(false);
  };
  // What can be done with the list as a whole, behind one button: a phone shows the list's first rows, not five buttons.
  const [optionsOpen, setOptionsOpen] = useState(false);
  const optionsId = useId();
  // The rows whose amounts are open, by their ids: a row is made anew whenever the server changes it, and stays open.
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const toggleRow = (id: string): void =>
    setOpened((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const wanted = find.trim().toLocaleLowerCase();
  const groups = wanted
    ? list.groups
        .map((g) => ({
          ...g,
          items: g.items.filter((i) => i.name.toLocaleLowerCase().includes(wanted)),
        }))
        .filter((g) => g.items.length > 0)
    : list.groups;
  const fmt = useFormat();
  const dateRangeLabel = fmt.dates(list.fromDate, list.toDate);
  const tCommon = useTranslations('common');
  const unitName = useUnitName();
  const locale = useLocale();

  /** Of a row of fresh meat or fish, which of its packs to buy later and from which day. */
  const laterOf = (item: ShoppingListItem): string[] =>
    laterLines(item, (values) => t('buyLater', values), fmt.dayShort);
  /** What is still to be obtained for a row: its need less everything the user has for it. */
  const stillToBuy = (item: ShoppingListItem): number =>
    Math.max(0, item.totalQuantity - (item.purchasedQuantity ?? item.alreadyHaveQuantity));
  const everyItem = list.groups.flatMap((group) => group.items);
  const open = everyItem.filter((item) => !item.checked);

  // The list as a text somebody can send: what is still to be bought, under its aisles. What is ticked is done with.
  // Its spaces are plain, as a message's are: the page's no-break spaces hold its own lines, not those of a message.
  const asText = (): string =>
    [
      t('copyTitle', { dates: dateRangeLabel }),
      ...(open.length === 0 ? ['', t('copyNothing')] : []),
      ...list.groups
        .map((group) => ({ group, left: group.items.filter((item) => !item.checked) }))
        .filter(({ left }) => left.length > 0)
        .flatMap(({ group, left }) => [
          '',
          categoryLabel(group.category),
          // What is sold in packs says how many, for whoever stands at the shelf.
          ...left.flatMap((item) => {
            const line = `- ${item.name}: ${rowAmount(stillToBuy(item), item, formatQty)}${packsStand(item) ? ` (${packsText(item.packs, formatQty)})` : ''}`;
            const shares = sharesLine(item, formatQty);
            return [
              line,
              ...(shares ? [`  ${shares}`] : []),
              ...laterOf(item).map((later) => `  ${later}`),
            ];
          }),
        ]),
    ]
      .join('\n')
      .replaceAll('\u00a0', ' ');
  // What happened to the last copy: it is on the clipboard, or it is shown to be copied by hand.
  const [copied, setCopied] = useState<{ entries: number } | null>(null);
  const [byHand, setByHand] = useState<string | null>(null);
  async function copy() {
    const text = asText();
    setCopied(null);
    if (await copyText(text)) setCopied({ entries: open.length });
    else setByHand(text);
  }

  // The whole list as a table for a spreadsheet: every row, ticked or not, with its numbers as numbers.
  function downloadCsv() {
    const forEach = everyItem.some((item) => item.shares);
    const later = everyItem.some((item) => item.buyLater.length > 0);
    const head = (
      [
        'csvAisle',
        'csvEntry',
        'csvNeeded',
        'csvUnit',
        'csvAtHome',
        'csvHave',
        'csvToBuy',
        'csvPacks',
        'csvTicked',
        'csvEnergy',
        ...(forEach ? (['csvShares'] as const) : []),
        ...(later ? (['csvBuyLater'] as const) : []),
      ] as const
    ).map((column) => t(column));
    const rows = list.groups.flatMap((group) =>
      group.items.map((item) => [
        categoryLabel(group.category),
        item.name,
        item.totalQuantity,
        unitName(item.displayUnit),
        item.alreadyHaveQuantity,
        item.purchasedQuantity ?? item.alreadyHaveQuantity,
        stillToBuy(item),
        packsStand(item) ? packsText(item.packs, formatQty) : '',
        tCommon(item.checked ? 'yes' : 'no'),
        item.estimatedCalories,
        ...(forEach ? [sharesLine(item, formatQty) ?? ''] : []),
        ...(later ? [laterOf(item).join(' ')] : []),
      ]),
    );
    saveText(
      csvOf([head, ...rows], CSV_DIALECTS[locale] ?? CSV_DIALECTS.en!),
      `shopping-list-${list.fromDate}_${list.toDate}.csv`,
      'text/csv',
    );
  }

  // Two PDF flavours from the same generator:
  //   - download → 'pretty-a4': finished A4 shopping notebook with per-item
  //     write-in lines.
  //   - print    → 'foldable-a4': A4 sheet with list in top half, fold line,
  //     blank Notatki area in bottom half. Opens in a new tab so the PDF
  //     viewer's native print can fire.
  // Lazy-import so the ~400 kB @react-pdf bundle only ships when a user clicks.
  async function runPdf(action: 'print' | 'download') {
    setPdfError(null);
    setPdfBusy(true);
    try {
      const mod = await import('./pdf-document');
      const opts = {
        list,
        appName,
        planTitle,
        dateRangeLabel,
        categoryLabel,
        formatQty,
        ofLabel,
        haveLabel,
        boughtLabel,
        notesLabel,
        foldHereLabel,
        sharesOf: (item: ShownItem) => sharesLine(item, formatQty),
        laterOf,
        mode: action === 'print' ? ('foldable-a4' as const) : ('pretty-a4' as const),
      };
      if (action === 'download') {
        await mod.downloadShoppingListPdf({
          ...opts,
          filename: `shopping-list-${list.fromDate}_${list.toDate}.pdf`,
        });
      } else {
        await mod.printShoppingListPdf(opts);
      }
    } catch (err) {
      console.error('[shopping-list pdf] generation failed', err);
      setPdfError(printPdfErrorLabel);
    } finally {
      setPdfBusy(false);
    }
  }

  const iconButton = cn(buttonVariants({ variant: 'ghost', size: 'md' }), 'w-10 px-0');

  return (
    <Card>
      {/* One line over the rows: the days and how far the list is ticked off, the magnifier and the list's options. */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border p-4 pr-2">
        <div className="min-w-0 flex-1 basis-[min(100%,9rem)]">
          <p className="font-medium">{dateRangeLabel}</p>
          {forWhom && <p className="text-sm">{forWhom}</p>}
          <p className="text-sm text-muted-foreground">
            {heldRuns(summaryLabel(checkedItems, totalItems, list.totalEstimatedCalories))}
          </p>
        </div>
        <div className="ml-auto flex shrink-0 items-center">
          <button
            ref={magnifier}
            type="button"
            className={iconButton}
            aria-label={t('findEntry')}
            title={t('findEntry')}
            aria-expanded={findShown}
            aria-controls={findId}
            onClick={() => (findShown ? closeFind() : setFindAsked(true))}
          >
            <Search size={18} aria-hidden />
          </button>
          <button
            type="button"
            className={iconButton}
            aria-label={t('listOptions')}
            title={t('listOptions')}
            aria-expanded={optionsOpen}
            aria-controls={optionsId}
            onClick={() => setOptionsOpen(!optionsOpen)}
          >
            <EllipsisVertical size={18} aria-hidden />
          </button>
        </div>
      </div>
      <div
        id={optionsId}
        role="group"
        aria-label={t('listOptions')}
        hidden={!optionsOpen}
        className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3"
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => runPdf('print')}
          disabled={busy || pdfBusy}
        >
          {pdfBusy ? printGeneratingPdfLabel : printNotebookLabel}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => runPdf('download')}
          disabled={busy || pdfBusy}
        >
          {pdfBusy ? printGeneratingPdfLabel : printPdfLabel}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => void copy()}>
          {t('copy')}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={downloadCsv}>
          {t('csv')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-destructive"
          onClick={() => {
            if (window.confirm(deleteConfirm)) onDelete(list.id);
          }}
          disabled={busy || pdfBusy}
        >
          {deleteLabel}
        </Button>
      </div>
      {findShown && (
        <div id={findId} className="border-b border-border px-4 py-3">
          <div className="max-w-sm">
            <Field label={t('findEntry')}>
              <Input
                type="search"
                // Opened by the magnifier to be typed in.
                autoFocus
                value={find}
                onChange={(e) => setFind(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Escape') return;
                  // Escape closes the field and gives the whole list back; the focus goes back to the magnifier.
                  e.preventDefault();
                  closeFind();
                  magnifier.current?.focus();
                }}
                placeholder={t('findEntryPlaceholder')}
              />
            </Field>
          </div>
        </div>
      )}
      {pdfError && (
        <p role="alert" className="px-4 py-2 text-sm text-destructive">
          {pdfError}
        </p>
      )}
      {/* Said where it happened, and read out: a text on the clipboard cannot be seen. */}
      <p role="status" className={copied ? 'px-4 py-2 text-sm text-muted-foreground' : 'sr-only'}>
        {copied
          ? t(copied.entries === 0 ? 'copiedNothing' : 'copied', { count: copied.entries })
          : ''}
      </p>
      <CopyByHand text={byHand} label={t('copyByHand')} onClose={() => setByHand(null)} />
      {list.stale && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning"
        >
          <p>
            {staleLabel} <span className="text-xs">{staleUpdateHint}</span>
          </p>
          <Button type="button" size="sm" variant="outline" onClick={onUpdate} disabled={busy}>
            {staleUpdateLabel}
          </Button>
        </div>
      )}
      {/* What the list counts at home that went past its day since: made again, it counts without it. */}
      {everyItem.some((item) => item.pastInPantry) && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning"
        >
          <p>
            {t('pastInPantryBanner')} <span className="text-xs">{t('pastInPantryHint')}</span>
          </p>
          {!list.stale && (
            <Button type="button" size="sm" variant="outline" onClick={onUpdate} disabled={busy}>
              {staleUpdateLabel}
            </Button>
          )}
        </div>
      )}
      <CardContent className="space-y-5 pt-4">
        {everyItem.some(packsStand) && (
          <details className="text-xs text-muted-foreground">
            <summary className="w-fit cursor-pointer py-1">{t('howItWorks')}</summary>
            <p className="mt-1">{packsHint ?? t('packsHint')}</p>
          </details>
        )}
        {wanted && groups.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {t('findEntryNone', { words: find.trim() })}
          </p>
        )}
        {groups.map((g) => (
          <div key={g.category}>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
              <h3 className="text-sm font-semibold text-muted-foreground">
                {categoryLabel(g.category)}
              </h3>
              {/* What the whole aisle comes to, whatever part of it is looked for. */}
              <p className="text-xs text-muted-foreground">
                {heldRuns(t('aisleEnergy', { kcal: g.estimatedCalories }))}
              </p>
            </div>
            <ul className="divide-y divide-border">
              {g.items.map((i) => (
                <ItemRow
                  key={i.id}
                  item={i}
                  busy={busy}
                  locked={locked}
                  open={opened.has(i.id)}
                  onToggle={() => toggleRow(i.id)}
                  formatQty={formatQty}
                  boughtLabel={boughtLabel}
                  ofLabel={ofLabel}
                  onPatch={(patch) => onPatch(i, patch)}
                />
              ))}
            </ul>
          </div>
        ))}
        {/* Asked of the list as it is, once its rows are read: another list, or the same list made anew, begins without an answer. */}
        {proposalsOf && (
          <div className="space-y-2 border-t border-border pt-4">
            <ListProposals
              key={`${proposalsOf.id}-${proposalsOf.createdAt}`}
              list={proposalsOf}
              profileId={profileId}
              aiEnabled={aiEnabled}
              aiOffNote={aiOffNote}
            />
            {aiOffNote && <AiOffNote id={aiOffNote} />}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * What a row sends when it is changed: what is at home, everything the user has for it, whether it is done, and
 * whether what was bought was bought by weight.
 */
export interface RowPatch {
  checked?: boolean;
  purchasedQuantity?: number | null;
  alreadyHaveQuantity?: number;
  boughtLoose?: boolean;
}

/** The two amounts of a row the user types: what is at home, and what was bought beyond it. */
type RowField = 'home' | 'bought';

/** A number somebody typed into a field of a row: nothing for an empty field, never under nothing. */
const typed = (field: string): number | null =>
  field.trim() === '' ? null : Math.max(0, Number(field) || 0);

/** What a field of a row shows of an amount: nothing for none. */
const fieldOf = (amount: number): string => (amount > 0 ? String(amount) : '');

/** What was bought of a row beyond what was at home, as the API keeps it. */
const boughtOf = (item: ShoppingListItem): number =>
  Math.max(0, (item.purchasedQuantity ?? item.alreadyHaveQuantity) - item.alreadyHaveQuantity);

/**
 * A row of the list: what is still to be bought of it, ticked off with its box
 * alone, and the packs it takes. How much of it is at home and how much was
 * bought open under it with a press anywhere else on the row, or its pencil,
 * and a closed row says them under its name. The API keeps one number for
 * everything the user has for a row; the row shows it as its two parts, and
 * sends the part that changed. What is at home starts at what the pantry had
 * when the list was made, and is the user's to correct: a pantry does not know
 * everything that is in a kitchen.
 */
function ItemRow({
  item,
  busy,
  locked,
  open,
  onToggle,
  formatQty,
  boughtLabel,
  ofLabel,
  onPatch,
}: {
  item: ShownItem;
  busy: boolean;
  locked: boolean;
  /** Whether the row's amounts are open under it. */
  open: boolean;
  onToggle: () => void;
  formatQty: (qty: number, unit: DisplayUnit) => string;
  boughtLabel: string;
  ofLabel: (count: number) => string;
  onPatch: (patch: RowPatch) => void;
}) {
  const t = useTranslations('shoppingLists');
  const fmt = useFormat();
  const unitName = useUnitName();
  const amountsId = useId();
  const homeField = useRef<HTMLInputElement>(null);
  const boughtField = useRef<HTMLInputElement>(null);
  // What was bought beyond what was at home, as the API has it.
  const boughtBefore = boughtOf(item);
  // A row counted in pieces that have a weight is typed in grams where this browser was last told so; the API keeps
  // pieces whatever the fields hold.
  const [inGrams, setInGrams] = useCountedInGrams();
  const perPiece = item.unit === 'piece' ? item.gramsPerPiece : null;
  const grams = perPiece !== null && inGrams;
  /** What a field shows of an amount of the row's pieces: whole grams where the row is typed in grams. */
  const shown = (pieces: number, inG = grams): string =>
    inG && perPiece !== null
      ? pieces > 0
        ? String(Math.round(pieces * perPiece))
        : ''
      : fieldOf(pieces);
  /** The row's pieces of what a field holds, to the hundredth where it holds grams. */
  const piecesOf = (field: string): number => {
    const amount = typed(field) ?? 0;
    return grams && perPiece !== null ? Math.round((amount / perPiece) * 100) / 100 : amount;
  };
  // Local copies of the two fields, so that they can be typed in without a
  // request for every key. They are sent when the field is left. What the
  // server answers goes into a field unless it is being typed in: the answer to
  // what was left in one field comes while the other is typed in, and must not
  // take what is typed there.
  const [home, setHome] = useState(() => shown(item.alreadyHaveQuantity));
  const [bought, setBought] = useState(() => shown(boughtBefore));
  const [typing, setTyping] = useState<RowField | null>(null);
  // Whether what is bought is bought by weight: said with what was bought, or on its own once something is.
  const [loose, setLoose] = useState(item.boughtLooseOn !== null);
  const [answered, setAnswered] = useState(item);
  if (
    answered.alreadyHaveQuantity !== item.alreadyHaveQuantity ||
    answered.purchasedQuantity !== item.purchasedQuantity ||
    answered.boughtLooseOn !== item.boughtLooseOn
  ) {
    setAnswered(item);
    if (typing !== 'home') setHome(shown(item.alreadyHaveQuantity));
    if (typing !== 'bought') setBought(shown(boughtBefore));
    if (answered.boughtLooseOn !== item.boughtLooseOn) setLoose(item.boughtLooseOn !== null);
  }
  // The fields follow a change of the unit they are typed in, made here or in another row: what the server has is
  // shown in the new unit, and a number typed and not sent stays as typed, now in the new unit, for it was typed in
  // the unit that was wrong for it: 250 typed for grams in a row of handfuls stays 250, in grams.
  const [typedIn, setTypedIn] = useState(grams);
  if (typedIn !== grams) {
    setTypedIn(grams);
    if (home === shown(item.alreadyHaveQuantity, typedIn)) setHome(shown(item.alreadyHaveQuantity));
    if (bought === shown(boughtBefore, typedIn)) setBought(shown(boughtBefore));
  }
  // Eggs come whole; half a loaf's slice is as fine as it gets; grams are typed whole.
  const step = !grams && item.unit === 'piece' ? 0.5 : 1;
  // An amount far beyond what the row needs, asked about before it is sent, and the field it was typed in.
  const [asking, setAsking] = useState<{
    patch: RowPatch;
    parts: FarPart[];
    field: RowField;
  } | null>(null);
  // What was said to be meant after all: not asked about again while its answer is on the way.
  const meant = useRef<{ home?: number; bought?: number }>({});

  // What is left to buy follows the fields while they are typed in.
  // A field that shows what the API has holds just that, however it rounds it: 3.3 cloves stay so under "17" grams.
  const homeNow =
    home === shown(item.alreadyHaveQuantity) ? item.alreadyHaveQuantity : piecesOf(home);
  const boughtNow = bought === shown(boughtBefore) ? boughtBefore : piecesOf(bought);
  const remainingToBuy = Math.max(0, item.totalQuantity - homeNow - boughtNow);
  const showOfTotal = homeNow > 0 || boughtNow > 0;

  /**
   * What the fields hold that the server does not have yet. A tick sends it
   * along, so that a click on the box while a field still has the focus does
   * not race the request the field sends when it is left.
   */
  function pending(): RowPatch {
    // What is at home is sent alone: the server leaves what was bought beyond it as it was.
    const atHome = homeNow !== item.alreadyHaveQuantity ? { alreadyHaveQuantity: homeNow } : {};
    // Bought by weight or in packs, as the box says, where that is not what the server has.
    const byWeight =
      item.byWeight && loose !== (item.boughtLooseOn !== null) ? { boughtLoose: loose } : {};
    if (boughtNow === boughtBefore) return { ...atHome, ...byWeight };
    // Everything the user has for the row: the part at home, as the server will count it, and what was bought.
    const have = Math.min(homeNow, item.totalQuantity) + boughtNow;
    return { ...atHome, ...byWeight, purchasedQuantity: have > 0 ? have : null };
  }
  /** Beside a field: what its pieces weigh, "(7500 g)", or, typed in grams, how many pieces they are, "(≈ 8.3 handfuls)". */
  const weightBeside = (amount: number): string | null => {
    if (perPiece === null || amount <= 0) return null;
    return grams
      ? `(≈ ${formatQty(Math.round(amount * 10) / 10, item.displayUnit)})`
      : `(${formatQty(Math.round(amount * perPiece), 'g')})`;
  };
  /**
   * What a patch would keep that is far beyond what the row is for (`farBeyond`), said as a question: what is at
   * home against what the row needs, what was bought against that or its packs, whichever gives more. Only an
   * amount counted in pieces that have a weight is asked about, which is where grams get typed in their place.
   */
  function farOf(patch: RowPatch): { parts: FarPart[]; field: RowField } | null {
    const need = rowAmount(item.totalQuantity, item, formatQty);
    const asked = (amount: number, against: number, field: RowField) => {
      const grams = countedGrams(amount, item.unit, item.gramsPerPiece);
      if (grams === null || !farBeyond(amount, against) || meant.current[field] === amount)
        return null;
      return { part: { amount, unit: item.displayUnit, grams, need }, field };
    };
    const far = [
      patch.alreadyHaveQuantity !== undefined ? asked(homeNow, item.totalQuantity, 'home') : null,
      patch.purchasedQuantity !== undefined
        ? asked(boughtNow, Math.max(item.totalQuantity, item.packs?.quantity ?? 0), 'bought')
        : null,
    ].filter((one) => one !== null);
    return far.length === 0 ? null : { parts: far.map((one) => one.part), field: far[0]!.field };
  }
  /** Sends a patch of the row, after the question where it would keep an amount far beyond what the row is for. */
  const patchRow = (patch: RowPatch): void => {
    const far = farOf(patch);
    if (far) setAsking({ patch, ...far });
    else onPatch(patch);
  };
  const send = (): void => {
    const patch = pending();
    if (Object.keys(patch).length > 0) patchRow(patch);
  };
  const field = 'h-7 w-16 rounded border border-input bg-background px-1 text-right text-sm';

  // What a closed row says it has, as its fields would: "w domu 50 g · kupione 70 g", or "kupione na wagę".
  const has = [
    homeNow > 0 ? held(`${t('atHome')} ${formatQty(homeNow, item.displayUnit)}`) : null,
    boughtNow > 0
      ? held(
          `${item.boughtLooseOn ? t('boughtLoose') : boughtLabel} ${formatQty(boughtNow, item.displayUnit)}`,
        )
      : null,
  ].filter((part) => part !== null);

  return (
    <li className="text-sm">
      <div
        className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1.5 py-2"
        // A press of the row opens its amounts, wherever it lands. The keyboard and a screen reader have the pencil for
        // it; the box and the buttons are pressed for themselves.
        onClick={(event) => {
          if (!(event.target as Element).closest('label, button')) onToggle();
        }}
      >
        <div className="flex min-w-32 flex-1 items-center gap-x-3">
          {/* The box ticks the row: a finger has the row's whole height for it, and the room from the edge to the name. */}
          <label className="-my-2 -ml-3 -mr-3 flex min-h-11 w-10 shrink-0 cursor-pointer items-center self-stretch pl-3">
            {/* A tick does not wait for the one before it: only a list that is being replaced takes none. */}
            <input
              type="checkbox"
              aria-label={item.name}
              className="h-4 w-4 shrink-0"
              checked={item.checked}
              disabled={locked}
              onChange={(e) => patchRow({ checked: e.target.checked, ...pending() })}
            />
          </label>
          <div className="min-w-0 flex-1">
            <span className={item.checked ? 'text-muted-foreground line-through' : undefined}>
              {fmt.text(item.name)}
              {item.pantryBestBefore != null && item.alreadyHaveQuantity > 0 && (
                <span className="ml-2 inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground no-underline">
                  {t('bestBefore', { date: fmt.date(item.pantryBestBefore) })}
                </span>
              )}
            </span>
            {item.pastInPantry && (
              <span className="block text-xs text-warning">{t('pastInPantry')}</span>
            )}
            {/* What is at home and what was bought, said by a closed row; an open one has them in its fields. */}
            {!open && has.length > 0 && (
              <span className="block text-xs text-muted-foreground">{has.join(DOT)}</span>
            )}
            {/* A row of a household list says whom it is for. */}
            {item.shares && (
              <span className="block text-xs text-muted-foreground">
                {sharesLine(item, formatQty)}
              </span>
            )}
            {/* And whose pantry holds what is at home, as a part counting on another's does. */}
            {item.pantries.length > 0 && (
              <span className="block text-xs text-muted-foreground">
                {t('fromPantries', { who: pantriesLine(item, formatQty) ?? '' })}
              </span>
            )}
            {/* Fresh meat or fish for a later day: which of its packs to buy later, and from when. */}
            {laterLines(item, (values) => t('buyLater', values), fmt.dayShort).map((later) => (
              <span key={later} className="block text-xs text-muted-foreground">
                {later}
              </span>
            ))}
            {/* What the freezer keeps of the food that the row does not count: the plan leaves it there. */}
            {item.frozenKept > 0 && (
              <span className="block text-xs text-muted-foreground">
                {t('frozenKept', { amount: rowAmount(item.frozenKept, item, formatQty) })}
              </span>
            )}
          </div>
        </div>
        {/* What is left to buy, the packs and the pencil go under the name together where the line is short, the pencil with the packs where even that line is. */}
        <span className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
          <span className="tabular-nums text-muted-foreground">
            {rowAmount(remainingToBuy, item, formatQty)}
            {showOfTotal && <span className="ml-1 text-xs">{ofLabel(item.totalQuantity)}</span>}
          </span>
          <span className="flex items-center gap-x-3">
            {/* The packs are counted by the server from what it knows is at home: while that is being typed anew, they are not said. */}
            {packsStand(item) && homeNow === item.alreadyHaveQuantity && boughtNow === 0 && (
              <PlainButton
                type="button"
                className="inline-flex h-7 items-center gap-1 rounded border border-input px-2 text-xs tabular-nums text-muted-foreground hover:bg-muted disabled:opacity-50"
                disabled={busy}
                aria-label={t('buyPacks', {
                  packs: packsText(item.packs, formatQty),
                  name: item.name,
                })}
                title={t('buyPacksTitle')}
                // Everything the user has for the row then: what was at home, and what the packs give it. That is the need at least, so the row is done.
                onClick={() =>
                  onPatch({
                    purchasedQuantity: item.alreadyHaveQuantity + item.packs.quantity,
                    checked: true,
                  })
                }
              >
                <Package size={12} aria-hidden />
                {packsText(item.packs, formatQty)}
              </PlainButton>
            )}
            <button
              type="button"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
              aria-label={t('amountsOf', { name: item.name })}
              title={t('amountsOf', { name: item.name })}
              aria-expanded={open}
              aria-controls={amountsId}
              onClick={onToggle}
            >
              <Pencil size={14} aria-hidden />
            </button>
          </span>
        </span>
      </div>
      {open && (
        <div id={amountsId} className="flex flex-wrap items-center gap-x-4 gap-y-2 pb-2 pl-7">
          {/* Pieces that have a weight are typed in them or in grams, as this browser was last told. */}
          {perPiece !== null && (
            <div
              role="group"
              aria-label={t('amountsIn')}
              className="inline-flex h-7 items-center gap-0.5 rounded-md border border-input p-0.5 text-xs"
            >
              {[false, true].map((inG) => (
                <PlainButton
                  key={String(inG)}
                  type="button"
                  aria-pressed={grams === inG}
                  disabled={locked}
                  // A press keeps the focus where it is: leaving a field would send what it holds in the unit left.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setInGrams(inG)}
                  className={cn(
                    'h-full rounded-sm px-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    grams === inG
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  {unitName(inG ? 'g' : item.displayUnit)}
                </PlainButton>
              ))}
            </div>
          )}
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            {t('atHome')}
            <input
              type="number"
              min={0}
              step={step}
              ref={homeField}
              className={field}
              value={home}
              disabled={locked}
              onFocus={() => setTyping('home')}
              // A number under nothing is not taken; an empty field is.
              onChange={(e) =>
                (e.target.value === '' || Number(e.target.value) >= 0) && setHome(e.target.value)
              }
              onBlur={() => {
                setTyping(null);
                send();
              }}
            />
            {unitName(grams ? 'g' : item.displayUnit)}
            {weightBeside(homeNow) && <span className="tabular-nums">{weightBeside(homeNow)}</span>}
          </label>
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            {boughtLabel}
            <input
              type="number"
              min={0}
              step={step}
              ref={boughtField}
              className={field}
              value={bought}
              disabled={locked}
              onFocus={() => setTyping('bought')}
              onChange={(e) =>
                (e.target.value === '' || Number(e.target.value) >= 0) && setBought(e.target.value)
              }
              onBlur={() => {
                setTyping(null);
                send();
              }}
            />
            {unitName(grams ? 'g' : item.displayUnit)}
            {weightBeside(boughtNow) && (
              <span className="tabular-nums">{weightBeside(boughtNow)}</span>
            )}
          </label>
          {/* Fresh meat or fish sold in packs, bought by weight this time: the plan says what to freeze of it. */}
          {item.byWeight && (
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={loose}
                disabled={locked}
                aria-describedby={`${amountsId}-loose`}
                onChange={(e) => {
                  setLoose(e.target.checked);
                  // With something bought it is said at once; otherwise with what is bought, when its field is left.
                  if (boughtNow > 0) patchRow({ ...pending(), boughtLoose: e.target.checked });
                }}
              />
              {t('boughtLooseBox')}
            </label>
          )}
          {item.byWeight && (
            <p id={`${amountsId}-loose`} className="basis-full text-xs text-muted-foreground">
              {t('boughtLooseHint')}
            </p>
          )}
        </div>
      )}
      {asking && (
        <FarBeyondDialog
          parts={asking.parts}
          // Back to the field once the window has given the focus back, with what was typed chosen to be typed
          // over; a closed row, which shows no field, puts its amounts back as the server has them.
          onChange={() => {
            flushSync(() => setAsking(null));
            const input = (asking.field === 'home' ? homeField : boughtField).current;
            if (input) {
              input.focus();
              input.select();
            } else {
              setHome(fieldOf(item.alreadyHaveQuantity));
              setBought(fieldOf(boughtBefore));
            }
          }}
          onSave={() => {
            meant.current = { home: homeNow, bought: boughtNow };
            setAsking(null);
            onPatch(asking.patch);
          }}
        />
      )}
    </li>
  );
}
