// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dayAfter, type Profile } from '@diet-app/shared';
import { api } from '@/lib/api';
import { ApiClientError, localDate } from '@/lib/http';
import { aPreview } from '@/testing/calories';
import { aPublicConfig } from '@/testing/public-config';
import messages from '../../../../messages/en.json';
import pl from '../../../../messages/pl.json';
import ProfilePage from './page';
import { plain, wholeText } from '@/testing/spaces';

const aProfile = (name: string, over: Partial<Profile> = {}): Profile => ({
  id: `6f1c2b1e-7a52-4a3a-9d0e-${name.padEnd(12, '0').slice(0, 12)}`,
  userId: '0b9e8d7c-6f5e-4d3c-8b2a-1f0e9d8c7b6a',
  name,
  age: 30,
  sex: null,
  heightCm: 180,
  weightKg: 80,
  targetWeightKg: null,
  targetWeightBy: null,
  mealShares: false,
  waterTargetMl: 2000,
  waterTracking: true,
  expenditureCorrectionKcal: null,
  cookingReminders: true,
  waterReminders: false,
  diaryOnly: false,
  macroGrams: null,
  macroKinds: null,
  weekKinds: null,
  diaryReminders: false,
  diaryReminderHour: 20,
  targetWeightReached: false,
  targetReachedLaterUntil: null,
  activityLevel: 'moderate',
  dietType: 'balanced',
  weeklyLossTarget: '0.5',
  manualCalorieTarget: null,
  mealCount: 3,
  weightReminderCadence: 'weekly',
  customMacroSplit: null,
  customProteinPerKg: null,
  preferences: {
    favoriteIngredientIds: [],
    excludedIngredientIds: [],
    allergens: [],
    dislikedIngredientIds: [],
    preferredCuisines: [],
    maxConsecutiveDaysSameMeal: 2,
    maxTimesPerWeekSameMeal: 3,
    maxMealsPerDaySameKind: null,
    maxMealsPerWeekSameKind: null,
    kindLimits: [],
    inventoryBiasResetEvery: 5,
    labelLimits: {
      saltAtMost: null,
      fiberAtLeast: null,
      saturatedFatAtMost: null,
      sugarsAtMost: null,
    },
    meatlessBreakfasts: false,
    sweetBreakfasts: false,
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

/** The page of an account with `profiles`, on an instance that allows an account `maxProfiles`. */
async function renderPage(profiles: Profile[], maxProfiles: number) {
  vi.spyOn(api, 'get').mockImplementation((path: string) =>
    Promise.resolve(
      (path === '/profiles'
        ? profiles
        : path.endsWith('/calories')
          ? { dailyTarget: 2209, warnings: [], macros: { protein: 0, fat: 0, carbs: 0 } }
          : []) as never,
    ),
  );
  // What a form's figures come to is asked of the API; a test that is about it asks in its own way.
  vi.spyOn(api, 'post').mockResolvedValue(aPreview() as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['config'], aPublicConfig({ accounts: { maxProfiles } }));
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>
        <ProfilePage />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  // A profile is named on its row and over its figures.
  await screen.findAllByText(profiles[0]!.name);
}

describe('the profile page, on how many profiles an account may hold', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const texts = messages.profile;
  /** Open the form of a new profile and fill it in for `name`. */
  const fillIn = async (name: string) => {
    await userEvent.click(screen.getByRole('button', { name: texts.addProfile }));
    await userEvent.type(screen.getByLabelText(new RegExp(`^${texts.name}`)), name);
    await userEvent.type(screen.getByLabelText(texts.age), '30');
    await userEvent.type(screen.getByLabelText(texts.heightCm), '180');
    await userEvent.type(screen.getByLabelText(/^Weight \((kg|lb)\)/), '80');
  };
  const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
  const said = () => screen.queryAllByRole('alert').map((alert) => alert.textContent);

  it('says the number of the instance, and offers another profile under it', async () => {
    await renderPage([aProfile('First'), aProfile('Second')], 4);

    expect(
      screen.getByText(wholeText(/An account on this instance can have up to 4 profiles/)),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: messages.profile.addProfile })).toBeInTheDocument();
  });

  it('offers no other profile at the number, and says which number that is', async () => {
    await renderPage([aProfile('First'), aProfile('Second')], 2);

    expect(screen.queryByRole('button', { name: messages.profile.addProfile })).toBeNull();
    expect(
      screen.getByText(
        wholeText(/You have reached the limit of 2 profiles that this instance allows an account/),
      ),
    ).toBeInTheDocument();
  });

  it('gives the focus to a profile added, by its name, and to what opened a form that is put aside', async () => {
    const profiles = [aProfile('First')];
    await renderPage(profiles, 2);
    const add = () => screen.getByRole('button', { name: messages.profile.addProfile });
    await userEvent.click(add());
    await userEvent.click(screen.getByRole('button', { name: messages.common.cancel }));
    expect(add()).toHaveFocus();

    vi.spyOn(api, 'post').mockImplementation((path: string) => {
      if (path !== '/profiles') return Promise.resolve(aPreview() as never);
      profiles.push(aProfile('Added'));
      return Promise.resolve(profiles.at(-1) as never);
    });
    await userEvent.click(add());
    await userEvent.type(screen.getByLabelText(new RegExp(`^${texts.name}`)), 'Added');
    await userEvent.type(screen.getByLabelText(texts.age), '30');
    await userEvent.type(screen.getByLabelText(texts.heightCm), '180');
    await userEvent.type(screen.getByLabelText(/^Weight \((kg|lb)\)/), '180');
    await userEvent.click(screen.getByRole('button', { name: texts.createProfile }));

    // The account is at its limit then: nothing on the page adds another.
    await waitFor(() => expect(document.activeElement).toHaveTextContent(/^Added$/));
    expect(screen.queryByRole('button', { name: texts.addProfile })).toBeNull();
  });

  it('leaves the form of another profile open once one is made, or deleted, that was asked for before', async () => {
    const profiles = [aProfile('First'), aProfile('Second')];
    await renderPage(profiles, 5);
    let settle: (answer?: unknown) => void = () => undefined;
    const later = () => new Promise((resolve) => (settle = resolve)) as never;
    vi.spyOn(api, 'post').mockImplementation((path: string) =>
      path === '/profiles' ? later() : (Promise.resolve(aPreview()) as never),
    );
    vi.spyOn(api, 'delete').mockImplementation(later);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const edit = (n: number) =>
      userEvent.click(screen.getAllByRole('button', { name: messages.common.edit })[n]!);
    const editing = (name: string) => screen.queryByText(texts.editing.replace('{name}', name));

    await fillIn('Added');
    await press(texts.createProfile);
    await userEvent.click(screen.getByRole('button', { name: messages.common.cancel }));
    await edit(1);
    await act(async () => settle(aProfile('Added')));
    expect(editing('Second')).toBeInTheDocument();

    // The first is deleted while the second's form is open.
    await userEvent.click(screen.getAllByRole('button', { name: messages.common.delete })[0]!);
    await act(async () => settle());
    expect(editing('Second')).toBeInTheDocument();
  });

  it('says over the profiles, and in the form of no other, what went wrong with one put away, deleted or preferred', async () => {
    await renderPage([aProfile('First'), aProfile('Second')], 5);
    let fail: (why: Error) => void = () => undefined;
    const later = () => new Promise((_resolve, reject) => (fail = reject)) as never;
    vi.spyOn(api, 'post').mockImplementation((path: string) =>
      path === '/profiles' ? later() : (Promise.resolve(aPreview()) as never),
    );
    vi.spyOn(api, 'delete').mockImplementation(later);
    vi.spyOn(api, 'patch').mockImplementation(later);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const form = () => screen.getByLabelText(texts.age).closest('form')!;

    // The form of one is put away while it is saved, and another opened.
    await fillIn('Mistyped');
    await press(texts.createProfile);
    await userEvent.click(screen.getByRole('button', { name: messages.common.cancel }));
    await fillIn('Added');
    await act(async () => fail(new Error('no connection')));
    expect(within(form()).queryByRole('alert')).toBeNull();
    expect(said()).toEqual([`Mistyped: ${texts.saveFailed}`]);

    // The one of the form open says it there.
    await press(texts.createProfile);
    await act(async () => fail(new Error('no connection')));
    expect(within(form()).getByRole('alert').textContent).toBe(texts.saveFailed);
    expect(said()).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: messages.common.cancel }));

    // With the form of a profile open that is changed as it is typed in, nothing said it at all.
    await userEvent.click(screen.getAllByRole('button', { name: messages.common.edit })[1]!);
    await userEvent.click(screen.getAllByRole('button', { name: messages.common.delete })[0]!);
    await act(async () => fail(new Error('no connection')));
    expect(said()).toEqual([texts.deleteFailed]);
    await userEvent.click(
      screen.getAllByRole('checkbox', { name: messages.meatlessBreakfasts.label })[0]!,
    );
    await act(async () => fail(new Error('no connection')));
    expect(said()).toEqual([texts.prefsSaveFailed]);
  });

  it('puts the form of a new profile away as another is edited: a failure of it is said by its name, and no form comes back', async () => {
    await renderPage([aProfile('First')], 5);
    let fail: (why: Error) => void = () => undefined;
    vi.spyOn(api, 'post').mockImplementation((path: string) =>
      path === '/profiles'
        ? (new Promise((_resolve, reject) => (fail = reject)) as never)
        : (Promise.resolve(aPreview()) as never),
    );
    const edit = () => userEvent.click(screen.getByRole('button', { name: messages.common.edit }));
    const closed = async () => {
      await press(texts.autosave.done);
      expect(await screen.findByRole('button', { name: texts.addProfile })).toBeInTheDocument();
      expect(screen.queryByLabelText(texts.age)).toBeNull();
    };

    // It fails while the form of the other is open.
    await fillIn('Added');
    await press(texts.createProfile);
    await edit();
    await act(async () => fail(new Error('no connection')));
    expect(said()).toEqual([`Added: ${texts.saveFailed}`]);
    await closed();

    // It failed before the other was opened.
    await fillIn('Added');
    await press(texts.createProfile);
    await act(async () => fail(new Error('no connection')));
    expect(said()).toEqual([texts.saveFailed]);
    await edit();
    await closed();
    expect(said()).toEqual([]);
  });

  it('words an instance that allows one profile as one', async () => {
    await renderPage([aProfile('Only')], 1);

    expect(
      screen.getByText(/An account on this instance can have one profile\./),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /You have reached the limit of one profile that this instance allows an account/,
      ),
    ).toBeInTheDocument();
  });
});

