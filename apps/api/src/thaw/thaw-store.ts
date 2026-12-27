// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

/**
 * What profiles answered to what a day takes out of the freezer (`ThawAnswer`), as its readers take it: the plan's
 * packs (a package taken out is eaten on its day and the next alone), the day's note, the reminder, and the answer
 * itself with its undo.
 */
import { ThawTaken } from '@diet-app/shared';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { isoDate } from '../meal-plans/plan-days.js';

type Db = Pick<Prisma.TransactionClient, 'thawAnswer'>;

/**
 * What taking a package of the pantry's freezer out did to its owner's pantry, kept so that "Cofnij" undoes it: the
 * frozen row it came from, and the fresh row of its food and unit as it was before.
 */
export const ThawMove = z.object({
  unit: z.string(),
  quantity: z.number().positive(),
  /** The frozen row's best-before day. */
  bestBefore: z.string().date().nullable(),
  /** The fresh row before the package went into it; null where there was none. */
  fresh: z
    .object({
      quantity: z.number(),
      bestBefore: z.string().date().nullable(),
      thawedOn: z.string().date().nullable(),
      /** It was past its day and said to be still good ("Nadal dobre"); not known of an answer from before it was kept. */
      keptPastDate: z.boolean().default(false),
    })
    .nullable(),
});
export type ThawMove = z.infer<typeof ThawMove>;

/** A package taken out as an answer keeps it: as the person read it, and what that did to the pantry. */
export const StoredThawTaken = ThawTaken.extend({ moved: ThawMove.optional() });
export type StoredThawTaken = z.infer<typeof StoredThawTaken>;

/** An answer of a day, as its readers take it. */
export interface ThawAnswerRow {
  profileId: string;
  /** The day the food is eaten, `YYYY-MM-DD`. */
  date: string;
  none: boolean;
  taken: StoredThawTaken[];
}

/** A package of a freezer, by whose freezer holds it, its food and its number. */
export const pinKey = (profileId: string, ingredientId: string, parcel: number): string =>
  `${profileId}:${ingredientId}:${parcel}`;

/** An answer as a query of several things at once returns it (JSON): read as `ThawAnswerRow`, anything else left out. */
const AnswerJson = z.object({
  profileId: z.string(),
  date: z.string().date(),
  none: z.boolean(),
  taken: z.array(StoredThawTaken).catch([]),
});

/** The answers of a query that returns them as JSON (`listsAndFreezerOf`). */
export function thawAnswersOf(rows: readonly unknown[]): ThawAnswerRow[] {
  return rows.flatMap((row) => {
    const read = AnswerJson.safeParse(row);
    return read.success ? [read.data] : [];
  });
}

/** The answers of the profiles `profileIds` for the days from `from` to `to`, both included. */
export async function readThawAnswers(
  db: Db,
  profileIds: readonly string[],
  from: string,
  to: string,
): Promise<ThawAnswerRow[]> {
  if (profileIds.length === 0) return [];
  const rows = await db.thawAnswer.findMany({
    where: { profileId: { in: [...profileIds] }, date: { gte: new Date(from), lte: new Date(to) } },
    select: { profileId: true, date: true, none: true, taken: true },
  });
  return rows.map((row) => ({
    profileId: row.profileId,
    date: isoDate(row.date),
    none: row.none,
    taken: z.array(StoredThawTaken).catch([]).parse(row.taken),
  }));
}

/**
 * The packages of the pantry's freezers taken out, by `pinKey`, with the day each was taken out for: the first answer
 * that named it, since a package comes out once.
 */
export function pinsOf(answers: readonly ThawAnswerRow[]): Map<string, string> {
  const pins = new Map<string, string>();
  for (const answer of [...answers].sort((a, b) => (a.date < b.date ? -1 : 1)))
    for (const one of answer.taken)
      if (one.parcel !== null && one.profileId !== null) {
        const key = pinKey(one.profileId, one.ingredientId, one.parcel);
        if (!pins.has(key)) pins.set(key, answer.date);
      }
  return pins;
}

/** Whether a portion of a rest a plan froze itself, of `ingredientId` for the day `date`, was said to be taken out. */
export function restTakenOut(
  answers: readonly ThawAnswerRow[],
  date: string,
  ingredientId: string,
): boolean {
  return answers.some(
    (answer) =>
      answer.date === date &&
      answer.taken.some((one) => one.parcel === null && one.ingredientId === ingredientId),
  );
}
