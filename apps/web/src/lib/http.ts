// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * The one way the web application asks the API for anything.
 *
 * Three identities use it: an account (`api.ts`), the administrator
 * (`admin-api.ts`) and a reviewer (`review-api.ts`). They differ in the part
 * of the API they speak to and in what proves who asks, which each of them
 * hands in as `WhoAsks`. Everything else is the same for all three and lives
 * here: the headers every request carries, what a refusal is turned into,
 * and what an answer without a body means.
 */
import { DEFAULT_LOCALE, LOCALE_COOKIE } from './locale';

// Empty by default: requests go to a relative `/api/*` path on the web app's
// own origin, which Next.js proxies to the backend (see next.config.ts). Set
// NEXT_PUBLIC_API_URL only to bypass the proxy and call the API cross-origin.
const API_URL = process.env.NEXT_PUBLIC_API_URL ?? '';

/**
 * The cookies of a session go with requests to the application's own address
 * by themselves; an API at another address has to be told.
 */
const WITH_COOKIES: RequestCredentials = API_URL ? 'include' : 'same-origin';

/**
 * The header a change goes out under a key of its own in. A browser sends a request again by itself when its connection
 * breaks without an answer; the API knows the two for one by the key, and a glass of water is drunk once.
 */
export const KEY_HEADER = 'idempotency-key';

/** A key for a change, of 128 random bits. Not `randomUUID`, which a page over plain http does not have. */
export const newKey = (): string => crypto.getRandomValues(new Uint32Array(4)).join('-');

/** For how long a change that nothing answered is taken for the same one when it is asked for again. */
const SAME_CHANGE_MS = 120_000;

/** How the addresses end of what is only read, but by POST, for what it asks with is a form. */
const READ_BY_POST = /\/(preview|calories|variations)$/;

/**
 * The changes nothing answered, by what they asked, each with the key it went out under and the part of the application
 * it is of. It may have been made all the same, and whoever presses again means that one: it goes out under the same
 * key. Not for long, and not once another change of that part was answered: the page shows by then how things stand
 * there, and the same asked again is a second glass, or a tick set, taken away and set anew.
 */
const unanswered = new Map<string, { part: string; key: string; until: number }>();

/** The address of a path of the API, as `fetch` takes it. */
const apiUrl = (path: string): string => `${API_URL}/api${path}`;

export interface ApiErrorIssue {
  path: string;
  message: string;
}

