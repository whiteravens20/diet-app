// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from 'next-intl/server';
import type { ReactNode } from 'react';
import { messagesOf, type Part } from './client-namespaces';

/** The texts a group of routes reads in the browser, for what it holds (see `CLIENT_NAMESPACES`). */
export async function MessagesFor({
  part,
  children,
}: {
  part: Exclude<Part, 'root'>;
  children: ReactNode;
}) {
  return (
    <NextIntlClientProvider messages={messagesOf(await getMessages(), part)}>
      {children}
    </NextIntlClientProvider>
  );
}