/**
 * The form of the account's one profile, open, on an API that keeps each change it is sent as the
 * real one does, for an account that weighs in `unit` (the browser's own when left out). The form
 * is ready once its first figures are in. `changes` are what the form sent, each to its route.
 */
async function openForm(first: Profile, unit?: 'kg' | 'lb', preview = aPreview()) {
  let kept = first;
  vi.spyOn(api, 'get').mockImplementation((path: string) =>
    Promise.resolve(
      (path === '/profiles'
        ? [kept]
        : path === '/users/me' && unit
          ? { weightUnit: unit }
          : path.endsWith('/calories')
            ? { dailyTarget: 2209, warnings: [], macros: { protein: 0, fat: 0, carbs: 0 } }
            : []) as never,
    ),
  );
  vi.spyOn(api, 'post').mockResolvedValue(preview as never);
  const request = vi
    .spyOn(api, 'request')
    .mockImplementation((path: string, init?: RequestInit) => {
      const change = JSON.parse(String(init?.body)) as Partial<Profile>;
      if (path.endsWith('/preferences')) {
        // As the API keeps them: what a change names, each limit of a label alone.
        const preferences = change as Partial<Profile['preferences']>;
        kept = {
          ...kept,
          preferences: {
            ...kept.preferences,
            ...preferences,
            labelLimits: { ...kept.preferences.labelLimits, ...preferences.labelLimits },
          },
        };
      } else {
        // As the API does: a move into keto or low-carb switches on the limits of fibre and saturated fat not set.
        const into = (diet: string | undefined) => diet === 'keto' || diet === 'low_carb';
        const switchesOn = into(change.dietType) && !into(kept.dietType);
        const limits = kept.preferences.labelLimits;
        kept = {
          ...kept,
          ...change,
          preferences: switchesOn
            ? {
                ...kept.preferences,
                labelLimits: {
                  ...limits,
                  fiberAtLeast: limits.fiberAtLeast ?? 25,
                  saturatedFatAtMost: limits.saturatedFatAtMost ?? 25,
                },
              }
            : kept.preferences,
        };
      }
      return Promise.resolve(kept as never);
    });
  const put = vi.spyOn(api, 'put');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['config'], aPublicConfig());
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <QueryClientProvider client={client}>
        <ProfilePage />
      </QueryClientProvider>
    </NextIntlClientProvider>,
  );
  await userEvent.click(await screen.findByRole('button', { name: messages.common.edit }));
  // Its first figures are in.
  await waitFor(() =>
    expect(screen.queryByRole('status', { name: messages.caloriePreview.waiting })).toBeNull(),
  );
  return {
    /** The changes sent, in the order they were: the route and what was sent to it. */
    changes: () =>
      request.mock.calls
        .filter(([, init]) => init?.method === 'PATCH')
        .map(([path, init]) => [path, JSON.parse(String(init?.body))] as const),
    /** What was sent to a route that takes a whole profile: nothing, ever. */
    put,
    own: `/profiles/${first.id}`,
    preferences: `/profiles/${first.id}/preferences`,
  };
}

/** Leaves the field being typed in, as a tab to the next one does. */
const leave = () => userEvent.tab();

describe("each meal's share of the day in the profile form", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the switch the moment it is ticked, and again once it is not', async () => {
    const { changes, own } = await openForm(aProfile('Me'), 'kg');
    const box = screen.getByRole('checkbox', { name: new RegExp(messages.profile.mealShares) });

    expect(box).not.toBeChecked();
    await userEvent.click(box);
    await waitFor(() => expect(changes()).toEqual([[own, { mealShares: true }]]));
    await userEvent.click(box);
    await waitFor(() => expect(changes()).toHaveLength(2));
    expect(changes()[1]).toEqual([own, { mealShares: false }]);
  });
});

describe('the day of the target weight in the profile form', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const texts = messages.profile;
  /** The day `days` days from the browser's today. */
  const inDays = (days: number) => dayAfter(localDate(), days);
  /** A day as the English of the page says it. */
  const dateOf = (day: string) =>
    new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(`${day}T00:00:00Z`),
    );
  const dayField = () => screen.getByLabelText(texts.targetWeightBy, { exact: false });
  const setPace = () => screen.queryByRole('button', { name: texts.goalSetPace });
  /** The pace of `kg` a week, named with what it comes to. */
  const pace = (kg: string) =>
    within(screen.getByRole('group', { name: texts.pace })).getByRole('radio', {
      name: new RegExp(`^Lose ${kg.replace('.', '\\.')}\\s?kg a week`),
    });

  it('keeps the day once its field is left, and gives it up again', async () => {
    const { changes, own } = await openForm(aProfile('Me', { targetWeightKg: 75 }));

    await userEvent.type(dayField(), '2027-03-01');
    await leave();
    await waitFor(() => expect(changes()).toEqual([[own, { targetWeightBy: '2027-03-01' }]]));

    await userEvent.clear(dayField());
    await leave();
    await waitFor(() => expect(changes()).toHaveLength(2));
    expect(changes()[1]).toEqual([own, { targetWeightBy: null }]);
  });

  it('follows the day and the target weight as they are typed, before either is kept', async () => {
    await openForm(aProfile('Me', { targetWeightKg: 75 }), 'kg');
    const needs = 'To get there, the weight has to fall by about 0.5 kg a week.';
    expect(screen.queryByText(needs)).toBeNull();

    await userEvent.type(dayField(), inDays(70));
    expect(await screen.findByText(needs)).toBeInTheDocument();

    expect(screen.getByText(texts.goalPaceChosen)).toBeInTheDocument();

    // 78 kg is 2 kg to lose in ten weeks: 0.2 kg a week, which a quarter of a kilogram reaches.
    const target = screen.getByLabelText(/^Weight to work towards/);
    await userEvent.clear(target);
    await userEvent.type(target, '78');
    expect(
      await screen.findByText('To get there, the weight has to fall by about 0.2 kg a week.'),
    ).toBeInTheDocument();
    expect(screen.getByText('A pace of 0.25 kg a week is enough.')).toBeInTheDocument();
  });

  it('names the slowest pace that gets there and chooses it at a press, which a change of another field leaves as it is', async () => {
    // 5 kg in ten weeks: half a kilogram a week, which the pace of a kilogram does too but faster.
    const { changes, own } = await openForm(
      aProfile('Me', { targetWeightKg: 75, targetWeightBy: inDays(70), weeklyLossTarget: '1.0' }),
      'kg',
    );

    expect(
      screen.getByText('To get there, the weight has to fall by about 0.5 kg a week.'),
    ).toBeInTheDocument();
    expect(screen.getByText('A pace of 0.5 kg a week is enough.')).toBeInTheDocument();
    await userEvent.click(setPace()!);

    expect(pace('0.5')).toBeChecked();
    await waitFor(() => expect(changes()).toEqual([[own, { weeklyLossTarget: '0.5' }]]));
    expect(screen.getByText(texts.goalPaceChosen)).toBeInTheDocument();
    expect(setPace()).toBeNull();

    // Another part of the profile changed after it sends that part alone, and the pace stays chosen.
    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'vegetarian');
    await waitFor(() => expect(changes()).toHaveLength(2));
    expect(changes()[1]).toEqual([own, { dietType: 'vegetarian' }]);
    expect(pace('0.5')).toBeChecked();
  });

  it('gives the day the fastest pace a plan keeps gets there around, for a day too near, and chooses that pace', async () => {
    // 5 kg in two weeks is more than the 0.63 kg a week the two fastest paces are slowed to: that takes 56 days.
    const { changes, own } = await openForm(
      aProfile('Me', { targetWeightKg: 75, targetWeightBy: inDays(14) }),
      'kg',
    );

    expect(
      screen.getByText('To get there, the weight has to fall by about 2.5 kg a week.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        `That is faster than a safe pace. At the fastest safe one, 0.63 kg a week, the weight reaches the target around ${dateOf(inDays(56))}.`,
      ),
    ).toBeInTheDocument();
    await userEvent.click(setPace()!);

    expect(pace('0.75')).toBeChecked();
    await waitFor(() => expect(changes()).toEqual([[own, { weeklyLossTarget: '0.75' }]]));
    expect(setPace()).toBeNull();
  });

  it('says that a day gone is gone', async () => {
    await openForm(aProfile('Me', { targetWeightKg: 75, targetWeightBy: inDays(-1) }));

    expect(screen.getByText(texts.goalPassed)).toBeInTheDocument();
    expect(setPace()).toBeNull();
  });

  it('says nothing of a day for a weight reached already', async () => {
    await openForm(aProfile('Me', { targetWeightKg: 80, targetWeightBy: inDays(70) }));

    expect(screen.queryByText(/To get there/)).toBeNull();
    expect(screen.queryByText(texts.goalPassed)).toBeNull();
    expect(setPace()).toBeNull();
  });

  it('names no pace where a target typed by hand sets the calorie target', async () => {
    await openForm(
      aProfile('Me', {
        targetWeightKg: 75,
        targetWeightBy: inDays(70),
        manualCalorieTarget: 1900,
      }),
      'kg',
      aPreview({ source: 'manual_override', dailyTarget: 1900 }),
    );

    expect(
      screen.getByText('To get there, the weight has to fall by about 0.5 kg a week.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/is enough/)).toBeNull();
    expect(setPace()).toBeNull();
  });

  it('says the amounts in pounds for an account that weighs in them', async () => {
    await openForm(
      aProfile('Me', { targetWeightKg: 75, targetWeightBy: inDays(70), weeklyLossTarget: '1.0' }),
      'lb',
    );

    expect(
      await screen.findByText('To get there, the weight has to fall by about 1.1 lb a week.'),
    ).toBeInTheDocument();
    expect(screen.getByText('A pace of 1.1 lb a week is enough.')).toBeInTheDocument();
  });

  it('gives a new profile the day typed in its form', async () => {
    await renderPage([aProfile('First')], 2);
    const post = vi
      .spyOn(api, 'post')
      .mockImplementation((path: string) =>
        Promise.resolve((path === '/profiles' ? aProfile('New') : aPreview()) as never),
      );
    await userEvent.click(screen.getByRole('button', { name: texts.addProfile }));
    await userEvent.type(screen.getByLabelText(new RegExp(`^${texts.name}`)), 'New');
    await userEvent.type(screen.getByLabelText(texts.age), '30');
    await userEvent.type(screen.getByLabelText(texts.heightCm), '180');
    // The unit follows the language the test's browser gives; 180 is a weight in either.
    await userEvent.type(screen.getByLabelText(/^Weight \((kg|lb)\)/), '180');
    await userEvent.type(dayField(), '2027-06-30');

    await userEvent.click(screen.getByRole('button', { name: texts.createProfile }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/profiles', expect.anything()));
    expect(post.mock.calls.find(([path]) => path === '/profiles')![1]).toMatchObject({
      targetWeightBy: '2027-06-30',
    });
  });
});

describe('the kinds of the macros in the profile form', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends the kinds the lists hold as they change, and none once every macro is an aim again', async () => {
    const { changes, own } = await openForm(aProfile('Me'));
    const lists = screen.getByRole('group', { name: messages.profile.kinds.title });
    const list = (macro: 'protein' | 'fat') =>
      within(lists).getByRole('combobox', { name: messages.profile.kinds[macro] });

    await userEvent.selectOptions(list('protein'), 'least');
    await waitFor(() =>
      expect(changes()).toEqual([
        [own, { macroKinds: { protein: 'least', fat: 'aim', carbs: 'aim' } }],
      ]),
    );
    await userEvent.selectOptions(list('protein'), 'aim');
    await waitFor(() => expect(changes().at(-1)).toEqual([own, { macroKinds: null }]));
  });
});

