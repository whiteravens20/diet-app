// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  dayAfter,
  MAX_THAW_TAKEN,
  THAWED_KEEPS_DAYS,
  TimeZone,
  type ThawAnswer,
  type ThawAnswerRequest,
} from '@diet-app/shared';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { assertRoomInPantry, lockPantries } from '../inventory/pantry-store.js';
import { listsTookFromFreezer } from '../meal-plans/freezer-repick.js';
import { isoDate } from '../meal-plans/plan-days.js';
import { packsOfPlan } from '../meal-plans/plan-packs-store.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockStockRows } from '../shopping-lists/shopping-lists.service.js';
import { dayIn } from '../weights/weight-days.js';
import { pinKey, pinsOf, readThawAnswers, StoredThawTaken, type ThawMove } from './thaw-store.js';

type Tx = Prisma.TransactionClient;

/** Less than this left of a row is nothing: the noise of converting units. */
const NOTHING = 1e-6;

/** The last day that food taken out of the freezer for the day `date` keeps. */
const keepsUntil = (date: string): string => dayAfter(date, THAWED_KEEPS_DAYS - 1);

/** The earlier of two days, or the one there is. */
const earlier = (one: string | null, other: string | null): string | null =>
  one && other ? (one < other ? one : other) : (one ?? other);

/**
 * What a profile answers to what a day takes out of the freezer ("Wyjęte", "Wybierz paczki", "Nic nie wyjmuję"), and
 * "Cofnij" before the day. A package of the pantry's freezer goes into the fresh stock of its food: one row a food and
 * unit, dated the earlier of its own day and the last day thawed food keeps, and marked thawed, so that it is never
 * frozen again. A package a shopping list took for its plan, and a portion of a rest the plan froze itself, have no
 * row: they are noted. A package taken out is eaten by its plan on its day and the next alone (`thawedFromFreezer`).
 * An answer names what the plan names: a portion of a rest as often as the plan's packs take one out for the day, and
 * no more than one answer may name in all (`MAX_THAW_TAKEN`). The day is the account's (`accountDay`).
 */
@Injectable()
export class ThawService {
  constructor(private readonly prisma: PrismaService) {}

  /** Answer the day `body.date` of the profile `profileId`; the day's answer as it is then. */
  async answer(userId: string, profileId: string, body: ThawAnswerRequest): Promise<ThawAnswer> {
    const today = await this.accountDay(userId, profileId);
    if (body.date < today)
      throw new ConflictException({
        error: 'THAW_DAY_GONE',
        message: 'The day is over: what it took out of the freezer is not answered any more.',
      });
    // A day no plan of the profile holds takes nothing out: no answer is kept for it, so none piles up for days to come.
    const planned = await this.prisma.mealPlanDay.findFirst({
      where: { date: new Date(body.date), plan: { profileId } },
      select: { id: true },
    });
    if (!planned)
      throw new NotFoundException({
        error: 'DAY_NOT_FOUND',
        message: 'No plan of the profile holds the day.',
      });
    return this.prisma.$transaction(async (tx) => {
      await holdAnswers(tx, userId);
      const was = await tx.thawAnswer.findUnique({
        where: { profileId_date: { profileId, date: new Date(body.date) } },
      });
      const stored = z
        .array(StoredThawTaken)
        .catch([])
        .parse(was?.taken ?? []);
      if (body.answer === 'none') {
        const row = await tx.thawAnswer.upsert({
          where: { profileId_date: { profileId, date: new Date(body.date) } },
          create: { profileId, date: new Date(body.date), none: true },
          update: { none: true },
        });
        return toAnswer(body.date, row.none, stored);
      }
      // A row longer than one answer may name was written before an answer was held to the plan's packs: it keeps what
      // took a package out and what a list took, and of the portions of rests those the packs name.
      const long = stored.length > MAX_THAW_TAKEN;
      const named = await restsNamed(tx, profileId, userId, body.date, [
        ...body.taken,
        ...(long ? stored : []),
      ]);
      const kept = long ? withRestsNamed(stored, named) : stored;
      const added = await this.takeOut(tx, userId, body.date, body.taken, today, {
        rests: restsLeft(named, kept),
        room: MAX_THAW_TAKEN - kept.length,
      });
      const taken = [...kept, ...added];
      const row = await tx.thawAnswer.upsert({
        where: { profileId_date: { profileId, date: new Date(body.date) } },
        create: { profileId, date: new Date(body.date), none: false, taken },
        update: { none: false, taken },
      });
      return toAnswer(body.date, row.none, taken);
    });
  }

