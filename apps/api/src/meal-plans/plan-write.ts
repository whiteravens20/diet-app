// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { ConflictException } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@prisma/client';
import { PlanOptions, type DayEventCause } from '@diet-app/shared';
import { keepEvents, markBefore, ownDays } from './day-events.js';
import { packagesSaid, repickFreezer, settleProfileFreezer } from './freezer-repick.js';
import { isoDate, type StoredRest } from './plan-days.js';
import { settlePots } from './pots.js';
import { energyOfRests, followRests, wasteLevelOf, type FollowedRest } from './rests-follow.js';

/** At most how many times the sizings a change made are made again: once is nearly always enough. */
const SETTLE_ROUNDS = 3;

type MacroQuad = { calories: number; protein: number; fat: number; carbs: number };

/** What a sizing of days tells whoever made the change (`RebalanceSummary`), as far as making it again changes it. */
interface SizingSummary {
  feasibility: 'in-window' | 'best-effort';
  changes: { mealId: string; before: number; after: number }[];
  macrosAfter: MacroQuad;
  unabsorbedKcal?: number;
}

/** A sizing of days a write made (`noteSizing`). */
interface Sizing {
  /** The plan whose days it sized. */
  planId: string;
  /** The summary that tells of it: its own, or that of the change it went into (`joinSizings`). */
  summary: SizingSummary;
  /** The days whose portions stand as it left them: a later sizing of a day in the same write takes the day over. */
  days: Set<string>;
  /** Its own figures, as it last came to them, in the summary's: none once the summary is another sizing's. */
  figures: MacroQuad | null;
  /** Bring its days back to where it left them once their rests moved, with nothing noted. */
  again: SizeAgain;
}

/**
 * How a sizing brings its days back to where it left them: `moved` says how much energy the rests that moved brought
 * each day, or took from it.
 */
type SizeAgain = (moved: ReadonlyMap<string, number>) => Promise<SizingSummary | null>;

/** The sizings of each write, by the transaction it writes in. */
const sizingsOf = new WeakMap<Prisma.TransactionClient, Sizing[]>();

/**
 * Bring a day of a plan back to its target whose rests of packs a write moved and which the write did not size: what
 * it moved, or null where it was not sized (the user's own choice holds its portions, or the day has gone or is
 * skipped).
 */
type SizeOtherDay = (
  tx: Prisma.TransactionClient,
  dayId: string,
  today: string,
  /** How much energy the rests that moved brought the day, or took from it. */
  moved: number,
) => Promise<{ planId: string; summary: SizingSummary } | null>;

/**
 * How a write sizes a day it did not size itself whose rests moved: `MealPlansService` gives it when it is made, as
 * this module of plain functions has no service to ask. Without it such a day stays.
 */
let sizeOtherDay: SizeOtherDay | null = null;

/** The sizing of a day the writes of plans use for a day whose rests they moved (`sizeOtherDay`). */
export function sizeOtherDaysWith(size: SizeOtherDay): void {
  sizeOtherDay = size;
}

/** The days each write puts back as they were (`holdDays`), by the transaction it writes in. */
const heldOf = new WeakMap<Prisma.TransactionClient, Set<string>>();

/**
 * The days a write puts back as they were (an undo of a swap): their rests follow them, and the write sizes none of
 * them again, which would take back what it put back. A later change sizes them as any other.
 */
export function holdDays(tx: Prisma.TransactionClient, days: Iterable<string>): void {
  const held = heldOf.get(tx) ?? new Set<string>();
  for (const day of days) held.add(day);
  heldOf.set(tx, held);
}

/** What each write is asked to do as it ends (`whenWritten`), by the transaction it writes in. */
const endsOf = new WeakMap<Prisma.TransactionClient, (() => Promise<void>)[]>();

/**
 * Have `end` called as the write ends, once all else it does is done (the rests of packs followed, the freezer chosen
 * again, the days' history kept): a note of what the write left, such as the revision it left another plan at.
 */
export function whenWritten(tx: Prisma.TransactionClient, end: () => Promise<void>): void {
  endsOf.set(tx, [...(endsOf.get(tx) ?? []), end]);
}

/**
 * What a write is asked to keep of a day it is about to size because its rests moved, before it sizes it: the rests
 * that moved are written by then, and `rests` holds them as they were, by meal.
 */
