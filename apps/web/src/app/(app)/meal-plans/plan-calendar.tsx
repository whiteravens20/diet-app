// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { dayAfter, type PlanCalendar as Calendar, type PlanCalendarDay } from '@diet-app/shared';
import { api } from '@/lib/api';
import { monthAfter, monthOf, weeksOf } from '@/lib/plan-dates';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { useErrorText } from '@/lib/use-error-text';
import { heldRuns } from '@/lib/held-runs';

/** How far each key moves among the days, in days. */
const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/**
 * The plans of a profile as a calendar: a month at a time, Monday first.
 * A day that a plan holds says what it holds, and choosing it opens its
 * plan; a day that none holds is where a new plan can begin. The month is one
 * request, whatever it holds.
 *
 * The days are a grid: one of them is in the order of the Tab key, and the
 * arrow keys move among them, into the next month and the one before.
 */
export function PlanCalendar({
  profileId,
  today,
  onOpen,
  onStart,
}: {
  profileId: string;
  /** The day it is for the reader. */
  today: string;
  /** A day that a plan holds was chosen. */
  onOpen: (planId: string, date: string) => void;
  /** A day that no plan holds was chosen. */
  onStart: (date: string) => void;
}) {
  const t = useTranslations('mealPlans.calendar');
  const fmt = useFormat();
  const title = useId();
  const marks = useId();
  // Whether the sentences that say what the marks mean are open.
  const [marksOpen, setMarksOpen] = useState(false);
  const [month, setMonth] = useState(() => monthOf(today));
  const weeks = useMemo(() => weeksOf(month), [month]);
  const from = weeks[0]![0]!;
  const to = weeks.at(-1)![6]!;

  const calendar = useQuery({
    // Among the plans of the profile, so that whatever changes a plan has the calendar read again.
    queryKey: ['meal-plans', profileId, 'calendar', from, to],
    queryFn: () =>
      api.get<Calendar>(`/meal-plans/calendar?${new URLSearchParams({ profileId, from, to })}`),
    // The month before stays while the next is on its way: its days are other days, drawn where these will be.
    placeholderData: keepPreviousData,
  });
  // A read that failed is said under the grid, which keeps its size, so that the page under it stays where it is.
  // A read again keeps the days the calendar holds of this month; with none of this month, the days are drawn
  // without what they hold and cannot be chosen, since a day that could not be read is not a day without a plan.
  // Nor is one still being read: until it is, a day the month before does not hold says its date alone and begins
  // nothing.
  const kept = calendar.data !== undefined && !calendar.isPlaceholderData;
  const unread = calendar.isError && !kept;
  const held = new Map((unread ? [] : (calendar.data?.days ?? [])).map((day) => [day.date, day]));
  const tCommon = useTranslations('common');
  const errorText = useErrorText();

  // The day the arrow keys are at. It is the one day of the grid in the order of the Tab key.
  const [at, setAt] = useState(today);
  const shown = from <= at && at <= to;
  const tabStop = shown ? at : monthOf(today) === month ? today : month;
  const cells = useRef(new Map<string, HTMLButtonElement>());
  // Set when a key moved the day: the focus follows it, into another month when it left this one.
  const follow = useRef(false);
  useEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    cells.current.get(at)?.focus();
  }, [at, month]);

  const leaf = (months: number): void => setMonth(monthAfter(month, months));
  const moveTo = (date: string, toItsMonth = date < from || date > to): void => {
    follow.current = true;
    setAt(date);
    if (toItsMonth) setMonth(monthOf(date));
  };
  const onKey = (date: string, weekday: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const step =
      STEPS[event.key] ??
      (event.key === 'Home'
        ? -weekday
        : event.key === 'End'
          ? 6 - weekday
          : event.key === 'PageUp'
            ? 'before'
            : event.key === 'PageDown'
              ? 'after'
              : null);
    if (step === null) return;
    event.preventDefault();
    if (typeof step === 'number') return moveTo(dayAfter(date, step));
    // A month back or on, to the same day of it, or to its last day where it is shorter. It shows
    // that month even where the grid of this one holds the day: the first week of a month ends in it.
    const first = monthAfter(date, step === 'before' ? -1 : 1);
    const last = dayAfter(monthAfter(first, 1), -1);
    const same = `${first.slice(0, 8)}${date.slice(8)}`;
    moveTo(same > last ? last : same, true);
  };

  /** What a day says to somebody who does not see its cell. */
  const spoken = (date: string, day: PlanCalendarDay | undefined): string => {
    const name = fmt.day(date);
    if (!day) return kept ? t('dayFree', { day: name }) : name;
    if (day.skipped) return t('daySkipped', { day: name, more: day.plans - 1 });
    return t('dayPlanned', {
      day: name,
      calories: day.calories,
      target: day.target,
      standing: day.offTarget ?? 'on',
      eaten: day.eaten.meals,
      of: day.eaten.of,
      more: day.plans - 1,
    });
  };

  return (
    // Its width decides how much a day's cell can hold, at any size of the text.
    <div className="@container space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id={title} aria-live="polite" className="text-base font-semibold tracking-tight">
          {fmt.month(month)}
        </h4>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t('previous')}
            onClick={() => leaf(-1)}
          >
            <ChevronLeft size={16} aria-hidden />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            unavailable={monthOf(today) === month}
            onClick={() => setMonth(monthOf(today))}
          >
            {t('thisMonth')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t('next')}
            onClick={() => leaf(1)}
          >
            <ChevronRight size={16} aria-hidden />
          </Button>
        </div>
      </div>

      {/* Under 360 px the grid takes most of its card's margin, which the screen's width caps, and closes up the days, so
          that a day of four-figure kilocalories stays inside its frame. */}
      <table
        role="grid"
        aria-labelledby={title}
        aria-busy={calendar.isFetching}
        className="w-full table-fixed border-separate border-spacing-1 max-[360px]:-mx-[min(1rem,4.5vw)] max-[360px]:w-[calc(100%+2*min(1rem,4.5vw))] max-[360px]:border-spacing-x-0.5"
      >
        <thead>
          <tr>
            {weeks[0]!.map((date) => (
              <th
                key={date}
                scope="col"
                className="pb-1 text-center text-xs font-medium text-muted-foreground"
              >
                {/* A column narrower than "niedz.", on a narrow screen or in large letters, shows its letter, and its short name is read. */}
                <abbr title={fmt.weekday(date, 'long')} className="no-underline">
                  <span aria-hidden className="@min-[17.5rem]:hidden">
                    {fmt.weekday(date, 'narrow')}
                  </span>
                  <span className="sr-only @min-[17.5rem]:not-sr-only">{fmt.weekday(date)}</span>
                </abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0]}>
              {week.map((date, weekday) => {
                const day = held.get(date);
                return (
                  <td key={date} className="relative p-0">
                    <button
                      type="button"
                      ref={(cell) => {
                        if (cell) cells.current.set(date, cell);
                        else cells.current.delete(date);
                      }}
                      tabIndex={date === tabStop ? 0 : -1}
                      disabled={unread}
                      aria-label={spoken(date, day)}
                      aria-current={date === today ? 'date' : undefined}
                      onClick={() => {
                        setAt(date);
                        if (day) onOpen(day.planId, date);
                        else if (kept) onStart(date);
                      }}
                      onKeyDown={onKey(date, weekday)}
                      className={cn(
                        'flex h-16 w-full flex-col items-start gap-0.5 rounded-md border p-1.5 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60',
                        // A day off its target is set apart by its frame and ground: they take no room from what it says.
                        day && day.offTarget && !day.skipped
                          ? 'border-warning/60 bg-warning/10 hover:bg-warning/15'
                          : day
                            ? 'border-primary/40 bg-primary/5 hover:bg-primary/10'
                            : 'border-border/60 hover:bg-muted',
                        // A day of the month before or after is told apart by its frame and a quieter colour that can still be read: a faded day could not.
                        monthOf(date) !== month && 'border-dashed text-muted-foreground',
                      )}
                    >
                      <span
                        className={cn(
                          'flex h-5 min-w-5 items-center justify-center rounded-full px-1 font-medium tabular-nums',
                          date === today && 'bg-primary text-primary-foreground',
                        )}
                      >
                        {Number(date.slice(8))}
                      </span>
                    </button>
                    {day && (
                      // What the day holds, drawn over its button below the date. The button shows the
                      // date alone, which its name holds, so what can be read on it is in its name; the
                      // name says all of this too. The same frame and padding as the button's, so the
                      // lines fall where they would inside it. A calendar too narrow for a day's figures,
                      // at a large zoom or text, shows the dates alone.
                      <span
                        aria-hidden
                        className={cn(
                          'pointer-events-none absolute inset-0 flex flex-col items-start gap-0.5 border border-transparent p-1.5 text-xs @max-[17rem]:hidden',
                          monthOf(date) !== month && 'text-muted-foreground',
                        )}
                      >
                        <span className="h-5 shrink-0" />
                        {day.skipped && (
                          <span className="text-muted-foreground">{t('skipped')}</span>
                        )}
                        {!day.skipped && (
                          <span
                            className={cn(
                              'tabular-nums',
                              day.offTarget && 'font-medium text-warning',
                            )}
                          >
                            {fmt.number(day.calories)}
                          </span>
                        )}
                        {(day.eaten.meals > 0 || day.plans > 1) && (
                          <span className="flex items-center gap-1 text-muted-foreground tabular-nums">
                            {day.eaten.meals > 0 && (
                              <span className="flex items-center gap-0.5">
                                <Check size={10} />
                                {day.eaten.meals}/{day.eaten.of}
                              </span>
                            )}
                            {/* A phone's cell has no room for it beside the meals eaten: the day's name says it. */}
                            {day.plans > 1 && (
                              <span className="hidden sm:inline">+{day.plans - 1}</span>
                            )}
                          </span>
                        )}
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {calendar.isError && (
        <p
          role="alert"
          className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground"
        >
          {errorText(calendar.error, tCommon('error'))}
          <button
            type="button"
            className="font-medium text-foreground underline underline-offset-2"
            onClick={() => void calendar.refetch()}
          >
            {tCommon('retry')}
          </button>
        </p>
      )}

      {/* The marks of a day in one row, each with its word; what they mean in full, in sentences, behind the question mark:
          a mark alone says it to nobody who does not already know. */}
      <div className="space-y-1 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="flex items-center gap-1">
            <span
              aria-hidden
              className="size-2.5 shrink-0 rounded-sm border border-primary/40 bg-primary/5"
            />
            {t('markPlan')}
          </span>
          <span className="flex items-center gap-1">
            <span
              aria-hidden
              className="size-2.5 shrink-0 rounded-sm border border-warning/60 bg-warning/10"
            />
            {t('markOff')}
          </span>
          <span className="flex items-center gap-1">
            <Check size={10} aria-hidden className="shrink-0" />
            {t('markEaten')}
          </span>
          {/* A phone's cell has no room for the other plans of a day: their mark is not there to explain. */}
          <span className="hidden items-center gap-1 sm:flex">
            <span aria-hidden className="tabular-nums">
              +1
            </span>
            {t('markMore')}
          </span>
          <button
            type="button"
            aria-expanded={marksOpen}
            aria-controls={marks}
            aria-label={t('marksHelp')}
            onClick={() => setMarksOpen(!marksOpen)}
            className="inline-flex size-6 items-center justify-center rounded-full border border-border font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            ?
          </button>
        </div>
        <ul id={marks} hidden={!marksOpen} className="space-y-0.5">
          <li>{t('legendDay')}</li>
          <li>{t('legendOff')}</li>
          <li>{t('legendEaten')}</li>
          <li className="hidden sm:list-item">{heldRuns(t('legendMore'))}</li>
          <li>{t('legendKeys')}</li>
        </ul>
      </div>
    </div>
  );
}