  /**
   * "Cofnij": the answer of the day `date` is taken back before the day, and every package it took out of a pantry's
   * freezer goes back into it with its number and its day, the fresh stock as it was, save what a person or another
   * package did to it since (`giveBack`). On the day itself, 409 `THAW_ANSWER_KEPT`.
   */
  async undo(userId: string, profileId: string, date: string): Promise<void> {
    const today = await this.accountDay(userId, profileId);
    if (date <= today)
      throw new ConflictException({
        error: 'THAW_ANSWER_KEPT',
        message: 'On the day itself what was taken out of the freezer is not taken back.',
      });
    await this.prisma.$transaction(async (tx) => {
      await holdAnswers(tx, userId);
      const row = await tx.thawAnswer.findUnique({
        where: { profileId_date: { profileId, date: new Date(date) } },
      });
      if (!row) return;
      const taken = z.array(StoredThawTaken).catch([]).parse(row.taken);
      const moved = taken.filter((one) => one.moved && one.parcel !== null && one.profileId);
      await lockOwners(tx, moved);
      const others = await otherAnswers(tx, userId, row.id, today);
      for (const one of moved.reverse()) await giveBack(tx, one, keepsUntil(date), others);
      for (const { id, taken: as } of others.filter((other) => other.rewritten))
        await tx.thawAnswer.update({ where: { id }, data: { taken: as } });
      await tx.thawAnswer.delete({ where: { id: row.id } });
    });
  }

  /**
   * Take out the packages `asked` for the day `date`: each of a plan of the account, a package of a freezer of that
   * plan's kitchen once, or a portion of a rest the plan froze itself as often as `day.rests` still names one. A package
   * taken out already, or gone from its freezer and from the lists of its plans, is left out, and so is what does not
   * fit in the `day.room` the day's answer has left: it stays in its freezer. What each did to the pantry is answered
   * with it.
   */
  private async takeOut(
    tx: Tx,
    userId: string,
    date: string,
    asked: readonly StoredThawTaken[],
    today: string,
    day: { rests: Map<string, number>; room: number },
  ): Promise<StoredThawTaken[]> {
    const plans = await tx.mealPlan.findMany({
      where: { id: { in: [...new Set(asked.map((one) => one.planId))] }, profile: { userId } },
      select: { id: true, profileId: true, jointPlanId: true },
    });
    const partners = await tx.mealPlan.findMany({
      where: {
        jointPlanId: { in: plans.flatMap((plan) => (plan.jointPlanId ? [plan.jointPlanId] : [])) },
        profile: { userId },
      },
      select: { id: true, profileId: true, jointPlanId: true },
    });
    /** The plans of the kitchen of a plan: itself, and the other plan of a joint plan. */
    const kitchenOf = (planId: string) => {
      const plan = plans.find((one) => one.id === planId);
      if (!plan) return [];
      return [
        plan,
        ...partners.filter((one) => one.jointPlanId === plan.jointPlanId && one.id !== plan.id),
      ];
    };
    const owners = [...new Set([...plans, ...partners].map((plan) => plan.profileId))];
    // A package comes out once: one taken out for a day of the kitchen's plans is left as it is. A package of a freezer
    // that was taken out has left it, so only one a list took is known by an answer alone, and a list is of a plan.
    const [from, to] = await spanOf(tx, [...plans, ...partners], date);
    const out = pinsOf(await readThawAnswers(tx, owners, from, to));
    const took = await listsTookFromFreezer(
      tx,
      [...plans, ...partners].map((plan) => plan.id),
    );
    const wanted: StoredThawTaken[] = [];
    for (const one of asked) {
      const kitchen = kitchenOf(one.planId);
      if (kitchen.length === 0) continue;
      if (one.parcel === null) {
        const left = day.rests.get(restKey(one)) ?? 0;
        if (one.profileId === null && left > 0) {
          day.rests.set(restKey(one), left - 1);
          wanted.push({ ...one });
        }
        continue;
      }
      const owner = kitchen.find((plan) => plan.profileId === one.profileId);
      if (!owner || out.has(pinKey(owner.profileId, one.ingredientId, one.parcel))) continue;
      out.set(pinKey(owner.profileId, one.ingredientId, one.parcel), date);
      wanted.push({ ...one });
    }
    await lockOwners(tx, wanted);
    const eatBy = keepsUntil(date);
    const added: StoredThawTaken[] = [];
    for (const one of wanted) {
      if (added.length >= day.room) break;
      if (one.parcel === null || one.profileId === null) {
        added.push(one);
        continue;
      }
      const row = await tx.inventoryItem.findFirst({
        where: {
          profileId: one.profileId,
          ingredientId: one.ingredientId,
          frozen: true,
          parcel: one.parcel,
        },
      });
      if (row && row.quantity > NOTHING) {
        added.push({ ...one, moved: await thawRow(tx, row, eatBy, today) });
        continue;
      }
      // A list of the kitchen took it for its plan: it stays the list's, and is noted.
      const plansOfOwner = kitchenOf(one.planId)
        .filter((plan) => plan.profileId === one.profileId)
        .map((plan) => plan.id);
      if (
        took.some(
          (move) =>
            plansOfOwner.includes(move.planId) &&
            move.ingredientId === one.ingredientId &&
            move.parcel === one.parcel,
        )
      )
        added.push(one);
    }
    return added;
  }

