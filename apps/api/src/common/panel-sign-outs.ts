// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { Prisma } from '@prisma/client';

type Db = Pick<Prisma.TransactionClient, 'panelSignOut'>;

/** A session of a panel as its token names it: its id (`jti`), and when the token runs out. */
export interface PanelSession {
  id: string;
  until: Date;
}

/**
 * The sessions of the panels (the administrator's, a reviewer's) that were signed out of before their cookies ran out
 * (`PanelSignOut`). A copy of the cookie taken before the sign-out is refused after it, while another session of the
 * same role goes on; "end every session" ends them all by its own way (the epoch).
 */
export async function isSignedOut(db: Db, sessionId: string): Promise<boolean> {
  return (await db.panelSignOut.count({ where: { sessionId } })) > 0;
}

/** Note that `session` was signed out of: it is refused until its token would have run out. */
export async function noteSignOut(db: Db, session: PanelSession): Promise<void> {
  await db.panelSignOut.upsert({
    where: { sessionId: session.id },
    create: { sessionId: session.id, until: session.until },
    update: {},
  });
}

/** Remove the sign-outs of tokens that have run out by `now`. Returns how many were removed. */
export async function pruneSignOuts(db: Db, now = new Date()): Promise<number> {
  return (await db.panelSignOut.deleteMany({ where: { until: { lt: now } } })).count;
}

/** The session a token's claims name, or null for a token that names none (made before sessions had an id). */
export function panelSessionOf(claims: { jti?: unknown; exp?: unknown }): PanelSession | null {
  return typeof claims.jti === 'string' && claims.jti.length > 0 && typeof claims.exp === 'number'
    ? { id: claims.jti, until: new Date(claims.exp * 1000) }
    : null;
}
