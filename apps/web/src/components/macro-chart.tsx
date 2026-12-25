// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, type PieLabelRenderProps } from 'recharts';
import type { Macros } from '@diet-app/shared';
import { energySplit, type EnergyPart } from '@/lib/energy-split';
import { useFormat } from '@/lib/use-format';
import { DOT } from '@/lib/figure-line';

const MACRO_COLORS: Record<EnergyPart['key'], string> = {
  protein: 'var(--color-primary)',
  fat: 'var(--color-accent)',
  carbs: 'oklch(0.75 0.13 80)',
};

/** The narrowest card, in the page's own size of text, that has room for the legend in one line, in rem. */
const LINE_FROM = 42;

const RADIAN = Math.PI / 180;

/** The ring's hole at the usual size of text and its band, and the least it is across from its middle beside a legend. */
const HOLE = 58;
const BAND = 26;
const LEAST = 66;
/** The room kept between the band and the words in the hole. */
const CLEAR = 6;
/** What stands between the ring and the words of a legend beside it, in rem: a gap, the dot, and the room after it. */
const BEFORE_THE_WORDS = 1 + 0.625 + 0.5;

interface Ring {
  /** Where the legend stands of the ring: in one line under it, beside it, or under it, a part under a part. */
  legend: 'line' | 'beside' | 'under';
  hole: number;
  band: number;
}

/**
 * How large the ring is on a card `width` wide, and where its legend stands. The words in its hole need it `words` from
 * its middle, which a large text makes it grow by; the widest amount of the legend, which does not break, takes `said`.
 * Beside a legend the ring is as large as that leaves it, and where that is too little the legend goes under it.
 */
export function ringFor({
  width,
  rem,
  words,
  said,
}: Record<'width' | 'rem' | 'words' | 'said', number>): Ring {
  const whole = { hole: Math.max(HOLE, words), band: BAND };
  if (width >= LINE_FROM * rem) return { legend: 'line', ...whole };
  // From its middle to its edge, less the hair the edge is drawn with.
  const radius = Math.floor((width - said - BEFORE_THE_WORDS * rem) / 2) - 1;
  if (radius >= whole.hole + whole.band) return { legend: 'beside', ...whole };
  const band = Math.round((radius * BAND) / (HOLE + BAND));
  return radius >= LEAST && radius - band >= words
    ? { legend: 'beside', hole: radius - band, band }
    : { legend: 'under', ...whole };
}

/** The ring for `card` as it stands on the page, with the `words` of its hole. */
function measured(card: Element, words: Element): Ring {
  const { width, height } = words.getBoundingClientRect();
  const amounts = [...card.querySelectorAll('[data-amount]')];
  return ringFor({
    width: card.clientWidth,
    rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
    // Their corners on a circle inside the band: half the diagonal of their block, and a little more.
    words: Math.ceil(Math.hypot(width, height) / 2) + CLEAR,
    said: Math.ceil(Math.max(0, ...amounts.map((said) => said.getBoundingClientRect().width))),
  });
}

/**
 * The split of a day's energy between protein, fat and carbohydrate, as a
 * ring with the day's calories in its middle and a legend of each part's grams
 * and share. On a wide card the legend is one line under the ring, and once the
 * ring is drawn a label floats out beside each part. On a narrower one, as on a
 * phone, it stands beside the ring, its dots one under another, and under the
 * ring where a large text leaves it no room there. A file of its own, so that
 * the charting library is fetched when a ring is shown and is no part of the
 * pages that show none (see `profile-summary.tsx`).
 */