  /**
   * The day it is for the account of the profile `profileId` (404 `PROFILE_NOT_FOUND` for a profile of another): the
   * day of the account's time zone, which both clients keep as their device's, or of UTC where it has none (or one this
   * runtime does not know). Not the day a client names: the rules of the day hold whatever it says.
   */
  private async accountDay(userId: string, profileId: string): Promise<string> {
    const profile = await this.prisma.profile.findFirst({
      where: { id: profileId, userId },
      select: { user: { select: { timeZone: true } } },
    });
    if (!profile)
      throw new NotFoundException({ error: 'PROFILE_NOT_FOUND', message: 'Profile not found.' });
    const zone = profile.user.timeZone;
    return dayIn(zone !== null && TimeZone.safeParse(zone).success ? zone : 'UTC')(new Date());
  }
}

/** A portion of a rest a plan froze itself, by its plan and its food: how an answer counts them. */
const restKey = (one: { planId: string; ingredientId: string }): string =>
  `${one.planId}:${one.ingredientId}`;

/**
 * The portions of the rests that the plans named with one in `taken` froze themselves and take out for the day `date`,
 * by `restKey`, with how many of each the day takes out: what an answer may say of rests. Only a plan of the profile
 * `profileId` that holds the day is read, the plans both clients answer from, and each costs a count of its packs: the
 * route counts an answer once for each plan it names with a rest.
 */
async function restsNamed(
  tx: Tx,
  profileId: string,
  userId: string,
  date: string,
  taken: readonly StoredThawTaken[],
): Promise<Map<string, number>> {
  const named = new Map<string, number>();
  const asked = [...new Set(taken.filter((one) => one.parcel === null).map((one) => one.planId))];
  if (asked.length === 0) return named;
  const plans = await tx.mealPlan.findMany({
    where: { id: { in: asked }, profileId, days: { some: { date: new Date(date) } } },
    select: { id: true },
  });
  for (const plan of plans) {
    const day = (await packsOfPlan(tx, userId, plan.id, 'en'))?.thaw.find(
      (one) => one.date === date,
    );
    for (const food of day?.foods ?? []) {
      const portions = food.parcels.filter((one) => one.parcel === null).length;
      if (portions > 0)
        named.set(restKey({ planId: plan.id, ingredientId: food.ingredientId }), portions);
    }
  }
  return named;
}

/** `stored` with no more portions of a rest than `named` says, the first of each kept; every package as it is. */
function withRestsNamed(
  stored: readonly StoredThawTaken[],
  named: ReadonlyMap<string, number>,
): StoredThawTaken[] {
  const left = new Map(named);
  return stored.filter((one) => {
    if (one.parcel !== null) return true;
    const room = left.get(restKey(one)) ?? 0;
    if (one.profileId !== null || room === 0) return false;
    left.set(restKey(one), room - 1);
    return true;
  });
}

/** How many portions of each rest of `named` the day's answer `kept` does not name yet. */
function restsLeft(
  named: ReadonlyMap<string, number>,
  kept: readonly StoredThawTaken[],
): Map<string, number> {
  const left = new Map(named);
  for (const one of kept)
    if (one.parcel === null && left.has(restKey(one)))
      left.set(restKey(one), left.get(restKey(one))! - 1);
  return left;
}

