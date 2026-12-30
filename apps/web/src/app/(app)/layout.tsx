// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ReactNode } from 'react';
import { AccountPreferences } from '@/components/account-preferences';
import { FootPlace } from '@/components/foot-place';
import { LazyConfirmEmailNotice } from '@/components/lazy-confirm-email-notice';
import { NotificationToast } from '@/components/notification-toast';
import { SessionGate } from '@/components/session-gate';
import { Sidebar } from '@/components/sidebar';
import { SkipLink } from '@/components/skip-link';
import { MessagesFor } from '@/i18n/messages-for';

/**
 * The shell of a signed-in account: its navigation, and the page. Beside each
 * other on a wide screen; on a narrow one the navigation is a bar over the
 * page. The page waits for the session (see `SessionGate`), and then takes on
 * the account's language, theme and palette. An address that is not
 * confirmed is said at the bottom of the screen, over it what a change came to,
 * and a notification that comes in at its top, over whichever page is open.
 */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <MessagesFor part="app">
      <div className="flex flex-1 flex-col md:flex-row">
        <SkipLink to="content" />
        <Sidebar />
        <main
          id="content"
          tabIndex={-1}
          className="min-w-0 flex-1 overflow-y-auto px-[min(1rem,4.5vw)] py-6 focus:outline-none md:px-8 md:py-10"
        >
          <SessionGate>
            <AccountPreferences />
            {children}
            {/* After the page: it stands over the bottom of the screen, and the room it keeps grows the page at its end. */}
            <LazyConfirmEmailNotice />
            <FootPlace />
          </SessionGate>
        </main>
        <NotificationToast />
      </div>
    </MessagesFor>
  );
}