/** A request that failed: refused by the API, or never answered. */
export class ApiClientError extends Error {
  constructor(
    /** HTTP status, or 0 when the request never reached the server. */
    public readonly status: number,
    /** The API's code for the refusal; `NETWORK` when nothing answered, `ERROR` when the answer named none. */
    public readonly code: string,
    /** What the API said, in English: for a log, and for a code this version has no words for. */
    message: string,
    /** Field-level validation problems, when the API reported any. */
    public readonly issues?: ApiErrorIssue[],
    /** How long the server asks to wait before the next try, in seconds, when it said so. */
    public readonly retryAfterSeconds?: number,
    /** What the refusal was about, in fields that depend on its code. */
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

/**
 * Whether the API answered the request that failed with `error`. Where nothing did, or a proxy in its place, it may have
 * been carried out all the same.
 */
export const wasAnswered = (error: unknown): boolean =>
  !(error instanceof ApiClientError && (error.code === 'NETWORK' || error.code === 'ERROR'));

/**
 * How long to wait after a request that was held up, as the server said, or
 * null when it was not held up or did not say. Sign-in is held up for as long
 * as a quarter of an hour, the administrator's for half a minute at first:
 * "try again in a moment" would be wrong for either. Seconds up to a minute
 * and a half, whole minutes beyond.
 */
export function waitOf(
  status: number,
  retryAfterSeconds: number | undefined,
): { unit: 'seconds' | 'minutes'; count: number } | null {
  if (status !== 429 || retryAfterSeconds === undefined) return null;
  return retryAfterSeconds > 90
    ? { unit: 'minutes', count: Math.ceil(retryAfterSeconds / 60) }
    : { unit: 'seconds', count: Math.ceil(retryAfterSeconds) };
}

/** `Retry-After` in seconds, as the API writes it; a date or nothing at all is no number. */
function retryAfterOf(res: Response): number | undefined {
  const seconds = Number(res.headers.get('retry-after'));
  return seconds > 0 ? seconds : undefined;
}

/**
 * The language the application is shown in. The cookie is the source of
 * truth (the language switcher writes it, and a first visit does); it is read
 * at every request, so a change in one tab is picked up by the next request
 * of another.
 */
function appLocale(): string {
  if (typeof document === 'undefined') return DEFAULT_LOCALE;
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${LOCALE_COOKIE}=([^;]+)`));
  return match ? decodeURIComponent(match[1]!) : DEFAULT_LOCALE;
}

/**
 * The day it is for the user, as `2026-03-01`: by the clock and the time zone
 * of the browser, not in UTC, where late in the evening it is already
 * tomorrow or still yesterday.
 */
export function localDate(now = new Date()): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** What proves who asks: the part in which the three identities differ. */
export interface WhoAsks {
  /** Put what proves it into the request, before it is sent. A cookie needs nothing here: the browser sends it. */
  sign?(headers: Headers): Promise<void>;
  /**
   * Told that the API answered 401, with the code of the refusal when it
   * named one. True when the proof was renewed and the request is worth
   * sending once more.
   */
  renewed?(code: string | undefined): Promise<boolean>;
}

export interface ApiClient {
  /** Any request, as `fetch` takes it; the other methods are this one with the method and the body filled in. */
  request<T>(path: string, init?: RequestInit): Promise<T>;
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown, headers?: Record<string, string>): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  delete<T>(path: string, body?: unknown): Promise<T>;
  /** An answer that is a file and not JSON. */
  download(path: string): Promise<Blob>;
}

interface Refusal {
  error?: string;
  message?: string;
  issues?: ApiErrorIssue[];
  details?: Record<string, unknown>;
}

const json = (body: unknown): string | undefined =>
  body === undefined || body === null ? undefined : JSON.stringify(body);

/** What an answer holds; nothing for one without a body (204, 202, or anything that wrote no JSON). */
async function fromJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** A client for the part of the API under `base` (`''`, `/admin`, `/review`), asking as `who`. */
export function apiClient(base: string, who: WhoAsks = {}): ApiClient {
  /** Send a request and hand back what `read` makes of the answer when it is no refusal; a refusal is thrown. */
  async function ask<T>(
    path: string,
    init: RequestInit,
    read: (res: Response) => Promise<T>,
    again = true,
  ): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('content-type', 'application/json');
    // Which plan is under way and which days have passed goes by the user's day.
    headers.set('x-client-date', localDate());
    // The language the API words its answers in: the application's, not the browser's.
    if (!headers.has('accept-language')) headers.set('accept-language', appLocale());
    await who.sign?.(headers);
    const change =
      init.method && init.method !== 'GET'
        ? JSON.stringify([init.method, base, path, init.body])
        : '';
    const before = unanswered.get(change);
    const key = before && before.until > Date.now() ? before.key : change && newKey();
    if (key) headers.set(KEY_HEADER, key);
    // `/inventory/…` and `/inventory?…` are of one part. What is only read is of none but its own: a form works its
    // figures out anew by itself when its reader comes back to the page.
    const part = READ_BY_POST.test(path) ? change : base + path.split(/[/?]/, 2)[1];
    const answered = (yes: boolean): void => {
      if (!key) return;
      if (!yes) unanswered.set(change, { part, key, until: Date.now() + SAME_CHANGE_MS });
      else for (const [asked, one] of unanswered) if (one.part === part) unanswered.delete(asked);
    };

    let res: Response;
    try {
      res = await fetch(apiUrl(`${base}${path}`), { ...init, headers, credentials: WITH_COOKIES });
      if (res.ok) {
        const answer = await read(res);
        answered(true);
        return answer;
      }
    } catch {
      // No answer, or one that broke off: server down, DNS, CORS, a network that went away.
      answered(false);
      throw new ApiClientError(0, 'NETWORK', 'Nothing answered.');
    }

    const body = (await res.json().catch(() => ({}))) as Refusal;
    if (res.status === 401 && again && who.renewed && (await who.renewed(body.error)))
      return ask(path, init, read, false);
    // The API names every refusal of its own. One without a name is a proxy's that waited no longer: the API may be at
    // work still.
    answered(body.error !== undefined);
    throw new ApiClientError(
      res.status,
      body.error ?? 'ERROR',
      body.message ?? res.statusText,
      body.issues,
      retryAfterOf(res),
      body.details,
    );
  }

  const request = <T>(path: string, init: RequestInit = {}): Promise<T> =>
    ask<T>(path, init, fromJson);

  return {
    request,
    get: (path) => request(path),
    post: (path, body, headers) => request(path, { method: 'POST', body: json(body), headers }),
    put: (path, body) => request(path, { method: 'PUT', body: json(body) }),
    patch: (path, body) => request(path, { method: 'PATCH', body: json(body) }),
    delete: (path, body) => request(path, { method: 'DELETE', body: json(body) }),
    download: (path) => ask(path, {}, (res) => res.blob()),
  };
}
