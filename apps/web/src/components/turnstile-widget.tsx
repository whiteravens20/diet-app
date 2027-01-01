// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

/**
 * Cloudflare Turnstile widget. Loads the Turnstile script once, renders an
 * explicit widget into a ref'd div, and hands tokens back via `onToken`
 * (`null` when the token expires / errors so the form can re-disable submit).
 *
 * Only mounted when the server reports Turnstile enabled + a site key (see
 * `useConfig`), so `siteKey` is always present here.
 */

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js';

interface TurnstileApi {
  render: (
    el: HTMLElement,
    opts: {
      sitekey: string;
      callback: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
      theme?: 'auto' | 'light' | 'dark';
    },
  ) => string;
  remove: (id: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/** Loads the Turnstile script once: resolves when `window.turnstile` exists, and fails where it comes to nothing. */
function loadScript(): Promise<void> {
  if (typeof window === 'undefined' || window.turnstile) return Promise.resolve();
  const onItsWay = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
  const script = onItsWay ?? document.createElement('script');
  const loaded = new Promise<void>((resolve, reject) => {
    const failed = () => {
      // Out of the page, so that whoever asks next fetches it again and does not wait for this one.
      script.remove();
      reject(new Error('turnstile script failed'));
    };
    // A content blocker may answer with an empty file, which loads and brings nothing with it.
    script.addEventListener('load', () => (window.turnstile ? resolve() : failed()));
    script.addEventListener('error', failed);
  });
  if (!onItsWay) {
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    document.head.appendChild(script);
  }
  return loaded;
}

export function TurnstileWidget({
  siteKey,
  onToken,
}: {
  siteKey: string;
  onToken: (token: string | null) => void;
}) {
  const t = useTranslations('auth');
  const tCommon = useTranslations('common');
  const place = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  /** The script did not come, or came empty: a content blocker, a filter of names, an outage. */
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Keep the latest onToken without re-rendering the widget when the parent
  // re-renders (a fresh callback identity would otherwise re-init the widget).
  const onTokenRef = useRef(onToken);
  useEffect(() => {
    onTokenRef.current = onToken;
  });

  useEffect(() => {
    let widgetId: string | undefined;
    let cancelled = false;
    const render = () => {
      if (cancelled || !container.current || !window.turnstile) return;
      widgetId = window.turnstile.render(container.current, {
        sitekey: siteKey,
        callback: (token) => onTokenRef.current(token),
        'expired-callback': () => onTokenRef.current(null),
        'error-callback': () => onTokenRef.current(null),
        theme: 'auto',
      });
    };
    loadScript().then(render, () => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [siteKey, attempt]);

  return (
    <div ref={place} tabIndex={-1} className="outline-none">
      <div ref={container} className="flex justify-center" />
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {t('checkNotLoaded')}{' '}
          <button
            type="button"
            className="font-medium underline underline-offset-2"
            onClick={() => {
              setFailed(false);
              setAttempt((count) => count + 1);
              // The button goes with what it stands in: the focus stays here, at what comes of the press.
              place.current?.focus();
            }}
          >
            {tCommon('retry')}
          </button>
        </p>
      )}
    </div>
  );
}