describe('the week in the profile form', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const days = () =>
    within(screen.getByRole('group', { name: messages.profile.weekKinds })).getAllByRole(
      'combobox',
    ) as HTMLSelectElement[];

  it('names the days Monday first and shows the kinds the profile keeps', async () => {
    await openForm(
      aProfile('Me', {
        weekKinds: ['training', 'normal', 'training', 'normal', 'training', 'normal', 'rest'],
      }),
    );

    // Each day's name stands before its choice.
    expect(days().map((day) => day.previousElementSibling?.textContent)).toEqual([
      'Mon',
      'Tue',
      'Wed',
      'Thu',
      'Fri',
      'Sat',
      'Sun',
    ]);
    expect(days().map((day) => day.value)).toEqual([
      'training',
      'normal',
      'training',
      'normal',
      'training',
      'normal',
      'rest',
    ]);
  });

  it('sends the week as a day changes, and none once every day is usual again', async () => {
    const { changes, own } = await openForm(aProfile('Me'));
    expect(days().map((day) => day.value)).toEqual(Array(7).fill('normal'));

    await userEvent.selectOptions(days()[0]!, 'training');
    await waitFor(() =>
      expect(changes()).toEqual([
        [
          own,
          { weekKinds: ['training', 'normal', 'normal', 'normal', 'normal', 'normal', 'normal'] },
        ],
      ]),
    );
    await userEvent.selectOptions(days()[6]!, 'rest');
    await waitFor(() =>
      expect(changes().at(-1)).toEqual([
        own,
        { weekKinds: ['training', 'normal', 'normal', 'normal', 'normal', 'normal', 'rest'] },
      ]),
    );
    await userEvent.selectOptions(days()[0]!, 'normal');
    await userEvent.selectOptions(days()[6]!, 'normal');
    await waitFor(() => expect(changes().at(-1)).toEqual([own, { weekKinds: null }]));
  });
});

describe('the reminder to write the day down in the profile form', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is off at 20:00 to begin with, and sends the switch and the hour each as it changes', async () => {
    const { changes, own } = await openForm(aProfile('Me'));
    const box = screen.getByRole('checkbox', { name: new RegExp(messages.profile.diaryReminders) });
    const hour = screen.getByRole('combobox', { name: messages.profile.diaryReminderHour });
    expect(box).not.toBeChecked();
    expect(hour).toHaveValue('20');
    // As the reader's clock says them: the narrow space before the half of the day is a space to the eye.
    expect(
      within(hour)
        .getAllByRole('option')
        .map((option) => option.textContent?.replace(/\s/g, ' ')),
    ).toEqual(['6:00 PM', '7:00 PM', '8:00 PM', '9:00 PM', '10:00 PM', '11:00 PM']);

    await userEvent.click(box);
    await waitFor(() => expect(changes()).toEqual([[own, { diaryReminders: true }]]));
    await userEvent.selectOptions(hour, '21');
    await waitFor(() => expect(changes().at(-1)).toEqual([own, { diaryReminderHour: 21 }]));
  });
});

describe('the limits from labels in the profile form', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const texts = messages.profile;
  const box = (limit: keyof typeof texts.labelLimit) =>
    screen.getByRole('checkbox', { name: texts.labelLimit[limit] });

  it('shows the limits a move into keto switched on, and sends a limit ticked right after alone', async () => {
    const { changes, own, preferences } = await openForm(aProfile('Me'));

    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'keto');
    // The line under the choice says what the move does.
    expect(screen.getByText(plain(texts.dietLimitsOn))).toBeInTheDocument();
    await userEvent.click(box('saltAtMost'));

    await waitFor(() => expect(box('fiberAtLeast')).toBeChecked());
    expect(box('saturatedFatAtMost')).toBeChecked();
    expect(box('saltAtMost')).toBeChecked();
    expect(box('sugarsAtMost')).not.toBeChecked();
    await waitFor(() =>
      expect(changes()).toEqual([
        [own, { dietType: 'keto' }],
        [preferences, { labelLimits: { saltAtMost: 5 } }],
      ]),
    );
  });

  it('keeps a limit ticked here ticked while the answer to a change before it comes without it', async () => {
    await openForm(aProfile('Me'));
    // Every answer waits until the test lets it come.
    const request = vi.mocked(api.request);
    const answer = request.getMockImplementation()!;
    const held: (() => void)[] = [];
    request.mockImplementation(
      (path: string, init?: RequestInit) =>
        new Promise((resolve) => held.push(() => resolve(answer(path, init)))) as never,
    );

    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'keto');
    await userEvent.click(box('saltAtMost'));
    // The move's answer comes, the limits it switched on with it and no salt, before the tick is even sent.
    await act(async () => held.shift()!());
    expect(box('saltAtMost')).toBeChecked();
    expect(box('fiberAtLeast')).toBeChecked();
    await waitFor(() => expect(held).toHaveLength(1));
    await act(async () => held.shift()!());
    expect(box('saltAtMost')).toBeChecked();
  });

  it('keeps a limit unticked here unticked, whatever a change of something else keeps', async () => {
    const { changes, own, preferences } = await openForm(aProfile('Me'));

    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'low_carb');
    await waitFor(() => expect(box('fiberAtLeast')).toBeChecked());
    await userEvent.click(box('fiberAtLeast'));
    // A change of the number of meals is kept after it, with the profile as it stands.
    const meals = screen.getByLabelText(texts.mealsPerDay);
    await userEvent.clear(meals);
    await userEvent.type(meals, '4');
    await leave();

    await waitFor(() =>
      expect(changes()).toEqual([
        [own, { dietType: 'low_carb' }],
        [preferences, { labelLimits: { fiberAtLeast: null } }],
        [own, { mealCount: 4 }],
      ]),
    );
    expect(box('fiberAtLeast')).not.toBeChecked();
    expect(box('saturatedFatAtMost')).toBeChecked();
  });
});

