// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanThawDay } from '@diet-app/shared';
import { DaySettingDialog } from '@/app/(app)/diary/day-setting-dialog';
import { DayVariationsDialog } from '@/app/(app)/meal-plans/day-variations-dialog';
import { LeftoverUndoDialog } from '@/app/(app)/meal-plans/leftover-dialog';
import { ThawNote } from '@/app/(app)/meal-plans/thaw-note';
import { SessionsCard } from '@/app/(app)/settings/sessions-card';
import { api } from '@/lib/api';
import { ApiClientError } from '@/lib/http';
import { aDiaryDay } from '@/testing/diary-day';
import { aMeal, aPlan, aProfile } from '@/testing/plan';
import { spaced } from '@/testing/spaces';
import messages from '../../messages/en.json';
import { ExpenditureCard } from './expenditure-card';
import { KeepWeightCard } from './keep-weight-card';
import { WaterCard } from './water-card';
import { WeightCard } from './weight-card';

const TODAY = '2026-01-05';
const PLAN = aPlan();
const nothing = () => undefined;

const EXPENDITURE = {
  state: 'proposed',
  days: 15,
  weights: 5,
  estimate: 2950,
  kgPerWeek: -0.5,
  maintenance: 2685,
  correction: 270,
  target: 2135,
  targetCorrected: 2405,
  held: false,
  checkedOn: TODAY,
  laterUntil: null,
};
const WATER = {
  day: TODAY,
  ml: 330,
  target: 2000,
  entries: 1,
  last: { id: 'w1', ml: 330, at: `${TODAY}T10:05:00.000Z` },
  days: [],
};
const WEIGHT = {
  id: 'k1',
  profileId: aProfile().id,
  kg: 79,
  recordedAt: `${TODAY}T07:00:00.000Z`,
  createdAt: `${TODAY}T07:00:00.000Z`,
};
/** A pack of chicken for tomorrow's dinner, still in the freezer or taken out. */
const thaw = (out: boolean): PlanThawDay => ({
  date: '2026-01-06',
  quiet: false,
  foods: [
    {
      planId: PLAN.id,
      ingredientId: '88888888-8888-4888-8888-888888888888',
      name: 'Chicken breast',
      amount: 300,
      unit: 'g',
      parcels: [
        {
          parcel: 1,
          profileId: aProfile().id,
          amount: 300,
          date: '2026-01-06',
          mealType: 'dinner',
          out,
        },
      ],
      mealTypes: ['dinner'],
      later: null,
      left: 0,
    },
  ],
});
/** What is read while all is well, by the start of the address. */
const READ: Record<string, unknown> = {
  '/': [],
  '/diary/expenditure': EXPENDITURE,
  '/profiles/': { dailyTarget: 2000, leastTypedTarget: 1200 },
  '/users/me': { weightUnit: 'kg' },
  '/users/me/sessions': [
    {
      id: 's1',
      label: 'Firefox · Linux',
      startedAt: `${TODAY}T08:00:00.000Z`,
      lastUsedAt: `${TODAY}T09:00:00.000Z`,
      endsAt: '2026-02-05T08:00:00.000Z',
    },
  ],
  '/water?': WATER,
  '/weights?': [WEIGHT],
};

type Change = 'post' | 'delete' | 'put';
/** A press of a button by how its name begins, a value written into a field, or a choice from a list, by its label. */
type Step = string | { into: string; write: string } | { from: string; choose: string };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T12:00:00`) });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.spyOn(api, 'get').mockImplementation((path: string) => {
    const known = Object.keys(READ)
      .filter((start) => path.startsWith(start))
      .sort((a, b) => b.length - a.length)[0]!;
    return Promise.resolve(READ[known] as never);
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const water = messages.water;
const weight = messages.weightCard;
const freezer = messages.mealPlans.freezer;
const setting = messages.diary.daySetting;

describe('a change that did not go through', () => {
  it.each<[what: string, Change, Step[], ReactNode]>([
    [
      'keeping the weight that was worked towards',
      'post',
      [messages.keepWeight.keep],
      <KeepWeightCard
        key="c"
        profile={aProfile({ targetWeightKg: 80, targetWeightReached: true })}
      />,
    ],
    [
      'a target worked out from what was really used up',
      'post',
      [messages.expenditure.accept],
      <ExpenditureCard key="c" profile={aProfile()} />,
    ],
    ['water drunk', 'post', ['+250 ml'], <WaterCard key="c" profile={aProfile()} />],
    [
      'water taken off again',
      'delete',
      [water.removeLast],
      <WaterCard key="c" profile={aProfile()} />,
    ],
    [
      'a weight logged',
      'post',
      [{ into: weight.formLabel.replace('{unit}', 'kg'), write: '78.5' }, weight.log],
      <WeightCard key="c" profile={aProfile()} />,
    ],
    [
      'a weight taken off again',
      'delete',
      [weight.removeLatest],
      <WeightCard key="c" profile={aProfile()} />,
    ],
    [
      'what is left in the freezer',
      'post',
      [messages.notifications.thawNone],
      <ThawNote key="c" plan={PLAN} day={thaw(false)} tomorrow today={TODAY} />,
    ],
    [
      'what was taken out of the freezer put back',
      'delete',
      [freezer.thawUndo],
      <ThawNote key="c" plan={PLAN} day={thaw(true)} tomorrow today={TODAY} />,
    ],
    [
      'a leftover taken back',
      'delete',
      [messages.mealPlans.leftover.undo],
      <LeftoverUndoDialog
        key="c"
        planId={PLAN.id}
        meal={aMeal()}
        onClose={nothing}
        onDone={nothing}
      />,
    ],
    [
      'other ways to fill a day',
      'post',
      [],
      <DayVariationsDialog
        key="c"
        planId={PLAN.id}
        day={PLAN.days[0]!}
        aiEnabled={false}
        mealName={(name) => name}
        onClose={nothing}
        onChanged={nothing}
      />,
    ],
    [
      'the kind of a day',
      'put',
      [
        { from: setting.kind, choose: messages.mealPlans.daySettings.kinds.training },
        messages.common.save,
      ],
      <DaySettingDialog
        key="c"
        day={aDiaryDay({ plan: null, weekKind: 'normal' })}
        onSaved={nothing}
        onClose={nothing}
      />,
    ],
    [
      'signing out everywhere',
      'delete',
      [messages.settings.sessionEndAll],
      <SessionsCard key="c" />,
    ],
  ])('is said, with why: %s', async (_what, change, steps, card) => {
    const asked = vi
      .spyOn(api, change)
      .mockRejectedValue(new ApiClientError(0, 'NETWORK', 'Nothing answered.'));
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          {card}
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    for (const step of steps) {
      if (typeof step === 'string')
        await userEvent.click(
          await screen.findByRole('button', { name: spaced(step, { start: true }) }),
        );
      else if ('write' in step)
        await userEvent.type(await screen.findByLabelText(step.into), step.write);
      else await userEvent.selectOptions(await screen.findByLabelText(step.from), step.choose);
    }

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.NETWORK);
    expect(asked).toHaveBeenCalledOnce();
  });
});