type KeepBefore = (
  dayId: string,
  rests: ReadonlyMap<string, readonly StoredRest[]>,
) => Promise<void>;

/** The keepers of each write (`keepBeforeSizing`), by the transaction it writes in. */
const keepersOf = new WeakMap<Prisma.TransactionClient, KeepBefore[]>();

/**
 * Have `keep` called with each day the write sizes because its rests moved, once, before it sizes it: an undo of the
 * change that puts back what the change found (the last swap) holds those days too.
 */
export function keepBeforeSizing(tx: Prisma.TransactionClient, keep: KeepBefore): void {
  keepersOf.set(tx, [...(keepersOf.get(tx) ?? []), keep]);
}

/**
 * Note a sizing of `days` that a write made, and how it brings them back to where it left them (`again`,
 * `MealPlansService`). Where the rests of packs that follow the write move on one of the days it does so, and what that
 * changes goes into `summary`: an undo of the change puts back every portion it moved. A write that sizes nothing, such
 * as an undo, sizes nothing again.
 */
export function noteSizing(
  tx: Prisma.TransactionClient,
  summary: SizingSummary,
  days: readonly string[],
  again: SizeAgain,
  planId: string,
): void {
  const sizings = sizingsOf.get(tx) ?? [];
  for (const earlier of sizings) for (const day of days) earlier.days.delete(day);
  sizings.push({ planId, summary, days: new Set(days), figures: summary.macrosAfter, again });
  sizingsOf.set(tx, sizings);
}

/**
 * One summary of the sizings of several days a change made: `into`, which keeps its figures, with the meals the
 * others gave another portion. What making them again changes goes into it as well.
 */
export function joinSizings<S extends SizingSummary>(
  tx: Prisma.TransactionClient,
  into: S,
  others: readonly (SizingSummary | null)[],
): S {
  for (const other of others) {
    if (!other || other === into) continue;
    into.changes.push(...other.changes);
    for (const sizing of sizingsOf.get(tx) ?? [])
      if (sizing.summary === other) {
        sizing.summary = into;
        sizing.figures = null;
      }
  }
  return into;
}

/** The meals `changes` gave another portion, in a summary of the write: each meal from its portion before the write. */
function absorbChanges(summary: SizingSummary, changes: SizingSummary['changes']): void {
  for (const change of changes) {
    const at = summary.changes.findIndex((one) => one.mealId === change.mealId);
    if (at < 0) summary.changes.push(change);
    else if (Math.abs(summary.changes[at]!.before - change.after) < 1e-9)
      summary.changes.splice(at, 1);
    else summary.changes[at] = { ...summary.changes[at]!, after: change.after };
  }
}

/** What making a sizing again changed, in the summary that tells of it: each meal from its portion before the write. */
function absorb(sizing: Sizing, again: SizingSummary): void {
  const { summary } = sizing;
  absorbChanges(summary, again.changes);
  const was = sizing.figures;
  if (!was) return;
  const now = again.macrosAfter;
  summary.macrosAfter = {
    calories: summary.macrosAfter.calories + now.calories - was.calories,
    protein: summary.macrosAfter.protein + now.protein - was.protein,
    fat: summary.macrosAfter.fat + now.fat - was.fat,
    carbs: summary.macrosAfter.carbs + now.carbs - was.carbs,
  };
  summary.feasibility = again.feasibility;
  if (again.unabsorbedKcal !== undefined) summary.unabsorbedKcal = again.unabsorbedKcal;
  sizing.figures = now;
}

/** A refusal of a change of a plan made from a plan another change moved on meanwhile (`writePlan`). */
export function planChangedMeanwhile(err: ConflictException): boolean {
  const answer = err.getResponse();
  return typeof answer === 'object' && (answer as { error?: unknown }).error === 'PLAN_CHANGED';
}

/**
 * Write a change that was computed from the plan as it stood at
 * `readAtRevision`, and return what `write` returns.
 *
 * The revision is advanced first, and only if it is still the one that was
 * read: when another request changed the plan in the meantime nothing is
 * written and the caller gets `PLAN_CHANGED`. Everything `write` does through
 * `tx` commits or rolls back together with that claim. Two requests that
 * overlap therefore cannot both change the plan, and no lock is held while a
 * change is being computed.
 */
