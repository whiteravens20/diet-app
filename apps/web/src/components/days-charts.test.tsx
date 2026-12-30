// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { cloneElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { PlanOverview, WaterDay, WeightDay } from '@diet-app/shared';
import { plain } from '@/testing/spaces';
import en from '../../messages/en.json';
import pl from '../../messages/pl.json';
import { PlanDaysChart } from './plan-days-chart';
import { WaterDaysChart } from './water-days-chart';
import { WeightChart } from './weight-chart';

// A chart is as wide as what it stands in, and the DOM the tests run in lays nothing out: it is given a width here, and
// draws the rest itself.
vi.mock('recharts', async (actual) => ({
  ...(await actual<typeof import('recharts')>()),
  ResponsiveContainer: ({
    children,
    height,
  }: {
    children: ReactElement<{ width: number; height: number }>;
    height: number;
  }) => cloneElement(children, { width: 700, height }),
}));

const shown = (chart: ReactElement, locale: 'en' | 'pl' = 'en') =>
  render(
    <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : pl}>
      {chart}
    </NextIntlClientProvider>,
  ).container;

/** What stands along an axis, in the order it is drawn in: the chart draws it a moment after itself. */
async function ticks(chart: HTMLElement, axis: 'xAxis' | 'yAxis'): Promise<string[]> {
  const drawn = () =>
    chart.querySelectorAll(`.recharts-${axis}-tick-labels .recharts-cartesian-axis-tick-value`);
  await waitFor(() => expect(drawn().length).toBeGreaterThan(1));
  return [...drawn()].map((tick) => plain(tick.textContent ?? ''));
}

/** What comes up where the pointer stands over the chart, at a share of its width: the figures of that day. */
async function pointedAt(chart: HTMLElement, share: number): Promise<string> {
  await ticks(chart, 'xAxis');
  const said = () => plain(chart.querySelector('.recharts-default-tooltip')?.textContent ?? '');
  fireEvent.mouseMove(chart.querySelector('.recharts-wrapper')!, {
    clientX: 700 * share,
    clientY: 60,
  });
  await waitFor(() => expect(said()).not.toBe(''));
  return said();
}

const bars = (chart: HTMLElement) => chart.querySelectorAll('.recharts-bar-rectangle path');

describe('the days of a plan side by side', () => {
  const day = (date: string, calories: number, target: number, skipped = false) =>
    ({ date, calories, target, skipped }) as PlanOverview['days'][number];
  const days = [
    day('2026-01-05', 1980, 2000),
    day('2026-01-06', 0, 2000, true),
    day('2026-01-07', 2240, 2100),
  ];

  it('are named by their dates and their energy, in the language of the application', async () => {
    const english = shown(<PlanDaysChart days={days} />);
    expect(await ticks(english, 'xAxis')).toEqual(['Jan 5', 'Jan 6', 'Jan 7']);

    const polish = shown(<PlanDaysChart days={days} />, 'pl');
    expect(await ticks(polish, 'xAxis')).toEqual(['5 sty', '6 sty', '7 sty']);
    // No space among the thousands, as everywhere in the application.
    expect((await ticks(polish, 'yAxis')).at(-1)).toMatch(/^\d{4}$/);
  });

  it('leave a gap where a day is skipped: it holds nothing and aims at nothing', async () => {
    const chart = shown(<PlanDaysChart days={days} />);

    await ticks(chart, 'xAxis');
    expect(chart.querySelectorAll('.recharts-bar-rectangle')).toHaveLength(2);
    // The line of the target begins anew after the gap.
    const target = chart.querySelector('.recharts-line path')!.getAttribute('d')!;
    expect(target.match(/M/g)).toHaveLength(2);
  });

  it('say what a day holds and what it aims at, where the pointer stands over it', async () => {
    const said = await pointedAt(shown(<PlanDaysChart days={days} />), 0.25);

    expect(said).toContain('Mon, Jan 5');
    expect(said).toContain("Day's total : 1980 kcal");
    expect(said).toContain('Target : 2000 kcal');
  });

  it('take no focus: whoever does not see them has the table beside them', () => {
    expect(shown(<PlanDaysChart days={days} />).querySelector('[tabindex="0"]')).toBeNull();
  });
});

describe('the days of water side by side', () => {
  const days: WaterDay['days'] = [
    { day: '2026-01-05', ml: 2500 },
    { day: '2026-01-06', ml: 900 },
    { day: '2026-01-07', ml: 2000 },
  ];

  it('have a tick over each that reached the target, a line at it, and the shown one darker', async () => {
    const chart = shown(
      <WaterDaysChart days={days} target={2000} shown="2026-01-06" height={120} />,
    );

    expect(await ticks(chart, 'xAxis')).toEqual(['Jan 5', 'Jan 6', 'Jan 7']);
    expect(chart.querySelectorAll('[data-reached]')).toHaveLength(2);
    expect(chart.querySelectorAll('.recharts-reference-line')).toHaveLength(1);
    expect([...bars(chart)].map((bar) => bar.getAttribute('fill-opacity'))).toEqual([
      '0.5',
      '1',
      '0.5',
    ]);
  });

  it('have neither where the profile has no target', async () => {
    const chart = shown(
      <WaterDaysChart days={days} target={null} shown="2026-01-07" height={120} />,
    );

    await ticks(chart, 'xAxis');
    expect(bars(chart)).toHaveLength(3);
    expect(chart.querySelector('[data-reached]')).toBeNull();
    expect(chart.querySelector('.recharts-reference-line')).toBeNull();
  });

  it('are hidden from whoever is told them in words beside', () => {
    const chart = shown(
      <WaterDaysChart days={days} target={null} shown="2026-01-07" height={120} />,
    );

    expect(chart.firstElementChild).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('the weights of a profile over time', () => {
  const points: WeightDay[] = [
    { date: '2026-01-05', kg: 92.4, mean: 92.4 },
    { date: '2026-01-06', kg: 91.6, mean: 92 },
  ];

  it('are said with the mean of their week, in the unit the account reads them in', async () => {
    const kilograms = await pointedAt(
      shown(<WeightChart points={points} target={null} unit="kg" />),
      0.95,
    );
    expect(kilograms).toContain('Jan 6, 2026');
    expect(kilograms).toContain(`${en.weightCard.seriesEntry} : 91.6 kg`);
    expect(kilograms).toContain(`${en.weightCard.seriesMa7} : 92 kg`);

    const pounds = await pointedAt(
      shown(<WeightChart points={points} target={null} unit="lb" />),
      0.95,
    );
    expect(pounds).toContain('91.6 lb');
  });

  it('have a line at the weight worked towards, inside the axis, and none where there is none', async () => {
    const chart = shown(
      <WeightChart points={points} target={{ value: 85, label: 'Target 85 kg' }} unit="kg" />,
    );
    expect(screen.getByText('Target 85 kg')).toBeInTheDocument();
    const scale = (await ticks(chart, 'yAxis')).map(Number);
    expect(Math.min(...scale)).toBeLessThan(85);
    expect(Math.max(...scale)).toBeGreaterThan(92.4);

    const without = shown(<WeightChart points={points} target={null} unit="kg" />);
    expect(without.querySelector('.recharts-reference-line')).toBeNull();
  });
});
