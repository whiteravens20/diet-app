// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ReactNode } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../messages/en.json';
import pl from '../../messages/pl.json';
import PrivacyPage from './privacy/page';
import { Providers, usePalette } from './providers';
import TermsPage from './terms/page';

vi.mock('next/navigation', () => ({
  usePathname: () => '/privacy',
  useRouter: () => ({ refresh: () => undefined }),
}));
// The operator's files are read by the server, and `lib/terms.test.ts` is about that.
vi.mock('@/lib/terms', () => ({
  termsFor: () => ({
    lang: 'en',
    html: '<h1>Terms of the instance</h1><h2 id="who">Who runs it</h2><p>Somebody.</p>',
    outline: [{ id: 'who', title: 'Who runs it' }],
  }),
}));

beforeEach(() => {
  // The language is chosen already: without that a first visit loads the page anew in the reader's.
  document.cookie = 'NEXT_LOCALE=en; Path=/';
});

const shown = (page: ReactNode, locale: 'en' | 'pl' = 'en') =>
  render(
    <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : pl}>
      <Providers initialPalette="default">{page}</Providers>
    </NextIntlClientProvider>,
  );

describe('the page of what the application keeps', () => {
  it.each(['en', 'pl'] as const)(
    'has every part under its heading, with something said in each, in the language %s',
    (locale) => {
      const { privacy } = locale === 'en' ? en : pl;
      shown(<PrivacyPage />, locale);

      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(privacy.title);
      const parts = ['account', 'kept', 'out', 'browser', 'phone'] as const;
      expect(screen.getAllByRole('heading', { level: 2 }).map((one) => one.textContent)).toEqual(
        parts.map((part) => privacy[part].title),
      );
      for (const part of parts) {
        const lines = within(
          screen.getByRole('region', { name: privacy[part].title }),
        ).getAllByRole('listitem');
        expect(lines.length).toBeGreaterThan(0);
        for (const line of lines) expect(line).not.toBeEmptyDOMElement();
      }
    },
  );

  it('leads to the terms, which say the rest', () => {
    shown(<PrivacyPage />);

    expect(within(screen.getByRole('article')).getByRole('link')).toHaveAttribute('href', '/terms');
  });
});

describe('the page of the terms', () => {
  it('has the operator’s own under a table of what is in them, and the application’s own notice after', () => {
    shown(<TermsPage />);

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Terms of the instance');
    const contents = within(screen.getByRole('navigation', { name: en.terms.toc }));
    expect(
      contents.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Who runs it', '#who'],
      [en.terms.software.title, expect.stringMatching(/^#./)],
    ]);
    // Each of them leads to a place on the page.
    for (const link of contents.getAllByRole('link'))
      expect(document.querySelector(link.getAttribute('href')!)).not.toBeNull();
  });
});

describe('the palette of the pages', () => {
  function Picker() {
    const { palette, setPalette } = usePalette();
    return (
      <button type="button" onClick={() => setPalette('ocean')}>
        {palette}
      </button>
    );
  }

  it('is on the page at once when another is chosen, and in the cookie the server reads', async () => {
    shown(<Picker />);

    await userEvent.click(screen.getByRole('button', { name: 'default' }));

    expect(screen.getByRole('button', { name: 'ocean' })).toBeInTheDocument();
    expect(document.documentElement.dataset.palette).toBe('ocean');
    expect(document.cookie).toContain('=ocean');
  });

  it('is the usual one, which nothing changes, outside the pages’ own providers', async () => {
    render(<Picker />);

    await userEvent.click(screen.getByRole('button', { name: 'default' }));

    expect(screen.getByRole('button', { name: 'default' })).toBeInTheDocument();
  });
});