export function writePlan<T>(
  prisma: PrismaClient,
  planId: string,
  readAtRevision: number,
  /** The day it is for whoever asked (`X-Client-Date`, else the server's): what is a day gone is by it. */
  today: string,
  /** What the change is, as the history of each day it changes tells it (`keepEvents`). */
  cause: DayEventCause,
  write: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return writePlans(prisma, [{ planId, revision: readAtRevision }], today, cause, write);
}

/**
 * Write a change of several plans together, each computed from the plan as it
 * stood at the revision given with it, as `writePlan` writes one: the change of
 * a meal both plans of a joint plan share is written in both or in neither.
 * The revisions are claimed in one order, so that two such changes of the same
 * plans wait for each other. Each day of the plans' kitchens the change moves
 * keeps it in its history, with `cause` (`keepEvents`).
 */
export function writePlans<T>(
  prisma: PrismaClient,
  plans: readonly { planId: string; revision: number }[],
  /** The day it is for whoever asked, as `writePlan` takes it. */
  today: string,
  cause: DayEventCause,
  write: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return writeThen(prisma, plans, today, cause, write, async (_tx, written) => written);
}

/** What a write tried and taken back read of the plans it left (`tryPlans`). */
class TakenBack<R> extends Error {
  constructor(readonly read: R) {
    super('A write tried and taken back.');
  }
}

/**
 * Make a change of plans as `writePlans` makes it, all a write does after it to the plans done too, read the plans as
 * it leaves them with `read`, and take it all back: nothing of it is kept, and the plans keep their revisions. What a
 * change would do, worked out by the very writing that does it (a swap's offer: what the swap would do to the packs).
 * The history of the days is left out: it would go with the rest, and costs as much as the change. The revisions are
 * claimed as `writePlans` claims them: a change of the plans meanwhile waits for it, and a plan another change moved on
 * answers `PLAN_CHANGED`.
 */
export async function tryPlans<T, R>(
  prisma: PrismaClient,
  plans: readonly { planId: string; revision: number }[],
  today: string,
  write: (tx: Prisma.TransactionClient) => Promise<T>,
  read: (tx: Prisma.TransactionClient, written: T) => Promise<R>,
): Promise<R> {
  try {
    await writeThen(prisma, plans, today, null, write, async (tx, written) => {
      throw new TakenBack(await read(tx, written));
    });
  } catch (err) {
    if (err instanceof TakenBack) return err.read as R;
    throw err;
  }
  throw new Error('A write tried was kept.');
}

