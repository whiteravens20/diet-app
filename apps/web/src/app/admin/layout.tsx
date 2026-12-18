// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { MessagesFor } from '@/i18n/messages-for';
import { heldRuns } from '@/lib/held-runs';

/** Plain shell for the admin panel — no app sidebar, no user identity. */
export default function AdminLayout({ children }: { children: ReactNode }) {
  const t = useTranslations('admin');
  return (
    <MessagesFor part="admin">
      <div className="mx-auto w-full max-w-5xl flex-1 px-[min(1.5rem,6.7vw)] py-10">
        <header className="@container mb-8">
          <h1 className="text-2xl font-semibold tracking-tight @max-[14rem]:text-xl">
            {heldRuns(t('title'))}
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">{t('subhead')}</p>
        </header>
        {children}
      </div>
    </MessagesFor>
  );
}
