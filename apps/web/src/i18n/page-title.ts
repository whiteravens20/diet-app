// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { DOT } from '@/lib/figure-line';

/** A heading as the name of a page: without the full stop or the dots it may end with. */
export const asTitle = (heading: string): string => heading.replace(/[.…]$/u, '');

/**
 * What the browser's tab calls a page: the page's own heading, by its key in the
 * catalogue, in the language of the page, and the application's name after it.
 * A screen reader says the title as the page takes the place of another. Only
 * the server names a page, so one that runs in the browser is named by a
 * `layout.tsx` beside it.
 */
export const titled = (heading: string) => async (): Promise<Metadata> => {
  const t = await getTranslations();
  // Whole, not by a template of the root layout: the title of a layout in between ends that for the pages under it.
  return { title: `${asTitle(t(heading))}${DOT}${t('common.appName')}` };
};

/** The layout of a page that has one for its title alone. */
export function JustThePage({ children }: { children: ReactNode }): ReactNode {
  return children;
}