/** The transaction of `writePlans`, which ends with `end` once all the write does is done. */
function writeThen<T, R>(
  prisma: PrismaClient,
  plans: readonly { planId: string; revision: number }[],
  today: string,
  /** What the history of the days the write moves tells it as; null for a write taken back, which keeps none. */
  cause: DayEventCause | null,
  write: (tx: Prisma.TransactionClient) => Promise<T>,
  end: (tx: Prisma.TransactionClient, written: T) => Promise<R>,
): Promise<R> {
  return prisma.$transaction(async (tx) => {
    /** The plans claimed that count their packs (a plan that wastes less or nothing), with the kitchen each is of. */
    const counting: { planId: string; kitchen: string }[] = [];
    /** The plans claimed that are made for cooking ahead: only their meals are eaten from pots cooked already. */
    const cooking = new Set<string>();
    /** The profile of each plan claimed. */
    const profileOf = new Map<string, string>();
    for (const { planId, revision } of [...plans].sort((a, b) =>
      a.planId.localeCompare(b.planId),
    )) {
      const claimed = await tx.$queryRaw<
        { options: unknown; jointPlanId: string | null; profileId: string }[]
      >`
        UPDATE "MealPlan" SET "revision" = "revision" + 1
        WHERE "id" = ${planId} AND "revision" = ${revision}
        RETURNING "options", "jointPlanId", "profileId"`;
      if (claimed.length !== 1) {
        throw new ConflictException({
          error: 'PLAN_CHANGED',
          message: 'The plan changed while this request was running. Reload it and try again.',
        });
      }
      profileOf.set(planId, claimed[0]!.profileId);
      if (wasteLevelOf(claimed[0]!.options))
        counting.push({ planId, kitchen: claimed[0]!.jointPlanId ?? planId });
      if (PlanOptions.safeParse(claimed[0]!.options).data?.mealPrepFriendly) cooking.add(planId);
    }
    // What the days of the plans' kitchens hold before the change, which their history tells it against.
    const history =
      cause === null
        ? null
        : {
            cause,
            marked: await markBefore(
              tx,
              plans.map((plan) => plan.planId),
              today,
            ),
          };
    // What the plans of each kitchen say to take out of the freezer by today, read before the change: kept after it.
    const said = new Set<string>();
    for (const { planId } of plans)
      for (const key of await packagesSaid(tx, planId, today)) said.add(key);
    const written = await write(tx);
    const parted: PartedLink[] = [];
    for (const { planId } of plans) parted.push(...(await unlinkDiverged(tx, planId)));
    // A meal no longer eaten from a pot cooked already forgets what was cooked for it.
    for (const { planId } of plans) if (cooking.has(planId)) await settlePots(tx, planId, today);
    // The days the change itself moved are the user's; those the rests of packs move after it came of it.
    const own = history ? await ownDays(tx, history.marked) : new Set<string>();
    // The rests of packs follow what the change did to the meals, once for each kitchen. A plan of the kitchen whose
    // rests change and that this change did not claim moves on as well: a client that holds it reads it again.
    const claimed = new Set(plans.map((plan) => plan.planId));
    const moveOn = async (followed: readonly FollowedRest[]): Promise<void> => {
      for (const other of new Set(followed.map((one) => one.planId)))
        if (!claimed.has(other)) {
          await tx.mealPlan.update({ where: { id: other }, data: { revision: { increment: 1 } } });
          claimed.add(other);
        }
    };
    /** The days sized because their rests moved whose keepers were called (`keepBeforeSizing`). */
    const kept = new Set<string>();
    const kitchens = new Set<string>();
    for (const { planId, kitchen } of counting) {
      if (kitchens.has(kitchen)) continue;
      kitchens.add(kitchen);
      await settleKitchen(tx, planId, today, moveOn, kept);
    }
    // What the plans of each kitchen take out of the freezer is chosen again with the menu as the change left it
    // (`repickFreezer`); a plan of the kitchen whose choice changes moves on as well.
    const repicked = new Set<string>();
    const chosenAgain = new Set<string>();
    const freezing = new Set<string>();
    const chose = async (changed: readonly string[]): Promise<void> => {
      for (const other of changed) {
        chosenAgain.add(other);
        if (!claimed.has(other)) {
          await tx.mealPlan.update({ where: { id: other }, data: { revision: { increment: 1 } } });
          claimed.add(other);
        }
      }
    };
    for (const { planId } of plans) {
      if (repicked.has(planId)) continue;
      const { kitchen, changed, frozen } = await repickFreezer(tx, planId, today, said);
      for (const one of kitchen) repicked.add(one);
      if (frozen) freezing.add(profileOf.get(planId)!);
      await chose(changed);
    }
    // One freezer under every plan of a profile: a package two plans take stays with the one that eats it first, and
    // the other chooses again (`settleProfileFreezer`).
    for (const profileId of freezing)
      await chose(await settleProfileFreezer(tx, profileId, today, said));
    if (history)
      await keepEvents(tx, history.marked, own, history.cause, today, chosenAgain, parted);
    for (const ending of endsOf.get(tx) ?? []) await ending();
    return end(tx, written);
  });
}

/**
 * The rests of packs of the kitchen of `planId` worked out again (`followRests`), and the days they move sized until
 * they stand, as a write of plans ends (`writePlans`): `moveOn` hears of each rest that moved, `kept` holds the days
 * whose keepers were called.
 */
