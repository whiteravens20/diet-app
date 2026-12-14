// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { MessagesFor } from '@/i18n/messages-for';

/**
 * Standalone shell for the reviewer interface — public route, no app
 * sidebar, no user identity. Admin's `(app)` layout group requires the user
 * JWT which an invited reviewer does not have.
 */
export default function ReviewLayout({ children }: { children: ReactNode }) {
  const t = useTranslations('review');
  return (
    <MessagesFor part="review">
      <div className="mx-auto w-full max-w-5xl flex-1 px-6 py-10">
        <header className="mb-8">
          <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
          <p className="mt-1 text-xs text-muted-foreground">{t('subhead')}</p>
        </header>
        {children}
      </div>
    </MessagesFor>
  );
}
