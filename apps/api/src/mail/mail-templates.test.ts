// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { describe, expect, it } from 'vitest';
import { LOCALES } from '@diet-app/shared';
import {
  emailChangedEmail,
  emailChangeEmail,
  emailChangeRequestedEmail,
  emailVerificationEmail,
  partOf,
  passwordChangedEmail,
  passwordChecksHeldEmail,
  passwordResetEmail,
  newRecoveryCodesEmail,
  recoveryCodeUsedEmail,
  secondFactorFailedEmail,
  secondFactorOffEmail,
  secondFactorOnEmail,
  signInsHeldEmail,
  type RenderedEmail,
} from './mail-templates.js';

const LINK = 'https://diet.example/reset?token=a-token_1';
const NEW_ADDRESS = 'ewa.kowalska@new.example';

/** Every mail the application sends, in the language asked for. */
const MAILS: Record<string, (locale: 'en' | 'pl') => RenderedEmail> = {
  'a new password': (locale) => passwordResetEmail[locale]({ link: LINK }),
  'an address to confirm': (locale) =>
    emailVerificationEmail[locale]({ link: LINK, unlocksAi: false }),
  'an address to confirm, which lets the account use the AI': (locale) =>
    emailVerificationEmail[locale]({ link: LINK, unlocksAi: true }),
  'a new address to confirm': (locale) => emailChangeEmail[locale]({ link: LINK }),
  'a password that was changed': (locale) => passwordChangedEmail[locale]({}),
  'a change of address that was asked for': (locale) =>
    emailChangeRequestedEmail[locale]({ newAddress: NEW_ADDRESS }),
  'an address that was changed': (locale) => emailChangedEmail[locale]({ newAddress: NEW_ADDRESS }),
  'the second step switched on': (locale) => secondFactorOnEmail[locale]({}),
  'the second step switched off by the holder': (locale) =>
    secondFactorOffEmail[locale]({ by: 'holder' }),
  'the second step switched off by the operator': (locale) =>
    secondFactorOffEmail[locale]({ by: 'operator' }),
  'a recovery code that was used': (locale) => recoveryCodeUsedEmail[locale]({ left: 7 }),
  'recovery codes made anew': (locale) => newRecoveryCodesEmail[locale]({}),
  'sign-ins that are held': (locale) => signInsHeldEmail[locale]({}),
  'wrong passwords in the settings': (locale) => passwordChecksHeldEmail[locale]({}),
  'wrong codes of the second step': (locale) => secondFactorFailedEmail[locale]({}),
};
const WITH_A_LINK = [
  'a new password',
  'an address to confirm',
  'an address to confirm, which lets the account use the AI',
  'a new address to confirm',
];
/** A letter no English word of these mails has. */
const POLISH = /[ąćęłńóśźż]/i;
/** The words of a mail, from its text or from its HTML. */
const words = (text: string): string =>
  text
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

describe.each(Object.entries(MAILS))('the mail about %s', (what, mail) => {
  it.each(LOCALES)('is whole in %s: a subject, a text and the same as HTML', (locale) => {
    const { subject, text, html } = mail(locale);

    expect(subject).toContain('Diet App');
    expect(POLISH.test(subject + text)).toBe(locale === 'pl');
    // Whoever reads the HTML reads what the text says, the address of its link apart.
    for (const paragraph of text.split('\n\n')) {
      const said = paragraph.split('\n').filter((line) => line !== LINK);
      if (WITH_A_LINK.includes(what) && said.length === 1 && paragraph.includes(LINK)) {
        // "Open this link to choose …" stands beside a link with words of its own in the HTML.
        expect(html).toContain(`href="${LINK}"`);
        continue;
      }
      expect(words(html)).toContain(words(said.join(' ')));
    }
    // Nothing in it is empty: no paragraph, and no link without words.
    const paragraphs = html.split('</p>').slice(0, -1).map(words);
    expect(paragraphs.length).toBeGreaterThan(1);
    for (const paragraph of [...paragraphs, ...text.split('\n\n')])
      expect(paragraph.trim().length).toBeGreaterThan(5);
    for (const missing of ['undefined', 'null', '[object', '${']) {
      expect(text).not.toContain(missing);
      expect(html).not.toContain(missing);
    }
  });

  it('says another thing in each language', () => {
    expect(mail('en').subject).not.toBe(mail('pl').subject);
    expect(mail('en').text).not.toBe(mail('pl').text);
  });
});

describe('a mail with a link', () => {
  it.each(WITH_A_LINK.flatMap((what) => LOCALES.map((locale) => [what, locale] as const)))(
    'carries it whole, once as text and once to press: %s, in %s',
    (what, locale) => {
      const { text, html } = MAILS[what]!(locale);

      expect(text.split('\n')).toContain(LINK);
      expect(html.split(`href="${LINK}"`)).toHaveLength(2);
      // It says for how long the link works, and what to do when somebody else asked for it.
      expect(text).toMatch(locale === 'en' ? /expires in 1 hour/ : /wygasa po 1 godzinie/);
      expect(text).toMatch(locale === 'en' ? /ignore this email/ : /zignoruj tę wiadomość/);
    },
  );

  it.each(LOCALES)('says what confirming an address gives on this instance, in %s', (locale) => {
    const plain = emailVerificationEmail[locale]({ link: LINK, unlocksAi: false }).text;
    const unlocking = emailVerificationEmail[locale]({ link: LINK, unlocksAi: true }).text;

    expect(plain).not.toMatch(/\bAI\b/);
    expect(unlocking).toMatch(/\bAI\b/);
  });
});

describe('a mail to the address an account leaves', () => {
  it.each(LOCALES)('shows the new one in part alone, in %s', (locale) => {
    for (const build of [emailChangeRequestedEmail, emailChangedEmail]) {
      const { subject, text, html } = build[locale]({ newAddress: NEW_ADDRESS });

      expect(text).toContain('e•••@new.example');
      expect(html).toContain('e•••@new.example');
      expect(subject + text + html).not.toContain('kowalska');
    }
  });

  it('takes the domain from the last @ of an address that has two', () => {
    expect(partOf('"a@b"@example.org')).toBe('"•••@example.org');
  });
});

describe('a mail about the second step', () => {
  it.each(LOCALES)('says who switched it off, in %s', (locale) => {
    const holder = secondFactorOffEmail[locale]({ by: 'holder' });
    const operator = secondFactorOffEmail[locale]({ by: 'operator' });
    const word = locale === 'en' ? 'The operator of your instance' : 'Operator instancji';

    expect(operator.text).toContain(word);
    expect(holder.text).not.toContain(word);
  });

  it.each(LOCALES)('says how many recovery codes are left, none among them, in %s', (locale) => {
    expect(recoveryCodeUsedEmail[locale]({ left: 7 }).text).toContain(': 7.');
    expect(recoveryCodeUsedEmail[locale]({ left: 0 }).html).toContain(': 0.');
  });
});