async function settleKitchen(
  tx: Prisma.TransactionClient,
  planId: string,
  today: string,
  moveOn: (followed: readonly FollowedRest[]) => Promise<void>,
  kept: Set<string>,
): Promise<void> {
  const sizings = sizingsOf.get(tx) ?? [];
  const putBack = heldOf.get(tx);
  /** The rests of each meal whose rests moved, as they were before they first did. */
  const restsBefore = new Map<string, readonly StoredRest[]>();
  const follow = async (): Promise<FollowedRest[]> => {
    const moved = await followRests(tx, planId, today, putBack);
    for (const { mealId, before } of moved)
      if (!restsBefore.has(mealId)) restsBefore.set(mealId, before);
    await moveOn(moved);
    return moved;
  };
  let followed = await follow();
  // A rest that moved changes what its day holds: the day's other portions bring it back to its target, on a day this
  // write sized and on one it did not, and the rests follow the portions that gives, until they stand. A change leaves
  // each day as the next change of the plan finds it, except one whose portions are the user's own choice
  // (`MealPlanDay.keptChoice`).
  for (let round = 0; followed.length > 0 && round < SETTLE_ROUNDS; round += 1) {
    const meals = await tx.plannedMeal.findMany({
      where: { id: { in: followed.map((one) => one.mealId) } },
      select: { id: true, dayId: true },
    });
    const dayOf = new Map(meals.map((meal) => [meal.id, meal.dayId]));
    const moved = new Map<string, number>();
    for (const { mealId, before, after } of followed) {
      const dayId = dayOf.get(mealId)!;
      moved.set(dayId, (moved.get(dayId) ?? 0) + energyOfRests(after) - energyOfRests(before));
    }
    let sized = false;
    for (const sizing of [...sizings]) {
      if (![...sizing.days].some((day) => moved.has(day))) continue;
      const again = await sizing.again(moved);
      if (!again) continue;
      absorb(sizing, again);
      if (again.changes.length > 0) sized = true;
      for (const day of sizing.days) moved.delete(day);
    }
    for (const [dayId, energy] of moved) {
      if (sizings.some((sizing) => sizing.days.has(dayId))) continue;
      if (putBack?.has(dayId)) continue;
      if (!kept.has(dayId)) {
        kept.add(dayId);
        for (const keep of keepersOf.get(tx) ?? []) await keep(dayId, restsBefore);
      }
      const other = await sizeOtherDay?.(tx, dayId, today, energy);
      if (!other || other.summary.changes.length === 0) continue;
      sized = true;
      // Told with the change, and undone with it, in each summary of the day's plan the write gives.
      for (const summary of new Set(
        sizings.filter((sizing) => sizing.planId === other.planId).map((sizing) => sizing.summary),
      ))
        absorbChanges(summary, other.summary.changes);
    }
    if (!sized) break;
    followed = await follow();
  }
}

/**
 * Follow a change that is no write of a plan but changes what its packs are, a purchase by weight on one of its
 * shopping lists: the rests of the kitchen of `planId` are worked out again, the days they move sized and what the
 * freezer gives chosen again, as a write of the plan does; each plan whose rests, portions or freezer change moves on a
 * revision, so that a client holding it reads it again, and each day it moves keeps it in its history.
 */
export async function followKitchen(
  tx: Prisma.TransactionClient,
  planId: string,
  today: string,
): Promise<void> {
  const marked = await markBefore(tx, [planId], today);
  const said = await packagesSaid(tx, planId, today);
  const moved = new Set<string>();
  const moveOn = async (plans: Iterable<string>): Promise<void> => {
    for (const other of plans)
      if (!moved.has(other)) {
        await tx.mealPlan.update({ where: { id: other }, data: { revision: { increment: 1 } } });
        moved.add(other);
      }
  };
  await settleKitchen(
    tx,
    planId,
    today,
    (followed) => moveOn(new Set(followed.map((one) => one.planId))),
    new Set(),
  );
  const { changed, frozen } = await repickFreezer(tx, planId, today, said);
  // One freezer under every plan of the profile: the others' choice made with this one's.
  const settled = frozen
    ? await settleProfileFreezer(
        tx,
        (
          await tx.mealPlan.findUniqueOrThrow({
            where: { id: planId },
            select: { profileId: true },
          })
        ).profileId,
        today,
        said,
      )
    : [];
  await moveOn([...changed, ...settled]);
  await keepEvents(
    tx,
    marked,
    new Set(),
    'bought-by-weight',
    today,
    new Set([...changed, ...settled]),
  );
}

/**
 * Claim inside a write a plan it did not claim as it began, at the revision a change of it was computed from, as
 * `writePlans` claims its own: whether it still stood there, in which case it moves on and is this write's.
 */
export async function claimAt(
  tx: Prisma.TransactionClient,
  planId: string,
  revision: number,
): Promise<boolean> {
  const claimed = await tx.$queryRaw<{ id: string }[]>`
    UPDATE "MealPlan" SET "revision" = "revision" + 1
    WHERE "id" = ${planId} AND "revision" = ${revision}
    RETURNING "id"`;
  return claimed.length === 1;
}