describe('the profile form, on the custom diet', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const texts = messages.profile;
  const share = (part: 'protein' | 'fat' | 'carbs') => screen.getByLabelText(texts.split[part]);
  const type = async (part: 'protein' | 'fat' | 'carbs', value: string) => {
    await userEvent.clear(share(part));
    await userEvent.type(share(part), value);
  };

  it("asks for the split only on that diet, and begins with the balanced diet's", async () => {
    await openForm(aProfile('Me'));
    expect(screen.queryByRole('group', { name: texts.customSplit })).toBeNull();

    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'custom');

    expect(screen.getByRole('group', { name: texts.customSplit })).toBeInTheDocument();
    expect(
      [share('protein'), share('fat'), share('carbs')].map(
        (field) => (field as HTMLInputElement).value,
      ),
    ).toEqual(['25', '30', '45']);
    expect(screen.getByText('Adds up to 100%.')).toBeInTheDocument();
  });

  it('keeps the custom diet at once with the split it begins with', async () => {
    const { changes, own } = await openForm(aProfile('Me'));

    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'custom');

    await waitFor(() =>
      expect(changes()).toEqual([
        [own, { dietType: 'custom', customMacroSplit: { protein: 25, fat: 30, carbs: 45 } }],
      ]),
    );
  });

  it('says what the three add up to while they are typed, and keeps nothing that does not add up to a hundred', async () => {
    const { changes } = await openForm(aProfile('Me'));
    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'custom');
    await waitFor(() => expect(changes()).toHaveLength(1));

    await type('protein', '30');
    expect(
      screen.getByText('The three add up to 105%. They have to add up to 100.'),
    ).toBeInTheDocument();
    await leave();

    expect(await screen.findByRole('alert')).toHaveTextContent(plain(texts.splitSumRefused));
    expect(changes()).toHaveLength(1);
  });

  it('says no more of a split that did not add up once another diet is chosen, and closes', async () => {
    const { changes, own } = await openForm(
      aProfile('Me', {
        dietType: 'custom',
        customMacroSplit: { protein: 25, fat: 30, carbs: 45 },
      }),
    );
    await type('protein', '30');
    await leave();
    expect(await screen.findByRole('alert')).toHaveTextContent(plain(texts.splitSumRefused));

    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'balanced');

    await waitFor(() => expect(changes()).toEqual([[own, { dietType: 'balanced' }]]));
    expect(screen.queryByRole('alert')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: texts.autosave.done }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Me' })).toBeNull());
  });

  it('keeps the split once the three add up to a hundred, and says no more that it was not kept', async () => {
    const { changes, own } = await openForm(aProfile('Me'));
    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'custom');
    await type('protein', '30');
    await type('fat', '40');
    await type('carbs', '30');

    await leave();

    await waitFor(() =>
      expect(changes().at(-1)).toEqual([
        own,
        { customMacroSplit: { protein: 30, fat: 40, carbs: 30 } },
      ]),
    );
    expect(screen.queryByText(plain(texts.splitSumRefused))).toBeNull();
  });

  it('keeps protein per kilogram with the split it comes to at the target the figures give', async () => {
    const { changes, own } = await openForm(aProfile('Me'));
    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'custom');
    await waitFor(() => expect(changes()).toHaveLength(1));

    await userEvent.click(screen.getByRole('radio', { name: texts.customWayPerKg }));

    // 1.6 g a kilogram of 80 kg: 128 g, 512 kcal of the preview's 2209; fat 30 %, carbohydrate the rest.
    expect(
      await screen.findByText(
        wholeText(
          'At your weight that is 128 g of protein, 23% of a target of 2209 kcal. Carbohydrates are the rest: 47%.',
        ),
        { normalizer: (text) => text.replaceAll('\u00a0', ' ') },
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(changes().at(-1)).toEqual([
        own,
        { customMacroSplit: { protein: 23, fat: 30, carbs: 47 }, customProteinPerKg: 1.6 },
      ]),
    );
  });

  it('refuses protein per kilogram past a limit, saying which grams fit, and sends nothing of it', async () => {
    const { changes } = await openForm(aProfile('Me'));
    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'custom');
    await userEvent.click(screen.getByRole('radio', { name: texts.customWayPerKg }));
    await waitFor(() => expect(changes()).toHaveLength(2));

    // Fat at 75 % leaves protein at most 20 %: 1.6 g a kilogram of 80 kg is 23 % of 2209 kcal. The line says the
    // grams the limit keeps, 20 % of it, not the 128 g asked for.
    const fat = screen.getByLabelText(texts.perKgFat);
    await userEvent.clear(fat);
    await userEvent.type(fat, '75');
    expect(
      screen.getByText(
        wholeText(
          'At your weight that is 110 g of protein, 20% of a target of 2209 kcal. Carbohydrates are the rest: 5%.',
        ),
        { normalizer: (text) => text.replaceAll(' ', ' ') },
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('At this target and weight, 0.8 to 1.3 g per kg fit.', {
        normalizer: (text) => text.replaceAll('\u00a0', ' '),
      }),
    ).toBeInTheDocument();
    await leave();

    expect(await screen.findByRole('alert')).toHaveTextContent(plain(texts.perKgRefused));
    expect(changes()).toHaveLength(2);
  });

  it('says the bounds of protein per kilogram and the tenths it takes, and works nothing out of a figure past them', async () => {
    const { changes } = await openForm(aProfile('Me'));
    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'custom');
    await userEvent.click(screen.getByRole('radio', { name: texts.customWayPerKg }));
    await waitFor(() => expect(changes()).toHaveLength(2));
    const perKg = screen.getByLabelText(texts.perKgProtein);

    await userEvent.clear(perKg);
    await userEvent.type(perKg, '0.5');
    await leave();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('Type a number from 0.8 to 3.'),
    );
    // The form has a weight and a target: it does not say it waits for them, and works nothing out of 0.5 g.
    expect(screen.queryByText(plain(texts.perKgWaiting))).toBeNull();
    expect(screen.queryByText(/^At your weight that is/)).toBeNull();

    await userEvent.clear(perKg);
    await userEvent.type(perKg, '1.65');
    await leave();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Type a number from 0.8 to 3, in steps of 0.1.',
      ),
    );
    // 1.65 g is past the tenths it goes by: nothing is worked out of it, and the form does not say it waits.
    expect(screen.queryByText(/^At your weight that is/)).toBeNull();
    expect(screen.queryByText(plain(texts.perKgWaiting))).toBeNull();

    await userEvent.clear(perKg);
    await leave();
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(texts.autosave.required),
    );
    expect(screen.queryByText(/^At your weight that is/)).toBeNull();
    expect(changes()).toHaveLength(2);
  });

  it('forgets what was refused of grams once the split is typed in per cent again, sending nothing', async () => {
    const { changes } = await openForm(aProfile('Me'));
    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'custom');
    await waitFor(() => expect(changes()).toHaveLength(1));
    await userEvent.click(screen.getByRole('radio', { name: texts.customUnitGrams }));
    const grams = screen.getByLabelText(texts.splitGrams.protein);
    await userEvent.clear(grams);
    await userEvent.type(grams, '0');
    await leave();
    expect(await screen.findByRole('alert')).toHaveTextContent('Type a number from 1 to 2000.');

    await userEvent.click(screen.getByRole('radio', { name: texts.customUnitPercent }));

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(changes()).toHaveLength(1);
  });

  it('says the bounds of a number as the language writes them', () => {
    const say = createTranslator({ locale: 'pl', messages: pl, namespace: 'profile.autosave' });

    expect(say('steps', { min: 0.8, max: 3, step: 0.1 })).toBe(
      'Wpisz liczbę od 0,8\u00a0do 3, co 0,1.',
    );
    expect(say('between', { min: 250, max: 10000 })).toBe('Wpisz liczbę od 250\u00a0do 10000.');
    expect(say('whole', { min: 1, max: 2000 })).toBe('Wpisz liczbę całkowitą od 1\u00a0do 2000.');
  });

  it('says what grams come to, and keeps them as the shares of their energy', async () => {
    const { changes, own } = await openForm(aProfile('Me'));
    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'custom');
    await waitFor(() => expect(changes()).toHaveLength(1));

    await userEvent.click(screen.getByRole('radio', { name: texts.customUnitGrams }));
    // The grams begin at what the split comes to at the target: 25, 30 and 45 % of 2209 kcal.
    const grams = screen.getByLabelText(texts.splitGrams.protein) as HTMLInputElement;
    expect(grams.value).toBe('138');
    await userEvent.clear(grams);
    await userEvent.type(grams, '150');
    await leave();

    expect(
      screen.getByText(
        wholeText('These grams come to 2262 kcal: 27% protein, 29% fat, 44% carbohydrates.'),
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(changes().at(-1)).toEqual([
        own,
        { customMacroSplit: { protein: 27, fat: 29, carbs: 44 } },
      ]),
    );
    // The grams were kept once, and choosing how to type the split keeps nothing.
    expect(changes()).toHaveLength(2);
    await userEvent.click(screen.getByRole('radio', { name: texts.customUnitPercent }));
    expect((screen.getByLabelText(texts.split.protein) as HTMLInputElement).value).toBe('27');
    expect((screen.getByLabelText(texts.split.fat) as HTMLInputElement).value).toBe('29');
    expect((screen.getByLabelText(texts.split.carbs) as HTMLInputElement).value).toBe('44');
    await leave();
    expect(changes()).toHaveLength(2);
  });

  it('begins protein per kilogram with the fat of the split as it is typed', async () => {
    await openForm(
      aProfile('Me', { dietType: 'custom', customMacroSplit: { protein: 30, fat: 40, carbs: 30 } }),
    );
    const fat = screen.getByLabelText(texts.split.fat);
    await userEvent.clear(fat);
    await userEvent.type(fat, '35');

    await userEvent.click(screen.getByRole('radio', { name: texts.customWayPerKg }));

    expect((screen.getByLabelText(texts.perKgFat) as HTMLInputElement).value).toBe('35');
  });

  it('says where grams take a share past a limit of a split, and does not keep them', async () => {
    const { changes } = await openForm(aProfile('Me'));
    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'custom');
    await waitFor(() => expect(changes()).toHaveLength(1));
    await userEvent.click(screen.getByRole('radio', { name: texts.customUnitGrams }));

    // 30 g of protein is 120 kcal of the 1782 these grams come to with 74 g of fat and 249 of carbohydrate: 7 %, under the least of 10 %.
    const grams = screen.getByLabelText(texts.splitGrams.protein);
    await userEvent.clear(grams);
    await userEvent.type(grams, '30');
    await leave();

    expect(
      screen.getByText(
        'This split goes past the limits: protein 10–\u206045%, fat 15–\u206075%, carbohydrates 5–\u206070%.',
      ),
    ).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(plain(texts.splitLimitsRefused));
    expect(changes()).toHaveLength(1);
  });

  it('shows a profile on the custom diet the split it has, and sends only the diet for one that goes to another', async () => {
    const { changes, own } = await openForm(
      aProfile('Me', { dietType: 'custom', customMacroSplit: { protein: 30, fat: 40, carbs: 30 } }),
    );
    expect(
      [share('protein'), share('fat'), share('carbs')].map(
        (field) => (field as HTMLInputElement).value,
      ),
    ).toEqual(['30', '40', '30']);

    await userEvent.selectOptions(screen.getByLabelText(texts.dietType), 'vegan');

    // The API keeps the split for when the profile goes back.
    await waitFor(() => expect(changes()).toEqual([[own, { dietType: 'vegan' }]]));
  });
});

