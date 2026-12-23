// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import { useFormat, type Format } from './use-format';

function Shown({ what }: { what: (format: Format) => string }) {
  return <p>{what(useFormat())}</p>;
}

/** What somebody reading `locale` sees. The provider is given a time zone of its own, as the server gives it one. */
function shown(
  what: (format: Format) => string,
  locale: 'en' | 'pl' = 'en',
  { raw = false }: { raw?: boolean } = {},
): string {
  const { unmount } = render(
    <NextIntlClientProvider locale={locale} messages={{}} timeZone="Asia/Tokyo">
      <Shown what={what} />
    </NextIntlClientProvider>,
  );
  const text = screen.getByRole('paragraph').textContent ?? '';
  unmount();
  // A language may put a space that does not break before a time's part of the day, or between a
  // number and its unit: read as a plain one, unless the test is about that space.
  return raw ? text : text.replace(/[\u00a0\u202f\u2009]/g, ' ');
}

describe('dates, numbers and units, as the language of the application writes them', () => {
  const machineZone = process.env.TZ;

  afterEach(() => {
    process.env.TZ = machineZone;
  });

  it('writes a calendar day as that day, whatever the time zone of the reader or of the server', () => {
    for (const zone of ['UTC', 'America/Los_Angeles', 'Pacific/Auckland']) {
      process.env.TZ = zone;

      expect(shown((f) => f.day('2026-01-05'))).toBe('Mon, Jan 5');
      expect(shown((f) => f.date('2026-01-05'))).toBe('Jan 5, 2026');
      expect(shown((f) => f.dayShort('2026-01-05'))).toBe('Jan 5');
      expect(shown((f) => f.dayMonth('2026-01-05'))).toBe('January 5');
      expect(shown((f) => f.dates('2026-01-05', '2026-01-11'))).toBe('Jan 5 – 11, 2026');
    }
    expect(shown((f) => f.day('2026-01-05'), 'pl')).toBe('pon., 5 sty');
    expect(shown((f) => f.date('2026-01-05'), 'pl')).toBe('5 sty 2026');
    expect(shown((f) => f.dates('2026-01-05', '2026-01-11'), 'pl')).toBe('5–11 sty 2026');
  });

  it.each([
    ['en', 'Jan\u00a05', 'January\u00a05', 'Dec\u00a029, 2025', 'Jan\u00a04, 2026'],
    ['pl', '5\u00a0sty', '5\u00a0stycznia', '29\u00a0gru 2025', '4\u00a0sty 2026'],
  ] as const)(
    "holds the number of a day to its month in %s, and lets a line break before the date's other parts",
    (locale, short, long, from, to) => {
      const raw = (what: (format: Format) => string) => shown(what, locale, { raw: true });

      expect(raw((f) => f.dayShort('2026-01-05'))).toBe(short);
      expect(raw((f) => f.dayMonth('2026-01-05'))).toBe(long);
      expect(raw((f) => f.day('2026-01-05'))).toMatch(new RegExp(`^\\S+ ${short}$`, 'u'));
      expect(raw((f) => f.date('2026-01-05'))).toMatch(new RegExp(`^${short},? 2026$`, 'u'));
      expect(raw((f) => f.dayOf('2026-01-05T12:00:00Z'))).toMatch(
        new RegExp(`^${short},? 2026$`, 'u'),
      );
      expect(raw((f) => f.moment('2026-01-05T12:00:00Z'))).toMatch(
        new RegExp(`^${short},? 2026, `, 'u'),
      );
      const dates = raw((f) => f.dates('2025-12-29', '2026-01-04'));
      expect(dates.startsWith(from), dates).toBe(true);
      expect(dates.endsWith(to), dates).toBe(true);
      expect(raw((f) => f.month('2026-01-05'))).toMatch(/^\S+ 2026$/u);
    },
  );

  it('names the month and the weekday of a calendar day, whatever the time zone', () => {
    for (const zone of ['UTC', 'America/Los_Angeles', 'Pacific/Auckland']) {
      process.env.TZ = zone;

      expect(shown((f) => f.month('2026-01-01'))).toBe('January 2026');
      expect(shown((f) => f.weekday('2026-01-05'))).toBe('Mon');
    }
    expect(shown((f) => f.month('2026-01-31'), 'pl')).toBe('styczeń 2026');
    expect(shown((f) => f.weekday('2026-01-05'), 'pl')).toBe('pon.');
    expect(shown((f) => f.weekday('2026-01-05', 'long'))).toBe('Monday');
    expect(shown((f) => f.weekday('2026-01-05', 'long'), 'pl')).toBe('poniedziałek');
    expect(shown((f) => f.weekday('2026-01-05', 'narrow'))).toBe('M');
    expect(shown((f) => f.weekday('2026-01-11', 'narrow'), 'pl')).toBe('N');
  });

  it("writes a moment by the clock of the reader, not by the server's", () => {
    const moment = '2026-01-05T23:30:00.000Z';

    process.env.TZ = 'Europe/Warsaw';
    expect(shown((f) => f.moment(moment), 'pl')).toBe('6 sty 2026, 00:30');
    expect(shown((f) => f.dayOf(moment), 'pl')).toBe('6 sty 2026');
    expect(shown((f) => f.time(moment), 'pl')).toBe('00:30');

    process.env.TZ = 'America/New_York';
    expect(shown((f) => f.moment(moment))).toBe('Jan 5, 2026, 6:30 PM');
    expect(shown((f) => f.dayOf(moment))).toBe('Jan 5, 2026');
    expect(shown((f) => f.time(moment))).toBe('6:30 PM');
  });

  it('says a whole hour of any day as a clock of the language does, whatever the time zone', () => {
    expect(shown((f) => f.hour(20), 'pl')).toBe('20:00');
    expect(shown((f) => f.hour(20))).toBe('8:00 PM');
    expect(shown((f) => f.hour(18))).toBe('6:00 PM');
  });

  it('writes a number with the decimal sign of the language, and nothing between its thousands', () => {
    expect(shown((f) => f.number(2150))).toBe('2150');
    expect(shown((f) => f.number(2150), 'pl')).toBe('2150');
    expect(shown((f) => f.number(12150), 'pl')).toBe('12150');
    expect(shown((f) => f.number(1234567.5, 1))).toBe('1234567.5');
    expect(shown((f) => f.fixed(12150.5, 2), 'pl')).toBe('12150,50');
    expect(shown((f) => f.signed(12150))).toBe('+12150');
    expect(shown((f) => f.unit(12150, 'gram'), 'pl')).toBe('12150 g');
    expect(shown((f) => f.percent(12.5))).toBe('1250%');
    expect(shown((f) => f.number(79.46, 1))).toBe('79.5');
    expect(shown((f) => f.number(79.46, 1), 'pl')).toBe('79,5');
    expect(shown((f) => f.number(80, 1), 'pl')).toBe('80');
    expect(shown((f) => f.fixed(1.2, 2), 'pl')).toBe('1,20');
    expect(shown((f) => `${f.signed(120)} ${f.signed(-80)} ${f.signed(0)}`)).toBe(
      '+120 \u221280 +0',
    );
    expect(shown((f) => f.percent(0.42), 'pl')).toBe('42%');
  });

  it('writes a negative number with the minus sign in every format, as print does', () => {
    expect(shown((f) => f.number(-5))).toBe('\u22125');
    expect(shown((f) => f.number(-1.25, 2), 'pl')).toBe('\u22121,25');
    expect(shown((f) => f.fixed(-1.5, 1), 'pl')).toBe('\u22121,5');
    expect(shown((f) => f.signed(-80), 'pl')).toBe('\u221280');
    expect(shown((f) => f.unit(-250, 'milliliter'))).toBe('\u2212250 ml');
    expect(shown((f) => f.percent(-0.1))).toBe('\u221210%');
  });

  it('writes a number with its unit, held to it by a no-break space', () => {
    expect(shown((f) => f.unit(79.5, 'kilogram', 1), 'en', { raw: true })).toBe('79.5\u00a0kg');
    expect(shown((f) => f.unit(79.5, 'kilogram', 1), 'pl', { raw: true })).toBe('79,5\u00a0kg');
    expect(shown((f) => f.unit(215, 'gram'), 'pl', { raw: true })).toBe('215\u00a0g');
    expect(shown((f) => f.unit(15, 'minute'), 'en', { raw: true })).toBe('15\u00a0min');
    expect(shown((f) => f.unit(12.34, 'kilobyte', 1), 'pl', { raw: true })).toBe('12,3\u00a0kB');
  });

  it.each(['en', 'pl'] as const)(
    'never parts a number from its unit in %s, whatever unit the application writes',
    (locale) => {
      const units = [
        'gram',
        'kilogram',
        'pound',
        'liter',
        'milliliter',
        'minute',
        'kilobyte',
        'megabyte',
      ] as const;
      for (const unit of units) {
        const text = shown((f) => f.unit(187.4, unit, 1), locale, { raw: true });
        expect(text, unit).not.toMatch(/ /);
        expect(text, unit).toMatch(/\d\u00a0\S/);
      }
    },
  );

  it('names several things one after another the way the language joins them', () => {
    expect(shown((f) => f.list(['rice', 'oats', 'tofu']))).toBe('rice, oats, and tofu');
    expect(shown((f) => f.list(['ryż', 'owies', 'tofu']), 'pl')).toBe('ryż, owies i tofu');
    expect(shown((f) => f.list(['rice', 'oats']))).toBe('rice and oats');
    expect(shown((f) => f.list(['rice']))).toBe('rice');
  });

  it('holds the Polish joining "i" to the name after it, and the names\' own words of one letter', () => {
    expect(shown((f) => f.list(['Tofu', 'Szpinak', 'Cebula']), 'pl', { raw: true })).toBe(
      'Tofu, Szpinak i\u00a0Cebula',
    );
    expect(shown((f) => f.list(['Ryż', 'Pierś z kurczaka']), 'pl', { raw: true })).toBe(
      'Ryż i\u00a0Pierś z\u00a0kurczaka',
    );
    expect(shown((f) => f.list(['rice', 'a pear']), 'en', { raw: true })).toBe('rice and a pear');
  });

  it('shows a text from the data with its Polish words of one letter held to the next', () => {
    expect(
      shown((f) => f.text('Kasza jaglana z tofu i pieczarkami z patelni'), 'pl', { raw: true }),
    ).toBe('Kasza jaglana z\u00a0tofu i\u00a0pieczarkami z\u00a0patelni');
    expect(shown((f) => f.text('A bowl of oats'), 'en', { raw: true })).toBe('A bowl of oats');
  });
});
