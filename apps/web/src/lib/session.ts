// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The session of this browser.
 *
 * The refresh token is in a cookie the API set, which no script can read. The
 * access token is here, in the memory of the page, and nowhere else: closing
 * the page forgets it, and a page that is loaded gets a new one with one
 * request (`refresh`). A second cookie that holds no secret, the marker, says
 * whether there is a session to refresh at all.
 *
 * Tabs share one session. Only one of them refreshes at a time (the Web
 * Locks API), and what it gets it tells the others over a broadcast channel,
 * as it tells them when the session is signed out of, or replaced by another.
 */
import type { AuthResponse } from '@diet-app/shared';
import { KEY_HEADER, newKey } from './http';
import { isAccountPage, signInPath } from './return-path';

/**
 * Everything the application keeps in a browser's storage, by whose it is.
 *
 * An account's keys belong to the session that wrote them. They go when it ends in this browser (signed out, the
 * account deleted, a new address, the session refused, or replaced by another), and a page loaded without a session
 * finds none: the next person at this browser finds nothing of the last one. The panels' keys are the
 * administrator's and a reviewer's, who sign in apart from any account, and an account's sign-out leaves them.
 */
export const ACCOUNT_KEYS = {
  /** The account that put the notice of an unconfirmed address aside, and until when. */
  confirmEmailLater: 'diet-app.confirm-email.later',
  /** The notifications already shown at the bottom of the screen. */
  notificationsSaid: 'diet-app.notifications.said',
  /** That the note on turning the water card off was closed. */
  waterNoteClosed: 'water-card-note-closed',
  /** That the amounts of a shopping list's rows counted in pieces are typed in grams. */
  countedInGrams: 'diet-app.shopping.counted-in-grams',
  /** The key of a refresh of the session that was not answered yet. */
  refreshAsked: 'diet-app.session.asked',
} as const;

export const PANEL_KEYS = {
  /** The name the administrator's queue records decisions under. */
  reviewSignature: 'admin.reviewSignature',
  /** That a reviewer wants the keys of the review page on. */
  reviewKeys: 'diet-app.review.keys',
} as const;

/** Removes every key of an account from this browser. */
export function forgetAccountKeys(): void {
  try {
    for (const key of Object.values(ACCOUNT_KEYS)) localStorage.removeItem(key);
  } catch {
    // A browser that refuses its storage kept nothing in it either.
  }
}

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? '';
const MARKER_COOKIE = 'diet_session';
const CHANNEL = 'diet-app.session';
const LOCK = 'diet-app.session.refresh';

type Message =
  | { type: 'token'; accessToken: string; sessionId: string }
  | { type: 'signed-out' }
  | { type: 'replaced' };

let accessToken: string | null = null;
let sessionId: string | null = null;
let refreshing: Promise<boolean> | null = null;
/** The last try at a new access token got no answer about the session: the server was busy, away, or would not take the request. */
let unreachable = false;
const listeners = new Set<() => void>();
const changed = (): void => listeners.forEach((listener) => listener());

const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
channel?.addEventListener('message', (event: MessageEvent<Message>) => {
  if (event.data.type === 'token') {
    accessToken = event.data.accessToken;
    sessionId = event.data.sessionId;
    changed();
  } else if (event.data.type === 'replaced') {
    // Another tab signed the browser in to a session in the place of this
    // one, perhaps of another account: the page is loaded anew with it. The
    // cookies are the new session's, and stay.
    accessToken = null;
    sessionId = null;
    session.load(`${window.location.pathname}${window.location.search}`);
  } else {
    forgotten();
    session.leave();
  }
});

// A version before this one kept both tokens where every script of the page
// could read them. Whatever it left there is removed.
if (typeof localStorage !== 'undefined') {
  localStorage.removeItem('diet-app.access');
  localStorage.removeItem('diet-app.refresh');
}

function forgotten(): void {
  accessToken = null;
  sessionId = null;
  unreachable = false;
  forgetAccountKeys();
  // The marker is ours to drop; the refresh cookie is the API's, and is dead with the session.
  if (typeof document !== 'undefined')
    document.cookie = `${MARKER_COOKIE}=; Max-Age=0; Path=/; SameSite=Strict`;
  changed();
}