describe('the profile form, on the meals with one kind of protein', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const texts = messages.profile;
  const kinds = messages.enums.proteinKind;
  const kindFields = () => screen.getAllByLabelText(texts.kindLimitKind) as HTMLSelectElement[];
  const dayFields = () => screen.getAllByLabelText(texts.kindLimitPerDay) as HTMLInputElement[];
  const weekFields = () => screen.getAllByLabelText(texts.kindLimitPerWeek) as HTMLInputElement[];

  it('are part of the variety of a plan, start without a limit and keep none for a field emptied', async () => {
    const { changes, preferences } = await openForm(aProfile('Me'));

    const variety = screen.getByRole('region', { name: texts.section.variety });
    const perDay = within(variety).getByLabelText(texts.maxMealsPerDaySameKind);
    expect(perDay).toHaveValue(null);
    expect(perDay).toHaveAttribute('placeholder', texts.noLimit);
    expect(within(variety).getByLabelText(texts.maxMealsPerWeekSameKind)).toHaveValue(null);
    expect(screen.queryByLabelText(texts.kindLimitKind)).toBeNull();
    await userEvent.type(perDay, '2');
    await userEvent.clear(perDay);
    await leave();

    await waitFor(() =>
      expect(changes()).toEqual([
        [
          preferences,
          { maxMealsPerDaySameKind: null, maxMealsPerWeekSameKind: null, kindLimits: [] },
        ],
      ]),
    );
  });

  it('keep the two numbers and the exceptions typed, leaving out an exception with no number', async () => {
    const { changes, preferences } = await openForm(aProfile('Me'));
    await userEvent.type(screen.getByLabelText(texts.maxMealsPerDaySameKind), '2');
    await userEvent.type(screen.getByLabelText(texts.maxMealsPerWeekSameKind), '7');

    await userEvent.click(screen.getByRole('button', { name: texts.addKindLimit }));
    await userEvent.selectOptions(kindFields()[0]!, 'fish');
    await userEvent.type(dayFields()[0]!, '1');
    // A second exception, with nothing typed in it.
    await userEvent.click(screen.getByRole('button', { name: texts.addKindLimit }));
    expect(kindFields()[1]).toHaveValue('chicken');

    await waitFor(() =>
      expect(changes().at(-1)).toEqual([
        preferences,
        {
          maxMealsPerDaySameKind: 2,
          maxMealsPerWeekSameKind: 7,
          kindLimits: [{ kind: 'fish', perDay: 1, perWeek: null }],
        },
      ]),
    );
  });

  it('show the exceptions a profile has, offer each kind once, and keep one taken out', async () => {
    const { changes, preferences } = await openForm(
      aProfile('Me', {
        preferences: {
          ...aProfile('Me').preferences,
          kindLimits: [
            { kind: 'eggs', perDay: null, perWeek: 2 },
            { kind: 'fish', perDay: 1, perWeek: null },
          ],
        },
      }),
    );

    expect(kindFields().map((field) => field.value)).toEqual(['eggs', 'fish']);
    expect(dayFields().map((field) => field.value)).toEqual(['', '1']);
    expect(weekFields().map((field) => field.value)).toEqual(['2', '']);
    expect(dayFields()[0]).toHaveAttribute('placeholder', texts.sameAsAbove);
    // The kind of the other exception cannot be chosen twice.
    expect(within(kindFields()[0]!).getByRole('option', { name: kinds.fish })).toBeDisabled();
    expect(within(kindFields()[0]!).getByRole('option', { name: kinds.beef })).toBeEnabled();

    await userEvent.click(
      screen.getByRole('button', { name: `Remove the exception: ${kinds.eggs}` }),
    );

    await waitFor(() =>
      expect(changes()).toEqual([
        [
          preferences,
          {
            maxMealsPerDaySameKind: null,
            maxMealsPerWeekSameKind: null,
            kindLimits: [{ kind: 'fish', perDay: 1, perWeek: null }],
          },
        ],
      ]),
    );
  });

  it('offer no other exception once every kind has one', async () => {
    await openForm(aProfile('Me'));

    for (let added = 0; added < 9; added += 1)
      await userEvent.click(screen.getByRole('button', { name: texts.addKindLimit }));

    expect(new Set(kindFields().map((field) => field.value)).size).toBe(9);
    expect(screen.queryByRole('button', { name: texts.addKindLimit })).toBeNull();
  });
});

describe('the profile page, on the cuisines a profile likes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const cuisine = (name: string) => screen.getByRole('checkbox', { name });

  it('shows the ones the profile has, among all the application knows', async () => {
    await renderPage(
      [
        aProfile('Me', {
          preferences: { ...aProfile('Me').preferences, preferredCuisines: ['asian'] },
        }),
      ],
      2,
    );

    expect(screen.getByRole('group', { name: messages.profile.cuisinesLabel })).toBeInTheDocument();
    expect(cuisine('Asian')).toBeChecked();
    expect(cuisine('Polish')).not.toBeChecked();
    expect(
      screen.getAllByRole('checkbox', {
        name: /^(Polish|Italian|Asian|Mediterranean|Middle Eastern|Mexican|American|Indian)$/,
      }),
    ).toHaveLength(8);
  });

  it('shows a tick at once and keeps it with the profile, in the order the application lists cuisines', async () => {
    // An API that keeps what it is sent, as the real one does: the page reads the profile again after every change.
    let kept = aProfile('Me', {
      preferences: { ...aProfile('Me').preferences, preferredCuisines: ['asian'] },
    });
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      Promise.resolve(
        (path === '/profiles'
          ? [kept]
          : path.endsWith('/calories')
            ? { dailyTarget: 2209, warnings: [], macros: { protein: 0, fat: 0, carbs: 0 } }
            : []) as never,
      ),
    );
    const patch = vi.spyOn(api, 'patch').mockImplementation((_path: string, body: unknown) => {
      kept = {
        ...kept,
        preferences: { ...kept.preferences, ...(body as Partial<Profile['preferences']>) },
      };
      return Promise.resolve(kept as never);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['config'], aPublicConfig());
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider client={client}>
          <ProfilePage />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    await screen.findByRole('checkbox', { name: 'Asian', checked: true });

    await userEvent.click(cuisine('Polish'));
    expect(cuisine('Polish')).toBeChecked();
    await vi.waitFor(() => expect(cuisine('Asian')).toBeEnabled());
    await userEvent.click(cuisine('Asian'));

    expect(patch.mock.calls.map(([path, body]) => [path, body])).toEqual([
      [`/profiles/${kept.id}/preferences`, { preferredCuisines: ['polish', 'asian'] }],
      [`/profiles/${kept.id}/preferences`, { preferredCuisines: ['polish'] }],
    ]);
    await vi.waitFor(() => expect(cuisine('Asian')).not.toBeChecked());
    expect(cuisine('Polish')).toBeChecked();
  });

  it('takes a tick back, and says so, when the API refuses the change', async () => {
    const profile = aProfile('Me');
    await renderPage([profile], 2);
    vi.spyOn(api, 'patch').mockRejectedValue(
      new ApiClientError(409, 'WRITE_CONFLICT', 'the text of the API'),
    );

    await userEvent.click(cuisine('Polish'));

    await vi.waitFor(() => expect(cuisine('Polish')).not.toBeChecked());
    // Said on the page itself: the form, which is where a refusal used to be shown, is closed.
    expect(screen.getByRole('alert')).toHaveTextContent(messages.errors.WRITE_CONFLICT);
  });
});

describe('the profile page, on what breakfasts are held to', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const box = () => screen.getByRole('checkbox', { name: messages.meatlessBreakfasts.label });

  it('shows the preference and keeps a change of it with the profile', async () => {
    await renderPage([aProfile('Me', { dietType: 'balanced' })], 2);
    const patch = vi
      .spyOn(api, 'patch')
      .mockImplementation(() => Promise.resolve(aProfile('Me') as never));

    expect(box()).not.toBeChecked();
    expect(box()).toHaveAccessibleDescription(messages.meatlessBreakfasts.profileHint);
    await userEvent.click(box());

    expect(patch).toHaveBeenCalledWith(expect.stringMatching(/\/preferences$/), {
      meatlessBreakfasts: true,
    });
  });

  it('shows it ticked and fixed on a vegan profile, whatever it keeps', async () => {
    await renderPage([aProfile('Me', { dietType: 'vegan' })], 2);

    expect(box()).toBeChecked();
    expect(box()).toBeDisabled();
    expect(box()).toHaveAccessibleDescription(messages.meatlessBreakfasts.already);
  });

  it('keeps sweet breakfasts by themselves: the preference of meat and fish is no part of the change', async () => {
    await renderPage([aProfile('Me', { dietType: 'balanced' })], 2);
    const patch = vi
      .spyOn(api, 'patch')
      .mockImplementation(() => Promise.resolve(aProfile('Me') as never));
    const sweet = screen.getByRole('checkbox', { name: messages.sweetBreakfasts.label });
    expect(sweet).not.toBeChecked();
    expect(sweet).toHaveAccessibleDescription(messages.sweetBreakfasts.profileHint);

    await userEvent.click(sweet);

    expect(patch).toHaveBeenCalledWith(expect.stringMatching(/\/preferences$/), {
      sweetBreakfasts: true,
    });
  });

  it('shows it ticked and fixed while breakfasts are sweet, whatever it keeps', async () => {
    const me = aProfile('Me', { dietType: 'balanced' });
    await renderPage([{ ...me, preferences: { ...me.preferences, sweetBreakfasts: true } }], 2);

    expect(screen.getByRole('checkbox', { name: messages.sweetBreakfasts.label })).toBeChecked();
    expect(box()).toBeChecked();
    expect(box()).toBeDisabled();
    expect(box()).toHaveAccessibleDescription(messages.meatlessBreakfasts.sweetAlready);
  });
});

describe('the profile page, on the foods a profile has an opinion of', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('has a list for each opinion, each named for somebody who does not see its heading, with a search field of its own', async () => {
    await renderPage([aProfile('Me')], 2);

    for (const label of [
      messages.profile.favouritesLabel,
      messages.profile.dislikedLabel,
      messages.profile.avoidLabel,
    ]) {
      const list = within(screen.getByRole('group', { name: label }));
      expect(list.getByRole('textbox', { name: label })).toBeInTheDocument();
    }
    expect(
      screen.getByRole('textbox', { name: messages.profile.dislikedLabel }),
    ).toHaveAccessibleDescription(messages.profile.dislikedHint);
  });

  it('keeps a food the profile would rather not eat with the profile, as an ingredient of the catalogue', async () => {
    const profile = aProfile('Me');
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      Promise.resolve(
        (path === '/profiles'
          ? [profile]
          : path.startsWith('/ingredients?search=')
            ? [{ id: '7b0e6a52-0d0a-4d6f-9d3e-3f5f0a1b2c3d', name: 'Firm tofu' }]
            : path.endsWith('/calories')
              ? { dailyTarget: 2209, warnings: [], macros: { protein: 0, fat: 0, carbs: 0 } }
              : []) as never,
      ),
    );
    const patch = vi.spyOn(api, 'patch').mockResolvedValue(profile as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['config'], aPublicConfig());
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider client={client}>
          <ProfilePage />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    const list = within(await screen.findByRole('group', { name: messages.profile.dislikedLabel }));

    await userEvent.type(list.getByRole('textbox'), 'tofu');
    await userEvent.click(await list.findByRole('checkbox', { name: 'Firm tofu' }));
    await userEvent.click(list.getByRole('button', { name: 'Add the ticked (1)' }));

    expect(patch).toHaveBeenCalledWith(`/profiles/${profile.id}/preferences`, {
      dislikedIngredientIds: ['7b0e6a52-0d0a-4d6f-9d3e-3f5f0a1b2c3d'],
    });
  });
});