export function MacroChart({
  grams,
  kcal,
  carbsLessFibre,
}: {
  /**
   * The parts' grams; on a diet whose carbohydrate is a band, with its floor and the most fat it leaves
   * (`CalorieTargetMacros`), which the legend says as ranges. The ring is drawn at the grams.
   */
  grams: Macros & { carbsFloor?: number | null; fatCeiling?: number | null };
  kcal: number;
  /** The diet holds carbohydrate less its fibre to its band, and its grams here are of that. */
  carbsLessFibre: boolean;
}) {
  const t = useTranslations('profileSummary');
  const tLine = useTranslations('macrosLine');
  const fmt = useFormat();
  const whole = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const [{ legend, hole, band }, setRing] = useState<Ring>({
    legend: 'under',
    hole: HOLE,
    band: BAND,
  });
  const measure = useCallback(() => {
    if (!whole.current || !words.current) return;
    const now = measured(whole.current, words.current);
    setRing((was) =>
      was.legend === now.legend && was.hole === now.hole && was.band === now.band ? was : now,
    );
  }, []);
  // After each rendering, which may have changed an amount, and whenever the card or the size of its text changes.
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(whole.current!);
    observer.observe(words.current!);
    return () => observer.disconnect();
  }, [measure]);
  const wide = legend === 'line';
  const across = 2 * (hole + band + 1);
  // What the legend says of a part: carbohydrate as its band (a ceiling alone on keto), fat as the range the band leaves.
  const amount = (key: string, of: number): string => {
    const floor = grams.carbsFloor ?? null;
    const ceiling = grams.fatCeiling ?? null;
    if (key === 'carbs' && floor !== null)
      return floor > 0
        ? `${fmt.number(floor)}–\u2060${fmt.unit(of, 'gram')}`
        : t('atMost', { amount: fmt.unit(of, 'gram') });
    if (key === 'fat' && ceiling !== null && Math.round(ceiling) > Math.round(of))
      return `${fmt.number(of)}–\u2060${fmt.unit(ceiling, 'gram')}`;
    return fmt.unit(of, 'gram');
  };
  const parts = (energySplit(grams) ?? []).map((part) => ({
    ...part,
    name: part.key === 'carbs' && carbsLessFibre ? tLine('carbsLessFibre') : t(part.key),
    share: fmt.percent(part.percent / 100),
    color: MACRO_COLORS[part.key],
  }));

  return (
    <div ref={whole}>
      <div
        className={
          wide ? 'space-y-3' : `flex items-center gap-4${legend === 'under' ? ' flex-col' : ''}`
        }
      >
        {/* The ring says nothing the legend does not: the legend is what is read out, and the ring takes no focus
            either. Labels beside it take a box that grows with the text; with none the box is the ring's. */}
        <div
          className={wide ? 'relative h-64' : 'relative shrink-0'}
          style={wide ? undefined : { width: across, height: across }}
          aria-hidden="true"
        >
          <ResponsiveContainer width="100%" height="100%">
            <PieChart accessibilityLayer={false}>
              <Pie
                data={parts}
                dataKey="kcal"
                nameKey="name"
                innerRadius={hole}
                outerRadius={hole + band}
                paddingAngle={parts.length > 1 ? 2 : 0}
                stroke="none"
                rootTabIndex={-1}
                animationDuration={700}
                label={wide ? FloatingLabel : false}
                labelLine={false}
              >
                {parts.map((part) => (
                  <Cell key={part.key} fill={part.color} />
                ))}
              </Pie>
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div ref={words} className="flex flex-col items-center">
              <span className="text-2xl font-semibold tabular-nums">{fmt.number(kcal)}</span>
              <span className="text-xs text-muted-foreground">{t('kcal')}</span>
            </div>
          </div>
        </div>
        {wide ? (
          <ul className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm">
            {parts.map((part) => (
              <li key={part.key} className="flex items-center gap-2">
                <LegendDot color={part.color} />
                <span data-amount className="font-medium tabular-nums">
                  {amount(part.key, part.grams)}
                </span>
                <span className="text-muted-foreground">
                  {part.name}
                  {DOT}
                  {part.share}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="grid gap-3 text-sm">
            {parts.map((part) => (
              <li key={part.key} className="flex gap-2">
                {/* In the middle of the name's first line. */}
                <span className="flex h-4 items-center">
                  <LegendDot color={part.color} />
                </span>
                <span>
                  <span className="block text-xs text-muted-foreground">{part.name}</span>
                  <span data-amount className="whitespace-nowrap font-medium tabular-nums">
                    {amount(part.key, part.grams)}
                    <span className="font-normal text-muted-foreground">
                      {DOT}
                      {part.share}
                    </span>
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** The colour of a part, before its words. */
function LegendDot({ color }: { color: string }) {
  return (
    <span
      className="size-2.5 shrink-0 rounded-full"
      style={{ background: color }}
      aria-hidden="true"
    />
  );
}

/**
 * The label of a part, beside the ring: a short line out of the part, its
 * share of the energy and its name. It floats in after the ring is drawn, one
 * part after another.
 */
function FloatingLabel(props: PieLabelRenderProps) {
  const { cx, cy, midAngle, outerRadius, x, y, textAnchor, index, payload } =
    props as PieLabelRenderProps & {
      cx: number;
      cy: number;
      midAngle: number;
      outerRadius: number;
      payload: { share: string; name: string; color: string };
    };
  const cos = Math.cos(-midAngle * RADIAN);
  const sin = Math.sin(-midAngle * RADIAN);
  const from = { x: cx + (outerRadius + 3) * cos, y: cy + (outerRadius + 3) * sin };
  // The text keeps a little away from where the line ends.
  const textX = x + (textAnchor === 'start' ? 4 : textAnchor === 'end' ? -4 : 0);
  // A name of more than one word, "Węglowodany bez błonnika", goes under its first word: beside the ring there is
  // room for a word, and a label is no text that wraps.
  const [first, ...rest] = payload.name.split(' ');
  return (
    <g className="float-in" style={{ animationDelay: `${index * 90}ms` }}>
      <path
        d={`M${from.x},${from.y}L${x},${y}`}
        stroke={payload.color}
        strokeWidth={1.5}
        fill="none"
      />
      <circle cx={x} cy={y} r={2} fill={payload.color} />
      <text
        x={textX}
        y={y}
        textAnchor={textAnchor}
        className="fill-foreground text-sm font-semibold tabular-nums"
      >
        {payload.share}
        <tspan x={textX} dy="1.15em" className="fill-muted-foreground text-xs font-normal">
          {first}
        </tspan>
        {rest.length > 0 && (
          <tspan x={textX} dy="1.15em" className="fill-muted-foreground text-xs font-normal">
            {rest.join(' ')}
          </tspan>
        )}
      </text>
    </g>
  );
}
