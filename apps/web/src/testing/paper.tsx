// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ReactElement, ReactNode } from 'react';

/**
 * What @react-pdf draws a document with, as elements of a page: what a document says can be read in a test then, which
 * no test can in the file itself. Take the library's place with `vi.mock('@react-pdf/renderer', () => import('@/testing/paper'))`.
 */

interface Drawn {
  children?: ReactNode;
  style?: unknown;
  wrap?: boolean;
  title?: string;
}

/** The styles of a part, by the names the document gives them: `StyleSheet.create` leaves each with its own. */
const named = (style: unknown): string =>
  [style]
    .flat(3)
    .map((one) => (one as { named?: string } | undefined)?.named)
    .filter(Boolean)
    .join(' ');

export const StyleSheet = {
  create: <Styles extends Record<string, object>>(styles: Styles): Styles =>
    Object.fromEntries(
      Object.entries(styles).map(([name, style]) => [name, { ...style, named: name }]),
    ) as Styles,
};

export const Document = ({ children, title }: Drawn) => (
  <article aria-label={title}>{children}</article>
);
export const Page = ({ children, style }: Drawn) => (
  <section data-style={named(style)}>{children}</section>
);
export const View = ({ children, style, wrap }: Drawn) => (
  <div data-style={named(style)} data-whole={wrap === false || undefined}>
    {children}
  </div>
);
export const Image = () => <span role="img" />;
export const Font = {
  register: () => undefined,
  registerHyphenationCallback: () => undefined,
};

/** How many pages the document came to: a text that says its page is drawn as on the last of them. */
export const pages = { total: 1 };

export const Text = ({
  children,
  style,
  render,
}: Drawn & { render?: (at: { pageNumber: number; totalPages: number }) => ReactNode }) => (
  <span data-style={named(style)}>
    {render ? render({ pageNumber: pages.total, totalPages: pages.total }) : children}
  </span>
);

/** The documents that were made into files, in turn. */
export const made: ReactElement[] = [];

export const pdf = (document: ReactElement) => ({
  toBlob: () => Promise.resolve(new Blob([`document ${made.push(document)}`])),
});