describe('the profile form, on the weights of a profile', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const weight = (unit: 'kg' | 'lb') => screen.getByLabelText(`Weight (${unit})`);
  const target = (unit: 'kg' | 'lb') =>
    screen.getByRole('spinbutton', { name: new RegExp(`^Weight to work towards \\(${unit}\\)`) });

  it('are typed in kilograms by an account that weighs in them, the one to work towards being left out or named', async () => {
    const { changes, own } = await openForm(aProfile('Me'), 'kg');

    expect(weight('kg')).toHaveValue(80);
    expect(target('kg')).toHaveValue(null);
    await userEvent.type(target('kg'), '72.5');
    await leave();

    await waitFor(() => expect(changes()).toEqual([[own, { targetWeightKg: 72.5 }]]));
  });

  it('are typed in pounds by an account that weighs in them, and kept in kilograms', async () => {
    const { changes, own } = await openForm(aProfile('Me', { targetWeightKg: 70 }), 'lb');

    expect(weight('lb')).toHaveValue(176.4);
    expect(target('lb')).toHaveValue(154.3);
    await userEvent.clear(target('lb'));
    await userEvent.type(target('lb'), '150');
    // The weight typed again as it stood.
    await userEvent.clear(weight('lb'));
    await userEvent.type(weight('lb'), '176.4');
    await leave();

    // What was typed is converted; what stands as it stood is the weight the profile has, to the gram.
    await waitFor(() =>
      expect(changes()).toEqual([
        [own, { targetWeightKg: 68.04 }],
        [own, { weightKg: 80 }],
      ]),
    );
  });

  it('give up the weight to work towards when its field is emptied', async () => {
    const { changes, own } = await openForm(aProfile('Me', { targetWeightKg: 70 }), 'kg');

    await userEvent.clear(target('kg'));
    await leave();

    await waitFor(() => expect(changes()).toEqual([[own, { targetWeightKg: null }]]));
  });
});

describe('the profile page of an account that has no profile yet', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const texts = messages.profile;

  /** The page, with the API keeping what is made on it. */
  function renderEmpty() {
    const kept: Profile[] = [];
    vi.spyOn(api, 'get').mockImplementation((path: string) =>
      Promise.resolve(
        (path === '/profiles'
          ? [...kept]
          : path === '/users/me'
            ? { weightUnit: 'kg' }
            : []) as never,
      ),
    );
    const post = vi.spyOn(api, 'post').mockImplementation((path: string, body?: unknown) => {
      if (path === '/profiles/calories') return Promise.resolve(aPreview() as never);
      // What the form leaves out of the preferences, the API starts at its default.
      const sent = body as Partial<Profile>;
      const made = {
        ...aProfile('made'),
        ...sent,
        preferences: { ...aProfile('made').preferences, ...sent.preferences },
      };
      kept.push(made);
      return Promise.resolve(made as never);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['config'], aPublicConfig());
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <QueryClientProvider client={client}>
          <ProfilePage />
        </QueryClientProvider>
      </NextIntlClientProvider>,
    );
    return post;
  }

  it('leads through the steps of a first profile, with no other way to make one beside them', async () => {
    renderEmpty();

    expect(
      await screen.findByRole('heading', { name: `Step 1 of 3: ${texts.wizard.steps.body}` }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: texts.addProfile })).toBeNull();
    expect(screen.queryByText(texts.preferencesTitle)).toBeNull();
  });

  it('says what comes next once the profile is made, and leads to a plan for it', async () => {
    renderEmpty();
    await screen.findByRole('heading', { name: `Step 1 of 3: ${texts.wizard.steps.body}` });
    await userEvent.type(screen.getByLabelText(new RegExp(`^${texts.name}`)), 'Anna');
    await userEvent.type(screen.getByLabelText(texts.age), '30');
    await userEvent.type(screen.getByLabelText(texts.heightCm), '180');
    await userEvent.type(screen.getByLabelText('Weight (kg)'), '80');
    await userEvent.click(screen.getByRole('button', { name: messages.common.next }));
    await userEvent.click(screen.getByRole('button', { name: messages.common.next }));

    await userEvent.click(screen.getByRole('button', { name: texts.createProfile }));

    // The steps took the pressed button with them: the title of what came of them has the focus, and is said.
    await waitFor(() => expect(screen.getByText('The profile “Anna” is ready')).toHaveFocus());
    expect(screen.getByRole('link', { name: texts.wizard.madeCta })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/meal-plans\?profile=6f1c2b1e/),
    );
    // The steps are gone: the account has a profile, which the page lists with its preferences.
    expect(screen.queryByRole('heading', { name: /^Step / })).toBeNull();
    expect(screen.getByText(texts.preferencesTitle)).toBeInTheDocument();
  });

  it('leads a profile that keeps the diary alone to its diary once it is made', async () => {
    const post = renderEmpty();
    await screen.findByRole('heading', { name: `Step 1 of 3: ${texts.wizard.steps.body}` });
    await userEvent.type(screen.getByLabelText(new RegExp(`^${texts.name}`)), 'Anna');
    await userEvent.type(screen.getByLabelText(texts.age), '30');
    await userEvent.type(screen.getByLabelText(texts.heightCm), '180');
    await userEvent.type(screen.getByLabelText('Weight (kg)'), '80');
    await userEvent.click(screen.getByRole('button', { name: messages.common.next }));
    await userEvent.click(screen.getByRole('button', { name: messages.common.next }));
    await userEvent.click(screen.getByRole('radio', { name: texts.useDiary }));

    await userEvent.click(screen.getByRole('button', { name: texts.createProfile }));

    expect(await screen.findByText('The profile “Anna” is ready')).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith('/profiles', expect.objectContaining({ diaryOnly: true }));
    expect(screen.getByText(plain(texts.wizard.madeNextDiary))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: texts.wizard.madeCtaDiary })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/diary\?profile=6f1c2b1e/),
    );
    expect(screen.queryByRole('link', { name: texts.wizard.madeCta })).toBeNull();
  });
});

describe('the profile form, on what its figures come to', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const texts = messages.profile;

  it('shows the target of the profile as it is kept, and what each pace would come to, before anything is typed', async () => {
    await renderPage([aProfile('Me', { sex: 'male', weeklyLossTarget: '0.25' })], 2);
    const post = vi.mocked(api.post);

    await userEvent.click(screen.getByRole('button', { name: messages.common.edit }));

    expect(await screen.findByText('2209 kcal')).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith(
      '/profiles/calories',
      expect.objectContaining({
        age: 30,
        sex: 'male',
        heightCm: 180,
        weightKg: 80,
        weeklyLossTarget: '0.25',
      }),
    );
    const paces = within(screen.getByRole('group', { name: texts.pace })).getAllByRole('radio');
    expect(paces.map((pace) => (pace as HTMLInputElement).checked)).toEqual([
      false,
      true,
      false,
      false,
      false,
    ]);
    // The fastest pace would take more than a quarter of maintenance.
    expect(paces[4]!.closest('label')).toHaveTextContent('2069 kcal a day · slowed');
  });

  it('asks again for what was typed, and keeps the pace that was chosen at once', async () => {
    const { changes, own } = await openForm(aProfile('Me'));
    const post = vi.mocked(api.post);
    await screen.findByText('2209 kcal');

    await userEvent.click(screen.getByRole('radio', { name: /Keep my weight/ }));

    await vi.waitFor(() =>
      expect(post).toHaveBeenLastCalledWith(
        '/profiles/calories',
        expect.objectContaining({ weeklyLossTarget: null }),
      ),
    );
    await waitFor(() => expect(changes()).toEqual([[own, { weeklyLossTarget: null }]]));
  });
});