/**
 * The first and the last day of the plans `plans`, with `date` between them: the days whose answers can name a
 * package of theirs.
 */
async function spanOf(
  tx: Tx,
  plans: readonly { id: string }[],
  date: string,
): Promise<[string, string]> {
  const span = await tx.mealPlanDay.aggregate({
    where: { planId: { in: plans.map((plan) => plan.id) } },
    _min: { date: true },
    _max: { date: true },
  });
  const first = span._min.date ? isoDate(span._min.date) : date;
  const last = span._max.date ? isoDate(span._max.date) : date;
  return [first < date ? first : date, last > date ? last : date];
}

/**
 * Hold the answers of an account until the transaction ends: two answers of its profiles, which may share a kitchen,
 * take turns. A lock of its own, taken before the pantries' and by nothing else, so that it closes no circle with them.
 */
function holdAnswers(tx: Tx, userId: string): Promise<number> {
  return tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`thaw:${userId}`}, 0))`,
  );
}

/** The answer of a day as the routes say it. */
function toAnswer(date: string, none: boolean, taken: readonly StoredThawTaken[]): ThawAnswer {
  return {
    date,
    none,
    taken: taken.map(({ planId, ingredientId, parcel, profileId, amount }) => ({
      planId,
      ingredientId,
      parcel,
      profileId,
      amount,
    })),
  };
}

/**
 * Hold the rows of lists that count on the pantries the packages `taken` come from, and those pantries, by profile and
 * each profile's foods in order: the order every writer takes them in.
 */
async function lockOwners(tx: Tx, taken: readonly StoredThawTaken[]): Promise<void> {
  const foods = new Map<string, Set<string>>();
  for (const one of taken)
    if (one.parcel !== null && one.profileId)
      foods.set(one.profileId, (foods.get(one.profileId) ?? new Set()).add(one.ingredientId));
  for (const profileId of [...foods.keys()].sort()) {
    const ids = [...foods.get(profileId)!].sort();
    await lockStockRows(tx, profileId, ids);
    await lockPantries(tx, profileId, ids);
  }
}

/** A frozen row taken out: it goes into the fresh row of its food and unit, as `ThawService` says. */
async function thawRow(
  tx: Tx,
  row: {
    id: string;
    profileId: string;
    ingredientId: string;
    unit: 'g' | 'ml' | 'piece';
    quantity: number;
    bestBefore: Date | null;
  },
  eatBy: string,
  today: string,
): Promise<ThawMove> {
  const fresh = await tx.inventoryItem.findUnique({
    where: {
      profileId_ingredientId_unit_frozen_parcel: {
        profileId: row.profileId,
        ingredientId: row.ingredientId,
        unit: row.unit,
        frozen: false,
        parcel: 0,
      },
    },
  });
  const moved: ThawMove = {
    unit: row.unit,
    quantity: row.quantity,
    bestBefore: row.bestBefore ? isoDate(row.bestBefore) : null,
    fresh: fresh
      ? {
          quantity: fresh.quantity,
          bestBefore: fresh.bestBefore ? isoDate(fresh.bestBefore) : null,
          thawedOn: fresh.thawedOn ? isoDate(fresh.thawedOn) : null,
          keptPastDate: fresh.keptPastDate,
        }
      : null,
  };
  const day = dayGiven(moved, eatBy);
  await tx.inventoryItem.delete({ where: { id: row.id } });
  if (fresh)
    await tx.inventoryItem.update({
      where: { id: fresh.id },
      data: {
        quantity: fresh.quantity + row.quantity,
        bestBefore: new Date(day),
        keptPastDate: false,
        thawedOn: new Date(today),
      },
    });
  else
    await tx.inventoryItem.create({
      data: {
        profileId: row.profileId,
        ingredientId: row.ingredientId,
        unit: row.unit,
        quantity: row.quantity,
        bestBefore: new Date(day),
        thawedOn: new Date(today),
      },
    });
  return moved;
}

/** The day a package that keeps until `eatBy` gives the row it goes into: the earlier of the two, as what was fresh may go off first. */
const dayGiven = ({ fresh }: ThawMove, eatBy: string): string =>
  earlier(fresh && fresh.quantity > NOTHING ? fresh.bestBefore : null, eatBy)!;

/** Another answer of the account whose packages may still be in the fresh stock. */
interface OtherAnswer {
  id: string;
  /** The last day its packages keep. */
  until: string;
  taken: StoredThawTaken[];
  /** What it keeps of the pantry before it is no longer so, and is written again. */
  rewritten: boolean;
}

/** The answers of the account but `answerId` that took out food which keeps on `today`, for whichever of its profiles. */
async function otherAnswers(
  tx: Tx,
  userId: string,
  answerId: string,
  today: string,
): Promise<OtherAnswer[]> {
  const rows = await tx.thawAnswer.findMany({
    where: {
      id: { not: answerId },
      profile: { userId },
      date: { gte: new Date(dayAfter(today, 1 - THAWED_KEEPS_DAYS)) },
    },
    select: { id: true, date: true, taken: true },
  });
  return rows.map((row) => ({
    id: row.id,
    until: keepsUntil(isoDate(row.date)),
    taken: z.array(StoredThawTaken).catch([]).parse(row.taken),
    rewritten: false,
  }));
}

/**
 * What the `others` still hold of the row that `one`, which dated it `given`, is given back from: whether a package of
 * theirs is in it, and the first of the last days of those that are. Each that found the row dated by `one` is told what
 * it would have found there without it, so that it can be given back in its turn.
 */
function othersInRow(
  others: readonly OtherAnswer[],
  one: StoredThawTaken,
  given: string,
): { any: boolean; until: string | null } {
  let any = false;
  let until: string | null = null;
  for (const answer of others)
    for (const { moved, ingredientId, profileId } of answer.taken) {
      if (
        moved?.unit !== one.moved!.unit ||
        ingredientId !== one.ingredientId ||
        profileId !== one.profileId
      )
        continue;
      any = true;
      until = earlier(until, answer.until);
      if (!moved.fresh?.thawedOn || moved.fresh.bestBefore !== given) continue;
      moved.fresh = one.moved!.fresh;
      answer.rewritten = true;
    }
  return { any, until };
}

/**
 * A package taken out given back to its freezer ("Cofnij"): as much of it as the fresh row still holds goes back with
 * its number and its day, and the fresh row is as it was before, or gone where there was none.
 *
 * What came to the row since stays: the day a person gave it, with food they added or in place of the day of the
 * package, and another package taken out for another day (`others`), which keeps the row thawed and holds it to its
 * own last day.
 */
async function giveBack(
  tx: Tx,
  one: StoredThawTaken,
  eatBy: string,
  others: readonly OtherAnswer[],
): Promise<void> {
  const moved = one.moved!;
  const unit = moved.unit as 'g' | 'ml' | 'piece';
  const fresh = await tx.inventoryItem.findUnique({
    where: {
      profileId_ingredientId_unit_frozen_parcel: {
        profileId: one.profileId!,
        ingredientId: one.ingredientId,
        unit,
        frozen: false,
        parcel: 0,
      },
    },
  });
  const back = Math.min(moved.quantity, fresh?.quantity ?? 0);
  if (!fresh || back <= NOTHING) return;
  const left = fresh.quantity - back;
  const before = moved.fresh;
  const given = dayGiven(moved, eatBy);
  const still = othersInRow(others, one, given);
  const dayBefore = earlier(before?.bestBefore ?? null, still.until);
  if (left <= NOTHING) await tx.inventoryItem.delete({ where: { id: fresh.id } });
  else
    await tx.inventoryItem.update({
      where: { id: fresh.id },
      data: {
        quantity: left,
        // The day the package gave the row goes with it; one given to the row since stays.
        ...(fresh.bestBefore !== null && isoDate(fresh.bestBefore) === given
          ? {
              bestBefore: dayBefore ? new Date(dayBefore) : null,
              keptPastDate: fresh.keptPastDate || (before?.keptPastDate ?? false),
            }
          : {}),
        ...(still.any ? {} : { thawedOn: before?.thawedOn ? new Date(before.thawedOn) : null }),
      },
    });
  await assertRoomInPantry(tx, one.profileId!);
  await tx.inventoryItem.create({
    data: {
      profileId: one.profileId!,
      ingredientId: one.ingredientId,
      unit,
      quantity: back,
      bestBefore: moved.bestBefore ? new Date(moved.bestBefore) : null,
      frozen: true,
      parcel: one.parcel!,
    },
  });
}
