// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  dayAfter,
  THAWED_KEEPS_DAYS,
  type ThawAnswer,
  type ThawAnswerRequest,
} from '@diet-app/shared';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { assertRoomInPantry, lockPantries } from '../inventory/pantry-store.js';
import { listsTookFromFreezer } from '../meal-plans/freezer-repick.js';
import { isoDate } from '../meal-plans/plan-days.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockStockRows } from '../shopping-lists/shopping-lists.service.js';
import { pinKey, pinsOf, readThawAnswers, StoredThawTaken, type ThawMove } from './thaw-store.js';

type Tx = Prisma.TransactionClient;

/** Less than this left of a row is nothing: the noise of converting units. */
const NOTHING = 1e-6;

/**
 * What a profile answers to what a day takes out of the freezer ("Wyjęte", "Wybierz paczki", "Nic nie wyjmuję"), and
 * "Cofnij" before the day. A package of the pantry's freezer goes into the fresh stock of its food: one row a food and
 * unit, dated the earlier of its own day and the last day thawed food keeps, and marked thawed, so that it is never
 * frozen again. A package a shopping list took for its plan, and a portion of a rest the plan froze itself, have no
 * row: they are noted. A package taken out is eaten by its plan on its day and the next alone (`thawedFromFreezer`).
 */
@Injectable()
export class ThawService {
  constructor(private readonly prisma: PrismaService) {}

  /** Answer the day `body.date` of the profile `profileId`; the day's answer as it is then. */
  async answer(
    userId: string,
    profileId: string,
    body: ThawAnswerRequest,
    clientToday: string | null,
  ): Promise<ThawAnswer> {
    await this.ownedProfile(userId, profileId);
    const today = clientToday ?? isoDate(new Date());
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
      await holdAnswers(tx, profileId);
      const was = await tx.thawAnswer.findUnique({
        where: { profileId_date: { profileId, date: new Date(body.date) } },
      });
      const kept = z
        .array(StoredThawTaken)
        .catch([])
        .parse(was?.taken ?? []);
      if (body.answer === 'none') {
        const row = await tx.thawAnswer.upsert({
          where: { profileId_date: { profileId, date: new Date(body.date) } },
          create: { profileId, date: new Date(body.date), none: true },
          update: { none: true },
        });
        return toAnswer(body.date, row.none, kept);
      }
      const added = await this.takeOut(tx, userId, body.date, body.taken, today);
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
   * freezer goes back into it with its number and its day, the fresh stock as it was. On the day itself, 409
   * `THAW_ANSWER_KEPT`.
   */
  async undo(
    userId: string,
    profileId: string,
    date: string,
    clientToday: string | null,
  ): Promise<void> {
    await this.ownedProfile(userId, profileId);
    const today = clientToday ?? isoDate(new Date());
    if (date <= today)
      throw new ConflictException({
        error: 'THAW_ANSWER_KEPT',
        message: 'On the day itself what was taken out of the freezer is not taken back.',
      });
    await this.prisma.$transaction(async (tx) => {
      await holdAnswers(tx, profileId);
      const row = await tx.thawAnswer.findUnique({
        where: { profileId_date: { profileId, date: new Date(date) } },
      });
      if (!row) return;
      const taken = z.array(StoredThawTaken).catch([]).parse(row.taken);
      const moved = taken.filter((one) => one.moved && one.parcel !== null && one.profileId);
      await lockOwners(tx, moved);
      for (const one of moved.reverse()) await giveBack(tx, one);
      await tx.thawAnswer.delete({ where: { id: row.id } });
    });
  }

  /**
   * Take out the packages `asked` for the day `date`: each of a plan of the account, a package of a freezer of that
   * plan's kitchen or a portion of a rest the plan froze itself, once. A package taken out already, or gone from its
   * freezer and from the lists of its plans, is left out. What each did to the pantry is answered with it.
   */
  private async takeOut(
    tx: Tx,
    userId: string,
    date: string,
    asked: readonly StoredThawTaken[],
    today: string,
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
    // A package comes out once: one taken out for any day of the kitchen's profiles is left as it is.
    const out = pinsOf(await readThawAnswers(tx, owners, '1970-01-01', '9999-12-31'));
    const took = await listsTookFromFreezer(
      tx,
      [...plans, ...partners].map((plan) => plan.id),
    );
    const wanted: StoredThawTaken[] = [];
    for (const one of asked) {
      const kitchen = kitchenOf(one.planId);
      if (kitchen.length === 0) continue;
      if (one.parcel === null) {
        if (one.profileId === null) wanted.push({ ...one });
        continue;
      }
      const owner = kitchen.find((plan) => plan.profileId === one.profileId);
      if (!owner || out.has(pinKey(owner.profileId, one.ingredientId, one.parcel))) continue;
      out.set(pinKey(owner.profileId, one.ingredientId, one.parcel), date);
      wanted.push({ ...one });
    }
    await lockOwners(tx, wanted);
    const eatBy = dayAfter(date, THAWED_KEEPS_DAYS - 1);
    const added: StoredThawTaken[] = [];
    for (const one of wanted) {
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

  private async ownedProfile(userId: string, profileId: string): Promise<void> {
    const profile = await this.prisma.profile.findFirst({
      where: { id: profileId, userId },
      select: { id: true },
    });
    if (!profile)
      throw new NotFoundException({ error: 'PROFILE_NOT_FOUND', message: 'Profile not found.' });
  }
}

/**
 * Hold the answers of a profile until the transaction ends: two answers of it take turns. A lock of its own, taken
 * before the pantries' and by nothing else, so that it closes no circle with them.
 */
function holdAnswers(tx: Tx, profileId: string): Promise<number> {
  return tx.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`thaw:${profileId}`}, 0))`,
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
        }
      : null,
  };
  // The earlier day of the two: what was fresh may go off before the thawed food does.
  const was =
    fresh && fresh.quantity > NOTHING && fresh.bestBefore ? isoDate(fresh.bestBefore) : null;
  const day = was && was < eatBy ? was : eatBy;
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

/**
 * A package taken out given back to its freezer ("Cofnij"): as much of it as the fresh row still holds goes back with
 * its number and its day, and the fresh row is as it was before, or gone where there was none.
 */
async function giveBack(tx: Tx, one: StoredThawTaken): Promise<void> {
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
  if (left <= NOTHING) await tx.inventoryItem.delete({ where: { id: fresh.id } });
  else
    await tx.inventoryItem.update({
      where: { id: fresh.id },
      data: {
        quantity: left,
        bestBefore: moved.fresh?.bestBefore ? new Date(moved.fresh.bestBefore) : null,
        thawedOn: moved.fresh?.thawedOn ? new Date(moved.fresh.thawedOn) : null,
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