describe("the profile form, on a day's water", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const texts = messages.profile;
  const waterField = () =>
    screen.getByRole('spinbutton', { name: (name) => name.startsWith(texts.waterTarget) });

  it("shows the profile's target, and keeps another typed in its place once the field is left", async () => {
    const { changes, own } = await openForm(aProfile('Me'));

    expect(waterField()).toHaveValue(2000);
    await userEvent.clear(waterField());
    await userEvent.type(waterField(), '1500');
    expect(changes()).toEqual([]);
    await leave();

    await waitFor(() => expect(changes()).toEqual([[own, { waterTargetMl: 1500 }]]));
  });

  it('keeps no target for a field left empty', async () => {
    const { changes, own } = await openForm(aProfile('Me'));

    await userEvent.clear(waterField());
    await leave();

    await waitFor(() => expect(changes()).toEqual([[own, { waterTargetMl: null }]]));
  });

  it('keeps no number out of its bounds, and says at the field what it takes', async () => {
    const { changes } = await openForm(aProfile('Me'));

    await userEvent.clear(waterField());
    await userEvent.type(waterField(), '40');
    await leave();

    expect(await screen.findByRole('alert')).toHaveTextContent('Type a number from 250 to 10000.');
    expect(changes()).toEqual([]);
    expect(screen.getByText(texts.autosave.failed)).toBeInTheDocument();
  });

  const tracking = () =>
    screen.getByRole('checkbox', { name: (name) => name.startsWith(texts.waterTracking) });
  const reminder = () =>
    screen.getByRole('checkbox', { name: (name) => name.startsWith(texts.waterReminders) });

  it('tracks water to begin with, and a profile that stops keeps its target and its reminder, out of sight', async () => {
    const { changes, own } = await openForm(aProfile('Me', { waterReminders: true }));

    expect(tracking()).toBeChecked();
    expect(waterField().closest('.hidden')).toBeNull();
    await userEvent.click(tracking());

    // The page's styles hide what carries the class; the test's document has none of them.
    expect(waterField().closest('.hidden')).not.toBeNull();
    expect(reminder().closest('.hidden')).not.toBeNull();
    expect(waterField()).toBeDisabled();
    expect(reminder()).toBeDisabled();
    await waitFor(() => expect(changes()).toEqual([[own, { waterTracking: false }]]));
  });

  it('gives a new profile that does not track water the target and the reminder a new one starts with', async () => {
    await renderPage([aProfile('First')], 2);
    const post = vi
      .spyOn(api, 'post')
      .mockImplementation((path: string) =>
        Promise.resolve((path === '/profiles' ? aProfile('New') : aPreview()) as never),
      );
    await userEvent.click(screen.getByRole('button', { name: texts.addProfile }));
    await userEvent.type(screen.getByLabelText(new RegExp(`^${texts.name}`)), 'New');
    await userEvent.type(screen.getByLabelText(texts.age), '30');
    await userEvent.type(screen.getByLabelText(texts.heightCm), '180');
    // The unit follows the language the test's browser gives; 180 is a weight in either.
    await userEvent.type(screen.getByLabelText(/^Weight \((kg|lb)\)/), '180');

    await userEvent.clear(waterField());
    await userEvent.click(reminder());
    await userEvent.click(tracking());
    await userEvent.click(screen.getByRole('button', { name: texts.createProfile }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/profiles', expect.anything()));
    expect(post.mock.calls.find(([path]) => path === '/profiles')![1]).toMatchObject({
      waterTracking: false,
      waterTargetMl: 2000,
      waterReminders: false,
    });
  });

  it('shows a profile that does not track water so, and tracks it again at a tick', async () => {
    const { changes, own } = await openForm(aProfile('Me', { waterTracking: false }));

    expect(tracking()).not.toBeChecked();
    expect(waterField().closest('.hidden')).not.toBeNull();
    await userEvent.click(tracking());

    expect(waterField().closest('.hidden')).toBeNull();
    await waitFor(() => expect(changes()).toEqual([[own, { waterTracking: true }]]));
  });

  const gramsWay = () => screen.getByRole('radio', { name: texts.targetsWayGrams });
  const gramsField = (label: string) => screen.getByRole('spinbutton', { name: label });

  it("keeps grams that stand at a choice, beginning with what the targets come to, and goes back to the diet's", async () => {
    const { changes, own } = await openForm(aProfile('Me'));

    expect(screen.getByRole('radio', { name: texts.targetsWayDiet })).toBeChecked();
    // What a day of the diet aims at is said only while the diet sets the targets.
    const aims = /A day of this diet aims at/;
    expect(screen.getByText(aims)).toBeInTheDocument();
    await userEvent.click(gramsWay());
    expect(screen.queryByText(aims)).toBeNull();

    // What the targets come to now, as the preview answered them: 138 g, 74 g and 249 g.
    await waitFor(() =>
      expect(changes()).toEqual([[own, { macroGrams: { protein: 138, fat: 74, carbs: 249 } }]]),
    );
    await userEvent.clear(gramsField(texts.gramsProtein));
    await userEvent.type(gramsField(texts.gramsProtein), '160');
    await leave();
    await waitFor(() =>
      expect(changes().at(-1)).toEqual([
        own,
        { macroGrams: { protein: 160, fat: 74, carbs: 249 } },
      ]),
    );

    await userEvent.click(screen.getByRole('radio', { name: texts.targetsWayDiet }));
    await waitFor(() => expect(changes().at(-1)).toEqual([own, { macroGrams: null }]));
    expect(screen.queryByRole('spinbutton', { name: texts.gramsProtein })).toBeNull();
    expect(screen.getByText(aims)).toBeInTheDocument();
  });

  it('says what no pace comes to once grams that stand set the target, as the figures come to it', async () => {
    await openForm(aProfile('Me'));
    // As the API answers figures that hold grams that stand: their energy is the target.
    vi.mocked(api.post).mockImplementation((_path: string, body?: unknown) =>
      Promise.resolve(
        ((body as { macroGrams?: unknown } | undefined)?.macroGrams
          ? aPreview({
              source: 'manual_override',
              grams: { calories: 2150, difference: 0, proteinPerKg: 1.88, proteinOutside: null },
            })
          : aPreview()) as never,
      ),
    );
    const pace = screen.getByRole('group', { name: texts.pace });
    expect(within(pace).getAllByText(/kcal a day/)).not.toHaveLength(0);

    await userEvent.click(gramsWay());

    expect(
      await within(pace).findByText(
        'With grams that stand, the pace does not change the calorie target.',
      ),
    ).toBeInTheDocument();
    expect(within(pace).queryByText(/kcal a day/)).toBeNull();
    // And a target left untyped is theirs to decide, not the pace's.
    expect(
      screen.getByText(/Leave it empty and the grams that stand decide\./),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Leave it empty and the pace decides\./)).toBeNull();
  });

  it('says a target typed beside grams that stand sets it, not the grams', async () => {
    await openForm(aProfile('Me'));
    // As the API answers figures with grams that stand and a target typed beside them: the typed one is the target.
    vi.mocked(api.post).mockImplementation((_path: string, body?: unknown) =>
      Promise.resolve(
        ((body as { macroGrams?: unknown } | undefined)?.macroGrams
          ? aPreview({
              source: 'manual_override',
              dailyTarget: 2000,
              grams: { calories: 2150, difference: -150, proteinPerKg: 1.88, proteinOutside: null },
            })
          : aPreview()) as never,
      ),
    );
    const pace = screen.getByRole('group', { name: texts.pace });
    await userEvent.click(gramsWay());
    await within(pace).findByText(
      'With grams that stand, the pace does not change the calorie target.',
    );

    await userEvent.type(
      screen.getByRole('spinbutton', {
        name: (name) => name.startsWith(texts.manualKcalOverride),
      }),
      '2000',
    );
    await leave();

    expect(
      await within(pace).findByText(
        'With a target typed by hand, the pace does not change the calorie target.',
      ),
    ).toBeInTheDocument();
  });

  it("goes back from grams to the custom diet's own split as the profile keeps it", async () => {
    const split = { protein: 30, fat: 30, carbs: 40 };
    const { changes, own } = await openForm(
      aProfile('Me', {
        dietType: 'custom',
        customMacroSplit: split,
        macroGrams: { protein: 150, fat: 70, carbs: 220 },
      }),
    );

    expect(gramsWay()).toBeChecked();
    expect(gramsField(texts.gramsFat)).toHaveValue(70);
    await userEvent.click(screen.getByRole('radio', { name: texts.targetsWayOwn }));

    await waitFor(() => expect(changes()).toEqual([[own, { customMacroSplit: split }]]));
  });

  it('says grams the API refused by their bound, under the grams', async () => {
    await openForm(aProfile('Me'));
    vi.mocked(api.request).mockRejectedValueOnce(
      new ApiClientError(400, 'VALIDATION_FAILED', 'Request payload failed validation.', [
        { path: 'macroGrams.protein', message: 'At most 240 g.', code: 'too_big', maximum: 240 },
      ] as never),
    );

    await userEvent.click(gramsWay());

    expect(
      await screen.findByText(
        plain(texts.gramsProteinMost.replace('{grams, number, ::group-off}', '240')),
      ),
    ).toBeInTheDocument();
  });

  it('closes once grams refused as they were chosen are mended and kept', async () => {
    const { changes, own } = await openForm(aProfile('Me'));
    vi.mocked(api.request).mockRejectedValueOnce(
      new ApiClientError(400, 'VALIDATION_FAILED', 'Request payload failed validation.', [
        { path: 'macroGrams.protein', message: 'At most 120 g.', code: 'too_big', maximum: 120 },
      ] as never),
    );
    await userEvent.click(gramsWay());
    await screen.findByRole('alert');

    await userEvent.clear(gramsField(texts.gramsProtein));
    await userEvent.type(gramsField(texts.gramsProtein), '120');
    await leave();

    await waitFor(() =>
      expect(changes().at(-1)).toEqual([
        own,
        { macroGrams: { protein: 120, fat: 74, carbs: 249 } },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: texts.autosave.done }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Me' })).toBeNull());
  });

  const variety = () =>
    screen.getByRole('spinbutton', {
      name: (name) => name.startsWith(texts.maxConsecutiveDaysSameMeal),
    });
  const cooking = () =>
    screen.getByRole('checkbox', { name: (name) => name.startsWith(texts.cookingReminders) });

  it("keeps a profile to the diary alone at a choice, the planner's fields out of sight with what they hold", async () => {
    const { changes, own } = await openForm(aProfile('Me'));

    expect(screen.getByRole('radio', { name: texts.usePlanner })).toBeChecked();
    expect(variety().closest('.hidden')).toBeNull();
    expect(cooking().closest('.hidden')).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: texts.useDiary }));

    expect(screen.getByRole('radio', { name: texts.useDiary })).toBeChecked();
    expect(variety().closest('.hidden')).not.toBeNull();
    expect(cooking().closest('.hidden')).not.toBeNull();
    expect(cooking()).toBeChecked();
    expect(screen.getByLabelText(texts.dietType).closest('.hidden')).toBeNull();
    await waitFor(() => expect(changes()).toEqual([[own, { diaryOnly: true }]]));
  });

  it('says no more of a number of the planner that was refused once the diary alone is chosen, and closes', async () => {
    await openForm(aProfile('Me'));
    await userEvent.clear(variety());
    await userEvent.type(variety(), '99');
    await leave();
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: texts.useDiary }));

    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: texts.autosave.done }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Me' })).toBeNull());
  });

  it('shows a profile that keeps the diary alone so, with a line in place of its preferences for the planner', async () => {
    const { changes, own } = await openForm(aProfile('Me', { diaryOnly: true }));

    expect(screen.getByRole('radio', { name: texts.useDiary })).toBeChecked();
    expect(variety().closest('.hidden')).not.toBeNull();
    expect(screen.getByText(plain(texts.preferencesDiaryOnly))).toBeInTheDocument();
    expect(screen.getByText(texts.allergensLabel).closest('.hidden')).not.toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: texts.usePlanner }));

    expect(variety().closest('.hidden')).toBeNull();
    await waitFor(() => expect(changes()).toEqual([[own, { diaryOnly: false }]]));
  });

  it('makes a new profile that keeps the diary alone with the first limits, whatever was typed wrong before', async () => {
    await renderPage([aProfile('First')], 2);
    const post = vi
      .spyOn(api, 'post')
      .mockImplementation((path: string) =>
        Promise.resolve((path === '/profiles' ? aProfile('New') : aPreview()) as never),
      );
    await userEvent.click(screen.getByRole('button', { name: texts.addProfile }));
    await userEvent.type(screen.getByLabelText(new RegExp(`^${texts.name}`)), 'New');
    await userEvent.type(screen.getByLabelText(texts.age), '30');
    await userEvent.type(screen.getByLabelText(texts.heightCm), '180');
    await userEvent.type(screen.getByLabelText(/^Weight \((kg|lb)\)/), '180');
    await userEvent.type(variety(), '9');

    await userEvent.click(screen.getByRole('radio', { name: texts.useDiary }));
    expect(screen.queryByRole('heading', { name: texts.section.variety })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: texts.createProfile }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/profiles', expect.anything()));
    expect(post.mock.calls.find(([path]) => path === '/profiles')![1]).toMatchObject({
      diaryOnly: true,
      cookingReminders: true,
      preferences: {
        maxConsecutiveDaysSameMeal: 2,
        maxTimesPerWeekSameMeal: 3,
        inventoryBiasResetEvery: 5,
      },
    });
  });
});