/** A shared meal of a joint plan that a write parted (`unlinkDiverged`). */
export interface PartedLink {
  id: string;
  /** Its day and time of day. */
  date: string;
  mealType: string;
  apart: boolean;
}

/** A shared meal of a joint plan as a change noted it, to be linked again by its undo (`linkAgain`). */
export interface NotedLink extends PartedLink {
  /** Its two meals, one of each plan. */
  meals: [string, string];
}

/**
 * Link again, under the link they had, each noted shared meal whose two meals hold one dish again at its day and time
 * of day: an undo of the change that made them two meals of their own (`unlinkDiverged`). Neither may be linked to
 * another meanwhile, and no other link may hold their place. `made` holds the links it made, `kept` those that were
 * never undone and whose two meals still hold one dish: a link whose meals no longer agree goes as the write ends.
 */
export async function linkAgain(
  tx: Prisma.TransactionClient,
  planId: string,
  links: readonly NotedLink[],
): Promise<{ made: Set<string>; kept: Set<string> }> {
  const made = new Set<string>();
  if (links.length === 0) return { made, kept: new Set() };
  const rows = await tx.sharedMeal.findMany({
    where: { id: { in: links.map((link) => link.id) } },
    select: { id: true, meals: { select: { recipeId: true } } },
  });
  const there = new Set(rows.map((row) => row.id));
  const kept = new Set(
    rows
      .filter(
        ({ meals }) =>
          meals.length === 2 &&
          meals[0]!.recipeId !== null &&
          meals[0]!.recipeId === meals[1]!.recipeId,
      )
      .map((row) => row.id),
  );
  const plan = await tx.mealPlan.findUnique({
    where: { id: planId },
    select: { jointPlanId: true },
  });
  const jointPlanId = plan?.jointPlanId;
  if (!jointPlanId) return { made, kept };
  for (const link of links) {
    if (there.has(link.id)) continue;
    const date = new Date(link.date);
    const meals = await tx.plannedMeal.findMany({
      where: {
        id: { in: [...link.meals] },
        sharedMealId: null,
        recipeId: { not: null },
        mealType: link.mealType,
        day: { date, plan: { jointPlanId } },
      },
      select: { id: true, recipeId: true },
    });
    if (meals.length !== 2 || meals[0]!.recipeId !== meals[1]!.recipeId) continue;
    const taken = await tx.sharedMeal.count({
      where: { jointPlanId, date, mealType: link.mealType },
    });
    if (taken > 0) continue;
    await tx.sharedMeal.create({
      data: {
        id: link.id,
        jointPlanId,
        date,
        mealType: link.mealType,
        apart: link.apart,
        meals: { connect: meals.map((meal) => ({ id: meal.id })) },
      },
    });
    made.add(link.id);
  }
  return { made, kept };
}

/**
 * Undo each shared meal of the plan's joint plan whose two meals no longer
 * hold one dish at its day and time of day: a meal given another dish in one
 * plan alone, given a meal of one's own, or taken off its day. What is left of
 * it is a meal of its own plan (the link is set null with the row). Returns
 * those it undid: none for a plan of one person.
 */
async function unlinkDiverged(tx: Prisma.TransactionClient, planId: string): Promise<PartedLink[]> {
  const gone = await tx.$queryRaw<(Omit<PartedLink, 'date'> & { date: Date })[]>`
    DELETE FROM "SharedMeal" AS shared
    WHERE shared."jointPlanId" = (SELECT "jointPlanId" FROM "MealPlan" WHERE "id" = ${planId})
      AND NOT EXISTS (
        SELECT 1
        FROM "PlannedMeal" AS meal
        JOIN "MealPlanDay" AS day ON day."id" = meal."dayId"
        WHERE meal."sharedMealId" = shared."id"
          AND meal."recipeId" IS NOT NULL
          AND meal."mealType" = shared."mealType"
          AND day."date" = shared."date"
        GROUP BY meal."sharedMealId"
        HAVING COUNT(*) = 2 AND COUNT(DISTINCT meal."recipeId") = 1
      )
    RETURNING shared."id", shared."date", shared."mealType", shared."apart"`;
  return gone.map((link) => ({ ...link, date: isoDate(link.date) }));
}
