// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { DiaryEntry, MealPlan, Profile, RebalanceResult } from '@diet-app/shared';
import { ConflictException, Logger } from '@nestjs/common';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest';
import { MealPlansService } from '../meal-plans/meal-plans.service.js';
import { seedCatalogue } from '../testing/catalogue.js';
import { resetDatabase, resetUserData } from '../testing/database.js';
import { aPlan, aProfile, as, aUser, type TestUser } from '../testing/factories.js';
import { createTestApp, type TestApp } from '../testing/test-app.js';

const TODAY = new Date().toISOString().slice(0, 10);

/** What a write of a plan is refused with when another change came between its reading and its writing. */
const changedMeanwhile = () =>
  new ConflictException({ error: 'PLAN_CHANGED', message: 'The plan changed meanwhile.' });

describe('an entry of today whose plan cannot be sized to it', () => {
  let t: TestApp;
  let user: TestUser;
  let profile: Profile;
  let plan: MealPlan;
  let warned: MockInstance;
  let failed: MockInstance;

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedCatalogue(t.prisma);
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await resetUserData(t.prisma);
    user = await aUser(t);
    profile = await aProfile(t, user);
    plan = await aPlan(t, user, profile, { startDate: TODAY, durationDays: 1 });
    warned = vi.spyOn(Logger.prototype, 'warn').mockReturnValue(undefined);
    failed = vi.spyOn(Logger.prototype, 'error').mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const write = async () =>
    (
      await t
        .http()
        .post('/api/diary/entries')
        .set(as(user))
        .send({
          profileId: profile.id,
          date: TODAY,
          mealType: 'snack',
          kind: 'meal',
          name: 'Cake at work',
          servings: 1,
          nutrition: { calories: 500 },
        })
        .expect(201)
    ).body as DiaryEntry & { planChange: RebalanceResult | null };
  const kept = () => t.prisma.diaryEntry.count({ where: { profileId: profile.id } });
  const linesOf = (log: MockInstance): string[] =>
    log.mock.calls.map(([line]) => String(line)).filter((line) => line.includes(plan.id));

  it('is written, and the plan is read again and sized when only one other change came in between', async () => {
    const sizing = vi
      .spyOn(t.app.get(MealPlansService), 'rebalance')
      .mockRejectedValueOnce(changedMeanwhile());

    const { planChange } = await write();

    expect(sizing).toHaveBeenCalledTimes(2);
    expect(planChange!.rebalance!.changes.length).toBeGreaterThan(0);
    expect(await kept()).toBe(1);
    expect(linesOf(warned)).toEqual([]);
  });

  it('is written all the same when others keep changing the plan: three tries, and a warning', async () => {
    const sizing = vi
      .spyOn(t.app.get(MealPlansService), 'rebalance')
      .mockImplementation(() => Promise.reject(changedMeanwhile()));

    const { planChange } = await write();

    expect(sizing).toHaveBeenCalledTimes(3);
    expect(planChange).toBeNull();
    expect(await kept()).toBe(1);
    expect(linesOf(warned)).toHaveLength(1);
    expect(linesOf(failed)).toEqual([]);
  });

  it('is written all the same when the sizing breaks: tried once, and an error in the log', async () => {
    const sizing = vi
      .spyOn(t.app.get(MealPlansService), 'rebalance')
      .mockRejectedValue(new Error('no such plate'));

    const { planChange } = await write();

    expect(sizing).toHaveBeenCalledOnce();
    expect(planChange).toBeNull();
    expect(await kept()).toBe(1);
    expect(linesOf(failed)).toHaveLength(1);
  });
});
