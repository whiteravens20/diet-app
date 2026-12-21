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

/** The narrowest ring that has room for a label beside it on either side; a narrower one leaves it to the legend. */
const LABELS_FROM_WIDTH = 400;

const RADIAN = Math.PI / 180;

/** The ring's hole at the usual size of text, its band, and the room kept between the band and the words in the hole. */
const HOLE = 58;
const BAND = 26;
const CLEAR = 6;
/** The room above and below a ring with no labels beside it, the same at any size of text. */
const AROUND = 44;

/**
 * The split of a day's energy between protein, fat and carbohydrate, as a
 * ring with the day's calories in its middle. Once the ring is drawn a label
 * floats out beside each part, where there is room for it, and a legend under
 * the ring gives each part's grams and share. A file of its own, so that the
 * charting library is fetched when a ring is shown and is no part of the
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
  const [wide, setWide] = useState(false);
  const words = useRef<HTMLDivElement>(null);
  const [hole, setHole] = useState(HOLE);
  // The words' corners on a circle inside the band: the hole as wide as the diagonal of their block, and a little
  // more, which a large text makes the ring grow by.
  useLayoutEffect(() => {
    const block = words.current;
    if (!block) return;
    const fit = () => {
      const { width, height } = block.getBoundingClientRect();
      setHole(Math.max(HOLE, Math.ceil(Math.hypot(width, height) / 2) + CLEAR));
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(block);
    return () => observer.disconnect();
  }, []);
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
    <div className="space-y-3">
      {/* The ring says nothing the legend does not: the legend is what is read out, and the ring takes no focus either.
          Labels beside it take a box that grows with the text; with none the box is the ring's, which a large text
          does not leave standing in empty room. */}
      <div
        className={wide ? 'relative h-64' : 'relative'}
        style={wide ? undefined : { height: 2 * (hole + BAND + AROUND) }}
        aria-hidden="true"
      >
        <ResponsiveContainer
          width="100%"
          height="100%"
          onResize={(width) => setWide(width >= LABELS_FROM_WIDTH)}
        >
          <PieChart accessibilityLayer={false}>
            <Pie
              data={parts}
              dataKey="kcal"
              nameKey="name"
              innerRadius={hole}
              outerRadius={hole + BAND}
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
      <ul className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm">
        {parts.map((part) => (
          <li key={part.key} className="flex items-center gap-2">
            <span
              className="size-2.5 shrink-0 rounded-full"
              style={{ background: part.color }}
              aria-hidden="true"
            />
            <span className="font-medium tabular-nums">{amount(part.key, part.grams)}</span>
            <span className="text-muted-foreground">
              {part.name}
              {DOT}
              {part.share}
            </span>
          </li>
        ))}
      </ul>
    </div>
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