function adopt(answer: AuthResponse): void {
  accessToken = answer.tokens.accessToken;
  sessionId = answer.sessionId;
  unreachable = false;
  channel?.postMessage({ type: 'token', accessToken, sessionId } satisfies Message);
  changed();
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The address of a page of the application: put together on its own origin,
 * so that it names a page here whatever `path` holds. A path can come from
 * the address the visitor was sent (`next`), and one that begins `//host`,
 * or with a scheme, would otherwise be another site to the browser.
 */
const here = (path: string): string => `${window.location.origin}/${path.replace(/^[/\\]+/, '')}`;

/**
 * A request that acts on the session cookie. It is finished by the browser
 * even when the page that sent it is gone (`keepalive`): the answer to a
 * refresh holds the next cookie, and a page that is loaded again in that
 * moment would otherwise go on with a cookie the server has used up, and
 * lose the session.
 */
const onTheCookie = (path: string, headers?: Record<string, string>): Promise<Response> =>
  fetch(`${API_URL}/api/auth/${path}`, {
    method: 'POST',
    credentials: API_URL ? 'include' : 'same-origin',
    keepalive: true,
    headers,
  });

/**
 * A refresh, sent under one key until it is answered with the next cookie. Where its answer was lost the server has used
 * the cookie up all the same, and the cookie shown again would pass for a stolen one: by the key the server knows the
 * request it has answered, and answers it again. Kept in the browser's storage, for the page that is loaded anew in
 * between.
 */
async function askForNext(): Promise<Response> {
  const ask = (key: string) => onTheCookie('refresh', { [KEY_HEADER]: key });
  let key = newKey();
  try {
    key = localStorage.getItem(ACCOUNT_KEYS.refreshAsked) ?? key;
    localStorage.setItem(ACCOUNT_KEYS.refreshAsked, key);
  } catch {
    // A browser that refuses its storage asks under another key each time.
    return ask(key);
  }
  const res = await ask(key);
  if (res.ok) localStorage.removeItem(ACCOUNT_KEYS.refreshAsked);
  return res;
}

/** How long to wait before asking again after another request used the cookie: its answer is still on its way. */
const AFTER_ANOTHER_REQUEST_MS = [300, 700, 1500];

/** One turn at getting the next access token. True when the session goes on with a token to use. */
async function refreshOnce(before: string | null): Promise<boolean> {
  for (let attempt = 0; attempt <= AFTER_ANOTHER_REQUEST_MS.length; attempt += 1) {
    // Another tab refreshed while this one waited its turn, and said so.
    if (accessToken && accessToken !== before) return true;
    let res: Response;
    let answer: AuthResponse | undefined;
    try {
      res = await askForNext();
      if (res.ok) answer = (await res.json()) as AuthResponse;
    } catch {
      return notReached();
    }
    if (answer) {
      adopt(answer);
      return true;
    }
    // Another request of this browser used the cookie a moment ago: a tab, or
    // the page this one was before it was loaded again. What that request
    // was given is on its way: to this page from the tab, or into the cookie.
    if (res.status === 409 && attempt < AFTER_ANOTHER_REQUEST_MS.length) {
      await wait(AFTER_ANOTHER_REQUEST_MS[attempt]!);
      continue;
    }
    // Only a refused session ends it. "Too many requests" or a server that
    // is down says nothing about the session: it is kept, and the next
    // request tries again.
    if (res.status !== 401) return notReached();
    forgotten();
    channel?.postMessage({ type: 'signed-out' } satisfies Message);
    session.leave();
    return false;
  }
  return Boolean(accessToken && accessToken !== before) || notReached();
}

/** No answer about the session this time: it stays, and whoever watches is told that it could not be reached. */
function notReached(): false {
  unreachable = true;
  changed();
  return false;
}

export const session = {
  /** The access token to send with a request, when the page has one. */
  get accessToken(): string | null {
    return accessToken;
  },

  /**
   * True when the last try at a new access token said nothing about the
   * session: it is still the browser's, and it could not be reached. It
   * stays so until a try gets through, or the session ends.
   */
  get unreachable(): boolean {
    return unreachable;
  },

  /** Which of the account's sessions this is, once the page has a token. */
  get id(): string | null {
    return sessionId;
  },

  /** True when the browser holds a session, as far as a script can tell: by the marker cookie. */
  exists(): boolean {
    return (
      typeof document !== 'undefined' && /(?:^|;\s*)diet_session=1(?:;|$)/.test(document.cookie)
    );
  },

  /** The session that an answer to a sign-in or a registration began. */
  begin(answer: AuthResponse): void {
    adopt(answer);
  },

  /**
   * Get the next access token. Whoever asks while a request is on its way
   * waits for that one, and only one tab asks at a time.
   */
  refresh(): Promise<boolean> {
    if (refreshing) return refreshing;
    const before = accessToken;
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
    const run = (): Promise<boolean> => refreshOnce(before);
    refreshing = (locks ? (locks.request(LOCK, run) as Promise<boolean>) : run()).finally(() => {
      refreshing = null;
    });
    return refreshing;
  },

  /** The session has ended on the server (a new address): forget it here and in the other tabs. */
  forget(): void {
    forgotten();
    channel?.postMessage({ type: 'signed-out' } satisfies Message);
  },

  /**
   * Load a page of the application anew, in the place of this one. An
   * account is entered and left this way, never by a move inside the page:
   * what the page held in memory (answers of the API, pages the router kept)
   * belongs to whoever was signed in then, and goes with it. The page that is
   * left is not one to come back to with the Back button.
   */
  load(path: string): void {
    window.location.replace(here(path));
  },

  /**
   * The browser was just signed in to a session in the place of the one it
   * had (from the application): the other tabs load their pages anew with
   * it, and this one goes on at `to`.
   */
  replaced(to: string): void {
    accessToken = null;
    sessionId = null;
    forgetAccountKeys();
    channel?.postMessage({ type: 'replaced' } satisfies Message);
    session.load(to);
  },

  /**
   * The session has ended by the reader's own doing (signed out, a new
   * password, the account deleted): forget it here and in the other tabs,
   * and go on at `to`.
   */
  end(to: string): void {
    session.forget();
    session.load(to);
  },

  /** Sign out: the session ends on the server, here and in the other tabs, and the sign-in page is next. */
  async signOut(): Promise<void> {
    await onTheCookie('logout').catch(() => undefined);
    session.end('/login');
  },

  /**
   * Where a page of an account goes when its session has ended under it: the
   * sign-in page, which brings the reader back afterwards. Loaded anew, so
   * that nothing the page had loaded stays on screen. A page anybody can
   * open stays: it has nothing of the account to lose.
   */
  leave(): void {
    if (typeof window === 'undefined') return;
    const page = `${window.location.pathname}${window.location.search}`;
    if (isAccountPage(page)) session.load(signInPath(page));
  },

  /** Be told when the session begins, goes on with another token, or ends. */
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

// A page loaded without a session finds nothing an account kept in this
// browser: a session that ran out while no page was open is gone too.
if (typeof document !== 'undefined' && !session.exists()) forgetAccountKeys();
