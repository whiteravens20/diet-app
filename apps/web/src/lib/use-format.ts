// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { useFormatter, useLocale } from 'next-intl';
import { useMemo } from 'react';
import { holdLetters } from './held-letters';

/** The units a number is shown with, as `Intl` names them. */
type Unit =
  'gram' | 'kilogram' | 'pound' | 'milliliter' | 'liter' | 'minute' | 'kilobyte' | 'megabyte';

export interface Format {
  /** A calendar day with its weekday and without its year: "Mon, Jan 5", "pon., 5 sty". */
  day(day: string): string;
  /** A calendar day in full: "Jan 5, 2026", "5 sty 2026". */
  date(day: string): string;
  /** A calendar day at its shortest, for an axis: "Jan 5", "5 sty". */
  dayShort(day: string): string;
  /** A calendar day by its day and its month in words, as a sentence names it: "January 5", "5 stycznia". */
  dayMonth(day: string): string;
  /** The month a calendar day lies in, with its year: "January 2026", "styczeń 2026". */
  month(day: string): string;
  /**
   * The weekday of a calendar day: short ("Mon", "pon."), in full ("Monday", "poniedziałek"), or its one letter
   * ("M", "P"), which two days may share.
   */
  weekday(day: string, form?: 'short' | 'long' | 'narrow'): string;
  /** From one calendar day to another: "Jan 5 – 11, 2026", "5–11 sty 2026". */
  dates(from: string, to: string): string;
  /** A moment, by the reader's clock: "Jan 5, 2026, 2:03 PM", "5 sty 2026, 14:03". */
  moment(iso: string): string;
  /** The day a moment fell on, by the reader's clock: "Jan 5, 2026". */
  dayOf(iso: string): string;
  /** The time of a moment, by the reader's clock: "2:03 PM", "14:03". */
  time(iso: string): string;
  /** A whole hour of any day, as a clock says it: "8:00 PM", "20:00". */
  hour(hour: number): string;
  /** A number with at most `digits` decimals, its thousands not set apart: "2150", "79.5"; "79,5". */
  number(value: number, digits?: number): string;
  /** A number with exactly `digits` decimals: "1.20", "1,20". */
  fixed(value: number, digits: number): string;
  /** A whole number that always says which way it goes: "+120", "-80", "+0", "+2150". */
  signed(value: number): string;
  /** A number with its unit: "79.5 kg", "15 min"; "79,5 kg". */
  unit(value: number, unit: Unit, digits?: number): string;
  /** A share as a percentage: 0.42 is "42%", "42%". */
  percent(share: number): string;
  /** Several things named one after another: "rice, oats and tofu", "ryż, owies i tofu"; in Polish held as `text` holds. */
  list(items: readonly string[]): string;
  /** A text from the data (a title, a name, a description, a step) as a screen shows it: in Polish its words of one letter held to the next ("Pierś z kurczaka"). */
  text(text: string): string;
}

/**
 * A calendar day (`2026-03-01`) is the same day wherever it is read: it is
 * made into a moment in UTC and formatted in UTC, so that no time zone moves
 * it to the day before.
 */
const utcDay = (day: string): Date => new Date(`${day.slice(0, 10)}T00:00:00Z`);

/** The time zone the reader lives in: the browser's. The application knows no other. */
export const readersZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A negative number with the minus sign, as print sets it, where Intl writes a hyphen: "−2", not "-2". */
const minus = (text: string): string => text.replace('-', '\u2212');

/** A date with the number of its day held to its month, "5 sty", "Jan 5", so that no line breaks between the two. */
const heldDay = (date: string): string =>
  date.replace(/([\d\p{L}]\.?) (?=\p{L}|\d{1,2}(?!\d))/gu, '$1\u00a0');

/**
 * Dates, numbers and units as the language of the application writes them.
 * Everything a screen shows of these goes through here: not through the
 * browser's own language, which may be another one, and not as the API
 * spelt it.
 *
 * A moment is shown by the reader's clock. The provider above would give
 * the server's time zone, which is right for nobody who reads this at home.
 * That clock is the browser's: `moment` and `dayOf` are for what is rendered
 * there. A page the server renders can use everything else.
 */
export function useFormat(): Format {
  const format = useFormatter();
  const locale = useLocale();
  return useMemo(
    () => ({
      day: (day) =>
        heldDay(
          format.dateTime(utcDay(day), {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
            timeZone: 'UTC',
          }),
        ),
      date: (day) =>
        heldDay(format.dateTime(utcDay(day), { dateStyle: 'medium', timeZone: 'UTC' })),
      dayShort: (day) =>
        heldDay(format.dateTime(utcDay(day), { day: 'numeric', month: 'short', timeZone: 'UTC' })),
      dayMonth: (day) =>
        heldDay(format.dateTime(utcDay(day), { day: 'numeric', month: 'long', timeZone: 'UTC' })),
      month: (day) =>
        format.dateTime(utcDay(day), { month: 'long', year: 'numeric', timeZone: 'UTC' }),
      weekday: (day, form = 'short') =>
        format.dateTime(utcDay(day), { weekday: form, timeZone: 'UTC' }),
      dates: (from, to) =>
        heldDay(
          format.dateTimeRange(utcDay(from), utcDay(to), { dateStyle: 'medium', timeZone: 'UTC' }),
        ),
      moment: (iso) =>
        heldDay(
          format.dateTime(new Date(iso), {
            dateStyle: 'medium',
            timeStyle: 'short',
            timeZone: readersZone(),
          }),
        ),
      dayOf: (iso) =>
        heldDay(format.dateTime(new Date(iso), { dateStyle: 'medium', timeZone: readersZone() })),
      time: (iso) =>
        format.dateTime(new Date(iso), { timeStyle: 'short', timeZone: readersZone() }),
      hour: (hour) =>
        format.dateTime(Date.UTC(2026, 0, 1, hour), { timeStyle: 'short', timeZone: 'UTC' }),
      number: (value, digits = 0) =>
        minus(format.number(value, { useGrouping: false, maximumFractionDigits: digits })),
      fixed: (value, digits) =>
        minus(
          format.number(value, {
            useGrouping: false,
            minimumFractionDigits: digits,
            maximumFractionDigits: digits,
          }),
        ),
      signed: (value) =>
        minus(
          format.number(value, {
            useGrouping: false,
            signDisplay: 'always',
            maximumFractionDigits: 0,
          }),
        ),
      unit: (value, unit, digits = 0) =>
        minus(
          format.number(value, {
            useGrouping: false,
            style: 'unit',
            unit,
            unitDisplay: 'short',
            maximumFractionDigits: digits,
          }),
        )
          // Millilitres are "ml" in every language the application ships, as its texts and the phone
          // write them: the English of Intl writes "mL".
          .replace('mL', 'ml')
          // The number held to its unit, so that no line ends on it: Intl puts a plain space between.
          .replaceAll(' ', '\u00a0'),
      percent: (share) =>
        minus(
          format.number(share, { useGrouping: false, style: 'percent', maximumFractionDigits: 0 }),
        ),
      // The joining "i" of Polish is a word of one letter too: the list is held as a whole.
      list: (items) => holdLetters(format.list([...items], { type: 'conjunction' }), locale),
      text: (text) => holdLetters(text, locale),
    }),
    [format, locale],
  );
}
