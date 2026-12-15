// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * Minimal `Cookie:` header parser — handles `a=1; b=2; name=...`
 * and percent-decodes the value. Avoids the `cookie-parser` middleware
 * dependency for the few cookies the API reads.
 */
export function readCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    if (k !== name) continue;
    const v = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(v);
    } catch {
      return v;
    }
  }
  return undefined;
}

/**
 * The name a cookie of a session goes by on the instance at `appUrl`. Over https it is `__Host-` and the name: a
 * browser keeps such a cookie only as this origin set it, sent over TLS alone and for every path, and never in the place
 * of one that another host of the domain, or a page over plain http, set. Over http (development, an instance for tests)
 * the name alone.
 */
export function hostCookieName(name: string, appUrl: string): string {
  return appUrl.startsWith('https://') ? `__Host-${name}` : name;
}

/**
 * What takes away a cookie of a session that still goes by the name it had before `hostCookieName` (`name` at `path`)
 * when a request to an instance over https brings one: the `Set-Cookie` that ends it, or nothing. Such a cookie is
 * never read; the browser signs in once more.
 */
export function earlierCookieTakenAway(
  brought: string | undefined,
  name: string,
  path: string,
  appUrl: string,
): string[] {
  if (!appUrl.startsWith('https://') || readCookie(brought, name) === undefined) return [];
  return [`${name}=; Path=${path}; HttpOnly; SameSite=Strict; Secure; Max-Age=0`];
}
