// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useTranslations } from 'next-intl';
import { useLayoutEffect, useRef, useState } from 'react';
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

/** The ring's hole at the usual size of text and its band, over a line of legend and with the legend beside it. */
const OVER_A_LINE = { hole: 58, band: 26 };
const BESIDE = { hole: 50, band: 22 };
/** The room kept between the band and the words in the hole. */
const CLEAR = 6;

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
  const [wide, setWide] = useState(false);
  const [needed, setNeeded] = useState(0);
  // The words' corners on a circle inside the band: the hole as wide as the diagonal of their block, and a little
  // more, which a large text makes the ring grow by.
  useLayoutEffect(() => {
    const card = whole.current;
    const block = words.current;
    if (!card || !block) return;
    const fit = () => {
      const { width, height } = block.getBoundingClientRect();
      setNeeded(Math.ceil(Math.hypot(width, height) / 2) + CLEAR);
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      setWide(card.clientWidth >= LINE_FROM * rem);
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(card);
    observer.observe(block);
    return () => observer.disconnect();
  }, []);
  const ring = wide ? OVER_A_LINE : BESIDE;
  const hole = Math.max(ring.hole, needed);
  // As wide as the ring and the hair its edge is drawn with.
  const across = 2 * (hole + ring.band) + 2;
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
    <div ref={whole} className="@container">
      <div
        className={
          wide
            ? 'space-y-3'
            : 'flex flex-col items-center gap-4 @[17.5rem]:flex-row @[17.5rem]:gap-5'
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
                outerRadius={hole + ring.band}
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
                <span className="font-medium tabular-nums">{amount(part.key, part.grams)}</span>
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
              <li key={part.key} className="flex gap-2.5">
                {/* In the middle of the name's first line. */}
                <span className="flex h-4 items-center">
                  <LegendDot color={part.color} />
                </span>
                <span>
                  <span className="block text-xs text-muted-foreground">{part.name}</span>
                  <span className="whitespace-nowrap font-medium tabular-nums">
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