describe('the profile form, on keeping each change as it is made', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const texts = messages.profile;
  // A field's label holds what is said under it too: what it takes, why its change was not kept.
  const age = () => screen.getByLabelText(new RegExp(`^${texts.age}`));

  it('keeps nothing while a number is typed, and keeps it once the field is left, with nothing else of the profile', async () => {
    const { changes, own, put } = await openForm(aProfile('Me'));

    await userEvent.clear(age());
    await userEvent.type(age(), '41');
    expect(changes()).toEqual([]);
    await leave();

    await waitFor(() => expect(changes()).toEqual([[own, { age: 41 }]]));
    expect(screen.getByText(texts.autosave.saved)).toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();
  });

  it('takes back no allergen ticked below the open form, whatever the form keeps after it', async () => {
    const profile = aProfile('Me');
    const { changes, own } = await openForm(profile);
    const patch = vi.spyOn(api, 'patch').mockResolvedValue({
      ...profile,
      preferences: { ...profile.preferences, allergens: ['peanuts'] },
    } as never);

    await userEvent.click(screen.getByRole('button', { name: /allergen/i }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Peanuts' }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    await userEvent.clear(age());
    await userEvent.type(age(), '41');
    await leave();

    // The form sends the part it changed, and nothing of the preferences it showed when it was opened.
    await waitFor(() => expect(changes()).toEqual([[own, { age: 41 }]]));
  });

  it('says at the field why a change was not kept, and closes only once every change is', async () => {
    const profile = aProfile('Me');
    const { own } = await openForm(profile);
    const request = vi.mocked(api.request);
    const keeps = request.getMockImplementation()!;
    request.mockImplementation((path: string, init?: RequestInit) =>
      String(init?.body).includes('"age":99')
        ? Promise.reject(new ApiClientError(409, 'WRITE_CONFLICT', 'the text of the API'))
        : keeps(path, init),
    );

    await userEvent.clear(age());
    await userEvent.type(age(), '99');
    await userEvent.click(screen.getByRole('button', { name: texts.autosave.done }));

    expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.WRITE_CONFLICT);
    expect(screen.getByText(texts.autosave.failed)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Edit Me' })).toBeInTheDocument();

    await userEvent.clear(age());
    await userEvent.type(age(), '42');
    await userEvent.click(screen.getByRole('button', { name: texts.autosave.done }));

    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Me' })).toBeNull());
    expect(request.mock.calls.at(-1)).toEqual([
      own,
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ age: 42 }) }),
    ]);
  });

  /** From now on every change meets no connection, until `connected` is set: the answers as they were before. */
  const withoutConnection = () => {
    const request = vi.mocked(api.request);
    const keeps = request.getMockImplementation()!;
    const network = { connected: false };
    request.mockImplementation((path: string, init?: RequestInit) =>
      network.connected
        ? keeps(path, init)
        : Promise.reject(new ApiClientError(0, 'NETWORK', 'no connection')),
    );
    const sent = () => request.mock.calls.filter(([, init]) => init?.method === 'PATCH');
    return { network, sent };
  };

  it('says once for the form that a change met no connection, and sends it again at done, which closes once it is kept', async () => {
    const { own } = await openForm(aProfile('Me'));
    const { network, sent } = withoutConnection();

    await userEvent.clear(age());
    await userEvent.type(age(), '41');
    await leave();

    expect(await screen.findByText(texts.autosave.offline)).toBeInTheDocument();
    // Nothing is wrong with what the field holds: it says nothing.
    expect(screen.queryByRole('alert')).toBeNull();

    // Still no connection: done tries again and the form stays open.
    await userEvent.click(screen.getByRole('button', { name: texts.autosave.done }));
    expect(sent()).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'Edit Me' })).toBeInTheDocument();
    expect(screen.getByText(texts.autosave.offline)).toBeInTheDocument();

    network.connected = true;
    await userEvent.click(screen.getByRole('button', { name: texts.autosave.done }));

    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Me' })).toBeNull());
    expect(sent().at(-1)).toEqual([
      own,
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ age: 41 }) }),
    ]);
  });

  it('sends a change that met no connection again every five seconds while the form is open, until it is kept', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { own } = await openForm(aProfile('Me'));
      const { network, sent } = withoutConnection();

      await userEvent.clear(age());
      await userEvent.type(age(), '41');
      await leave();
      expect(await screen.findByText(texts.autosave.offline)).toBeInTheDocument();

      await vi.advanceTimersByTimeAsync(5_000);
      expect(sent()).toHaveLength(2);
      expect(screen.getByText(texts.autosave.offline)).toBeInTheDocument();

      network.connected = true;
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await screen.findByText(texts.autosave.saved)).toBeInTheDocument();
      expect(sent().at(-1)).toEqual([
        own,
        expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ age: 41 }) }),
      ]);

      // Kept, it goes no more.
      await vi.advanceTimersByTimeAsync(15_000);
      expect(sent()).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps what is typed in a field as the page goes, on a request that outlives the page', async () => {
    const { changes, own } = await openForm(aProfile('Me'));

    await userEvent.clear(age());
    await userEvent.type(age(), '41');
    window.dispatchEvent(new Event('pagehide'));

    await waitFor(() => expect(changes()).toEqual([[own, { age: 41 }]]));
    expect(vi.mocked(api.request).mock.calls[0]![1]).toMatchObject({ keepalive: true });
  });
});

describe('the profile form, while a button of it is pressed', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const texts = messages.profile;
  const age = () => screen.getByLabelText(new RegExp(`^${texts.age}`));
  const exceptions = () => screen.queryAllByLabelText(texts.kindLimitKind);
  const add = () => screen.getByRole('button', { name: texts.addKindLimit });
  /** The button of the mouse goes down on `target`, which leaves the field typed in; what is returned lets it go. */
  const down = async (target: HTMLElement) => {
    const mouse = userEvent.setup();
    await mouse.pointer({ keys: '[MouseLeft>]', target });
    return () => mouse.pointer({ keys: '[/MouseLeft]', target });
  };
  const aMoment = () => act(() => new Promise((later) => setTimeout(later, 60)));

  it('closes at a press of done while its first figures are still on their way', async () => {
    await renderPage([aProfile('Me')], 2);
    vi.mocked(api.post).mockReturnValue(new Promise(() => {}) as never);
    await userEvent.click(screen.getByRole('button', { name: messages.common.edit }));
    expect(
      screen.getByRole('status', { name: messages.caloriePreview.waiting }),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: texts.autosave.done }));

    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Me' })).toBeNull());
  });

  it('says why the field the press left is not taken once the press is over: the line would move the button from under it', async () => {
    const { changes } = await openForm(aProfile('Me'));
    await userEvent.clear(age());
    await userEvent.type(age(), '5');

    const letGo = await down(add());
    await aMoment();
    expect(age()).not.toHaveFocus();
    expect(screen.queryByRole('alert')).toBeNull();

    await letGo();
    expect(exceptions()).toHaveLength(1);
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Type a number from 13 to 120\.$/);
    expect(changes()).toEqual([]);
  });

  it('sends what the press left at once, and shows what came of it once the press is over', async () => {
    const profile = aProfile('Me');
    const { changes, own } = await openForm(profile);
    await userEvent.clear(age());
    await userEvent.type(age(), '5');
    await leave();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await userEvent.clear(age());
    await userEvent.type(age(), '41');

    const letGo = await down(add());
    await aMoment();
    expect(changes()).toEqual([[own, { age: 41 }]]);
    // It is kept by now. The line that said why it was not still stands: without it the button would go up.
    expect(screen.getByRole('alert')).toBeInTheDocument();

    await letGo();
    expect(exceptions()).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.getByText(texts.autosave.saved)).toBeInTheDocument();
  });

  it("says in no other profile's form why the field that press left is not taken", async () => {
    await renderPage([aProfile('Anna'), aProfile('Beata')], 2);
    const edit = (which: number) =>
      userEvent.click(screen.getAllByRole('button', { name: messages.common.edit })[which]!);
    await edit(0);
    await userEvent.clear(age());
    await userEvent.type(age(), '5');

    await edit(1);

    expect(await screen.findByRole('heading', { name: 'Edit Beata' })).toBeInTheDocument();
    await aMoment();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(age()).toHaveValue(30);
  });
});

describe('the profile form, on an answer that comes once another profile is being changed', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the first profile's change, and leaves the second profile's form open", async () => {
    const first = aProfile('Anna');
    const second = aProfile('Beata');
    await renderPage([first, second], 2);
    let answerFirst: (profile: Profile) => void = () => {};
    const request = vi
      .spyOn(api, 'request')
      .mockImplementation((path: string, init?: RequestInit) => {
        const change = JSON.parse(String(init?.body)) as Partial<Profile>;
        if (path === `/profiles/${first.id}`)
          return new Promise((resolve) => {
            answerFirst = (profile) => resolve(profile as never);
          });
        return Promise.resolve({ ...second, ...change } as never);
      });
    const age = () => screen.getByLabelText(new RegExp(`^${messages.profile.age}`));

    await userEvent.click(screen.getAllByRole('button', { name: messages.common.edit })[0]!);
    await userEvent.clear(age());
    await userEvent.type(age(), '41');
    // The second profile's form opened while the first one's change is on its way.
    await userEvent.click(screen.getAllByRole('button', { name: messages.common.edit })[1]!);
    expect(await screen.findByRole('heading', { name: 'Edit Beata' })).toBeInTheDocument();
    answerFirst({ ...first, age: 41 });

    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(request.mock.calls[0]).toEqual([
      `/profiles/${first.id}`,
      expect.objectContaining({ body: JSON.stringify({ age: 41 }) }),
    ]);
    // The answer for the first one does not bring its form back.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByRole('heading', { name: 'Edit Beata' })).toBeInTheDocument();
    expect(age()).toHaveValue(30);

    // And a change of the second goes to the second.
    await userEvent.clear(age());
    await userEvent.type(age(), '52');
    await userEvent.tab();
    await waitFor(() =>
      expect(request.mock.calls.at(-1)).toEqual([
        `/profiles/${second.id}`,
        expect.objectContaining({ body: JSON.stringify({ age: 52 }) }),
      ]),
    );
  });
});
